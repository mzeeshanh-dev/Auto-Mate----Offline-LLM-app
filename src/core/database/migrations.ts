import { AppError } from '../errors/AppError';
import { readNumber, type SqlDatabase } from './SqlDatabase';

export interface Migration {
  readonly version: number;
  readonly name: string;
  readonly statements: readonly string[];
}

/**
 * Schema history. Migrations are append-only: never edit a released migration,
 * add a new one. See docs/architecture/database.md.
 */
export const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    name: 'initial_schema',
    statements: [
      `CREATE TABLE conversation (
        id TEXT PRIMARY KEY NOT NULL,
        title TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        model_id TEXT,
        archived INTEGER NOT NULL DEFAULT 0
      )`,
      `CREATE INDEX idx_conversation_updated ON conversation(updated_at DESC)`,
      `CREATE TABLE message (
        id TEXT PRIMARY KEY NOT NULL,
        conversation_id TEXT NOT NULL REFERENCES conversation(id) ON DELETE CASCADE,
        seq INTEGER NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('system','user','assistant')),
        content TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('complete','streaming','interrupted','error')),
        model_id TEXT,
        grounding TEXT NOT NULL DEFAULT 'local' CHECK (grounding IN ('local','web','memory','none')),
        token_count INTEGER,
        error_code TEXT,
        notice TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        UNIQUE (conversation_id, seq)
      )`,
      `CREATE INDEX idx_message_conversation_seq ON message(conversation_id, seq)`,
      `CREATE TABLE conversation_summary (
        id TEXT PRIMARY KEY NOT NULL,
        conversation_id TEXT NOT NULL REFERENCES conversation(id) ON DELETE CASCADE,
        covers_until_seq INTEGER NOT NULL,
        content TEXT NOT NULL,
        created_at INTEGER NOT NULL
      )`,
      `CREATE INDEX idx_summary_conversation ON conversation_summary(conversation_id, covers_until_seq)`,
      `CREATE TABLE user_memory (
        id TEXT PRIMARY KEY NOT NULL,
        content TEXT NOT NULL,
        source_conversation_id TEXT REFERENCES conversation(id) ON DELETE SET NULL,
        created_at INTEGER NOT NULL,
        last_used_at INTEGER
      )`,
      `CREATE TABLE model_metadata (
        model_id TEXT NOT NULL,
        version TEXT NOT NULL,
        manifest_json TEXT NOT NULL,
        install_path TEXT,
        state TEXT NOT NULL,
        installed_at INTEGER,
        PRIMARY KEY (model_id, version)
      )`,
      `CREATE TABLE model_download (
        id TEXT PRIMARY KEY NOT NULL,
        model_id TEXT NOT NULL,
        version TEXT NOT NULL,
        state TEXT NOT NULL,
        bytes_done INTEGER NOT NULL DEFAULT 0,
        bytes_total INTEGER NOT NULL DEFAULT 0,
        error_code TEXT,
        started_at INTEGER,
        finished_at INTEGER,
        updated_at INTEGER NOT NULL,
        UNIQUE (model_id, version)
      )`,
      `CREATE TABLE search_session (
        id TEXT PRIMARY KEY NOT NULL,
        message_id TEXT NOT NULL REFERENCES message(id) ON DELETE CASCADE,
        query TEXT NOT NULL,
        provider TEXT NOT NULL,
        status TEXT NOT NULL,
        created_at INTEGER NOT NULL
      )`,
      `CREATE INDEX idx_search_session_message ON search_session(message_id)`,
      `CREATE TABLE search_source (
        id TEXT PRIMARY KEY NOT NULL,
        search_session_id TEXT NOT NULL REFERENCES search_session(id) ON DELETE CASCADE,
        marker INTEGER NOT NULL,
        url TEXT NOT NULL,
        title TEXT NOT NULL,
        domain TEXT NOT NULL,
        published_at TEXT,
        retrieved_at INTEGER NOT NULL,
        excerpt TEXT NOT NULL,
        is_primary INTEGER NOT NULL DEFAULT 0,
        fetched INTEGER NOT NULL DEFAULT 0
      )`,
      `CREATE INDEX idx_search_source_session ON search_source(search_session_id)`,
      `CREATE TABLE citation (
        id TEXT PRIMARY KEY NOT NULL,
        message_id TEXT NOT NULL REFERENCES message(id) ON DELETE CASCADE,
        source_id TEXT NOT NULL REFERENCES search_source(id) ON DELETE CASCADE,
        marker INTEGER NOT NULL
      )`,
      `CREATE INDEX idx_citation_message ON citation(message_id)`,
      `CREATE TABLE saved_source (
        id TEXT PRIMARY KEY NOT NULL,
        source_id TEXT NOT NULL UNIQUE REFERENCES search_source(id) ON DELETE CASCADE,
        created_at INTEGER NOT NULL
      )`,
      `CREATE TABLE app_settings (
        key TEXT PRIMARY KEY NOT NULL,
        value_json TEXT NOT NULL
      )`,
    ],
  },
  {
    version: 2,
    name: 'inference_metrics',
    statements: [
      `CREATE TABLE inference_metric (
        id TEXT PRIMARY KEY NOT NULL,
        model_id TEXT NOT NULL,
        source TEXT NOT NULL CHECK (source IN ('chat','benchmark')),
        prompt_tokens INTEGER NOT NULL,
        generated_tokens INTEGER NOT NULL,
        ttft_ms INTEGER,
        prefill_ms INTEGER NOT NULL,
        decode_ms INTEGER NOT NULL,
        total_ms INTEGER NOT NULL,
        tokens_per_second REAL NOT NULL,
        load_ms INTEGER,
        peak_pss_kb INTEGER,
        thermal_status INTEGER,
        battery_start INTEGER,
        battery_end INTEGER,
        device TEXT,
        created_at INTEGER NOT NULL
      )`,
      `CREATE INDEX idx_metric_created ON inference_metric(created_at DESC)`,
    ],
  },
  {
    version: 3,
    name: 'accounts_and_cloud_keys',
    statements: [
      // Local accounts (testing stage; a server will own these later). Passwords are
      // PBKDF2-SHA256 hashes with a per-user random salt, never stored in plain text.
      `CREATE TABLE app_user (
        id TEXT PRIMARY KEY NOT NULL,
        email TEXT NOT NULL UNIQUE COLLATE NOCASE,
        name TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('admin','user')),
        status TEXT NOT NULL CHECK (status IN ('active','disabled')),
        password_hash TEXT NOT NULL,
        password_salt TEXT NOT NULL,
        password_iterations INTEGER NOT NULL,
        failed_attempts INTEGER NOT NULL DEFAULT 0,
        locked_until INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        last_login_at INTEGER
      )`,
      `CREATE TABLE app_session (
        id TEXT PRIMARY KEY NOT NULL,
        user_id TEXT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL
      )`,
      // Groq API keys. The key itself lives in the Android Keystore-backed secret
      // store (name groq_key_<id>); this table holds only metadata and usage.
      `CREATE TABLE groq_key (
        id TEXT PRIMARY KEY NOT NULL,
        label TEXT NOT NULL,
        last4 TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        sort_order INTEGER NOT NULL DEFAULT 0,
        frozen_until INTEGER NOT NULL DEFAULT 0,
        freeze_reason TEXT,
        state_json TEXT NOT NULL DEFAULT '{}',
        last_validated_at INTEGER,
        last_error TEXT,
        created_at INTEGER NOT NULL
      )`,
    ],
  },
];

async function currentVersion(db: SqlDatabase): Promise<number> {
  const result = await db.execute('PRAGMA user_version');
  const row = result.rows[0];
  return row ? readNumber(row, 'user_version') : 0;
}

/**
 * Applies pending migrations, each inside its own transaction, so an interrupted
 * migration never leaves a half-applied schema. Returns the resulting version.
 */
export async function migrate(
  db: SqlDatabase,
  migrations: readonly Migration[] = MIGRATIONS,
): Promise<number> {
  await db.execute('PRAGMA foreign_keys = ON');
  let version = await currentVersion(db);
  const latest = migrations.reduce((max, m) => Math.max(max, m.version), 0);
  if (version > latest) {
    throw new AppError(
      'DB_MIGRATION_FAILED',
      `Database version ${version} is newer than this app supports (${latest}).`,
    );
  }
  const pending = [...migrations]
    .filter(m => m.version > version)
    .sort((a, b) => a.version - b.version);
  for (const migration of pending) {
    try {
      await db.transaction(async tx => {
        for (const statement of migration.statements) {
          await tx.execute(statement);
        }
        // PRAGMA cannot be parameterised; version is an integer from code, not input.
        await tx.execute(`PRAGMA user_version = ${Math.trunc(migration.version)}`);
      });
      version = migration.version;
    } catch (cause) {
      throw new AppError(
        'DB_MIGRATION_FAILED',
        `Migration ${migration.version} (${migration.name}) failed`,
        {
          cause,
        },
      );
    }
  }
  return version;
}

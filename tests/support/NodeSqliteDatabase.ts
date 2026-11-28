/**
 * Real SQLite for tests via Node's built-in `node:sqlite` (Node >= 22.13).
 * Loaded through process.getBuiltinModule so Jest's resolver is bypassed.
 * This exercises the same SQL, constraints and migrations as the device.
 */
import type {
  SqlDatabase,
  SqlExecutor,
  SqlResult,
  SqlRow,
  SqlValue,
} from '../../src/core/database/SqlDatabase';

interface StatementSync {
  all(...params: SqlValue[]): Record<string, unknown>[];
  run(...params: SqlValue[]): { changes: number | bigint };
}
interface DatabaseSync {
  prepare(sql: string): StatementSync;
  exec(sql: string): void;
  close(): void;
}
interface NodeSqliteModule {
  DatabaseSync: new (path: string) => DatabaseSync;
}

function loadModule(): NodeSqliteModule {
  const getBuiltin = (
    (globalThis as unknown as { process: unknown }).process as {
      getBuiltinModule?: (id: string) => unknown;
    }
  ).getBuiltinModule;
  if (!getBuiltin) {
    throw new Error('node:sqlite requires Node >= 22.13');
  }
  return getBuiltin('node:sqlite') as NodeSqliteModule;
}

const RETURNS_ROWS = /^\s*(SELECT|PRAGMA|WITH)\b|\bRETURNING\b/i;

function normalise(rows: Record<string, unknown>[]): SqlRow[] {
  return rows.map(r => {
    const out: Record<string, SqlValue> = {};
    for (const [k, v] of Object.entries(r)) {
      out[k] = typeof v === 'bigint' ? Number(v) : (v as SqlValue);
    }
    return out;
  });
}

export function createTestDatabase(): SqlDatabase {
  const { DatabaseSync } = loadModule();
  const db = new DatabaseSync(':memory:');
  let queue: Promise<unknown> = Promise.resolve();

  const run = (sql: string, params: readonly SqlValue[] = []): SqlResult => {
    const stmt = db.prepare(sql);
    if (RETURNS_ROWS.test(sql) && !/^\s*PRAGMA\s+\w+\s*=/.test(sql)) {
      return { rows: normalise(stmt.all(...params)), rowsAffected: 0 };
    }
    const info = stmt.run(...params);
    return { rows: [], rowsAffected: Number(info.changes) };
  };

  const executor: SqlExecutor = { execute: async (sql, params) => run(sql, params) };

  return {
    execute: executor.execute,
    transaction<T>(work: (tx: SqlExecutor) => Promise<T>): Promise<T> {
      const next = queue.then(async () => {
        db.exec('BEGIN');
        try {
          const value = await work(executor);
          db.exec('COMMIT');
          return value;
        } catch (e) {
          db.exec('ROLLBACK');
          throw e;
        }
      });
      queue = next.catch(() => undefined);
      return next;
    },
    async close() {
      db.close();
    },
  };
}

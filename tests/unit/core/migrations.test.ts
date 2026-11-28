import { MIGRATIONS, migrate, type Migration } from '../../../src/core/database/migrations';
import { createTestDatabase } from '../../support/NodeSqliteDatabase';
import { AppError } from '../../../src/core/errors/AppError';

describe('migrations', () => {
  it('applies the full schema on a fresh database and is idempotent', async () => {
    const db = createTestDatabase();
    const latest = Math.max(...MIGRATIONS.map(m => m.version));
    expect(await migrate(db)).toBe(latest);
    expect(await migrate(db)).toBe(latest);
    const tables = await db.execute(
      "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name",
    );
    const names = tables.rows.map(r => r.name);
    for (const t of [
      'app_settings',
      'citation',
      'conversation',
      'conversation_summary',
      'message',
      'model_download',
      'model_metadata',
      'saved_source',
      'search_session',
      'search_source',
      'user_memory',
    ]) {
      expect(names).toContain(t);
    }
  });

  it('enforces foreign keys and cascades conversation deletes to messages', async () => {
    const db = createTestDatabase();
    await migrate(db);
    await db.execute("INSERT INTO conversation VALUES ('c1','t',1,1,NULL,0)");
    await db.execute(
      "INSERT INTO message (id,conversation_id,seq,role,content,status,created_at,updated_at) VALUES ('m1','c1',1,'user','hi','complete',1,1)",
    );
    await expect(
      db.execute(
        "INSERT INTO message (id,conversation_id,seq,role,content,status,created_at,updated_at) VALUES ('m2','missing',1,'user','x','complete',1,1)",
      ),
    ).rejects.toThrow();
    await db.execute("DELETE FROM conversation WHERE id='c1'");
    const left = await db.execute('SELECT COUNT(*) AS n FROM message');
    expect(left.rows[0]?.n).toBe(0);
  });

  it('rejects duplicate message sequence numbers within a conversation', async () => {
    const db = createTestDatabase();
    await migrate(db);
    await db.execute("INSERT INTO conversation VALUES ('c1','t',1,1,NULL,0)");
    const insert = (id: string) =>
      db.execute(
        `INSERT INTO message (id,conversation_id,seq,role,content,status,created_at,updated_at) VALUES ('${id}','c1',1,'user','x','complete',1,1)`,
      );
    await insert('m1');
    await expect(insert('m2')).rejects.toThrow();
  });

  it('rolls back a failing migration atomically and reports a typed error', async () => {
    const db = createTestDatabase();
    const broken: Migration[] = [
      { version: 1, name: 'ok', statements: ['CREATE TABLE a (id TEXT)'] },
      { version: 2, name: 'bad', statements: ['CREATE TABLE b (id TEXT)', 'THIS IS NOT SQL'] },
    ];
    await expect(migrate(db, broken)).rejects.toBeInstanceOf(AppError);
    const v = await db.execute('PRAGMA user_version');
    expect(v.rows[0]?.user_version).toBe(1);
    const b = await db.execute("SELECT name FROM sqlite_master WHERE name='b'");
    expect(b.rows).toHaveLength(0);
  });

  it('refuses to open a database from a newer app version', async () => {
    const db = createTestDatabase();
    await db.execute('PRAGMA user_version = 999');
    await expect(migrate(db)).rejects.toMatchObject({ code: 'DB_MIGRATION_FAILED' });
  });

  it('enforces role and status CHECK constraints', async () => {
    const db = createTestDatabase();
    await migrate(db);
    await db.execute("INSERT INTO conversation VALUES ('c1','t',1,1,NULL,0)");
    await expect(
      db.execute(
        "INSERT INTO message (id,conversation_id,seq,role,content,status,created_at,updated_at) VALUES ('m1','c1',1,'hacker','x','complete',1,1)",
      ),
    ).rejects.toThrow();
  });
});

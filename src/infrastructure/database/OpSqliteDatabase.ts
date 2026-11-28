import { open, type DB } from '@op-engineering/op-sqlite';
import { AppError } from '../../core/errors/AppError';
import type {
  SqlDatabase,
  SqlExecutor,
  SqlResult,
  SqlRow,
  SqlValue,
} from '../../core/database/SqlDatabase';

function normaliseRows(rows: ReadonlyArray<Record<string, unknown>>): SqlRow[] {
  return rows.map(row => {
    const out: Record<string, SqlValue> = {};
    for (const [k, v] of Object.entries(row)) {
      if (v === null || v === undefined) {
        out[k] = null;
      } else if (typeof v === 'string' || typeof v === 'number') {
        out[k] = v;
      } else if (typeof v === 'boolean') {
        out[k] = v ? 1 : 0;
      } else {
        // Blobs are not used by this schema.
        out[k] = null;
      }
    }
    return out;
  });
}

function wrap(executor: { execute: DB['execute'] }): SqlExecutor {
  return {
    async execute(sql: string, params: readonly SqlValue[] = []): Promise<SqlResult> {
      try {
        const result = await executor.execute(sql, [...params]);
        return { rows: normaliseRows(result.rows ?? []), rowsAffected: result.rowsAffected ?? 0 };
      } catch (cause) {
        throw new AppError('DB_QUERY_FAILED', 'Database query failed', { cause });
      }
    },
  };
}

/** op-sqlite adapter. The database file lives in the app-private data directory. */
export function openOpSqliteDatabase(name = 'automate.db'): SqlDatabase {
  let db: DB;
  try {
    db = open({ name });
  } catch (cause) {
    throw new AppError('DB_OPEN_FAILED', 'Could not open the local database', { cause });
  }
  const base = wrap(db);
  return {
    execute: base.execute,
    async transaction<T>(work: (tx: SqlExecutor) => Promise<T>): Promise<T> {
      let value: T | undefined;
      let completed = false;
      await db.transaction(async tx => {
        value = await work(wrap(tx));
        completed = true;
      });
      if (!completed) {
        throw new AppError('DB_QUERY_FAILED', 'Transaction did not complete');
      }
      return value as T;
    },
    async close(): Promise<void> {
      db.close();
    },
  };
}

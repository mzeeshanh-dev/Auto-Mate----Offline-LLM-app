/**
 * Minimal persistence port. Repositories depend on this interface, never on a
 * concrete driver, so they can be tested against a real in-process SQLite
 * (node:sqlite) and run on device with op-sqlite.
 */
export type SqlValue = string | number | null;
export type SqlRow = Readonly<Record<string, SqlValue>>;

export interface SqlResult {
  readonly rows: readonly SqlRow[];
  readonly rowsAffected: number;
}

export interface SqlExecutor {
  execute(sql: string, params?: readonly SqlValue[]): Promise<SqlResult>;
}

export interface SqlDatabase extends SqlExecutor {
  /** Runs `work` atomically. Any thrown error rolls the transaction back. */
  transaction<T>(work: (tx: SqlExecutor) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

/** Typed column readers that fail loudly on schema drift instead of returning garbage. */
export function readString(row: SqlRow, column: string): string {
  const value = row[column];
  if (typeof value !== 'string') {
    throw new Error(`Column ${column} expected TEXT`);
  }
  return value;
}

export function readNullableString(row: SqlRow, column: string): string | null {
  const value = row[column];
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value !== 'string') {
    throw new Error(`Column ${column} expected TEXT or NULL`);
  }
  return value;
}

export function readNumber(row: SqlRow, column: string): number {
  const value = row[column];
  if (typeof value !== 'number') {
    throw new Error(`Column ${column} expected INTEGER/REAL`);
  }
  return value;
}

export function readNullableNumber(row: SqlRow, column: string): number | null {
  const value = row[column];
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value !== 'number') {
    throw new Error(`Column ${column} expected INTEGER/REAL or NULL`);
  }
  return value;
}

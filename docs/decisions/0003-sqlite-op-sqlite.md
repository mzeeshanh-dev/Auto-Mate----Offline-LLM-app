# ADR-0003: SQLite via op-sqlite behind a `SqlDatabase` port

- Status: Accepted

## Decision
Persist everything except model binaries in SQLite using `@op-engineering/op-sqlite@19.0.6` (JSI).

- Repositories depend on a minimal `SqlDatabase` interface (execute + transaction).
- Unit and integration tests run the **same SQL and migrations** against Node's built-in `node:sqlite`.
- Migrations are append-only and tracked with `PRAGMA user_version`. Each runs in a transaction.

## Consequences
- Real constraint checks (foreign keys, CHECK, UNIQUE) are exercised in tests without a device.
- The op-sqlite adapter itself is verified only on device (it has no JS implementation).

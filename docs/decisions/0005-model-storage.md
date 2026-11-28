# ADR-0005: Model storage layout

- Status: Accepted

- `filesDir/models/<modelId>/<version>/` holds the installed files plus `.installed.json`.
- `filesDir/models/.tmp/<modelId>/<version>/<file>.part` holds partial downloads.
- `filesDir/models/.tmp/<modelId>/<version>.staging` is used during install, then renamed atomically.

Everything is app-private and excluded from backup. Orphaned temp and staging directories, and models not in the
catalog, are removed at startup. Nothing large is stored in SQLite.

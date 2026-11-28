# ADR-0010: Background download mechanism

- Status: Accepted (needs on-device verification)

Use WorkManager `CoroutineWorker` with `setForeground` (foregroundServiceType `dataSync`) and unique work
(`ExistingWorkPolicy.KEEP`).

- Constraints: CONNECTED, or UNMETERED when the user enables "Wi-Fi only".
- Retries use exponential backoff from 30 s, up to 6 attempts. Partial files are kept, and each attempt resumes with
  HTTP Range.

Android 14's user-initiated data transfer jobs would be a closer fit on API 34+. They require JobScheduler and the
`RUN_USER_INITIATED_JOBS` permission, and add a second code path. WorkManager works across API 26–36 and keeps one
implementation. If device testing shows OEM throttling on API 34+, revisit this decision.

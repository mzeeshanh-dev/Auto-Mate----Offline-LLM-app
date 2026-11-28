# Android E2E flows (Maestro)

These flows exercise the real app on a real device or emulator. **They have not been executed yet**
(no device was connected during development; see `docs/testing/qa-report.md`).

Run (requires the [Maestro CLI](https://maestro.mobile.dev) and `adb` with a connected device):

```bash
adb install android/app/build/outputs/apk/debug/app-debug.apk
maestro test tests/e2e/01-fresh-install-first-launch.yaml
maestro test tests/e2e/            # all flows (some require preconditions noted in each file)
```

Flows needing manual setup or `adb` commands (low storage, low memory, runtime failure) are described
as manual QA cases in `docs/testing/test-cases.md` (section E2E/Manual).

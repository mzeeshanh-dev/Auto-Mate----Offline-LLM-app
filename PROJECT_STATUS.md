# Project status

_Last updated: 2026-11-27_

## Overall

**Code complete for Stages 1–6. Automated verification is green. Device verification has not started** because no
Android device was connected (`adb devices` returned no devices). Nothing in this file claims device behaviour that
was not observed.

| Check | Result |
|---|---|
| TypeScript strict (app + tests) | ✅ 0 errors |
| TypeScript strict (proxy) | ✅ 0 errors |
| ESLint (max-warnings 0) | ✅ |
| Prettier | ✅ |
| Jest | ✅ 21 suites / 290 tests passed (unit, integration, component, security) |
| Coverage (src) | 85 % lines, 75 % branches |
| Android debug build (`assembleDebug`) | BUILD_STATUS_PLACEHOLDER |
| Android release build | Not attempted (needs an upload keystore; see docs/deployment/release.md) |
| Install on Nubia V80 Pro | ❌ Not done: device not connected |
| E2E (Maestro) | ⏳ Flows written, not executed |
| Real-device benchmarks | ❌ None. `docs/benchmarks/results.md` is intentionally empty |
| Search proxy against the real Brave API | ❌ Not done: no API key provided |

## Stages

| Stage | Scope | Status | Notes |
|---|---|---|---|
| 0 | Feasibility, compatibility matrix, plan | ✅ Done | `docs/stage-0/feasibility-report.md` |
| 1 | Foundation: RN 0.88, TS strict, navigation, theme, DB + migrations, logging, test config, docs | ✅ Code + tests | Build status above |
| 2 | Chat UI, conversations, persistence, markdown, streaming UI, error states | ✅ Code + tests | No mock engine in the app; tests use a test double |
| 3 | Model catalog, compatibility, secure background download, verification, install, delete | ✅ JS code + tests; Kotlin written | Kotlin is validated by the Gradle build; runtime needs a device |
| 4 | Real ExecuTorch inference, streaming, stop, context management, memory, summaries, lifecycle, benchmark | ✅ Code; ⏳ device | Inference cannot be tested without a device |
| 5 | Web research (proxy + app), citations, offline behaviour, injection defences | ✅ Code + tests | Needs a deployed proxy and key for a live test |
| 6 | Tests, security tests, docs, QA report | ✅ Automated parts | Device QA, benchmarks and release signing pending |

## Blockers needing the user

1. **Connect the Nubia V80 Pro** with USB debugging on (Settings → About → tap Build number 7×; Developer options →
   USB debugging), accept the RSA prompt, and confirm with `adb devices`.
2. **Optional for web research:** a Brave Search API key and a host for `proxy/` with HTTPS.
3. **For a distributable release:** an upload keystore (see `docs/deployment/release.md`).

## Next steps once the device is connected

1. `npm run android` → install, first launch, check the Models screen device facts against `adb shell cat /proc/meminfo`.
2. Download Qwen3-0.6B (about 530 MB), verify, load, and chat offline (airplane mode).
3. Run `tests/e2e/` flows and the manual cases DEV-01…DEV-18 (`docs/testing/test-cases.md`).
4. Run the benchmark protocol and record the results.
5. Recalibrate the compatibility tiers and default context from the measurements.

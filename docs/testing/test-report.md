# Test execution report

- **Date:** 2026-11-27
- **Environment:** Windows 11 Pro, Node.js 26.13.0, npm 11.20.0, Jest 29 (`@react-native/jest-preset` 0.88.1),
  TypeScript 6.0, ESLint 8 (`@react-native/eslint-config`), Prettier 2.8.8.
- **Devices:** none connected. **No device, emulator or E2E tests were executed.**

## Commands and results

| Step | Command | Result |
|---|---|---|
| Typecheck (app + tests, strict) | `npx tsc --noEmit` | ✅ 0 errors |
| Typecheck (proxy, strict) | `npx tsc -p proxy/tsconfig.json` | ✅ 0 errors |
| Lint | `npx eslint . --ext .ts,.tsx,.js --max-warnings 0` | ✅ 0 errors, 0 warnings |
| Format | `npx prettier --check "src/**/*.{ts,tsx}" "tests/**/*.{ts,tsx}" "proxy/src/**/*.ts"` | ✅ clean |
| Unit + integration + component + security | `npx jest --coverage` | ✅ **21/21 suites, 290/290 tests passed** |
| Android debug build | `gradlew.bat assembleDebug` | See PROJECT_STATUS.md (in progress at the time of writing) |
| E2E (Maestro) | `maestro test tests/e2e/` | ⏳ not executed (no device) |

Raw machine-readable results: `docs/testing/jest-results.json`.

## Suites

| Suite | Tests | Result |
|---|---|---|
| tests/unit/core/migrations.test.ts | 6 | ✅ |
| tests/unit/core/logger.test.ts | 4 | ✅ |
| tests/unit/core/ids-theme-errors.test.ts | 7 | ✅ |
| tests/unit/settings/settings.test.ts | 5 | ✅ |
| tests/unit/chat/repositories.test.ts | 13 | ✅ |
| tests/unit/chat/chatService.test.ts | 17 | ✅ |
| tests/unit/memory/contextBuilder.test.ts | 10 | ✅ |
| tests/unit/memory/memoryAndMetrics.test.ts | 13 | ✅ |
| tests/unit/models/manifest.test.ts | 24 | ✅ |
| tests/unit/models/compatibility.test.ts | 16 | ✅ |
| tests/unit/models/downloadMachine.test.ts | 7 | ✅ |
| tests/unit/models/modelManager.test.ts | 16 | ✅ |
| tests/unit/search/intent.test.ts | 22 | ✅ |
| tests/unit/search/researchService.test.ts | 14 | ✅ |
| tests/integration/proxy.test.ts | 13 | ✅ |
| tests/security/ssrf.test.ts | 50 | ✅ |
| tests/security/promptInjection.test.ts | 12 | ✅ |
| tests/security/urlParser.test.ts | 15 | ✅ |
| tests/security/sourceHygiene.test.ts | 10 | ✅ |
| tests/component/chatComponents.test.tsx | 11 | ✅ |
| tests/component/screens.test.tsx | 5 | ✅ |
| **Total** | **290** | **✅ all passed** |

## Coverage (`src/`, Jest/Istanbul)

| Metric | % |
|---|---|
| Statements | 84.64 (1450/1713) |
| Branches | 74.95 (913/1218) |
| Functions | 75.43 (350/464) |
| Lines | 85.31 (1377/1614) |

**Not covered by Jest:** the files below need native modules and can only be verified on a device.

- `ExecuTorchEngine.ts` (real inference)
- `OpSqliteDatabase.ts` (JSI SQLite)
- `AutoMateNative.ts` (TurboModule bridge)
- The Kotlin native code: `ModelDownloadWorker`, `SecureHttp`, `PathGuard`, `AutoMateNativeModule`

Some screens (`ChatScreen`, `SettingsScreen`, `ModelsScreen`) are only partly covered.

## What the automated tests do and do not prove

- **Proven in tests:**
  - persistence logic against real SQLite (`node:sqlite`) with the production SQL and migrations;
  - chat orchestration with a deterministic test-double engine;
  - model lifecycle logic with a test-double native layer;
  - proxy and SSRF logic with injected DNS and fake providers;
  - UI behaviour of key components and screens.
- **Not proven:**
  - that ExecuTorch loads and runs Qwen3 on the device;
  - Kotlin compilation (pending the build) and runtime behaviour;
  - WorkManager behaviour under OEM restrictions;
  - real Hugging Face download and hashing;
  - real Brave API responses;
  - performance figures.

## Issues found and fixed during testing

1. **Invisible characters in security code.** The file-editing tool decoded `\uXXXX` escapes into literal zero-width
   and bidi characters inside two sanitiser regexes and one test. Behaviour was equivalent, but the code was
   unreviewable. They were replaced with explicit escapes, and the regression test HYG-09 now fails on any recurrence.
2. **React Native's `URL` polyfill does not validate input.** On-device security decisions (manifest URLs, proxy URL,
   link opening) moved to a strict parser (`src/shared/utils/url.ts`), with 15 tests.
3. The proxy destroyed the socket on oversize bodies, so the client never received the 413. Fixed and tested (PX-10).
4. The intent classifier missed "what changed in … release". The rule was added (INT-20).
5. The assistant message could stay `streaming` if model loading failed. A guarded finalisation was added (CHAT-07).
6. **Possible flaky failure.** One component test failed once on a cold Jest cache. It did not reproduce in 7
   subsequent runs (3 full and 4 component-only). The likely cause is the 5 s default timeout during cold
   transformation; `testTimeout` was raised to 20 s. Monitor in CI.

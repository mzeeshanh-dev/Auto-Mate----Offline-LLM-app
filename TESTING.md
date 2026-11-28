# Testing

| Layer | Location | Tooling | Runs where |
|---|---|---|---|
| Unit | `tests/unit/**` | Jest | Node (CI / dev machine) |
| Integration | `tests/integration/**` | Jest + real local HTTP server | Node |
| Security | `tests/security/**` | Jest | Node |
| Component / screen | `tests/component/**` | React Native Testing Library 14 | Node |
| E2E | `tests/e2e/*.yaml` | Maestro | Real device or emulator |
| Device QA / performance | `docs/testing/test-cases.md` §9, `docs/benchmarks/protocol.md` | Manual + in-app benchmark | Real device only |

## Commands

```bash
npm run verify          # tsc + eslint (0 warnings) + prettier --check + jest
npm test                # jest only
npm run test:coverage   # with coverage (coverage/)
npx tsc -p proxy/tsconfig.json
maestro test tests/e2e/ # needs a device; see tests/e2e/README.md
```

## Test doubles (tests only; never shipped)

| Double | Location | Purpose |
|---|---|---|
| `createTestDatabase()` | `tests/support/NodeSqliteDatabase.ts` | **Real** SQLite (Node's `node:sqlite`) running the production migrations and SQL |
| `FakeEngine` | `tests/support/fakes.ts` | Scripted token streams, failures and cancellation for the `InferenceEngine` port |
| `FakeModelFiles` | `tests/support/FakeModelFiles.ts` | Scripted WorkManager states, markers and device info for the `ModelFilePort` |
| Fake providers / fetchers | inline in proxy tests | No external network in CI |

There is **no mock inference in the app**. The only `InferenceEngine` in `src/` is `ExecuTorchEngine`.

## Rules

- Do not mark a test as passed unless it was executed. Device and E2E statuses live in `docs/testing/test-cases.md`.
- Never disable or skip tests to get a green build.
- Security-relevant code (URL parsing, sanitisers, citations, manifest validation, SSRF) needs a regression test for
  every bug fixed.
- Write escape sequences explicitly in sanitiser code. `sourceHygiene.test.ts` fails on literal invisible characters.

## Reports

- `docs/testing/test-cases.md`: every case and edge case with its status.
- `docs/testing/test-report.md`: latest execution results and coverage.
- `docs/testing/qa-report.md`: release-readiness assessment.

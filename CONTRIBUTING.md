# Contributing

1. Read [ARCHITECTURE.md](ARCHITECTURE.md), [SECURITY.md](SECURITY.md) and the ADRs in `docs/decisions/`.
2. Create a branch. Keep changes focused and reviewable.
3. Keep business logic in services; screens and components only render and dispatch.
4. Depend on ports (`SqlDatabase`, `InferenceEngine`, `ModelFilePort`, `SearchClient`, `NetworkStatusPort`), never on
   concrete adapters. Wire new adapters in `src/app/composition.ts` / `platform.ts`.
5. Use `AppError` codes for failures that cross module boundaries.
6. Strict TypeScript; no `any`. Validate untrusted data (native JSON, proxy responses, stored settings) with zod.
7. Logging: `logger.info('event.name', { scalarMeta })`. Never log message content, prompts, queries or keys.
8. Add or update tests (see TESTING.md) and docs. Add an ADR for architectural changes.
9. Run `npm run verify` and `npx tsc -p proxy/tsconfig.json` before pushing.
10. Update `CHANGELOG.md` and `PROJECT_STATUS.md`.

## Dependency changes

Pin exact versions. Check peer ranges: `react-native-executorch` requires `react-native-worklets <0.14`, which pins
Reanimated to 4.7.x. Record the reasoning in an ADR when a constraint changes.

## Database changes

Add a **new** migration. Never edit a released one. Update `docs/architecture/database.md`.

# Changelog

All notable changes to this project. Format based on Keep a Changelog; versions follow SemVer.

## [1.0.0] — Unreleased (code complete; device verification pending)

### Added
- **Foundation (Stage 1):**
  - React Native 0.88.1 bare app with New Architecture and Hermes. Strict TypeScript, ESLint (0-warning policy),
    Prettier, Jest.
  - Feature-oriented modules and a composition root.
  - Navigation with 5 tabs (Chat, Models, Sources, Activity, Settings) plus History, Memory and Benchmark screens.
  - Forest/emerald/mint design tokens; light and dark themes following the system, with a manual override.
  - Typed `AppError`; a privacy-preserving logger (event + scalar metadata only, content-like keys redacted).
  - SQLite (op-sqlite) behind a `SqlDatabase` port, with transactional, append-only migrations.
- **Chat and persistence (Stage 2):**
  - Multiple conversations: create, rename, delete, search (title and content, LIKE-escaped), restore.
  - Per-conversation sequence numbers with a UNIQUE constraint. Throttled streaming persistence.
    `streaming` → `interrupted` recovery on startup.
  - Markdown rendering with HTML and images disabled, linkify off and confirmed link opening; code blocks.
  - Copy, regenerate, stop, timestamps, model indicator, online/offline badge, activity phases, error banner,
    empty states.
- **Model management (Stage 3):**
  - Bundled zod-validated manifest pinning Qwen3-0.6B 8da4w (HF revision v0.11.0) with exact sizes and SHA-256.
  - Compatibility assessment (physical RAM, ABI, API, storage) and device tiers.
  - Download state machine (IDLE … LOADED, ERROR, CANCELLED) with persisted state and recovery after process death.
  - Kotlin TurboModule + WorkManager worker:
    - HTTPS only, with an allowlist checked on every redirect hop;
    - Range resume;
    - SHA-256 computed while streaming, plus size enforcement;
    - atomic staged install;
    - path-traversal guards;
    - a dataSync foreground service.
  - Pause, resume, cancel, retry, delete, reinstall, full integrity re-check. Orphan cleanup.
  - Notification permission requested only when a download starts.
- **Local inference (Stage 4):**
  - `ExecuTorchEngine` (react-native-executorch 0.11.1, XNNPACK). Runs on the worklet thread with token streaming,
    stop, and KV-cache prefix reuse.
  - Duplicate-load protection, memory-pressure unload, idle background unload, pre-load memory check.
  - Context builder with a token budget and whole-message selection. Background summaries of dropped history.
    Explicit user memory (add, inspect, delete, relevance-filtered injection).
  - Qwen3 thinking mode (optional; reasoning never shown or stored).
  - Inference metrics, and a benchmark screen (cold load, TTFT, tok/s, peak PSS, battery, thermal).
- **Web research (Stage 5):**
  - Intent classifier. Consent-gated `ResearchService`. zod-validated proxy client.
  - Sanitised, delimited evidence block. Citation validation (invalid markers and invented URLs removed). Abstention
    when nothing reliable is found. Honest notices for offline, disabled or failed research.
  - Sources tab with saved sources and retrieval timestamps.
  - `proxy/`: zero-dependency Node service with a Brave provider, an SSRF-safe fetcher (connect-time DNS validation),
    an HTML-to-text extractor that removes hidden and injected content, rate limits and a daily cap. No LLM.
- **Quality (Stage 6):**
  - 290 automated tests (unit, integration, component, security) with 85 % line coverage.
  - Maestro E2E flows (not yet executed).
  - Documentation set, ADRs 0001–0010, test-case catalogue, test report, QA report, benchmark protocol.

### Security
- Source-hygiene tests fail on API-key patterns and on literal invisible/bidi characters.
- Strict URL parser used instead of React Native's non-validating `URL` polyfill.

### Fixed (during development)
- `android/local.properties` used backslashes, which the properties format dropped (`C:AndroidSdk`). Now uses
  forward slashes.
- The proxy now returns 413 for oversize bodies instead of resetting the socket.
- The assistant message is always finalised when model loading fails.
- Release JS bundling failed on zod v4's `export * as core` syntax ("Export namespace should be first transformed").
  Added `@babel/plugin-transform-export-namespace-from` (pinned 7.29.15) to `babel.config.js`.

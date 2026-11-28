# Auto Mate — Stage 0 Technical Feasibility Report

Date: 2026-11-27 · Status: **Draft, awaiting review before Stage 1**

Evidence labels used throughout:

- **[V]** Verified in this session: npm registry metadata, the published `react-native-executorch@0.11.1` tarball source, the Hugging Face API, or the local machine.
- **[D]** Taken from official docs pages and read only through summaries. Re-read before relying on it.
- **[A]** Assumption or engineering judgement. Not verified.
- **[TBD]** Must be measured on a device.

---

## 1. Technical feasibility report

### 1.1 Repository and environment (inspected)

| Item | Finding |
|---|---|
| Repository | Empty directory, not a git repo. Greenfield. [V] |
| Node / npm | v26.13.0 / 11.20.0. RN 0.88.1 needs Node `^22.13 \|\| ^24.3 \|\| >=26`, so this is OK. [V] |
| Yarn | Not installed. Use npm. [V] |
| JDK | Oracle JDK 21.0.2. `JAVA_HOME` is **not set**. [V] |
| Android SDK | `C:\Android\Sdk`: platforms 34/35/36, build-tools 35/36, NDK 28.2.13676358, CMake 3.22.1. [V] |
| adb | Installed. **No device connected.** [V] |
| Disk | 144 GB free. [V] |
| `tar` on PATH | Required by the RNE install script. Present through Git Bash; check it under PowerShell too. [A] |

### 1.2 Core feasibility verdict

**Feasible, with caveats.** The headline flow is supported by the current library and artifacts:

> download a model on demand → store it privately → run Qwen3-0.6B with ExecuTorch/XNNPACK on the CPU → stream tokens offline

Caveats:

1. **Device performance is unknown.** The T7280 is an entry-level SoC (see §5). We have no measured tokens/sec, memory or thermal data. These must come from the Nubia device.
2. **The library's built-in downloader does not meet our security requirements.** It has no SHA-256 verification and sends telemetry by default (§4.3). We use our own download manager and pass absolute local paths to the runtime. The library supports this.
3. **Android minimum is ambiguous.** The library's Gradle default is `minSdk 26` [V], but the docs state "Android 13+" [D]. We should treat API 33 as the *supported* baseline and API 26–32 as *best effort* until we test it.
4. **Context window management is ours to build.** The chat session API does not document automatic truncation or summarisation. [V, nothing found in the types]

### 1.3 Corrections to the brief's assumptions

| Brief assumption | Reality |
|---|---|
| `useLLM`, `contextStrategy`, `contextWindowLength`, `outputTokenBatchSize` | In 0.11.x the primary API is `useLLMChatSession` / `createLLMChatSession` / `createLLMRunner`. `useLLM` still exists but the current docs don't feature it. Context-strategy options were not found. [V] |
| Model constant `QWEN3_0_6B_QUANTIZED` | That name is legacy only. The current constant is `models.llm.QWEN3_0_6B.XNNPACK_8DA4W`. [V] |
| BF16 Qwen3-0.6B artifact | Only in the legacy v0.9.0 URLs. The current repo (v0.11.0 / main) has only `8da4w` XNNPACK and MLX int8 (Apple). [V] |
| Vulkan for Qwen3-0.6B | The library ships a Vulkan backend, and Vulkan LLM variants exist for some models. **No Vulkan variant exists for Qwen3.** Vulkan stays out of scope for Qwen3. A Mali-G57 MP1 is unlikely to beat the CPU anyway. [V, A] |
| Repetition penalty | Supported. `SamplingConfig` has temperature, topK, topP, minP and a repetition penalty (default 1.0). [V] |
| Tool calling | Supported via `toolOpts` with your own parser. Not needed in this release: we don't let the model call tools (§7). [D] |
| Thinking mode | `generationConfig.enableThinking` passes `enable_thinking` to the Jinja chat template. Qwen3 supports this. [V] |
| Inference off the JS thread | Yes. It runs on worklet runtime threads (`react-native-worklets`). [V, D] |

---

## 2. Verified dependency compatibility matrix

Versions are from the npm registry as of 2026-11-27. [V]

| Package | Latest | **Chosen** | Constraint and reason |
|---|---|---|---|
| react-native | 0.88.1 | **0.88.x** | RNE needs `>=0.83`. worklets 0.13 needs `0.86–0.88`. |
| react-native-executorch | 0.11.1 | **0.11.1** (exact pin) | 1.0.0 nightlies exist. Avoid them: model artifacts are runtime-version-specific. |
| react-native-worklets | 0.14.0 | **0.13.x** | RNE peer is `>=0.10.0 <0.14.0`, so the **latest is not allowed**. |
| react-native-reanimated | 4.8.0 | **4.7.x** | 4.8 needs worklets 0.14.x and conflicts with RNE. 4.7 uses worklets 0.13.x and RN 0.86–0.88. |
| react-native-blob-util | 1.2.0 | 1.2.x | Required peer of RNE (`>=0.24.11`). |
| @kesha-antonov/react-native-background-downloader | 5.1.0 | Spike first | Optional RNE peer (`>=4.4.0`). Candidate background-transfer engine (§4). |
| @dr.pogodin/react-native-fs | 2.41.0 | 2.41.x | Native `hash(path, 'sha256')` exists in its source [V]. We need native hashing because hashing 518 MB in JS is impractical. |
| @op-engineering/op-sqlite | 19.0.6 | **Recommended** | JSI SQLite. Peers are `*`. Alternative: expo-sqlite (only if we adopt Expo). |
| @react-navigation/native | 7.5.2 | 7.x | Check that its native deps resolve on RN 0.88 during Stage 1. |
| zod | 4.6.7 | 4.x | Already a transitive dependency of RNE (`^4.3.6`). |
| react-native-device-info | — | transitive | Pulled in by RNE. Use it for RAM and API-level detection. |
| ~~react-native-executorch-bare-resource-fetcher~~ | 0.11.0 | **Not used** | Peer `background-downloader ^4` conflicts with 5.x. We don't need it because we download ourselves. |

Native ABIs shipped by RNE: **arm64-v8a and x86_64 only** [V]. 32-bit-only ARM devices are **unsupported**.

Toolchain: JDK 21 (installed), NDK 28.2 (installed), Android SDK 36. Stage 1 confirms the exact AGP/NDK versions from the RN 0.88 template. [A]

**Bare React Native CLI or Expo?** Both are supported (Expo SDK 55+ with dev builds) [D]. I recommend **bare RN CLI**:

- We need a custom Kotlin download module.
- Fewer layers between our code and Android.
- `op-sqlite` works directly.

This decision needs your confirmation (§11).

---

## 3. Proposed architecture

```
┌──────────────────────────── UI (screens/components, no business logic) ───────────────────────┐
│ Chat · Models · Sources · Activity · Settings                                                │
└───────────────▲──────────────────────────────▲────────────────────────────▲───────────────────┘
                │ hooks / view-model stores    │                            │
┌───────────────┴──────────┐  ┌────────────────┴───────────┐  ┌─────────────┴──────────────┐
│ chat: ConversationService │  │ models: ModelManager        │  │ search: ResearchOrchestrator│
│  ContextBuilder (budget,  │  │  Catalog(manifest+zod)      │  │  SearchIntentClassifier     │
│  summaries, memory)       │  │  CompatibilityService       │  │  SearchClient (→ proxy)     │
│  GenerationController     │  │  DownloadManager (FSM)      │  │  CitationManager            │
└───────┬──────────────────┘  │  InferenceRuntime (single)  │  └──────────┬─────────────────┘
        │ repositories         └──────┬───────────┬─────────┘             │ HTTPS
┌───────┴────────────── infrastructure ┴───────────┴───────────────────────┴───────────────┐
│ SQLite (op-sqlite, migrations) · FileStore (app-private) · ExecuTorchAdapter ·           │
│ NativeDownloader (Kotlin) · NetworkStatus · Logger (redacting)                            │
└───────────────────────────────────────────────────────────────────────────────────────────┘
                                                                     ┌──────────────────────┐
                                                                     │ Search proxy (server) │
                                                                     │ search API key, fetch,│
                                                                     │ SSRF guard, extract,  │
                                                                     │ rate limit. NO LLM.   │
                                                                     └──────────────────────┘
```

Key rules:

- **One `InferenceRuntime` singleton.** It sits outside React and wraps `createLLMChatSession` (or `createLLMRunner` if we need full control of the prompt). It exposes `load / unload / generate(stream) / stop / state$`. A mutex prevents duplicate loads. Its lifecycle comes from an `AppState` listener, never from component renders.
- **We own the prompt.** `ContextBuilder` assembles the system prompt, an optional summary, selected memory, retrieved evidence and recent turns within a token budget. It uses `useTokenizer`/the tokenizer to count tokens. We pass a fresh message list per turn (`resetOnTurn` or the raw runner) rather than trusting library-side history. Stage 4 decides between session KV-cache reuse and the raw runner, after measuring prefill cost.
- **A `MockInferenceAdapter` exists only in Stage 2.** It sits behind the same interface, carries a visible "MOCK" badge, and is excluded from release builds.
- **Search uses a provider-agnostic proxy.** The app talks only to our proxy. Inside the proxy, `WebSearchProvider` implementations (start with Brave Search API) sit behind one interface, together with `WebPageFetcher → ContentExtractor → SourceNormalizer`. `CitationManager` lives in the app.
- Use **DI through a composition root** (plain constructor injection; no DI framework).

---

## 4. Model artifact and download strategy

### 4.1 Pinned artifact (verified via the HF API, revision `v0.11.0`)

Repo `software-mansion/react-native-executorch-qwen-3` now redirects to **`software-mansion/Qwen3-ExecuTorch`** [V]. The manifest must use the canonical name, or follow redirects only to the `huggingface.co` host.

| File | Size (bytes) | SHA-256 |
|---|---|---|
| `0_6b/xnnpack/qwen_3_0_6b_xnnpack_8da4w.pte` | 518,271,616 | `b2d89784a861ecf3e42a682bdfaa7b6d336fb73898907a4fc99cf2cb341d8118` |
| `tokenizer.json` | 11,422,654 | `aeb13307a71acd8fe81861d94ad54ab689df773318809eed3cbe794b4492dae4` |
| `tokenizer_config.json` | 8,426 | Not an LFS file. HF gives only a git SHA-1 (`1c303c2d…`). We compute the SHA-256 when we build the manifest from the pinned revision and record how we did it. |

- License: Apache-2.0. Quantisation: 8da4w (8-bit dynamic activations, 4-bit weights). Context length on the card: 8,192. The card says the artifact targets the ExecuTorch v1.4.1 runtime, with no forward-compatibility guarantee. [D, from the card via summary]
- Qwen3-1.7B and 4B (XNNPACK 8da4w) exist for higher device tiers. Their hashes will be added to the manifest once the 0.6B path works.

### 4.2 Trusted manifest

The manifest is bundled in the APK (JSON, validated with zod) and lists for each model: id, version, runtime version, files[] {url, revision, size, sha256}, RAM tiers and context length. It is **not** fetched remotely in v1, which avoids building signing infrastructure. Updating a model means shipping a new app build. A signed remote manifest can come later.

### 4.3 Why not the library's built-in `download()`

From the 0.11.1 source [V]:

- It has **no checksum verification**.
- It sends **telemetry on by default**: anonymous download events to `ai.swmansion.com`, plus a HEAD request to bump the HF download counter for Software Mansion repos. The second one "always fires", even when telemetry is disabled.
- The cache location is library-controlled.

The brief requires "no hidden telemetry", so we:

1. Download with our own manager into `filesDir/models/<modelId>/<version>/`.
2. Pass **absolute local paths** to `createLLMChatSession`. Local paths bypass the fetcher [D].
3. Also call `setTelemetryEnabled(false)` at startup as a defence in depth.

### 4.4 Download mechanics

- **States:** the full lifecycle from the brief. State is stored in SQLite (`model_download`) and every transition goes through one pure reducer, which has unit tests.
- **Transfer flow:** HTTPS only → a `.part` file in an app-private temp dir → HTTP Range for resume → size check → native SHA-256 → atomic rename into the install dir → mark READY. A file is only READY after the hash matches. Startup reconciliation deletes orphaned `.part` files and directories that aren't in the database.
- **Background execution (needs a spike in Stage 3)** [A]: a 530 MB user-initiated download on Android 14+ fits the platform's *user-initiated data transfer job* pattern. On API 26–33 the alternative is a WorkManager long-running worker with a `dataSync` foreground service. Before writing Kotlin, we test whether `@kesha-antonov/react-native-background-downloader` 5.x already meets the requirements: survives Activity death, resumes, supports Range, and doesn't need extra permissions. **Not verified**: re-read the Android "background work / data transfer" docs during the spike.
- **Pre-checks:** free space must be at least artifact size × 1.2 plus a reserve. On low battery, warn and allow the user to continue. Offer an unmetered-only option. Duplicate downloads are blocked by a unique `(model_id, version)` row lock.

---

## 5. Device compatibility strategy

### 5.1 Nubia V80 Pro (development device)

| Spec | Value | Source |
|---|---|---|
| SoC | Unisoc T7280 (T620), 12 nm | Unisoc product page / Notebookcheck [D] |
| CPU | 2× Cortex-**A75** @ 2.2 GHz + 6× A55 @ 1.8 GHz. The brief doesn't say A76, and these are not A76. | [D] |
| GPU | Mali-G57 MP1 @ 850 MHz | [D] |
| Physical RAM / Android version | **Unknown.** No device connected. | [TBD] `adb shell cat /proc/meminfo`, `getprop ro.build.version.sdk` |

Expectation [A]: A75-class cores with 8da4w XNNPACK should run a 0.6B model at an interactive but modest speed. Plan the UX for "several tokens/sec" until we have measurements. Runtime RAM for the model is roughly the file size (518 MB) plus the KV cache plus activations. The default context budget should start at 2,048–4,096 tokens, not the card's 8,192, and be tuned after profiling.

### 5.2 Tiers (initial thresholds, recalibrated with real data)

Tiers use `ActivityManager.MemoryInfo.totalMem` (physical RAM; virtual or "extended" RAM is never counted), ABI and API level.

| Tier | Rule (initial) | Offered |
|---|---|---|
| Unsupported | No arm64-v8a, **or** API < 26, **or** total RAM < 3 GB | No download. Explain why. |
| Low | 3–4 GB, or API 26–32 | Qwen3-0.6B with a reduced context. "Best effort" label. |
| Mid | 6–8 GB, API 33+ | 0.6B by default. 1.7B available with a warning. |
| High | ≥ 12 GB | 0.6B / 1.7B. 4B with a warning. |

Before loading, check `availMem` and `lowMemory`. If a load fails or the system signals memory pressure (`onTrimMemory`), unload and show a clear message. The app must never crash.

**Test matrix.** Physical devices: Nubia (low/mid), plus at least one low-RAM device on API 26–29 and one modern mid and one high-end device (borrowed or from a device farm). Emulators (x86_64) are for UI and E2E only, never for performance or compatibility claims.

---

## 6. Database schema (SQLite, versioned migrations)

```sql
conversation(id TEXT PK /*ULID*/, title TEXT, created_at INT, updated_at INT,
             model_id TEXT, archived INT DEFAULT 0)
message(id TEXT PK, conversation_id TEXT FK→conversation ON DELETE CASCADE,
        seq INT NOT NULL, role TEXT CHECK(role IN('system','user','assistant')),
        content TEXT, status TEXT CHECK(status IN('complete','streaming','interrupted','error')),
        model_id TEXT, grounding TEXT CHECK(grounding IN('local','web','memory')),
        token_count INT, created_at INT,
        UNIQUE(conversation_id, seq))
conversation_summary(id PK, conversation_id FK CASCADE, covers_until_seq INT, content TEXT, created_at INT)
user_memory(id PK, content TEXT, source_conversation_id TEXT NULL FK SET NULL,
            created_at INT, last_used_at INT)          -- only explicit, user-approved entries
model_metadata(model_id TEXT, version TEXT, manifest_json TEXT, install_path TEXT,
               state TEXT, installed_at INT, PRIMARY KEY(model_id, version))
model_download(id PK, model_id, version, state TEXT, bytes_done INT, bytes_total INT,
               temp_path TEXT, error_code TEXT, updated_at INT, UNIQUE(model_id, version))
search_session(id PK, message_id FK→message CASCADE, query TEXT, provider TEXT,
               status TEXT, created_at INT)
search_source(id PK, search_session_id FK CASCADE, url TEXT, title TEXT, domain TEXT,
              published_at INT NULL, retrieved_at INT NOT NULL, excerpt TEXT,
              is_primary INT, fetched INT /*1 = content actually retrieved*/)
citation(id PK, message_id FK CASCADE, source_id FK→search_source CASCADE, marker INT, span_text TEXT)
saved_source(id PK, source_id FK CASCADE, created_at INT)
app_settings(key TEXT PK, value_json TEXT)
-- Indexes: message(conversation_id, seq); conversation(updated_at DESC);
-- FTS5 over conversation.title + message.content for history search (confirm op-sqlite FTS5 support).
```

- Turn on `PRAGMA foreign_keys=ON` and WAL mode.
- Write each message in a transaction. While streaming, flush the assistant row on a throttle.
- At startup, rows still in `status='streaming'` become `interrupted`.
- Model binaries are never stored in SQLite.

---

## 7. Security threat model (summary)

| Asset / boundary | Threat | Control |
|---|---|---|
| Model artifacts | Tampered or substituted file, MITM, partial file | HTTPS, pinned revision, SHA-256 + size from the bundled manifest, atomic install, no READY before verification |
| File system | Path traversal from manifest or file names | Paths built only from validated ids (`[a-z0-9_-]`), canonicalised and checked against the install root. Manifest validated with zod. |
| Search API key | Extraction from the APK | The key lives only on the proxy. The APK holds only the proxy URL. Add a CI grep for key patterns. |
| Proxy | SSRF, abuse, cost | Resolve DNS, block private/loopback/link-local/metadata IPs on every redirect hop, HTTPS only, max 3 redirects, size and time limits, content-type allowlist, per-IP rate limit. *Open issue:* with no accounts, the proxy is anonymously reachable. Mitigate with rate limits and an optional Play Integrity check later. |
| Retrieved web content | Indirect prompt injection | Content is sanitised to plain text and wrapped in delimited "untrusted evidence" blocks. The system prompt says evidence can't change instructions. **The model has no tools**, so injection can't trigger actions. Each search uses a fresh context, so evidence can't pull other conversations' history. |
| Citations | Fabricated sources | The model may only cite markers `[n]` that map to `search_source` rows with `fetched=1`. Unknown markers are stripped and flagged. URLs always come from our DB, never from model text. |
| Conversations | Cross-conversation leakage | Context is built from one `conversation_id`. Memory is injected only from explicit `user_memory`, filtered by relevance. There are tests for this. |
| Privacy | Telemetry, logs | RNE telemetry is off and the library fetcher isn't used. No message content in logs. No analytics SDKs. Network permission only. The search consent switch is off until the user enables it. |

A small model **will** sometimes ignore grounding instructions. Mitigations are post-generation checks (citation validation, a "no evidence → abstain" template) and honest UI labels: *Local model answer (unverified)* vs *Web-grounded*. We do not claim zero hallucination.

---

## 8. Implementation milestones

| Stage | Exit criteria (summary) |
|---|---|
| 1 Foundation | RN 0.88 app builds and installs on the Nubia. Strict TS, lint, Jest. Theme light/dark/system. Navigation with 5 tabs. op-sqlite + migration v1. Logger. Docs set (AGENTS, README, ARCHITECTURE, SECURITY, TESTING, CHANGELOG, CONTRIBUTING) + ADRs 001–008. |
| 2 Chat + persistence | Multiple conversations: CRUD, search, ordering, restoration after a process kill. Markdown/code rendering. Stream-ready UI driven by the clearly labelled mock adapter. |
| 3 Model management | Manifest, compatibility screen, background download with resume, SHA-256 verification, install/delete/reinstall, recovery after kill. A **spike report** on the background-transfer mechanism comes first. |
| 4 Real inference | Qwen3-0.6B loads and streams **on the Nubia**, with stop, context budgeting/summaries, lifecycle on background/foreground, an offline run in airplane mode, and a benchmark screen with measured numbers. The mock is removed from production paths. |
| 5 Web research | Proxy deployed with one provider. Intent classifier (rules + optional model check). Retrieval, extraction, grounded prompt, validated citations, offline behaviour, injection test suite. |
| 6 Release readiness | Full test suites, device matrix, profiling, signed release build, documented limitations. |

---

## 9. Testing strategy

- **Unit (Jest):** download reducer, manifest validation, path sanitiser, token budgeter/ContextBuilder, citation validator and deduplication, search-intent rules, repositories (against an in-memory SQLite adapter).
- **Component:** React Native Testing Library for the chat list, composer states, model cards and citation chips.
- **Integration:** real SQLite migrations on device or emulator; ModelManager with a local HTTPS test server (resume, hash mismatch, truncation); the proxy with recorded provider fixtures.
- **Security:** malicious manifests (traversal, bad hashes, non-HTTPS), an injection corpus (hidden text, "ignore previous instructions", exfiltration requests), fake-citation outputs, SSRF URL corpus against the proxy, APK secret scan.
- **E2E:** Maestro (verify the current version and Windows support in Stage 1). Covers fresh install, empty state, download/interrupt/resume, offline chat, restart, background/foreground, search offline and online.
- **Device benchmarks:** a scripted protocol (fixed prompts, cold and warm load, 3 runs, report median and spread, record battery % and temperature). Results only come from real runs.
- A test is only reported as passed after it has actually been executed.

---

## 10. Initial risk register

| # | Risk | L | I | Mitigation |
|---|---|---|---|---|
| R1 | Generation on the T7280 is too slow or hot for a good UX | M | H | Measure early in Stage 4. Lower the context. Batch tokens into the UI. Clear expectations in the UI. |
| R2 | Device RAM is too low for model + KV cache, causing OOM kills | M | H | Pre-load memory checks, conservative context, unload on trim, tiering |
| R3 | RNE 1.0 releases soon with breaking API/artifact changes | H | M | Pin exact 0.11.1 and the artifact revision. Isolate behind `ExecuTorchAdapter`. |
| R4 | Docs say "Android 13+" but Gradle says minSdk 26 | M | M | API 33 is the supported baseline. Test API 26–32 on a real device before claiming support. |
| R5 | Background download killed by OEM battery managers (Unisoc/ZTE ROMs are aggressive) | H | M | Range-resume, foreground notification, resume on next launch, guidance screen |
| R6 | A 0.6B model ignores grounding and citation rules | H | H | Post-validation, abstention templates, honest labels, citations only from DB-backed sources |
| R7 | Anonymous proxy abused, causing search API costs | M | M | Rate limits, quotas, a kill switch. Consider device attestation later. |
| R8 | Peer-dependency drift (worklets 0.14 vs RNE `<0.14`) | H | M | Exact pins + lockfile. Upgrade Reanimated only when RNE allows. |
| R9 | HF repo renames or moves (already happened once) | M | M | Pinned revision, hash check, canonical URL, a clear error state |
| R10 | Library HF-counter HEAD request fires even with telemetry off | L | L | Avoid the library fetcher entirely (local paths). Verify with a network capture in Stage 4. |
| R11 | Windows host friction (native builds, `tar`, path lengths with spaces) | M | L | Short project path, or set Gradle long-path config. Verify in Stage 1. |

---

## 11. Decisions needed before Stage 1

1. **Bare RN CLI vs Expo (dev builds).** Recommended: bare RN CLI.
2. **Search provider and proxy hosting.** Recommended: Brave Search API behind a small Cloudflare Workers (or similar) proxy. Needs your API key and account. Not required until Stage 5.
3. **Nubia V80 Pro access.** Connect it with USB debugging so we can record physical RAM and Android version and run all on-device verification.
4. **Supported Android baseline.** Accept API 33 as guaranteed and 26–32 as best effort.
5. **Project location.** The current path contains spaces. Native Android builds on Windows are more reliable from a short path without spaces, e.g. `C:\dev\automate`.

## Sources

- npm registry: `react-native-executorch@0.11.1` (tarball source inspected: `src/models.ts`, `src/fetcher/telemetry.ts`, `android/build.gradle.kts`, `lib/typescript/**`), react-native, react-native-worklets, react-native-reanimated, op-sqlite, @dr.pogodin/react-native-fs.
- Hugging Face API: `https://huggingface.co/api/models/software-mansion/Qwen3-ExecuTorch/tree/v0.11.0`
- RNE docs: https://docs.swmansion.com/react-native-executorch/docs/fundamentals/getting-started, …/fundamentals/downloading-models, …/extensions/llm-chat-and-generation
- Unisoc T7280: https://www.unisoc.com/en/product/SmartPhone/T7280 · https://www.notebookcheck.net/UNISOC-T7280-T620-Processor-Benchmarks-and-Specs.930518.0.html

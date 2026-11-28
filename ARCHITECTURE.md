# Architecture

## Principles

- **Local inference by default.** The LLM runs only on the phone. There is no cloud LLM and no fallback to one.
- **Retrieval is not inference.** The search proxy only retrieves and cleans web pages. It never generates text.
- **Business logic lives outside the UI.** Screens read service-owned stores (`useSyncExternalStore`) and call service methods.
- **Ports and adapters.** Services depend on interfaces (SQL database, inference engine, native file/download layer,
  search client, network status). Concrete adapters are wired in one place: `src/app/composition.ts` (production)
  and `src/app/platform.ts` (device adapters).
- **Typed errors** (`AppError` with stable codes) and **explicit state machines** (model download lifecycle).

## Module map

```
src/
  app/            App bootstrap, composition root, navigation (5 tabs + stack), theme
  core/           AppError, privacy-preserving logger, IDs, Store, SqlDatabase port + migrations
  infrastructure/
    database/     op-sqlite adapter
    executorch/   ExecuTorchEngine (InferenceEngine implementation)
    native/       TurboModule spec + zod-validated JS wrapper (downloads, device info, hashing)
    networking/   NetworkMonitor (NetInfo)
  modules/
    chat/         ChatService (turn orchestration), repositories, prompts, components, screens
    models/       Manifest, compatibility, download state machine, ModelManager, runtime lifecycle, screens
    memory/       ContextBuilder + token budget, MemoryService, SummaryService, Memory screen
    search/       Intent classifier, ResearchService, SearchClient, evidence/citations, SourceRepository, screens
    activity/     MetricsRepository, BenchmarkService, Activity + Benchmark screens
    settings/     Zod-validated settings, repository, service, screen
  shared/         UI primitives, inputs, strict URL parser, formatters
android/app/src/main/java/com/automate/app/nativemodules/
                  AutoMateNativeModule (TurboModule), ModelDownloadWorker (WorkManager),
                  SecureHttp (HTTPS + redirect allowlist), PathGuard (path traversal defence)
proxy/            Search proxy: provider abstraction (Brave), SSRF-safe fetcher, extractor, rate limits
```

## Chat turn (ChatService.send)

```
user text ──► validate (length, busy, model installed)
          ──► persist user message (transaction, per-conversation seq)
          ──► ResearchPort.decide(text)            local | web(query) | unavailable(notice)
          ──► append assistant placeholder (status=streaming)
          ──► [web] ResearchPort.research → proxy → sources saved (markers 1..n) → evidence block
                    nothing usable → abstain ("couldn't verify"), no generation
          ──► MemoryPort.relevantMemories (only user-approved, lexically relevant)
          ──► preempt background generation (summary/benchmark), preload memory check, engine.load (lazy)
          ──► ContextBuilder: system + [summary] + recent whole turns + user(+evidence) within budget
          ──► engine.generate (worklet thread) → tokens → throttled UI store + throttled DB flush
          ──► strip <think> blocks, validate citations, remove invented URLs, set notices
          ──► finalize message (complete | interrupted | error), record metrics
          ──► background: summarise dropped history (SummaryService)
```

Every failure path finalises the assistant message. A message is never left in `streaming`.
On startup, `recoverInterrupted()` converts any `streaming` rows left by process death to `interrupted`.

## Inference runtime

- `ExecuTorchEngine` wraps `llm.createLLMRunner` and `llm.createChatPreprocessor` from react-native-executorch 0.11.1.
- Model loading, prefill and decode run on the library's worklet runtime thread (`wrapAsync`), never on the JS thread.
  Tokens are forwarded with `scheduleOnRN`.
- A single engine instance is created in the composition root, not in React renders. A shared in-flight promise
  prevents duplicate concurrent loads.
- **KV-cache prefix reuse:** if the new message list extends the previous one exactly, only the suffix is prefilled
  (`runner.reset(pos)`). After generation the cache is rewound to the end of the prompt, so the next turn appends the
  template-rendered assistant message. Any mismatch falls back to a full prefill.
- **Lifecycle:**
  - Unload under memory pressure (`onTrimMemory ≥ RUNNING_LOW`, via a native event).
  - Unload after 3 minutes in the background if idle.
  - Reload lazily on the next message.
  - Check available RAM before loading.

## Model download (native)

`ModelManager` (JS) owns the state machine and persistence. `ModelDownloadWorker` (Kotlin, WorkManager) does the transfer:

1. The request is validated natively: safe IDs and file names, allowlisted HTTPS hosts, 64-hex SHA-256, bounded sizes.
2. Files stream to `filesDir/models/.tmp/<id>/<version>/<file>.part`. The worker resumes with HTTP `Range` and
   restarts the file from zero if the server ignores the range.
3. SHA-256 is computed while streaming (and over the resumed prefix). Reaching the expected size is enforced.
4. Every file must match its size and hash. Then files move into a staging directory, a marker
   (`.installed.json`) is written, and the staging directory is renamed atomically to `filesDir/models/<id>/<version>`.
5. JS re-checks the marker against the bundled manifest and the actual file sizes before marking the model READY.

The job runs as a `dataSync` foreground service when Android allows it. It keeps running after the Activity dies.
If the OS stops it, it retries with backoff and resumes from the partial file.

## Persistence

SQLite (op-sqlite) with versioned migrations. Schema: [docs/architecture/database.md](docs/architecture/database.md).
Model binaries live in app-private files, never in SQLite.

## Web research

The details are in [docs/architecture/web-research.md](docs/architecture/web-research.md). In summary:

- An intent classifier decides whether research is needed.
- The proxy searches, fetches and extracts pages.
- The app re-validates the response, persists the sources, and builds a sanitised evidence block.
- The model answers with `[n]` citations, which are validated afterwards.

## Context management

Described in [docs/architecture/context-management.md](docs/architecture/context-management.md).

## Device compatibility

Described in [docs/architecture/device-compatibility.md](docs/architecture/device-compatibility.md).

## Voice (phase 2, ADR 0011)

```
VoiceScreen ─ VoiceService ─┬─ AudioCapturePort  (Kotlin VoiceCapture: AudioRecord VOICE_RECOGNITION + NS/AGC/AEC)
                            ├─ HighPassFilter → Endpointer (adaptive noise floor) → FSMN VAD trim → normalise
                            ├─ SpeechToTextPort  (WhisperEngine: RNE createWhisperSpeechToText, local verified files)
                            ├─ transcriptFilter → romanUrdu (Devanagari/Urdu → Roman Urdu)
                            ├─ ChatService.send(text, { voice: true })   (same conversation, voice prompt addendum)
                            └─ SentenceChunker → TtsPort (Kotlin SpeechSynth: Android TextToSpeech, offline voices first)
```

- `VoiceService` is a small state machine (idle → preparing → listening → transcribing → thinking → speaking). Turn
  counters make every async step cancellable; a tap during speech interrupts it and starts listening.
- The model manager owns voice models like chat models (`kind: 'stt'`) and unloads the speech runtime before
  deleting their files.
- `resourceModel.ts` decides which models are offered (see device-compatibility.md).

## Extensibility (deliberately out of scope for v1)

These are not implemented. The ports make them additive later:

- Tools and agents (`ResearchPort`-style ports; the model currently has **no tools**, by design).
- Additional search providers (`WebSearchProvider` in the proxy).
- Additional models (manifest entries).

# Changelog

All notable changes to this project. Format based on Keep a Changelog; versions follow SemVer.

## [1.5.0] — Unreleased (phase 6: accounts, admin panel, Groq cloud, Tavily, more tools)

### Added
- **Accounts (testing stage, on this phone):** sign up / sign in, 30-day sessions, PBKDF2-SHA256 (210,000
  iterations, random salt) done natively, lockout for a minute after 5 wrong passwords. The seeded admin is stored
  as salt + hash only.
- **Admin panel:** add and validate Groq keys (encrypted in the Android Keystore), enable/disable, unfreeze, edit
  per-key RPM/RPD/TPM/TPD limits and see usage bars; choose chat and speech models; add the Tavily key; manage users
  (disable, role, delete); change the admin password.
- **Groq cloud:** round robin over the admin's keys with a 97% cutoff. A key is frozen when RPM, RPD, TPM or TPD
  reaches 97% (counted locally and read from Groq's rate-limit headers) and becomes active again when the counter
  resets; 429 freezes for retry-after, 401 disables the key. Streaming answers, with the on-device model as the
  automatic fallback when offline or when no key is usable.
- **Tools for the cloud model:** web search (consent, stored sources, numbered citations), read web page,
  date/time, calculator, weather (Open-Meteo), unit conversion, VIN decode (NHTSA), fuel cost, car-loan instalment.
- **Groq Whisper** (large-v3 / turbo) for speech when online; Urdu is romanised by a small Groq model; the on-device
  Whisper is the fallback.
- **Tavily** as the web search provider (falls back to Wikipedia without a key).
- **Vehicle expert mode** (Settings → Assistant): rules for the Pakistani vehicle market and vehicle tools.

### Changed
- Chat works without a downloaded model when Groq is available. Groq answers show a "Groq · cloud" badge.

## [1.4.0] — Unreleased (phase 5: Pakistani Urdu voice, translation, voice gender in speech)

### Added
- **Urdu (Pakistan) voice:** Roman Urdu is spoken by the phone's Urdu voice (`ur-PK`) after conversion to Urdu
  script, for a Pakistani accent. The Hindi voice remains the fallback when no Urdu voice is installed.
- **Better Roman Urdu answers (opt-in, online):** Roman Urdu messages are translated to English with MyMemory
  (free, no key), the on-device model answers in English, and the answer is translated back to Urdu. The English
  draft is not shown; the chat shows "Translating…". Falls back to a normal answer when offline or over the free
  daily limit. Settings explains that message text is sent to MyMemory.
- Shared Urdu lexicon (about 500 words and place names) used in both directions; Urdu → Roman now inserts the
  short vowels Urdu does not write.

### Changed
- The assistant speaks of itself in the chosen voice's gender ("madad kar sakti hoon" for the female voice,
  "sakta hoon" for the male voice), in Roman Urdu and Urdu script.
- Prompts tell the model the user is in Pakistan (cities, PKR, laws, holidays) unless the user says otherwise.

### Fixed
- The first request for a language could pick no voice (seen on device for Hindi); the engine now loads the
  language and retries.
- Roman Urdu detection recognised too few words ("Islamabad me ghoomne keliye achi jagah batao" was treated as
  English); it now uses the lexicon, minus words that are also English.
- Diagnostic log of the chosen TTS voice name (never the spoken text), tag `AutoMateTts`.

## [1.3.0] — Unreleased (phase 4: voice typing, speak replies, voices, polish)

### Added
- **Voice typing in the composer:** tap the mic, speak, then tap ✓. The transcript goes into the input field and you
  press Send. The composer shows a timer and live level bars; ✕ discards, recordings stop at 60 s, and the voice
  model download is offered when it is missing.
- **Speak** button on every finished reply (stop by tapping again). Markdown, code and links are not read.
- **Female / male voice** (Settings and Voice screen, with Preview). Uses installed voices whose gender is known,
  otherwise adjusts the pitch.
- **Press-and-hold hints** on icon buttons, tabs, the composer buttons and the voice controls.
- **Tab bar with a semicircular notch** holding the voice button; the glow around the button was removed.

### Changed
- Replies never appear in Urdu or Hindi script: any such text (while streaming and in the final reply) is written
  in Roman letters, and the prompt asks for English or Roman Urdu only.
- No bouncy motion: spring animations, sliding text and hopping typing dots became short fades.
- The centre Voice tab stays speech-to-speech (talk, hear the answer); typing by voice lives in the chat composer.
- One shared transcription pipeline for voice mode and voice typing.

## [1.2.0] — Unreleased (phase 3: web search, agent loop, security review; tested on the Nubia)

### Added
- **Working web search with no server:** Wikipedia (built in, free, no key) is the default. The owner's own Brave
  Search key (encrypted with the Android Keystore) and a self-hosted proxy are optional providers. Settings has a
  "Test search" button.
- **Agent loop with tool calling** (Qwen3 native format):
  - tools: `web_search`, `get_current_datetime`, `calculator` (own parser, no eval);
  - every call is validated against a schema; at most 2 tool rounds per reply.
- **Asks before searching:** a card shows the exact query with Search / Always allow / Answer without searching, in
  both chat and voice.
- **Follow-up suggestion chips** under the latest reply (English or Roman Urdu), plus a source list with "updated"
  dates for Wikipedia.
- **Voice install prompts:** the Voice tab offers the Whisper download (with progress) and opens Android's
  voice-data installer when a TTS language is missing.
- **App icon:** adaptive vector icon (bubble + sound wave + spark) with a themed-icon layer.

### Changed
- Searches send keywords ("prime minister Pakistan"), rank pages by relevance, read the full top article and prefer
  recent paragraphs for "current/latest" questions.
- The system prompt no longer contains a quoted example; 0.6B copied it into its replies on device.
- Replies to Roman Urdu messages that come back in Devanagari or Urdu script are shown in Roman Urdu.
- Model cards show a short summary; technical details are behind "Details".
- Idle animations no longer loop forever (battery; lets the UI go idle).

### Fixed
- **Device-tested:** on screen, the voice button covered the composer, the header badge and message badges were
  misaligned, and the Voice language switch collapsed to zero width.
- Wikipedia answered "Azad Kashmir" for Pakistan's prime minister (natural-language query, intro-only text).

### Security
- Removed `READ/WRITE_EXTERNAL_STORAGE`, `DOWNLOAD_WITHOUT_NOTIFICATION` and an exported `DOWNLOAD_COMPLETE` receiver
  that a library added.
- Device-side URL guard: no local addresses, IP literals or credentials, and the final URL after redirects is
  checked again.
- Hygiene tests also reject literal control characters; a stray backspace had silently broken a regex.

## [1.1.0] — Unreleased (phase 2: voice assistant; code complete, device verification pending)

### Added
- **Voice assistant (offline, free):**
  - Whisper Base/Tiny speech recognition with FSMN voice activity detection, through react-native-executorch.
  - Native microphone capture with the platform noise suppression, gain control and echo cancellation.
  - High-pass filter, adaptive end-of-speech detection, VAD trimming and a hallucination filter.
  - Replies are spoken sentence by sentence through the phone's text-to-speech engine. Tap to interrupt,
    hands-free mode, mute, speaking speed, and the end-of-turn pause are all adjustable.
- **English and Roman Urdu:** Roman Urdu is recognised through Whisper's Hindi model and written back in English
  letters. It is spoken with a Hindi voice, with English words kept in English.
- **Larger models:** Qwen3 1.7B and Qwen3 4B, with pinned SHA-256 hashes.
- **Device-aware catalog:** memory and speed are estimated from model facts plus measurements taken on this phone
  (see ADR 0011). Models that cannot run are hidden, with the reason shown.
- **Voice tab** as a raised centre button. The five tabs are Chat, History, Voice, Models and Settings; Sources,
  Activity, Memory and Benchmark are under Settings → More.
- **Animations:**
  - animated tab bar and voice orb that reacts to the real microphone level;
  - message entry animations and a typing indicator;
  - composer whose mic button turns into send as you type;
  - staggered model cards;
  - suggestion chips in an empty chat.
- **Storage:** deleting a model reports the space freed and removes partial and staging files and empty folders.
  "Remove all models" also sweeps leftovers, and the screen shows how much storage models use.

### Changed
- Default temperature is now 0.1 and repetition penalty 1.15. Old defaults stored by 1.0.0 are upgraded once;
  values the user changed are kept.
- The system prompt was rewritten for small models: general purpose, positive instructions, and an explicit Roman
  Urdu rule. A compact variant is used for small context windows.
- The context builder drops repetition loops (for example a refusal repeated every turn) and limits history per
  model.

### Fixed
- The composer was hidden behind the keyboard on Android 15+ (edge-to-edge). It now moves up by exactly the
  overlap.
- Deleting a model did not remove its staging folder or the empty parent folder.

## [1.0.0] — 2026-11-27 (phase 1; release APK built and installed by the owner)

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

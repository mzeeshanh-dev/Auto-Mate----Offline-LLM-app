# Auto Mate

A local-first AI assistant for Android. The language model is downloaded on demand,
stored privately on the phone, and runs **on-device** with React Native ExecuTorch.
Chat works fully offline once a model is installed. Optional web research retrieves
real sources through a small search proxy. The answer is still generated on the
phone, and the sources are cited.

> **Status:** phase 1 (text chat) was built and used on a Nubia V80 Pro. Phase 2 (voice assistant, larger models)
> is code complete with automated tests green; device verification is pending.
> See [PROJECT_STATUS.md](PROJECT_STATUS.md) for what is verified and what is not.

## Features

- **Voice assistant, offline and free:** Whisper speech recognition on the phone, with noise suppression, voice
  activity detection and a hallucination filter. Replies are spoken sentence by sentence by the phone's
  text-to-speech engine, with barge-in and a hands-free mode. Supports English and **Roman Urdu**.
- Five-tab layout with a raised centre voice button, an animated voice orb that follows the real microphone level,
  and animated chat.
- Model catalog of Qwen3 0.6B / 1.7B / 4B plus Whisper Base / Tiny. Each model's memory and speed are computed from
  model facts and measurements on this phone; models that cannot run are hidden, with the reason shown.
- Complete model removal (installed, partial and staging files) that reports the storage freed.
- Background download (WorkManager foreground job) with pause, resume (HTTP Range), cancel and retry.
  Downloads are HTTPS-only and checked with SHA-256 against a pinned manifest; installs are atomic.
- On-device inference (8da4w, XNNPACK CPU), streaming tokens, stop, regenerate, and KV-cache prefix reuse between
  turns. The system prompt is tuned for small models: general purpose, with a Roman Urdu rule and a
  repetition-loop breaker.
- Multiple persistent conversations, history search, rename and delete, and recovery after a crash.
- Context management: a token budget, whole-message trimming, and local summaries of older turns.
- Explicit, user-controlled memory, which can be inspected and deleted.
- Grounded web research with real citations. Unsupported citations and invented URLs are removed.
  The assistant abstains when nothing reliable is found. Retrieved text is treated as untrusted.
- Honest labels: *Local model · unverified* vs *Web-grounded*, plus offline and "not verified" notices.
- A benchmark screen that shows measured TTFT, tokens/s, load time, peak PSS, battery and thermal status.
- Light and dark themes (forest green / emerald / mint), following the system by default.

## Requirements

| Tool | Version used |
|---|---|
| Node.js | ≥ 22.13 (developed on 26.13.0) |
| JDK | 21 on PATH; Gradle auto-provisions the JDK 17 toolchain that RN 0.88 requires |
| Android SDK | platform 37, build-tools 37.0.0, NDK 27.1.12297006, CMake 3.22.1 |
| Device | arm64-v8a Android phone; API 33+ supported, API 26–32 best effort |

## Setup

```bash
git clone <repo> C:\dev\automate   # use a short path without spaces on Windows
cd automate
npm ci
npm install-scripts approve react-native-executorch   # npm 11 blocks install scripts by default
(cd node_modules/react-native-executorch && node scripts/download-libs.js)   # fetches XNNPACK native libs
```

Set `JAVA_HOME` to a JDK 21, and `ANDROID_HOME` or `android/local.properties` with **forward slashes**: `sdk.dir=C:/Android/Sdk`. Backslashes are dropped by the properties format.

## Run and build

```bash
npm start                    # Metro
npm run android              # debug build + install on a connected device
npm run android:debug        # assembleDebug only
npm run android:release      # assembleRelease (see docs/deployment/release.md for signing)
```

## Verify

```bash
npm run verify                   # typecheck + lint + format check + all Jest suites
npx tsc -p proxy/tsconfig.json   # typecheck the search proxy
npm run test:coverage
```

E2E flows (Maestro) live in [tests/e2e](tests/e2e/README.md) and need a device.

## Web research (optional)

Deploy the proxy in `proxy/` with your own search API key (see
[docs/deployment/search-proxy.md](docs/deployment/search-proxy.md)). Then, in the app, go to
**Settings → Web research**, enter the proxy's https URL and enable research. No keys are ever stored in the app.

## Documentation

| Document | Purpose |
|---|---|
| [ARCHITECTURE.md](ARCHITECTURE.md) | Modules, data flow, runtime and threading |
| [SECURITY.md](SECURITY.md) | Threat model, controls, known limitations |
| [TESTING.md](TESTING.md) | Test strategy and how to run each layer |
| [PROJECT_STATUS.md](PROJECT_STATUS.md) | Stage-by-stage status, what is verified |
| [docs/testing/test-cases.md](docs/testing/test-cases.md) | Every test case and edge case, with status |
| [docs/testing/test-report.md](docs/testing/test-report.md) | Actual test execution results |
| [docs/testing/qa-report.md](docs/testing/qa-report.md) | QA assessment, risks, manual device checklist |
| [docs/decisions/](docs/decisions/) | Architecture Decision Records |
| [AGENTS.md](AGENTS.md) / [CONTRIBUTING.md](CONTRIBUTING.md) | Working rules for contributors and AI agents |

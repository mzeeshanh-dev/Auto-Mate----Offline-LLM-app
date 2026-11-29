# QA report

- **Date:** 2026-11-27
- **Scope:** Auto Mate v1.0.0 (Stages 1–6, code complete)
- **Verdict:** **Not yet releasable.** The code and automated tests are complete and green. Release is blocked on
  real-device verification and a successful Android build.

## 1. Summary

| Area | Implementation | Automated verification | Device verification |
|---|---|---|---|
| Foundation (RN 0.88, TS strict, navigation, theme, DB, logging) | Done | ✅ | ⏳ |
| Chat and persistence | Done | ✅ | ⏳ |
| Model management and secure download | Done (JS + Kotlin) | ✅ JS logic; Kotlin compiles only with the build | ⏳ |
| Real ExecuTorch inference | Done (`ExecuTorchEngine`) | ❌ not testable without a device | ⏳ |
| Web research and citations | Done (app + proxy) | ✅ (fakes, local server, SSRF/injection suites) | ⏳ (needs a deployed proxy + API key) |
| Benchmarks | Screen + service done | ✅ logic | ⏳ no numbers yet |

## 2. Definition of Done (brief §22)

| Criterion | Status | Evidence / blocker |
|---|---|---|
| Installs on the supported Android baseline | ⏳ | Build running; no device connected |
| No model bundled in the APK | ✅ by design | No `.pte` in assets; manifest only. Confirm by inspecting APK size after build |
| User can download a compatible model | ⏳ | Logic tested (MM-02); real download pending a device |
| Model integrity verified | ✅ logic / ⏳ device | SHA-256 while streaming + JS re-check (MM-04/05/14) |
| Model runs locally through ExecuTorch | ⏳ | Needs a device |
| Responses stream into the UI | ✅ logic / ⏳ device | CHAT-01 with a test-double engine |
| Multiple conversations work independently | ✅ | MSG-03, CHAT-10, RS-11 |
| Conversations persist across restarts | ✅ logic / ⏳ device | CHAT-10, MSG-05 |
| Works offline after model installation | ✅ by design / ⏳ device | Inference has no network dependency; E2E-07 pending |
| Web research works when online | ⏳ | Needs a deployed proxy + Brave key |
| Real source citations | ✅ logic | CIT-01..05, RS-06 |
| Abstention and evidence grounding | ✅ | CHAT-14, CIT-05 |
| Search failures don't crash chat | ✅ | RS-09, CHAT-13 |
| Security and automated tests pass | ✅ | 290/290; SSRF, injection, hygiene suites |
| Real-device benchmarks documented | ❌ | No device |
| Known limitations documented | ✅ | SECURITY.md, this report |

## 3. Risks (updated from Stage 0)

| # | Risk | Status after implementation |
|---|---|---|
| R1 | T7280 too slow or hot | **Open.** Mitigations implemented: KV prefix reuse, small default context, benchmark tooling. Needs measurement |
| R2 | OOM on low-RAM devices | **Mitigated in code** (pre-load check, trim-memory unload, idle unload). Needs device validation |
| R3 | RNE 1.0 breaking changes | Mitigated (exact pins, adapter boundary) |
| R4 | API 26–32 behaviour unknown | Open (best-effort label shipped) |
| R5 | OEM kills background download | Mitigated (Range resume, retries, PAUSED recovery). Needs device validation |
| R6 | Small model ignores grounding | Partially mitigated (citation validation, abstention, labels). Inherent limit |
| R7 | Anonymous proxy abuse | Mitigated (rate limits, daily cap). Attestation is future work |
| R8 | Peer-dependency drift | Mitigated (exact pins, lockfile) |
| R9 | HF repo renamed | Observed (already renamed once). Pinned revision + hash; redirect allowlist |
| R10 | Library telemetry | Eliminated (library fetcher not used; telemetry disabled) |
| R11 | Windows build friction | Observed: JDK 17 toolchain auto-provisioning and slow dependency downloads on first build |
| R12 (new) | RN `URL` polyfill not validating | Fixed (strict parser) |
| R13 (new) | Kotlin native module untested until build/device | **Open.** Compile errors surface only in the Gradle build; runtime behaviour on device |

## 4. Known limitations

1. A 0.6B model has limited knowledge and reasoning. It can be wrong, even with sources. The UI labels unverified answers.
2. Token counts used for budgeting are estimates (conservative). Exact prompt token counts are known only after prefill.
3. The primary-source label is a heuristic.
4. Battery measurement is coarse (whole percent).
5. Only one model (Qwen3-0.6B) is in the catalog. Larger Qwen3 variants need their hashes pinned before being added.
6. The search proxy has no authentication (by design, no accounts); it relies on rate limits.
7. The disagreeing-sources behaviour depends on the model following instructions.

## 5. What the user needs to do

1. **Connect the Nubia V80 Pro:** enable Developer options (tap Build number 7×), turn on USB debugging, connect over
   USB, accept the RSA prompt, then run `adb devices` and confirm it lists the phone.
2. Then run, in order:
   - `npm run android` (debug install);
   - the E2E flows in `tests/e2e/`;
   - the manual cases DEV-01…DEV-18 in `docs/testing/test-cases.md`;
   - the benchmark protocol.
3. **Optional (web research):** create a Brave Search API key and deploy `proxy/`
   (`docs/deployment/search-proxy.md`). Then enter the URL in Settings.
4. **Release:** create an upload keystore and configure signing (`docs/deployment/release.md`).

---

## Phase 2 addendum (2026-11-29)

**Verdict:** releasable to the owner for device testing. Not releasable to users until DEV-20 … DEV-35 pass.

| Risk | Status |
|---|---|
| R13 Kotlin untested | **Reduced:** all Kotlin, including the new voice code, compiles (Gradle). Runtime behaviour is unverified |
| R14 (new) Whisper accuracy for Roman Urdu / noisy rooms | Open: needs device testing; layered noise handling implemented |
| R15 (new) Hindi TTS voice not installed | Mitigated: falls back to en-IN reading Roman text |
| R16 (new) Resource estimates conservative before calibration | Accepted: hidden models are listed with the reason and a re-check button |
| R17 (new) Mic and TTS together (echo in hands-free mode) | Mitigated: listening starts only after the TTS "done" event; AEC enabled when available |

Known limitations added:
1. Roman Urdu transliteration is lossy for uncommon words.
2. No speed estimate is shown until a model has been used once.
3. Qwen3 4B is expected to be hidden on 8 GB phones with typical background load.

---

## Phase 3 addendum (2026-11-29): device-tested

**Verdict:** chat, web search with approval, sources, suggestions, model management and the voice pipeline up to
listening work on the Nubia V80 Pro. Real speech recognition and TTS are still unverified on the device.

Defects found on the device and fixed:

| # | Defect | Fix |
|---|---|---|
| D1 | 0.6B copied the prompt's Roman Urdu example into its reply | Example removed; regression test (no quoted examples in prompts) |
| D2 | "Current prime minister of Pakistan" answered with the Azad Kashmir PM | Keyword queries, relevance ranking, full-article reading of the top page, recency focus |
| D3 | A per-turn Roman Urdu reminder made 0.6B answer in Devanagari | Reminder removed; Indic-script replies are romanised for Roman Urdu turns |
| D4 | Voice button overlapped the composer; header and message badges misaligned | Scene bottom inset; badge wrappers |
| D5 | Voice language switch collapsed to zero width; odd backdrop edge | Stretch the switch; backdrop removed |
| D6 | Endless idle animations kept the UI from going idle (uiautomator failed) | Idle animations settle |
| D7 | A literal backspace character silently broke a regex (found while debugging D2) | Fixed; hygiene test for control characters |

Measured: 6.2 tokens/s (0.6B). Native heap 2.45 GB with the model loaded.

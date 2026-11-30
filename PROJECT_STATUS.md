# Project status

_Last updated: 2026-11-29 (branch `feature/phase2-voice-assistant`)_

## Overall

Phases 2 and 3 are implemented. The release APK was built here, installed on the Nubia V80 Pro (adb `Z2575`,
Android 16) and tested on the device. Results below; nothing is claimed that was not observed.

| Check | Result |
|---|---|
| TypeScript strict (app + tests, proxy) | ✅ 0 errors |
| ESLint (max-warnings 0), Prettier | ✅ |
| Jest | ✅ 31 suites / 492 tests passed |
| Release build (`assembleRelease`, arm64-v8a) | ✅ BUILD SUCCESSFUL (about 3 min incremental) |
| Release APK manifest | ✅ `allowBackup=false`, `usesCleartextTraffic=false`, no shared-storage permissions, no unprotected exported receiver |

## Verified on the device (2026-11-29)

| Area | Observed |
|---|---|
| Install, launch, new launcher icon | ✅ No crash. Adaptive icon shows in the app drawer |
| Qwen3 0.6B download (505 MB) and verification | ✅ Installed and active |
| Offline-style chat | ✅ "What is the capital of France?" → "France's capital is Paris." |
| Measured speed and memory | 6.2 tokens/s. Native heap 2.45 GB with the model loaded (`dumpsys meminfo`). Calibration ≈ 2.1× the formula |
| Model fit | Formula plus calibration offers only 0.6B on this phone; 1.7B and 4B are hidden, with the reason shown |
| Keyboard | ✅ Composer sits directly above the keyboard |
| Web search (Wikipedia) and agent approval | ✅ Approval card with the exact query → search → "The current prime minister of Pakistan is Shehbaz Sharif" with [1] Prime Minister of Pakistan, source list and follow-up chips. The first build answered wrongly; fixed by keyword queries, ranking and full-article reading |
| Roman Urdu chat with 0.6B | ⚠️ Weak. Answers are English or poor Roman Urdu. Script is now forced back to Roman letters. 1.7B is recommended but does not fit this phone |
| Voice | ✅ Microphone permission prompt → "Listening…" with the mic indicator → after silence, "I didn't hear anything". ⏳ Speech recognition of real speech was **not** tested (no one spoke to the phone) |
| Voice language switch, backdrop | Fixed after the device check (it was collapsed or odd). The final build was installed but not re-screenshotted, because the owner started using the phone and testing stopped |

## Phase 4 (2026-11-29): installed and tested on the device

| Area | Observed |
|---|---|
| Notched tab bar, no glow | ✅ |
| Speak on a reply | ✅ Google TTS plays; button turns into "Stop speaking" and resets when done |
| Long-press hints | ✅ "Speak to type: tap, talk, then tap ✓" |
| Composer voice typing | ✅ Recording UI (timer, ✕, ✓) → "I didn't hear anything" with no speech. ⏳ Real speech not tested (laptop speaker audio did not reach the phone mic) |
| Female / male voice | ✅ Real voices, no pitch shift: en-US female `en-us-x-tpf-local`, male `en-us-x-iom-local`; hi-IN female `hi-in-x-hia-local`, male `hi-in-x-hid-local` (from the `AutoMateTts` log) |

## Phase 5 (2026-11-29): Pakistani Urdu voice, translation, gendered speech

| Area | Observed on device |
|---|---|
| Urdu voice | ✅ The phone has `ur-pk-x-cfn-local` (offline). Speak on a Roman Urdu reply used it. It is the only Urdu voice, so the male choice is a lower pitch |
| Translation bridge | ✅ "Pakistan me sab se bara shehar kaun sa hai?" → reply in Roman Urdu after translation, Pakistan context. ⚠️ The 0.6B model answered Islamabad (wrong: Karachi) — a model-quality limit, not translation |
| MyMemory | ✅ Reachable without a key. Free limit about 5,000 characters/day |
| Second check | "Islamabad me ghoomne keliye achi jagah batao" was first not recognised as Roman Urdu (English reply). Detection now uses the lexicon; after the fix the reply came back translated into Roman Urdu with Roman Urdu suggestions. Loanwords in Urdu script ("international airport") were garbled; added to the lexicon |
| Tests | 33 suites / 521 tests ✅ |

Not tested: speech-to-speech in the Voice tab with a real person speaking; how the Urdu voice sounds (no one
listened during the test).

## Phase 6 (2026-11-30): accounts, admin panel, Groq cloud, Tavily, tools

| Check | Result |
|---|---|
| Tests | ✅ 34 suites / 545 tests (auth with real PBKDF2, key pool freeze/rotation, SSE parsing, tools, agent loop, cloud→on-device fallback) |
| Release build | ✅ (Kotlin and codegen compile) |
| Installed and tested on the device | ⏳ **Not done**: the phone was disconnected after the build |
| Real Groq / Tavily calls | ⏳ **Not done**: no keys were available here. Request and response formats follow Groq's and Tavily's documentation and are covered by tests with fakes only |

Known limits
- Accounts and keys live in this phone's SQLite and Keystore. Admin changes affect only this phone until the
  planned server (Next.js on Vercel) exists; the services sit behind small interfaces so they can move.
- The seeded admin password is known to whoever set up the build; change it in the admin panel.
- Groq has no Urdu text-to-speech (its voices are English and Saudi Arabic), so replies are still spoken with the
  phone's Urdu voice.
- RPM and TPD are not in Groq's headers; they are counted locally against limits the admin enters.
- On-device Whisper recognition quality was not changed in this phase.

## Not done or open

- Real spoken input (English and Roman Urdu), TTS voices, the Hindi voice-data prompt, and hands-free mode on the
  device.
- Brave provider with a real key (needs the owner's free key). The proxy provider is unchanged.
- DEV cases in `docs/testing/test-cases.md` that are not listed above.
- Tool calling initiated by the model itself on the device. Intent-detected search was verified; the
  model-initiated path is covered by tests.

## Build and install (owner)

```powershell
$env:JAVA_HOME = "C:\Program Files\Java\jdk-21"
$env:ANDROID_HOME = "C:\Android\Sdk"
cd C:\dev\automate\android
.\gradlew.bat assembleRelease -PreactNativeArchitectures=arm64-v8a
adb install -r app\build\outputs\apk\release\app-release.apk
```

# Project status

_Last updated: 2026-11-29_

## Overall

- **Phase 1 (text chat, v1.0.0):** release APK built and installed by the owner on the Nubia V80 Pro. Owner
  feedback: Qwen3 0.6B works. Problems reported:
  - inference is slow;
  - the model can get stuck repeating a refusal;
  - the composer is hidden by the keyboard.
- **Phase 2 (voice assistant, v1.1.0):** code complete on branch `feature/phase2-voice-assistant`. Automated checks
  pass and the Kotlin code compiles. **Not yet installed or tested on a device.**

| Check (phase 2) | Result |
|---|---|
| TypeScript strict (app + tests) | ✅ 0 errors |
| TypeScript strict (proxy) | ✅ 0 errors |
| ESLint (max-warnings 0) | ✅ |
| Prettier | ✅ |
| Jest | ✅ 28 suites / 396 tests passed |
| Coverage (src) | 85.5 % lines, 75.0 % branches |
| Kotlin + codegen + release JS bundle (`:app:compileReleaseKotlin --offline`) | ✅ BUILD SUCCESSFUL (one existing deprecation warning) |
| Full APK (`assembleRelease`) | Not run (the owner builds) |
| Device QA for phase 2 (DEV-20 … DEV-35) | 📋 Pending |
| Real-device benchmarks | ❌ None recorded |

## Phase 2 scope

| Item | Status |
|---|---|
| Default temperature 0.1 (one-time upgrade of stored defaults) | ✅ Code + tests |
| Complete model removal with bytes freed; "Remove all models" | ✅ Code + tests (Kotlin compiled) |
| Prompt redesign, Roman Urdu rule, repetition-loop breaker, per-model history cap | ✅ Code + tests |
| Qwen3 1.7B / 4B with pinned hashes; computed fit and speed per device (ADR 0011) | ✅ Code + tests |
| Whisper Base/Tiny + FSMN VAD (on device), native mic capture with NS/AGC/AEC | ✅ Code + tests (fakes); ⏳ device |
| Roman Urdu: Whisper `hi` → romanisation; TTS via Hindi voice | ✅ Code + tests; ⏳ device |
| Phone TTS, sentence streaming, barge-in, hands-free | ✅ Code + tests; ⏳ device |
| Five tabs with a raised voice button; animations | ✅ Code + component tests; ⏳ visual check |
| Keyboard overlap fix | ✅ Code; ⏳ device |
| Tool calling / agent loop | Not started (deferred by the owner) |

## Build command (owner)

```powershell
$env:JAVA_HOME = "C:\Program Files\Java\jdk-21"
$env:ANDROID_HOME = "C:\Android\Sdk"
cd C:\dev\automate\android
.\gradlew.bat assembleRelease -PreactNativeArchitectures=arm64-v8a
adb install -r app\build\outputs\apk\release\app-release.apk
```

Installing over v1.0.0 keeps conversations and installed models.

## Next steps

1. Build, install, and run DEV-20 … DEV-35 (`docs/testing/test-cases.md`).
2. Chat once with 0.6B so the app measures real memory and speed, then check that the Models screen estimates are
   sensible.
3. Record benchmark numbers in `docs/benchmarks/results.md`.

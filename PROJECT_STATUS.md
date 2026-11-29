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

## Phase 4 (2026-11-29): built, not yet installed

- Voice typing in the composer, Speak on replies, female/male voice, hints, notched tab bar, no bounce, Roman-only
  replies.
- Tests: 32 suites / 503 tests ✅. Release build ✅ (3 min 47 s).
- **Not installed or device-tested:** the phone was disconnected after the build.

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

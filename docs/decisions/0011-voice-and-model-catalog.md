# ADR 0011 — Voice assistant, larger models and the resource model

- **Status:** Accepted (phase 2), 2026-11-29
- **Context:** Phase 1 shipped text chat with Qwen3 0.6B and was tested by the owner on the Nubia V80 Pro. Feedback:
  the 0.6B model works but can lock into a refusal loop; inference feels slow; models must be removable without
  leftovers; larger models should be offered only when the phone can really run them; the app should become a
  general voice + chat assistant with English and Roman Urdu, free and preferably offline; the composer was hidden
  by the keyboard; the UI needs better animation.

## Decisions

### 1. Speech recognition: Whisper through react-native-executorch (on device)

- `createWhisperSpeechToText` and `createFsmnVoiceActivityDetector` from react-native-executorch 0.11.1 (already a
  dependency, XNNPACK). No new native library, no cloud service, no account.
- Models pinned like the chat model (Hugging Face API, SHA-256 per file, downloaded by our own verified worker):
  Whisper **Base** int8 (recommended, 267 MB) and Whisper **Tiny** int8 (183 MB), the shared Whisper
  `tokenizer.json`, and the FSMN VAD (1.8 MB). The library's downloader and telemetry are never used.
- Recording is our own Kotlin `AudioRecord` path: `VOICE_RECOGNITION` source, platform `NoiseSuppressor`,
  `AutomaticGainControl` and `AcousticEchoCanceler` when the phone provides them, 16 kHz mono PCM16 in 100 ms chunks.
  Audio is never written to disk or uploaded.
- Noise handling is layered: platform effects → 80 Hz high-pass filter (JS) → adaptive end-of-speech detector
  (noise floor learned from quiet chunks) → FSMN VAD trims the recording to speech segments → peak normalisation →
  Whisper → hallucination filter (caption boilerplate, non-speech tags, decoding loops).
- Rejected: Android `SpeechRecognizer` (offline only when Google's language packs are installed, behaviour differs
  per OEM, and audio may go to Google); a separate audio library (another native dependency and multi-hour rebuild).

### 2. Roman Urdu

- Whisper writes Hindustani speech in Devanagari (`hi`) or Urdu script (`ur`); users read Roman Urdu. Spoken Urdu
  and Hindi are the same everyday language, Whisper's Hindi path is the more accurate one, and Devanagari encodes
  vowels, so it romanises far more reliably than Urdu script. Voice mode therefore asks Whisper for `hi` and
  romanises (`src/modules/voice/text/romanUrdu.ts`: lexicon of high-frequency words in common Roman Urdu spelling +
  phonetic rules with schwa deletion). Urdu-script output is also handled (lexicon + letter rules).
- Limitation: transliteration is lossy; uncommon words may be spelled differently from how a user would write them.

### 3. Speech output: the phone's TextToSpeech engine

- Free and offline when the voice data is installed (Google Speech Services on most phones). Offline voices are
  preferred over network voices for the same language.
- English replies use `en-US` (fallback `en-IN`). Roman Urdu replies are converted to Devanagari and spoken with
  `hi-IN` when available, keeping English words in Latin letters; otherwise `en-IN` reads the Roman text.
- Replies are spoken sentence by sentence while the model is still generating, without markdown, code, links,
  citation markers or emoji.
- Rejected for now: Kokoro (in RNE) — English-centric, ~300 MB more download.

### 4. Model catalog and "can this phone run it?"

- Added Qwen3 **1.7B** and **4B** (same family, tokenizer and template as 0.6B; RNE v0.11.0 exports, 8da4w).
  Larger "6B-class" models are not offered: no pinned XNNPACK export of that size exists in the RNE catalog.
- Every model's fit is computed, not looked up (`src/modules/models/compatibility/resourceModel.ts`):
  - **memory** = weights (`.pte` size) + static KV cache (2 × layers × KV heads × head dim × export length × 4 B)
    + activations + runtime overhead, multiplied by a **measured** calibration factor (real PSS growth ÷
    prediction after the first reply);
  - **capacity** = total RAM − the lowest OS footprint ever measured − Android's low-memory threshold − margin;
  - **speed** = measured memory bandwidth (tokens/s × weights read per token) ÷ the model's weights. No number is
    shown before a real measurement exists.
- Models that do not fit, or would run below 1.5 tokens/s, are hidden; the Models screen lists them with the reason
  and a "re-check" action.

### 5. Prompting for small models

- The system prompt was rewritten: positive instructions, explicitly general purpose ("never claim you can only help
  with one subject"), and an explicit Roman Urdu rule. A compact variant is used when the context window is small.
- The context builder removes repetition loops (assistant replies ≥ 80 % word-overlap with another reply, plus the
  user turns that led to them) and caps history per model (0.6B: 8 messages), which also shortens prefill.
- Default temperature 0.1 (owner's decision), repetition penalty 1.15. Stored phase-1 defaults are upgraded once;
  values the user changed are kept.

### 6. Navigation and UI

- Five tabs: Chat · History · **Voice (raised centre button)** · Models · Settings. Sources, Activity, Memory and
  Benchmark moved into Settings → More.
- Keyboard: Android 15+ is always edge-to-edge and React Native enables it everywhere, so `adjustResize` does not
  shrink the window. A hook measures the real overlap between the keyboard and the screen and animates padding.

## Consequences

- The voice pipeline is verified by unit and component tests with test doubles; Whisper accuracy, noise behaviour,
  TTS voices and the Kotlin audio path must be verified on the device.
- The resource model starts uncalibrated; its first estimates may be conservative until a reply has been measured.

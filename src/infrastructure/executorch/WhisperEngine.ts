/**
 * On-device speech recognition: Whisper + FSMN voice activity detection,
 * executed by react-native-executorch (XNNPACK) on its worklet runtime.
 *
 * Model files come from the integrity-verified install (local absolute paths),
 * so the library's own downloader and telemetry are never involved.
 */
import {
  createFsmnVoiceActivityDetector,
  createWhisperSpeechToText,
  type FsmnVoiceActivityDetector,
  type WhisperLanguage,
  type WhisperSpeechToText,
} from 'react-native-executorch';
import { AppError } from '../../core/errors/AppError';
import { logger } from '../../core/logging/logger';
import type { InstalledSpeechFiles } from '../../modules/models/runtime/types';
import type { SpeechSegment, SpeechToTextPort } from '../../modules/voice/ports';

/** FSMN VAD defaults from react-native-executorch's model registry (v0.11.1). */
const VAD_DEFAULTS = {
  speechThreshold: 0.6,
  minSpeechDurationMs: 250,
  minSilenceDurationMs: 100,
  speechPadMs: 30,
  mergeGapMs: 0,
} as const;

/** Languages this app asks Whisper for. */
const LANGUAGES: readonly WhisperLanguage[] = ['en', 'hi', 'ur'];

export class WhisperEngine implements SpeechToTextPort {
  private stt: WhisperSpeechToText<WhisperLanguage> | null = null;
  private vad: FsmnVoiceActivityDetector | null = null;
  private modelId: string | null = null;
  private loading: Promise<void> | null = null;

  loadedModelId(): string | null {
    return this.modelId;
  }

  async load(files: InstalledSpeechFiles): Promise<void> {
    if (this.modelId === files.modelId && this.stt) {
      return;
    }
    if (this.loading) {
      await this.loading;
      if (this.modelId === files.modelId) {
        return;
      }
    }
    this.loading = this.doLoad(files).finally(() => {
      this.loading = null;
    });
    await this.loading;
  }

  private async doLoad(files: InstalledSpeechFiles): Promise<void> {
    await this.unload();
    const started = Date.now();
    const vadModel = { modelPath: files.vadPath, defaultOptions: VAD_DEFAULTS };
    try {
      this.vad = await createFsmnVoiceActivityDetector(vadModel);
      this.stt = await createWhisperSpeechToText<WhisperLanguage>({
        modelPath: files.modelPath,
        tokenizerPath: files.tokenizerPath,
        supportedLanguages: LANGUAGES,
        vadModel,
      });
      this.modelId = files.modelId;
      logger.info('voice.stt_loaded', { modelId: files.modelId, ms: Date.now() - started });
    } catch (e) {
      await this.unload();
      const oom = /memory|alloc|oom/i.test(String((e as Error)?.message));
      throw new AppError(
        oom ? 'INSUFFICIENT_MEMORY' : 'RUNTIME_LOAD_FAILED',
        'The voice model could not be loaded',
        { cause: e },
      );
    }
  }

  async unload(): Promise<void> {
    try {
      this.stt?.transcribeStop();
      this.stt?.dispose();
      this.vad?.dispose();
    } finally {
      this.stt = null;
      this.vad = null;
      this.modelId = null;
    }
  }

  async detectSpeech(samples: Float32Array): Promise<SpeechSegment[]> {
    if (!this.vad) {
      throw new AppError('RUNTIME_NOT_LOADED', 'Voice model is not loaded');
    }
    return (await this.vad.detectVoice(samples)).map(s => ({ start: s.start, end: s.end }));
  }

  async transcribe(samples: Float32Array, language: string): Promise<string> {
    if (!this.stt) {
      throw new AppError('RUNTIME_NOT_LOADED', 'Voice model is not loaded');
    }
    if (!(LANGUAGES as readonly string[]).includes(language)) {
      throw new AppError('VALIDATION_FAILED', 'Unsupported speech language');
    }
    try {
      return await this.stt.transcribe(samples, { language: language as WhisperLanguage });
    } catch (e) {
      throw new AppError('TRANSCRIPTION_FAILED', 'Speech recognition failed', { cause: e });
    }
  }

  cancel(): void {
    this.stt?.transcribeStop();
  }
}

import { AppError, toAppError, type AppErrorCode } from '../../core/errors/AppError';
import { logger } from '../../core/logging/logger';
import { Store, type ReadableStore } from '../../core/state/Store';
import type { InstalledSpeechFiles } from '../models/runtime/types';
import type { SettingsService } from '../settings/SettingsService';
import { HighPassFilter } from './audio/pcm';
import type { AudioCapturePort, PermissionPort, SpeechToTextPort } from './ports';
import { SAMPLE_RATE, transcribeRecording } from './transcribe';
import type { CloudTranscriber } from '../cloud/GroqSpeech';

/** Hard cap on one dictation (seconds); recording stops by itself after this. */
export const MAX_DICTATION_S = 60;

export type DictationPhase = 'idle' | 'preparing' | 'recording' | 'transcribing';

export interface DictationState {
  readonly phase: DictationPhase;
  /** Smoothed microphone level 0..1 (real input level). */
  readonly level: number;
  readonly seconds: number;
  readonly hint: 'no_speech' | 'not_understood' | null;
  readonly errorCode: AppErrorCode | null;
  readonly errorMessage: string | null;
}

const INITIAL: DictationState = {
  phase: 'idle',
  level: 0,
  seconds: 0,
  hint: null,
  errorCode: null,
  errorMessage: null,
};

export interface DictationDeps {
  readonly audio: AudioCapturePort;
  readonly stt: SpeechToTextPort;
  readonly permissions: PermissionPort;
  readonly settings: SettingsService;
  readonly speechModel: () => InstalledSpeechFiles | null;
  /** Groq Whisper when online (optional). */
  readonly cloudStt?: CloudTranscriber | null;
}

/**
 * Voice typing for the chat composer: tap to record, tap stop to turn the
 * recording into text in the input field. Nothing is sent automatically;
 * the user reviews the text and presses Send (like other chat assistants).
 */
export class Dictation {
  private readonly store = new Store<DictationState>(INITIAL);
  private chunks: Float32Array[] = [];
  private filter: HighPassFilter | null = null;
  private samples = 0;
  private session = 0;
  private autoStop: ((text: string | null) => void) | null = null;

  constructor(private readonly deps: DictationDeps) {}

  get state(): ReadableStore<DictationState> {
    return this.store;
  }

  /** True when a voice model is installed (otherwise the UI offers the download). */
  isAvailable(): boolean {
    return this.deps.speechModel() !== null;
  }

  /**
   * Starts recording. `onAutoStop` receives the text if the time limit ends the
   * recording on its own.
   */
  async start(onAutoStop?: (text: string | null) => void): Promise<void> {
    if (this.store.getSnapshot().phase !== 'idle') {
      return;
    }
    const session = ++this.session;
    this.autoStop = onAutoStop ?? null;
    this.store.set({ ...INITIAL, phase: 'preparing' });
    try {
      const model = this.deps.speechModel();
      if (!model) {
        throw new AppError('VOICE_MODEL_MISSING', 'No voice model installed');
      }
      if (!(await this.deps.permissions.requestMicrophone())) {
        throw new AppError('MIC_PERMISSION_DENIED', 'Microphone permission denied');
      }
      if (this.deps.stt.loadedModelId() !== model.modelId) {
        await this.deps.stt.load(model);
      }
      if (session !== this.session) {
        return;
      }
      this.chunks = [];
      this.samples = 0;
      this.filter = new HighPassFilter(SAMPLE_RATE);
      await this.deps.audio.start(
        SAMPLE_RATE,
        (chunk, level) => this.onChunk(session, chunk, level),
        code => this.fail(session, new AppError('MIC_UNAVAILABLE', code)),
      );
      if (session !== this.session) {
        await this.deps.audio.stop();
        return;
      }
      this.store.update(s => ({ ...s, phase: 'recording' }));
    } catch (e) {
      const raw = toAppError(e);
      const code: AppErrorCode =
        raw.code === 'UNKNOWN' && /MIC_|AUDIO_|ALREADY_RECORDING/.test(raw.message)
          ? 'MIC_UNAVAILABLE'
          : raw.code;
      this.fail(session, new AppError(code, raw.message, { cause: e }));
    }
  }

  private onChunk(session: number, chunk: Float32Array, level: number): void {
    if (session !== this.session || this.store.getSnapshot().phase !== 'recording') {
      return;
    }
    this.chunks.push(this.filter ? this.filter.process(chunk) : chunk);
    this.samples += chunk.length;
    const seconds = Math.floor(this.samples / SAMPLE_RATE);
    const shown = Math.min(1, Math.sqrt(level) * 2.2);
    this.store.update(s => ({ ...s, level: s.level * 0.4 + shown * 0.6, seconds }));
    if (seconds >= MAX_DICTATION_S) {
      const done = this.autoStop;
      void this.stop().then(text => done?.(text));
    }
  }

  /** Stops recording and returns the text (null when nothing usable was heard). */
  async stop(): Promise<string | null> {
    if (this.store.getSnapshot().phase !== 'recording') {
      return null;
    }
    const session = this.session;
    await this.deps.audio.stop().catch(() => undefined);
    this.store.update(s => ({ ...s, phase: 'transcribing', level: 0 }));
    const chunks = this.chunks;
    this.chunks = [];
    try {
      const result = await transcribeRecording(
        this.deps.stt,
        chunks,
        this.deps.settings.current.voice.language,
        this.deps.cloudStt,
      );
      if (session !== this.session) {
        return null;
      }
      if (!result.ok) {
        logger.info('dictation.no_text', { reason: result.hint });
        this.store.set({ ...INITIAL, hint: result.hint });
        return null;
      }
      this.store.set(INITIAL);
      return result.text;
    } catch (e) {
      this.fail(session, toAppError(e, 'TRANSCRIPTION_FAILED'));
      return null;
    }
  }

  /** Discards the recording. */
  async cancel(): Promise<void> {
    this.session++;
    this.chunks = [];
    await this.deps.audio.stop().catch(() => undefined);
    this.deps.stt.cancel();
    this.store.set(INITIAL);
  }

  clearMessage(): void {
    this.store.update(s => ({ ...s, hint: null, errorCode: null, errorMessage: null }));
  }

  private fail(session: number, error: AppError): void {
    if (session !== this.session) {
      return;
    }
    void this.deps.audio.stop().catch(() => undefined);
    this.chunks = [];
    logger.warn('dictation.error', { code: error.code });
    this.store.set({ ...INITIAL, errorCode: error.code, errorMessage: error.message });
  }
}

import { AppError, toAppError, type AppErrorCode } from '../../core/errors/AppError';
import { logger } from '../../core/logging/logger';
import { Store, type ReadableStore } from '../../core/state/Store';
import type { ChatService } from '../chat/services/ChatService';
import type { InstalledSpeechFiles } from '../models/runtime/types';
import type { SettingsService } from '../settings/SettingsService';
import type { VoiceLanguage } from '../settings/types';
import { DEFAULT_ENDPOINTER, Endpointer } from './audio/endpointer';
import { HighPassFilter, concat, keepSegments, normalise } from './audio/pcm';
import type {
  AudioCapturePort,
  CaptureInfo,
  PermissionPort,
  SpeechToTextPort,
  TtsAvailability,
  TtsPort,
} from './ports';
import { hasIndicScript, romanToDevanagari, toRomanUrdu } from './text/romanUrdu';
import { SentenceChunker } from './text/speechText';
import { cleanTranscript } from './text/transcriptFilter';

export const SAMPLE_RATE = 16000;
/** Audio kept around each detected speech segment (seconds), so word edges are not clipped. */
const SEGMENT_PAD_S = 0.15;
/** Shorter than this after trimming is not worth transcribing (seconds). */
const MIN_SPEECH_S = 0.35;

export type VoicePhase =
  | 'idle'
  | 'preparing'
  | 'listening'
  | 'transcribing'
  | 'thinking'
  | 'speaking'
  | 'error';

export type VoiceHint = 'no_speech' | 'not_understood' | null;

export interface VoiceState {
  readonly phase: VoicePhase;
  /** Smoothed microphone level 0..1 for the visualiser (real input level). */
  readonly level: number;
  /** True once the endpointer heard speech in the current turn. */
  readonly hearing: boolean;
  /** Last recognised user utterance (as sent to the assistant). */
  readonly transcript: string;
  /** Assistant reply being generated/spoken in this voice turn. */
  readonly reply: string;
  readonly hint: VoiceHint;
  readonly errorCode: AppErrorCode | null;
  readonly errorMessage: string | null;
  readonly capture: CaptureInfo | null;
}

const INITIAL: VoiceState = {
  phase: 'idle',
  level: 0,
  hearing: false,
  transcript: '',
  reply: '',
  hint: null,
  errorCode: null,
  errorMessage: null,
  capture: null,
};

export interface VoiceServiceDeps {
  readonly audio: AudioCapturePort;
  readonly stt: SpeechToTextPort;
  readonly tts: TtsPort;
  readonly permissions: PermissionPort;
  readonly chat: ChatService;
  readonly settings: SettingsService;
  readonly speechModel: () => InstalledSpeechFiles | null;
  readonly hasChatModel: () => boolean;
}

/** Whisper language used for each app voice language. */
export function whisperLanguageFor(language: VoiceLanguage): string {
  // Spoken Urdu and Hindi are the same everyday language; Whisper's Hindi path
  // recognises it more accurately, and the Devanagari output romanises cleanly.
  return language === 'roman-ur' ? 'hi' : 'en';
}

/** Chooses a TTS voice for a reply and converts the text for it. */
export function ttsPlanFor(
  language: VoiceLanguage,
  text: string,
  availability: Readonly<Record<string, TtsAvailability>>,
): { languageTag: string; text: string } {
  const usable = (tag: string) => availability[tag] === 'offline' || availability[tag] === 'online';
  if (language === 'roman-ur') {
    if (usable('hi-IN')) {
      return { languageTag: 'hi-IN', text: romanToDevanagari(text) };
    }
    return { languageTag: usable('en-IN') ? 'en-IN' : 'en-US', text };
  }
  return { languageTag: usable('en-US') ? 'en-US' : usable('en-IN') ? 'en-IN' : 'en-US', text };
}

export class VoiceService {
  private readonly store = new Store<VoiceState>(INITIAL);
  private chunks: Float32Array[] = [];
  private endpointer: Endpointer | null = null;
  private filter: HighPassFilter | null = null;
  private turn = 0;
  private ttsAvailability: Readonly<Record<string, TtsAvailability>> | null = null;
  private pendingUtterances = new Set<string>();
  private utteranceSeq = 0;
  private replyDone = false;
  private unsubscribeTts: (() => void) | null = null;
  private unsubscribeChat: (() => void) | null = null;
  private finishing = false;

  constructor(private readonly deps: VoiceServiceDeps) {}

  get state(): ReadableStore<VoiceState> {
    return this.store;
  }

  /** Releases the speech model (used before deleting its files, and when leaving voice mode). */
  async unloadModel(): Promise<void> {
    await this.deps.stt.unload();
  }

  loadedModelId(): string | null {
    return this.deps.stt.loadedModelId();
  }

  /**
   * Whether replies can be spoken in the chosen language, and what is missing.
   * "hi-IN" is optional for Roman Urdu (an Indian-English voice can read it),
   * so it is reported as a recommendation rather than a blocker.
   */
  async speechOutputStatus(): Promise<{
    canSpeak: boolean;
    missingLanguage: 'English' | 'Hindi' | null;
  }> {
    this.ttsAvailability = null;
    await this.ensureTtsInfo();
    const a: Readonly<Record<string, TtsAvailability>> = this.ttsAvailability ?? {};
    const usable = (tag: string) => a[tag] === 'offline' || a[tag] === 'online';
    const english = usable('en-US') || usable('en-IN');
    if (this.deps.settings.current.voice.language === 'roman-ur' && !usable('hi-IN')) {
      return { canSpeak: english, missingLanguage: 'Hindi' };
    }
    return { canSpeak: english, missingLanguage: english ? null : 'English' };
  }

  /** Opens the phone's voice-data installer. */
  async installVoiceData(): Promise<boolean> {
    this.ttsAvailability = null;
    try {
      return await this.deps.tts.installData();
    } catch {
      return false;
    }
  }

  /** Orb tap: start listening, finish the current utterance, or interrupt speech. */
  async toggle(): Promise<void> {
    const phase = this.store.getSnapshot().phase;
    if (phase === 'listening') {
      await this.finishListening(this.turn);
    } else if (phase === 'speaking') {
      await this.interrupt();
      await this.startListening();
    } else if (phase === 'idle' || phase === 'error') {
      await this.startListening();
    }
  }

  async startListening(): Promise<void> {
    const turn = ++this.turn;
    this.finishing = false;
    this.store.set({
      ...INITIAL,
      phase: 'preparing',
      transcript: this.store.getSnapshot().transcript,
    });
    try {
      if (!this.deps.hasChatModel()) {
        throw new AppError('MODEL_NOT_INSTALLED', 'No chat model installed');
      }
      const model = this.deps.speechModel();
      if (!model) {
        throw new AppError('VOICE_MODEL_MISSING', 'No voice model installed');
      }
      if (this.deps.chat.state.getSnapshot().busy) {
        throw new AppError('RUNTIME_BUSY', 'Wait for the current reply to finish');
      }
      if (!(await this.deps.permissions.requestMicrophone())) {
        throw new AppError('MIC_PERMISSION_DENIED', 'Microphone permission denied');
      }
      await this.deps.tts.stop().catch(() => undefined);
      if (this.deps.stt.loadedModelId() !== model.modelId) {
        await this.deps.stt.load(model);
      }
      if (turn !== this.turn) {
        return;
      }
      this.chunks = [];
      this.filter = new HighPassFilter(SAMPLE_RATE);
      const silence = this.deps.settings.current.voice.endOfSpeechSilenceSec * 1000;
      this.endpointer = new Endpointer({ ...DEFAULT_ENDPOINTER, silenceMs: silence });
      const capture = await this.deps.audio.start(
        SAMPLE_RATE,
        (samples, level) => this.onChunk(turn, samples, level),
        code => void this.fail(turn, new AppError('MIC_UNAVAILABLE', code)),
      );
      if (turn !== this.turn) {
        await this.deps.audio.stop();
        return;
      }
      this.store.update(s => ({ ...s, phase: 'listening', capture }));
      logger.info('voice.listening', {
        ns: capture.noiseSuppressor,
        agc: capture.gainControl,
        aec: capture.echoCanceler,
      });
    } catch (e) {
      const raw = toAppError(e);
      const code: AppErrorCode =
        raw.code === 'UNKNOWN' && /PERMISSION_DENIED/.test(raw.message)
          ? 'MIC_PERMISSION_DENIED'
          : raw.code === 'UNKNOWN' && /MIC_|AUDIO_|ALREADY_RECORDING/.test(raw.message)
          ? 'MIC_UNAVAILABLE'
          : raw.code;
      await this.fail(turn, new AppError(code, raw.message, { cause: e }));
    }
  }

  private onChunk(turn: number, samples: Float32Array, level: number): void {
    if (turn !== this.turn || this.store.getSnapshot().phase !== 'listening' || !this.endpointer) {
      return;
    }
    this.chunks.push(this.filter ? this.filter.process(samples) : samples);
    const event = this.endpointer.push(level);
    // Perceptual scaling for the visualiser: speech RMS is small (~0.01–0.3).
    const shown = Math.min(1, Math.sqrt(level) * 2.2);
    this.store.update(s => ({
      ...s,
      level: s.level * 0.4 + shown * 0.6,
      hearing: this.endpointer?.heardSpeech ?? false,
    }));
    if (event === 'end_of_turn' || event === 'max_length') {
      void this.finishListening(turn);
    } else if (event === 'no_speech') {
      void this.endWithHint(turn, 'no_speech');
    }
  }

  private async endWithHint(turn: number, hint: VoiceHint): Promise<void> {
    if (turn !== this.turn) {
      return;
    }
    await this.deps.audio.stop().catch(() => undefined);
    this.chunks = [];
    this.store.update(s => ({ ...s, phase: 'idle', level: 0, hint }));
  }

  /** Stops the microphone and turns the recorded audio into a message. */
  async finishListening(turn: number): Promise<void> {
    if (turn !== this.turn || this.finishing || this.store.getSnapshot().phase !== 'listening') {
      return;
    }
    this.finishing = true;
    await this.deps.audio.stop().catch(() => undefined);
    this.store.update(s => ({ ...s, phase: 'transcribing', level: 0 }));
    try {
      const recorded = concat(this.chunks);
      this.chunks = [];
      const segments = await this.deps.stt.detectSpeech(recorded);
      const padded = segments.map(seg => ({
        start: Math.max(0, seg.start - SEGMENT_PAD_S),
        end: seg.end + SEGMENT_PAD_S,
      }));
      const speech = keepSegments(recorded, SAMPLE_RATE, padded);
      if (turn !== this.turn) {
        return;
      }
      if (speech.length < MIN_SPEECH_S * SAMPLE_RATE) {
        await this.endWithHint(turn, 'no_speech');
        return;
      }
      const language = this.deps.settings.current.voice.language;
      const raw = await this.deps.stt.transcribe(normalise(speech), whisperLanguageFor(language));
      if (turn !== this.turn) {
        return;
      }
      const cleaned = cleanTranscript(raw);
      if (cleaned.rejected) {
        logger.info('voice.transcript_rejected', { reason: cleaned.rejected });
        await this.endWithHint(turn, cleaned.rejected === 'empty' ? 'no_speech' : 'not_understood');
        return;
      }
      const text =
        language === 'roman-ur' && hasIndicScript(cleaned.text)
          ? toRomanUrdu(cleaned.text)
          : cleaned.text;
      await this.respond(turn, text);
    } catch (e) {
      await this.fail(turn, toAppError(e, 'TRANSCRIPTION_FAILED'));
    }
  }

  private async respond(turn: number, text: string): Promise<void> {
    this.store.update(s => ({ ...s, phase: 'thinking', transcript: text, reply: '', hint: null }));
    const voice = this.deps.settings.current.voice;
    const chunker = new SentenceChunker();
    this.replyDone = false;
    this.pendingUtterances.clear();
    const before = new Set(this.deps.chat.state.getSnapshot().messages.map(m => m.id));
    let firstSpoken = false;

    if (voice.autoSpeak) {
      await this.ensureTtsInfo();
      this.listenTts(turn);
    }

    this.unsubscribeChat?.();
    this.unsubscribeChat = this.deps.chat.state.subscribe(() => {
      if (turn !== this.turn) {
        return;
      }
      const messages = this.deps.chat.state.getSnapshot().messages;
      const reply = [...messages].reverse().find(m => m.role === 'assistant' && !before.has(m.id));
      if (!reply) {
        return;
      }
      this.store.update(s => ({ ...s, reply: reply.content }));
      if (voice.autoSpeak) {
        for (const sentence of chunker.update(reply.content)) {
          this.speak(turn, sentence, !firstSpoken);
          firstSpoken = true;
        }
      }
    });

    try {
      await this.deps.chat.send(text, { voice: true });
    } finally {
      this.unsubscribeChat?.();
      this.unsubscribeChat = null;
    }
    if (turn !== this.turn) {
      return;
    }
    const chatError = this.deps.chat.state.getSnapshot().errorCode;
    if (chatError) {
      await this.fail(
        turn,
        new AppError(chatError, this.deps.chat.state.getSnapshot().errorMessage ?? ''),
      );
      return;
    }
    if (voice.autoSpeak) {
      for (const sentence of chunker.flush()) {
        this.speak(turn, sentence, !firstSpoken);
        firstSpoken = true;
      }
    }
    this.replyDone = true;
    if (this.pendingUtterances.size === 0) {
      await this.afterReply(turn);
    }
  }

  private async ensureTtsInfo(): Promise<void> {
    if (this.ttsAvailability) {
      return;
    }
    try {
      const info = await this.deps.tts.info();
      this.ttsAvailability = info.ready ? info.languages : {};
    } catch {
      this.ttsAvailability = {};
    }
  }

  private listenTts(turn: number): void {
    this.unsubscribeTts?.();
    this.unsubscribeTts = this.deps.tts.onEvent((id, event) => {
      if (turn !== this.turn || !this.pendingUtterances.has(id)) {
        return;
      }
      if (event === 'start') {
        this.store.update(s => (s.phase === 'thinking' ? { ...s, phase: 'speaking' } : s));
        return;
      }
      this.pendingUtterances.delete(id);
      if (this.replyDone && this.pendingUtterances.size === 0) {
        void this.afterReply(turn);
      }
    });
  }

  private speak(turn: number, sentence: string, first: boolean): void {
    const voice = this.deps.settings.current.voice;
    const plan = ttsPlanFor(voice.language, sentence, this.ttsAvailability ?? {});
    const id = `u${turn}-${++this.utteranceSeq}`;
    this.pendingUtterances.add(id);
    this.deps.tts
      .speak(plan.text, plan.languageTag, voice.speechRate, id, first)
      .then(result => {
        if (result !== 'OK') {
          this.pendingUtterances.delete(id);
          logger.warn('voice.tts_refused', { reason: result });
          if (this.replyDone && this.pendingUtterances.size === 0) {
            void this.afterReply(turn);
          }
        }
      })
      .catch(() => {
        this.pendingUtterances.delete(id);
      });
  }

  private async afterReply(turn: number): Promise<void> {
    if (turn !== this.turn) {
      return;
    }
    const handsFree = this.deps.settings.current.voice.handsFree;
    this.store.update(s => ({ ...s, phase: 'idle', level: 0 }));
    if (handsFree) {
      await this.startListening();
    }
  }

  /** Stops speech and listening without leaving an error. */
  async interrupt(): Promise<void> {
    this.turn++;
    this.unsubscribeChat?.();
    this.unsubscribeChat = null;
    this.pendingUtterances.clear();
    await this.deps.audio.stop().catch(() => undefined);
    await this.deps.tts.stop().catch(() => undefined);
    this.deps.stt.cancel();
    if (this.deps.chat.state.getSnapshot().busy) {
      this.deps.chat.stop();
    }
    this.chunks = [];
    this.store.update(s => ({ ...s, phase: 'idle', level: 0 }));
  }

  /** Leaving the voice screen: stop everything. */
  async cancel(): Promise<void> {
    await this.interrupt();
    this.unsubscribeTts?.();
    this.unsubscribeTts = null;
  }

  clearError(): void {
    this.store.update(s => ({
      ...s,
      phase: 'idle',
      errorCode: null,
      errorMessage: null,
      hint: null,
    }));
  }

  private async fail(turn: number, error: AppError): Promise<void> {
    if (turn !== this.turn) {
      return;
    }
    await this.deps.audio.stop().catch(() => undefined);
    this.chunks = [];
    logger.warn('voice.error', { code: error.code });
    this.store.update(s => ({
      ...s,
      phase: 'error',
      level: 0,
      errorCode: error.code,
      errorMessage: error.message,
    }));
  }
}

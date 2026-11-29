import type { InstalledSpeechFiles } from '../models/runtime/types';

/** Which platform audio effects the microphone path actually enabled. */
export interface CaptureInfo {
  readonly sampleRate: number;
  readonly noiseSuppressor: boolean;
  readonly gainControl: boolean;
  readonly echoCanceler: boolean;
}

/** Microphone capture (native). Chunks are 16 kHz mono float samples with their RMS level. */
export interface AudioCapturePort {
  start(
    sampleRate: number,
    onChunk: (samples: Float32Array, level: number) => void,
    onError: (code: string) => void,
  ): Promise<CaptureInfo>;
  stop(): Promise<void>;
}

export type TtsAvailability = 'offline' | 'online' | 'missing_data' | 'unsupported';

export type VoiceGender = 'female' | 'male';

export interface TtsVoice {
  readonly name: string;
  readonly locale: string;
  readonly offline: boolean;
  readonly gender: VoiceGender | 'unknown';
}

export interface TtsInfo {
  readonly ready: boolean;
  readonly engine: string;
  readonly languages: Readonly<Record<string, TtsAvailability>>;
  readonly voices?: readonly TtsVoice[];
}

export type TtsEvent = 'start' | 'done' | 'stopped' | 'error';

/** Text-to-speech through the phone's engine (native). */
export interface TtsPort {
  info(): Promise<TtsInfo>;
  /** Resolves "OK" or a reason code; the utterance's progress arrives through onEvent. */
  speak(
    text: string,
    languageTag: string,
    rate: number,
    utteranceId: string,
    flush: boolean,
    gender?: VoiceGender,
  ): Promise<string>;
  stop(): Promise<void>;
  onEvent(listener: (utteranceId: string, event: TtsEvent) => void): () => void;
  /** Opens the system installer for voice data; false when the phone has none. */
  installData(): Promise<boolean>;
}

export interface SpeechSegment {
  /** Seconds. */
  readonly start: number;
  readonly end: number;
}

/** On-device speech recognition (Whisper + FSMN VAD through ExecuTorch). */
export interface SpeechToTextPort {
  loadedModelId(): string | null;
  load(files: InstalledSpeechFiles): Promise<void>;
  unload(): Promise<void>;
  /** Speech regions in 16 kHz mono audio. */
  detectSpeech(samples: Float32Array): Promise<SpeechSegment[]>;
  /** Transcript of 16 kHz mono audio in the given Whisper language ("en", "hi", "ur"). */
  transcribe(samples: Float32Array, language: string): Promise<string>;
  cancel(): void;
}

/** Microphone permission (Android runtime permission). */
export interface PermissionPort {
  /** Asks if needed; resolves true when granted. */
  requestMicrophone(): Promise<boolean>;
}

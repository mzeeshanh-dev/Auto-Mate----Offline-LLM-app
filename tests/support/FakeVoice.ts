import type { InstalledSpeechFiles } from '../../src/modules/models/runtime/types';
import type {
  AudioCapturePort,
  CaptureInfo,
  PermissionPort,
  SpeechSegment,
  SpeechToTextPort,
  TtsEvent,
  TtsInfo,
  TtsPort,
} from '../../src/modules/voice/ports';

/** Scriptable microphone: tests push chunks with a chosen RMS level. */
export class FakeAudio implements AudioCapturePort {
  started = 0;
  stopped = 0;
  running = false;
  failStartWith: string | null = null;
  private onChunk: ((s: Float32Array, level: number) => void) | null = null;
  private onError: ((code: string) => void) | null = null;

  async start(
    _rate: number,
    onChunk: (s: Float32Array, level: number) => void,
    onError: (code: string) => void,
  ): Promise<CaptureInfo> {
    if (this.failStartWith) {
      throw new Error(this.failStartWith);
    }
    this.started++;
    this.running = true;
    this.onChunk = onChunk;
    this.onError = onError;
    return { sampleRate: 16000, noiseSuppressor: true, gainControl: true, echoCanceler: false };
  }

  async stop(): Promise<void> {
    this.stopped++;
    this.running = false;
    this.onChunk = null;
  }

  /** Pushes `count` 100 ms chunks at the given level. */
  push(level: number, count = 1): void {
    for (let i = 0; i < count && this.onChunk; i++) {
      this.onChunk(new Float32Array(1600).fill(level), level);
    }
  }

  error(code: string): void {
    this.onError?.(code);
  }
}

export class FakeStt implements SpeechToTextPort {
  loaded: string | null = null;
  loads = 0;
  transcript = 'hello there';
  segments: SpeechSegment[] = [{ start: 0.3, end: 1.5 }];
  languages: string[] = [];
  audioLengths: number[] = [];
  cancelled = 0;
  failTranscribe = false;

  loadedModelId() {
    return this.loaded;
  }
  async load(files: InstalledSpeechFiles) {
    this.loads++;
    this.loaded = files.modelId;
  }
  async unload() {
    this.loaded = null;
  }
  async detectSpeech() {
    return this.segments;
  }
  async transcribe(samples: Float32Array, language: string) {
    if (this.failTranscribe) {
      throw new Error('boom');
    }
    this.languages.push(language);
    this.audioLengths.push(samples.length);
    return this.transcript;
  }
  cancel() {
    this.cancelled++;
  }
}

export class FakeTts implements TtsPort {
  spoken: Array<{ text: string; tag: string; flush: boolean; id: string; gender?: string }> = [];
  stops = 0;
  /** Finish utterances immediately (start + done) when true. */
  autoFinish = true;
  languages: TtsInfo['languages'] = { 'en-US': 'offline', 'en-IN': 'offline', 'hi-IN': 'offline' };
  private listeners = new Set<(id: string, e: TtsEvent) => void>();

  async info(): Promise<TtsInfo> {
    return { ready: true, engine: 'fake', languages: this.languages };
  }
  async speak(
    text: string,
    tag: string,
    _rate: number,
    id: string,
    flush: boolean,
    gender?: 'female' | 'male',
  ) {
    this.spoken.push({ text, tag, flush, id, gender });
    if (this.autoFinish) {
      setTimeout(() => {
        this.emit(id, 'start');
        this.emit(id, 'done');
      }, 0);
    }
    return 'OK';
  }
  async stop() {
    this.stops++;
  }
  installs = 0;
  async installData() {
    this.installs++;
    return true;
  }
  onEvent(listener: (id: string, e: TtsEvent) => void) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  emit(id: string, e: TtsEvent) {
    this.listeners.forEach(l => l(id, e));
  }
}

export class FakePermissions implements PermissionPort {
  granted = true;
  asked = 0;
  async requestMicrophone() {
    this.asked++;
    return this.granted;
  }
}

export function fakeVoicePlatform() {
  return {
    audio: new FakeAudio(),
    stt: new FakeStt(),
    tts: new FakeTts(),
    permissions: new FakePermissions(),
  };
}

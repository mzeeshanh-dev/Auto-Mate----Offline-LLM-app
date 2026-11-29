import { DeviceEventEmitter, PermissionsAndroid, Platform } from 'react-native';
import { z } from 'zod';
import { AppError } from '../../core/errors/AppError';
import NativeAutoMate from '../native/specs/NativeAutoMate';
import { base64ToBytes, pcm16ToFloat32 } from '../../modules/voice/audio/pcm';
import type {
  AudioCapturePort,
  PermissionPort,
  TtsEvent,
  TtsInfo,
  TtsPort,
  VoiceGender,
} from '../../modules/voice/ports';

function native() {
  if (!NativeAutoMate) {
    throw new AppError('UNKNOWN', 'AutoMateNative module is not available in this build');
  }
  return NativeAutoMate;
}

const CaptureInfoSchema = z.object({
  sampleRate: z.number(),
  noiseSuppressor: z.boolean(),
  gainControl: z.boolean(),
  echoCanceler: z.boolean(),
});

const TtsInfoSchema = z.object({
  ready: z.boolean(),
  engine: z.string().default(''),
  languages: z
    .record(z.string(), z.enum(['offline', 'online', 'missing_data', 'unsupported']))
    .default({}),
  voices: z
    .array(
      z.object({
        name: z.string().max(200),
        locale: z.string().max(20),
        offline: z.boolean(),
        gender: z.enum(['female', 'male', 'unknown']),
      }),
    )
    .max(200)
    .default([]),
});

/** Microphone capture through the native module; audio stays in memory. */
export class NativeAudioCapture implements AudioCapturePort {
  private subs: Array<{ remove(): void }> = [];

  async start(
    sampleRate: number,
    onChunk: (samples: Float32Array, level: number) => void,
    onError: (code: string) => void,
  ) {
    this.removeListeners();
    this.subs.push(
      DeviceEventEmitter.addListener('AutoMateAudio', (e: { data?: string; level?: number }) => {
        if (typeof e?.data !== 'string') {
          return;
        }
        try {
          onChunk(pcm16ToFloat32(base64ToBytes(e.data)), typeof e.level === 'number' ? e.level : 0);
        } catch {
          // A corrupt chunk is dropped; the turn continues.
        }
      }),
      DeviceEventEmitter.addListener('AutoMateAudioError', (e: { code?: string }) =>
        onError(typeof e?.code === 'string' ? e.code : 'MIC_ERROR'),
      ),
    );
    try {
      const raw = await native().startAudioCapture(sampleRate);
      return CaptureInfoSchema.parse(JSON.parse(raw));
    } catch (e) {
      this.removeListeners();
      throw e;
    }
  }

  async stop() {
    this.removeListeners();
    await native().stopAudioCapture();
  }

  private removeListeners() {
    this.subs.forEach(s => s.remove());
    this.subs = [];
  }
}

/** Text-to-speech through the phone's TTS engine. */
export class NativeTts implements TtsPort {
  async info(): Promise<TtsInfo> {
    const parsed = TtsInfoSchema.safeParse(JSON.parse(await native().ttsInfo()));
    return parsed.success ? parsed.data : { ready: false, engine: '', languages: {} };
  }

  speak(
    text: string,
    languageTag: string,
    rate: number,
    utteranceId: string,
    flush: boolean,
    gender: VoiceGender = 'female',
  ) {
    return native().ttsSpeak(text, languageTag, rate, utteranceId, flush, gender);
  }

  stop() {
    return native().ttsStop();
  }

  installData() {
    return native().ttsInstallData();
  }

  onEvent(listener: (utteranceId: string, event: TtsEvent) => void) {
    const sub = DeviceEventEmitter.addListener(
      'AutoMateTts',
      (e: { id?: string; event?: string }) => {
        if (
          typeof e?.id === 'string' &&
          (e.event === 'start' ||
            e.event === 'done' ||
            e.event === 'stopped' ||
            e.event === 'error')
        ) {
          listener(e.id, e.event);
        }
      },
    );
    return () => sub.remove();
  }
}

export const androidPermissions: PermissionPort = {
  async requestMicrophone() {
    if (Platform.OS !== 'android') {
      return false;
    }
    const permission = PermissionsAndroid.PERMISSIONS.RECORD_AUDIO;
    if (await PermissionsAndroid.check(permission)) {
      return true;
    }
    const result = await PermissionsAndroid.request(permission, {
      title: 'Microphone',
      message:
        'Auto Mate needs the microphone to hear you. Speech is recognised on this phone and is never uploaded or saved as audio.',
      buttonPositive: 'Allow',
      buttonNegative: 'Not now',
    });
    return result === PermissionsAndroid.RESULTS.GRANTED;
  },
};

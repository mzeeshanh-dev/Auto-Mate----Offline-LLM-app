/**
 * Speech to text through Groq's Whisper (large-v3 / large-v3-turbo), which is
 * far more accurate than the small on-device Whisper, especially for Urdu.
 *
 * Roman Urdu: Whisper writes Urdu in Urdu script, so the transcript is turned
 * into Roman Urdu by a small fast Groq model (with the on-device romaniser as
 * the fallback). The API key never enters JavaScript: the native module reads
 * it from the Keystore-backed store by name.
 */
import { z } from 'zod';
import { logger } from '../../core/logging/logger';
import type { SettingsService } from '../settings/SettingsService';
import type { VoiceLanguage } from '../settings/types';
import { hasIndicScript, toRomanUrdu } from '../voice/text/romanUrdu';
import type { GroqClient } from './GroqClient';
import type { GroqKeyPool, RateHeaders } from './GroqKeyPool';

export interface CloudTranscriber {
  available(): boolean;
  /** Text in English or Roman Urdu, or null to fall back to on-device Whisper. */
  transcribe(samples: Float32Array, language: VoiceLanguage): Promise<string | null>;
}

export type NativeGroqTranscribe = (
  secretName: string,
  pcm16Base64: string,
  model: string,
  language: string,
  prompt: string,
) => Promise<string>;

const NativeResultSchema = z.object({
  status: z.number(),
  body: z.string(),
  headers: z.record(z.string(), z.string()).default({}),
});
const BodySchema = z.object({ text: z.string().max(10_000) });

/** 16 kHz float samples → little-endian PCM16 → base64. */
/* eslint-disable no-bitwise -- little-endian PCM16 encoding */
export function pcm16Base64(samples: Float32Array): string {
  const bytes = new Uint8Array(samples.length * 2);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]!));
    const v = s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff);
    bytes[i * 2] = v & 0xff;
    bytes[i * 2 + 1] = (v >> 8) & 0xff;
    /* eslint-enable no-bitwise */
  }
  let binary = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

const ROMANISE_PROMPT =
  'Rewrite the user text, which is spoken Urdu, in natural Pakistani Roman Urdu (Urdu written in English letters, for example "aap kaise hain", "mujhe batao"). Keep English words in English. Output only the rewritten text, nothing else.';

export class GroqSpeech implements CloudTranscriber {
  constructor(
    private readonly pool: GroqKeyPool,
    private readonly client: GroqClient,
    private readonly settings: SettingsService,
    private readonly nativeTranscribe: NativeGroqTranscribe,
    private readonly isOnline: () => boolean,
  ) {}

  available(): boolean {
    return this.settings.current.cloudEnabled && this.isOnline() && this.pool.hasUsableKey();
  }

  async transcribe(samples: Float32Array, language: VoiceLanguage): Promise<string | null> {
    const audio = pcm16Base64(samples);
    for (let attempt = 0; attempt < 2; attempt++) {
      const lease = await this.pool.lease();
      if (!lease) {
        return null;
      }
      let raw: string;
      try {
        raw = await this.nativeTranscribe(
          lease.secretName,
          audio,
          this.settings.current.cloudSttModel,
          language === 'roman-ur' ? 'ur' : 'en',
          '',
        );
      } catch {
        logger.warn('groq.stt_unreachable');
        return null;
      }
      const result = NativeResultSchema.safeParse(JSON.parse(raw));
      if (!result.success) {
        return null;
      }
      const { status, body, headers } = result.data;
      await this.pool.report(lease.id, { status, tokens: 0, headers: headers as RateHeaders });
      if (status === 200) {
        const parsed = BodySchema.safeParse(safeJson(body));
        if (!parsed.success) {
          return null;
        }
        const text = parsed.data.text.trim();
        return language === 'roman-ur' || hasIndicScript(text) ? this.romanise(text) : text;
      }
      logger.warn('groq.stt_failed', { status });
      if (status !== 429 && status !== 401 && status < 500) {
        return null;
      }
    }
    return null;
  }

  private async romanise(text: string): Promise<string> {
    if (!hasIndicScript(text)) {
      return text;
    }
    try {
      const completion = await this.client.complete({
        model: this.settings.current.cloudFastModel,
        messages: [
          { role: 'system', content: ROMANISE_PROMPT },
          { role: 'user', content: text },
        ],
        temperature: 0,
        maxTokens: 400,
      });
      const roman = completion.content.trim();
      // Accept only Latin-script output; otherwise use the on-device romaniser.
      if (roman && !hasIndicScript(roman) && roman.length < text.length * 4 + 40) {
        return roman;
      }
    } catch {
      // fall through
    }
    return toRomanUrdu(text);
  }
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

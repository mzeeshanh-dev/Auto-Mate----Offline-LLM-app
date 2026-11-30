import type { VoiceLanguage } from '../settings/types';
import { concat, keepSegments, normalise } from './audio/pcm';
import type { SpeechToTextPort } from './ports';
import { hasIndicScript, toRomanUrdu } from './text/romanUrdu';
import { cleanTranscript } from './text/transcriptFilter';
import type { CloudTranscriber } from '../cloud/GroqSpeech';
import { logger } from '../../core/logging/logger';

export const SAMPLE_RATE = 16000;
/** Audio kept around each detected speech segment (seconds), so word edges are not clipped. */
const SEGMENT_PAD_S = 0.15;
/** Shorter than this after trimming is not worth transcribing (seconds). */
const MIN_SPEECH_S = 0.35;

/** Whisper language used for each app voice language. */
export function whisperLanguageFor(language: VoiceLanguage): string {
  // Spoken Urdu and Hindi are the same everyday language; Whisper's Hindi path
  // recognises it more accurately, and the Devanagari output romanises cleanly.
  return language === 'roman-ur' ? 'hi' : 'en';
}

export type TranscriptionResult =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly hint: 'no_speech' | 'not_understood' };

/**
 * Recorded chunks → text the user would write: VAD trims to speech, quiet audio
 * is normalised, Whisper transcribes, hallucinations are rejected, and Indic
 * script is written back in Roman letters (the app never shows Urdu/Hindi script).
 */
export async function transcribeRecording(
  stt: SpeechToTextPort,
  chunks: readonly Float32Array[],
  language: VoiceLanguage,
  cloud?: CloudTranscriber | null,
): Promise<TranscriptionResult> {
  const recorded = concat(chunks);
  const segments = await stt.detectSpeech(recorded);
  const padded = segments.map(seg => ({
    start: Math.max(0, seg.start - SEGMENT_PAD_S),
    end: seg.end + SEGMENT_PAD_S,
  }));
  const speech = keepSegments(recorded, SAMPLE_RATE, padded);
  if (speech.length < MIN_SPEECH_S * SAMPLE_RATE) {
    return { ok: false, hint: 'no_speech' };
  }
  const clean = normalise(speech);
  // Groq's large Whisper first (much more accurate); on-device Whisper as the fallback.
  let raw: string | null = null;
  if (cloud?.available()) {
    raw = await cloud.transcribe(clean, language).catch(() => null);
    logger.info('voice.stt_source', { cloud: raw !== null });
  }
  if (raw === null) {
    raw = await stt.transcribe(clean, whisperLanguageFor(language));
  }
  const cleaned = cleanTranscript(raw);
  if (cleaned.rejected) {
    return { ok: false, hint: cleaned.rejected === 'empty' ? 'no_speech' : 'not_understood' };
  }
  const text = hasIndicScript(cleaned.text) ? toRomanUrdu(cleaned.text) : cleaned.text;
  return { ok: true, text };
}

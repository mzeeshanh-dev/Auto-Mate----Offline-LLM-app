/**
 * Translation through MyMemory (https://mymemory.translated.net), a free
 * translation API that needs no key. It is used, only when the user turns it
 * on, to bridge Roman Urdu and English: the on-device model understands and
 * answers English far better than Urdu at 0.6B–1.7B parameters.
 *
 * Privacy: the text being translated is sent to MyMemory. Nothing else is
 * (no email, no identifiers); requests carry no cookies. The anonymous free
 * limit is about 5,000 characters a day; when it is used up the caller falls
 * back to answering without translation.
 *
 * The response is untrusted data: only the translated string is read, its
 * length is bounded, and it is shown as text (never executed or followed).
 */
import { z } from 'zod';
import { logger } from '../../core/logging/logger';

export type TranslationLanguage = 'en' | 'ur';

export interface TranslatorPort {
  /** Returns the translation, or null if the service is unavailable or over its limit. */
  translate(
    text: string,
    from: TranslationLanguage,
    to: TranslationLanguage,
  ): Promise<string | null>;
}

const ENDPOINT = 'https://api.mymemory.translated.net/get';
/** MyMemory rejects queries over 500 bytes. */
const MAX_QUERY_BYTES = 480;
const TIMEOUT_MS = 8_000;
const MAX_TEXT_CHARS = 2_500;

const ResponseSchema = z.object({
  responseStatus: z.union([z.number(), z.string()]),
  quotaFinished: z.boolean().nullable().optional(),
  responseData: z.object({ translatedText: z.string().max(4000) }),
});

function utf8Bytes(s: string): number {
  let n = 0;
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    n += c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4;
  }
  return n;
}

/** Splits text into pieces that fit one request, preferring sentence boundaries. */
export function splitForTranslation(text: string, maxBytes = MAX_QUERY_BYTES): string[] {
  const sentences = text.match(/[^.!?۔؟]+[.!?۔؟]*\s*/g) ?? [text];
  const out: string[] = [];
  let current = '';
  for (const sentence of sentences) {
    if (utf8Bytes(current + sentence) <= maxBytes) {
      current += sentence;
      continue;
    }
    if (current.trim()) {
      out.push(current.trim());
    }
    current = '';
    if (utf8Bytes(sentence) <= maxBytes) {
      current = sentence;
    } else {
      // A single very long sentence: cut on spaces.
      let piece = '';
      for (const word of sentence.split(/\s+/)) {
        if (utf8Bytes(`${piece} ${word}`) > maxBytes && piece) {
          out.push(piece.trim());
          piece = '';
        }
        piece += ` ${word}`;
      }
      current = piece;
    }
  }
  if (current.trim()) {
    out.push(current.trim());
  }
  return out;
}

const LIST_PREFIX = /^(\s*(?:[-*+]|\d+[.)]|#{1,6})\s+)/;

export class MyMemoryTranslator implements TranslatorPort {
  private exhaustedUntil = 0;

  constructor(
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly now: () => number = Date.now,
  ) {}

  async translate(
    text: string,
    from: TranslationLanguage,
    to: TranslationLanguage,
  ): Promise<string | null> {
    if (from === to || !text.trim()) {
      return text;
    }
    if (this.now() < this.exhaustedUntil || text.length > MAX_TEXT_CHARS) {
      return null;
    }
    // Translate line by line so markdown list markers and headings survive.
    const lines = text.split('\n');
    const out: string[] = [];
    for (const line of lines) {
      const prefix = LIST_PREFIX.exec(line)?.[1] ?? '';
      const body = line
        .slice(prefix.length)
        .replace(/\*\*|__/g, '')
        .trim();
      if (!/[\p{L}]/u.test(body)) {
        out.push(line);
        continue;
      }
      const pieces: string[] = [];
      for (const piece of splitForTranslation(body)) {
        const translated = await this.request(piece, from, to);
        if (translated === null) {
          return null;
        }
        pieces.push(translated);
      }
      out.push(prefix + pieces.join(' '));
    }
    return out.join('\n');
  }

  private async request(
    q: string,
    from: TranslationLanguage,
    to: TranslationLanguage,
  ): Promise<string | null> {
    const url = `${ENDPOINT}?q=${encodeURIComponent(q)}&langpair=${from}|${to}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const res = await this.fetchImpl(url, {
        signal: controller.signal,
        credentials: 'omit',
        headers: { Accept: 'application/json' },
      });
      if (res.status === 429) {
        this.markExhausted();
        return null;
      }
      if (!res.ok) {
        logger.warn('translate.http_error', { status: res.status });
        return null;
      }
      const parsed = ResponseSchema.safeParse(await res.json());
      if (!parsed.success) {
        logger.warn('translate.bad_response');
        return null;
      }
      const { responseStatus, quotaFinished, responseData } = parsed.data;
      const translated = responseData.translatedText.trim();
      if (quotaFinished || /MYMEMORY WARNING/i.test(translated)) {
        this.markExhausted();
        return null;
      }
      if (Number(responseStatus) !== 200 || !translated) {
        logger.warn('translate.refused', { status: String(responseStatus) });
        return null;
      }
      return decodeEntities(translated);
    } catch {
      logger.warn('translate.unreachable');
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  private markExhausted(): void {
    logger.warn('translate.daily_limit');
    // The free quota resets daily; try again in an hour rather than on every message.
    this.exhaustedUntil = this.now() + 60 * 60 * 1000;
  }
}

function decodeEntities(s: string): string {
  return s
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

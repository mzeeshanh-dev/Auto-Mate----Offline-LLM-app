/**
 * Turns a (streamed) assistant reply into clean sentences for text-to-speech.
 *
 * Markdown, code, links, citation markers and emoji are not spoken. Complete
 * sentences are released as soon as they arrive, so speech starts while the
 * model is still generating instead of after the whole reply.
 */

const EMOJI = /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{FE0F}\u{200D}]/gu;

/** Strips formatting that should not be read aloud. */
export function toSpeakable(markdown: string): string {
  return (
    markdown
      // fenced and inline code
      .replace(/```[\s\S]*?(```|$)/g, ' ')
      .replace(/`([^`]*)`/g, '$1')
      // images and links: keep the link text
      .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      // bare URLs
      .replace(/\bhttps?:\/\/\S+/gi, ' ')
      // citation markers like [1] or [2][3]
      .replace(/\s*\[\d{1,2}\]/g, '')
      // headings, quotes, list bullets, table pipes
      .replace(/^\s{0,3}#{1,6}\s+/gm, '')
      .replace(/^\s*>\s?/gm, '')
      .replace(/^\s*[-*+]\s+/gm, '')
      .replace(/^\s*\d+[.)]\s+/gm, '')
      .replace(/\|/g, ' ')
      // emphasis markers
      .replace(/(\*\*|__|\*|_|~~)(?=\S)([\s\S]*?\S)\1/g, '$2')
      .replace(EMOJI, '')
      .replace(/[ \t]+/g, ' ')
      .replace(/\n{2,}/g, '\n')
      .trim()
  );
}

/** Sentence end: . ! ? (or Urdu/Hindi full stops) followed by space/newline, or a line break. */
const BOUNDARY = /([.!?।۔]+)(\s+)|\n+/g;

/** Accumulates streamed text and yields complete, speakable sentences. */
export class SentenceChunker {
  private buffer = '';
  private emittedUpTo = 0;
  private insideCode = false;

  constructor(private readonly minChars = 24) {}

  /** Feed the full text so far (not a delta); returns newly completed sentences. */
  update(fullText: string): string[] {
    this.buffer = fullText;
    const pending = this.buffer.slice(this.emittedUpTo);
    // Do not speak while inside an unfinished code block.
    const fences = (this.buffer.slice(0, this.emittedUpTo).match(/```/g)?.length ?? 0) % 2 === 1;
    this.insideCode = fences;
    const out: string[] = [];
    let lastCut = 0;
    let m: RegExpExecArray | null;
    BOUNDARY.lastIndex = 0;
    while ((m = BOUNDARY.exec(pending)) !== null) {
      const cut = m.index + m[0].length;
      const candidate = pending.slice(lastCut, cut);
      if (toSpeakable(candidate).length >= this.minChars || m[0].startsWith('\n')) {
        out.push(candidate);
        lastCut = cut;
      }
    }
    this.emittedUpTo += lastCut;
    return this.insideCode ? [] : out.map(toSpeakable).filter(s => /[\p{L}\p{N}]/u.test(s));
  }

  /** Remaining text when the reply is complete. */
  flush(): string[] {
    const rest = toSpeakable(this.buffer.slice(this.emittedUpTo));
    this.emittedUpTo = this.buffer.length;
    return /[\p{L}\p{N}]/u.test(rest) ? [rest] : [];
  }

  reset(): void {
    this.buffer = '';
    this.emittedUpTo = 0;
    this.insideCode = false;
  }
}

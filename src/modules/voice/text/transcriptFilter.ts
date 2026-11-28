/**
 * Cleans Whisper output before it is treated as the user's words.
 *
 * Whisper is known to "hallucinate" on silence and noise: it emits caption
 * boilerplate it saw in training data ("Thank you for watching", "[Music]",
 * "Subtitles by …") or loops one phrase. Those must never be sent to the
 * assistant as if the user had said them.
 */

/** Non-speech annotations: [Music], (applause), *coughs*, ♪ … */
const ANNOTATION = /\[[^\]]*\]|\([^)]*\)|\*[^*]*\*|[♪♫]+/g;

/** Caption boilerplate that is a whole transcript on its own when nothing was said. */
const BOILERPLATE: readonly RegExp[] = [
  /^(thank you|thanks)( so much)?( for watching| for listening)?[.!]*$/i,
  /^(please )?(like and )?subscribe( to (my|the|our) channel)?[.!]*$/i,
  /^(subtitles?|captions?|transcri(pt|bed)|translated)( by| from)? .{0,60}$/i,
  /^(you|bye|okay|ok|so|um+|uh+|hmm+)[.!?]*$/i,
  /^(amara\.org|www\.\S+)$/i,
  /^(शुक्रिया|धन्यवाद)[।.!]*$/,
  /^(sub(scribe)?|like|share)[.!]*$/i,
];

/** Collapses a phrase repeated back to back (greedy-decoding loop) to one occurrence. */
export function collapseRepeats(text: string): string {
  const words = text.split(/\s+/).filter(Boolean);
  for (let size = 1; size <= Math.min(8, Math.floor(words.length / 3)); size++) {
    const out: string[] = [];
    let i = 0;
    while (i < words.length) {
      const chunk = words
        .slice(i, i + size)
        .join(' ')
        .toLowerCase();
      let repeats = 1;
      while (
        i + (repeats + 1) * size <= words.length &&
        words
          .slice(i + repeats * size, i + (repeats + 1) * size)
          .join(' ')
          .toLowerCase() === chunk
      ) {
        repeats++;
      }
      out.push(...words.slice(i, i + size));
      // Keep a genuine double ("very very"), drop the rest of a loop.
      if (repeats === 2) {
        out.push(...words.slice(i + size, i + 2 * size));
      }
      i += repeats * size;
    }
    if (out.length < words.length) {
      return collapseRepeats(out.join(' '));
    }
  }
  return words.join(' ');
}

export interface FilterResult {
  readonly text: string;
  /** Why the transcript was discarded, or null when it is usable. */
  readonly rejected: 'empty' | 'non_speech' | 'boilerplate' | null;
}

export function cleanTranscript(raw: string): FilterResult {
  const stripped = raw.replace(ANNOTATION, ' ').replace(/\s+/g, ' ').trim();
  if (!stripped) {
    return { text: '', rejected: raw.trim() ? 'non_speech' : 'empty' };
  }
  if (!/[\p{L}\p{N}]/u.test(stripped)) {
    return { text: '', rejected: 'non_speech' };
  }
  const text = collapseRepeats(stripped);
  if (BOILERPLATE.some(re => re.test(text))) {
    return { text: '', rejected: 'boilerplate' };
  }
  return { text, rejected: null };
}

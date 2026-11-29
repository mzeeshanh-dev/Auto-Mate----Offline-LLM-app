/**
 * Makes the assistant refer to itself in the grammatical gender of the chosen
 * voice. In Urdu/Hindi the verb carries the speaker's gender: a female voice
 * must say "main madad kar sakti hoon", a male voice "kar sakta hoon".
 *
 * Only first-person singular forms are changed: verbs directly followed by
 * "hoon"/"hun" (which is only used with "main"), and the first-person future
 * ending "-unga/-oongi" (karunga, karoongi). Other sentences are untouched, so
 * what the assistant says about other people keeps its gender.
 */
import type { VoiceGender } from '../ports';

type Rule = readonly [RegExp, string];

const ROMAN_TO_FEMALE: readonly Rule[] = [
  // "kar sakta hoon", "chahta hun", "karta hu" → -ti
  [/\b([a-z]+?)ta(\s+)(hoon|hun|hu|hoo)\b/gi, '$1ti$2$3'],
  // "raha hoon", "gaya hoon", "chuka hoon", "aaya hoon"
  [/\braha(\s+)(hoon|hun|hu|hoo)\b/gi, 'rahi$1$2'],
  [/\bgaya(\s+)(hoon|hun|hu|hoo)\b/gi, 'gayi$1$2'],
  [/\bchuka(\s+)(hoon|hun|hu|hoo)\b/gi, 'chuki$1$2'],
  [/\baaya(\s+)(hoon|hun|hu|hoo)\b/gi, 'aayi$1$2'],
  // First-person future: karunga, karoonga, dunga, bataunga
  [/\b([a-z]+?)(unga|oonga|onga)\b/gi, '$1__F_$2'],
];
const ROMAN_TO_MALE: readonly Rule[] = [
  [/\b([a-z]+?)ti(\s+)(hoon|hun|hu|hoo)\b/gi, '$1ta$2$3'],
  [/\brahi(\s+)(hoon|hun|hu|hoo)\b/gi, 'raha$1$2'],
  [/\bgayi(\s+)(hoon|hun|hu|hoo)\b/gi, 'gaya$1$2'],
  [/\bchuki(\s+)(hoon|hun|hu|hoo)\b/gi, 'chuka$1$2'],
  [/\baayi(\s+)(hoon|hun|hu|hoo)\b/gi, 'aaya$1$2'],
  [/\b([a-z]+?)(ungi|oongi|ongi)\b/gi, '$1__M_$2'],
];

// Urdu script: تا ہوں / رہا ہوں / گیا ہوں / وں گا
const URDU_TO_FEMALE: readonly Rule[] = [
  [/(\S+)تا(\s+)ہوں/g, '$1تی$2ہوں'],
  [/رہا(\s+)ہوں/g, 'رہی$1ہوں'],
  [/گیا(\s+)ہوں/g, 'گئی$1ہوں'],
  [/چکا(\s+)ہوں/g, 'چکی$1ہوں'],
  [/(\S+)وں(\s+)گا(?=[\s۔،؟!.,?]|$)/g, '$1وں$2گی'],
];
const URDU_TO_MALE: readonly Rule[] = [
  [/(\S+)تی(\s+)ہوں/g, '$1تا$2ہوں'],
  [/رہی(\s+)ہوں/g, 'رہا$1ہوں'],
  [/گئی(\s+)ہوں/g, 'گیا$1ہوں'],
  [/چکی(\s+)ہوں/g, 'چکا$1ہوں'],
  [/(\S+)وں(\s+)گی(?=[\s۔،؟!.,?]|$)/g, '$1وں$2گا'],
];

const FUTURE_SWAP: Record<string, Record<string, string>> = {
  F: { unga: 'ungi', oonga: 'oongi', onga: 'ongi' },
  M: { ungi: 'unga', oongi: 'oonga', ongi: 'onga' },
};

function keepCase(original: string, replacement: string): string {
  return original === original.toUpperCase() && original !== original.toLowerCase()
    ? replacement.toUpperCase()
    : replacement;
}

/** Rewrites the assistant's first-person verbs to match the voice gender. */
export function alignSelfGender(text: string, gender: VoiceGender): string {
  const rules =
    gender === 'female'
      ? [...ROMAN_TO_FEMALE, ...URDU_TO_FEMALE]
      : [...ROMAN_TO_MALE, ...URDU_TO_MALE];
  let out = text;
  for (const [pattern, replacement] of rules) {
    out = out.replace(pattern, replacement);
  }
  return out.replace(/__([FM])_([a-z]+)/gi, (_m, g: string, ending: string) =>
    keepCase(ending, FUTURE_SWAP[g]![ending.toLowerCase()] ?? ending),
  );
}

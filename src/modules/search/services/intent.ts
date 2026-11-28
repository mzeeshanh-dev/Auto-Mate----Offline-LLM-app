/**
 * Decides whether a message needs web research. Rule-based on purpose:
 * deterministic, testable, instant, and it does not rely on the small model's
 * self-assessed confidence (brief §9). Conversational messages stay local.
 */

export interface IntentResult {
  readonly needsWeb: boolean;
  readonly explicit: boolean;
  readonly query: string;
  readonly reason: 'explicit' | 'current_info' | 'local';
}

const EXPLICIT = [
  /\b(search|look\s*up|google|browse|research)\b.*\b(web|internet|online|for)\b/i,
  /\b(search|google|look\s*up)\s+(the\s+)?(web|internet|online)\b/i,
  /^\s*(search|google|look\s*up|find online)\b/i,
  /\b(check|verify)\b.*\b(online|on the (web|internet))\b/i,
  /\bwith (sources|citations)\b/i,
  /\bcite (your )?sources\b/i,
];

const CURRENT = [
  /\b(latest|newest|recent|recently|current|currently|up[- ]to[- ]date|right now|today|tonight|yesterday|this (week|month|year)|breaking)\b/i,
  /\b(news|headlines)\b/i,
  /\b(price|prices|cost of|exchange rate|stock|share price|bitcoin|crypto)\b/i,
  /\b(weather|forecast|temperature in)\b/i,
  /\b(score|who won|results? of|standings|fixtures)\b/i,
  /\b(release date|release notes?|released|launch(ed)?|version \d|changelog|deprecated)\b/i,
  /\bwhat(?:'s| is| has)? (?:new|changed) in\b/i,
  /\b(election|president|prime minister|ceo of)\b/i,
  /\b20(2[4-9]|3\d)\b/,
];

const SMALL_TALK =
  /^\s*(hi|hello|hey|salam|assalam|thanks|thank you|ok|okay|good (morning|evening|night)|how are you|who are you|what can you do)\b[\s!?.]*$/i;

/** Requests that are clearly offline tasks even if they contain a "current" word. */
const LOCAL_TASK =
  /\b(translate|rewrite|rephrase|summari[sz]e (this|the following)|fix (this|my) (code|grammar)|write (a|an|me)|poem|story|joke|explain (this|the following) code)\b/i;

const FILLER =
  /^\s*(please\s+)?(can you\s+|could you\s+)?(search|look\s*up|google|research|browse|find)\s+(the\s+)?(web|internet|online)?\s*(for|about|on)?\s*[:,-]?\s*/i;

export function buildQuery(text: string): string {
  const stripped = text.replace(FILLER, '').replace(/\s+/g, ' ').trim();
  const q = (stripped || text.trim()).replace(/[?!.]+$/, '');
  return q.slice(0, 200);
}

export function classifyIntent(text: string): IntentResult {
  const t = text.trim();
  if (!t || SMALL_TALK.test(t)) {
    return { needsWeb: false, explicit: false, query: '', reason: 'local' };
  }
  if (EXPLICIT.some(r => r.test(t))) {
    return { needsWeb: true, explicit: true, query: buildQuery(t), reason: 'explicit' };
  }
  if (LOCAL_TASK.test(t)) {
    return { needsWeb: false, explicit: false, query: '', reason: 'local' };
  }
  if (CURRENT.some(r => r.test(t))) {
    return { needsWeb: true, explicit: false, query: buildQuery(t), reason: 'current_info' };
  }
  return { needsWeb: false, explicit: false, query: '', reason: 'local' };
}

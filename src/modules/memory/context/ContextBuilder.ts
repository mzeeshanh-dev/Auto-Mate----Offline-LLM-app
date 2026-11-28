import { AppError } from '../../../core/errors/AppError';
import type { Message } from '../../chat/types';
import type { PromptMessage } from '../../models/runtime/types';
import { estimateMessageTokens } from './tokenBudget';

export interface ContextInput {
  readonly systemPrompt: string;
  /** Prior turns, chronological, excluding the new user message. */
  readonly history: readonly Message[];
  readonly userMessage: string;
  readonly promptBudgetTokens: number;
  readonly summary?: { readonly content: string; readonly coversUntilSeq: number } | null;
  readonly memories?: readonly string[];
  /** Already-sanitised, delimited evidence block from web research. */
  readonly evidence?: string | null;
  readonly countTokens?: (text: string) => number;
  /**
   * Upper bound on history messages sent to the model (newest kept). Small
   * models answer faster and copy earlier replies less with a short history.
   */
  readonly maxHistoryMessages?: number;
}

export interface BuiltContext {
  readonly messages: PromptMessage[];
  readonly estimatedTokens: number;
  /** Number of eligible history messages that did not fit. */
  readonly droppedCount: number;
  /** Highest seq among dropped messages (for summarisation), or null. */
  readonly droppedUntilSeq: number | null;
  readonly usedSummary: boolean;
  /** History messages excluded because they were part of a repetition loop. */
  readonly loopExcludedCount: number;
}

/** Lowercase word set used to compare replies (punctuation and digits ignored). */
function wordSet(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^\p{L}\s]/gu, ' ')
      .split(/\s+/)
      .filter(w => w.length > 1),
  );
}

/** Jaccard similarity of two word sets (0..1). */
export function similarity(a: string, b: string): number {
  const x = wordSet(a);
  const y = wordSet(b);
  if (x.size === 0 || y.size === 0) {
    return 0;
  }
  let inter = 0;
  for (const w of x) {
    if (y.has(w)) {
      inter++;
    }
  }
  return inter / (x.size + y.size - inter);
}

export const LOOP_SIMILARITY = 0.8;

/**
 * Finds assistant replies that repeat each other (for example the same refusal
 * every turn). Every member of a repeated group is returned, so the model
 * never sees the loop and cannot copy it again. The user turns that led to
 * them are dropped by the caller together with the replies.
 */
export function findRepeatedReplies(history: readonly Message[]): Set<string> {
  const replies = history.filter(m => m.role === 'assistant' && m.content.trim().length > 0);
  const repeated = new Set<string>();
  for (let i = 0; i < replies.length; i++) {
    for (let j = i + 1; j < replies.length; j++) {
      if (similarity(replies[i]!.content, replies[j]!.content) >= LOOP_SIMILARITY) {
        repeated.add(replies[i]!.id);
        repeated.add(replies[j]!.id);
      }
    }
  }
  return repeated;
}

function isEligible(m: Message): boolean {
  if (m.role === 'system') {
    return false;
  }
  if (m.status === 'error' || m.status === 'streaming') {
    return false;
  }
  return m.content.trim().length > 0;
}

/**
 * Builds the prompt for one turn within a token budget.
 *
 * Guarantees:
 * - The system prompt and the new user message are always present; if they
 *   alone do not fit, a typed error is thrown (never silently truncated).
 * - History is included newest-first as whole messages; messages are never cut.
 * - User/assistant turns are kept as pairs where possible so the model never
 *   sees an assistant reply without its question.
 * - A stored summary is used only when it covers messages that were dropped.
 * - Only data passed in is used: no cross-conversation leakage by construction.
 */
export function buildContext(input: ContextInput): BuiltContext {
  const count = input.countTokens ?? estimateMessageTokens;

  let system = input.systemPrompt;
  if (input.memories && input.memories.length > 0) {
    system +=
      '\n\nUser-approved notes about the user (use only if relevant; never invent other personal details):\n' +
      input.memories.map(m => `- ${m}`).join('\n');
  }

  const userContent = input.evidence
    ? `${input.evidence}\n\nUser question: ${input.userMessage}`
    : input.userMessage;

  const fixedTokens = count(system) + count(userContent);
  if (fixedTokens > input.promptBudgetTokens) {
    throw new AppError(
      'VALIDATION_FAILED',
      'This message is too long for the model context window. Shorten it and try again.',
      { details: { needed: fixedTokens, budget: input.promptBudgetTokens } },
    );
  }

  // Drop repetition loops: the repeated replies and the user turns right before them.
  const repeated = findRepeatedReplies(input.history.filter(isEligible));
  const loopExcluded = new Set<string>(repeated);
  input.history.forEach((m, i) => {
    const next = input.history[i + 1];
    if (m.role === 'user' && next && repeated.has(next.id)) {
      loopExcluded.add(m.id);
    }
  });
  let eligible = input.history.filter(m => isEligible(m) && !loopExcluded.has(m.id));
  if (input.maxHistoryMessages !== undefined && eligible.length > input.maxHistoryMessages) {
    eligible = eligible.slice(eligible.length - input.maxHistoryMessages);
    // Never start the window with an orphan assistant reply.
    if (eligible[0]?.role === 'assistant') {
      eligible = eligible.slice(1);
    }
  }
  let remaining = input.promptBudgetTokens - fixedTokens;

  // Reserve room for the summary block if one exists; we decide to use it after selection.
  const summaryText = input.summary
    ? `\n\nSummary of earlier parts of this conversation:\n${input.summary.content}`
    : '';
  const summaryCost = summaryText ? count(summaryText) : 0;

  const selectHistory = (budget: number): Message[] => {
    const picked: Message[] = [];
    let left = budget;
    let i = eligible.length - 1;
    while (i >= 0) {
      const current = eligible[i]!;
      // Group an assistant reply with the user message that precedes it.
      const group: Message[] = [current];
      if (current.role === 'assistant' && i > 0 && eligible[i - 1]!.role === 'user') {
        group.unshift(eligible[i - 1]!);
      }
      const cost = group.reduce((s, m) => s + count(m.content), 0);
      if (cost > left) {
        break;
      }
      picked.unshift(...group);
      left -= cost;
      i -= group.length;
    }
    return picked;
  };

  let picked = selectHistory(remaining);
  let usedSummary = false;
  if (summaryText && picked.length < eligible.length && summaryCost <= remaining) {
    const withSummary = selectHistory(remaining - summaryCost);
    const firstPickedSeq = withSummary[0]?.seq ?? Number.POSITIVE_INFINITY;
    // Use the summary only if it covers everything we are dropping.
    const droppedMaxSeq = eligible
      .filter(m => m.seq < firstPickedSeq)
      .reduce((mx, m) => Math.max(mx, m.seq), 0);
    if (input.summary && input.summary.coversUntilSeq >= droppedMaxSeq) {
      picked = withSummary;
      usedSummary = true;
      system += summaryText;
      remaining -= summaryCost;
    }
  }

  const firstSeq = picked[0]?.seq ?? Number.POSITIVE_INFINITY;
  const dropped = eligible.filter(m => m.seq < firstSeq);

  const messages: PromptMessage[] = [
    { role: 'system', content: system },
    ...picked.map(m => ({ role: m.role as 'user' | 'assistant', content: m.content })),
    { role: 'user', content: userContent },
  ];
  const estimatedTokens = messages.reduce((s, m) => s + count(m.content), 0);

  return {
    messages,
    estimatedTokens,
    droppedCount: dropped.length,
    droppedUntilSeq: dropped.length > 0 ? dropped[dropped.length - 1]!.seq : null,
    usedSummary,
    loopExcludedCount: loopExcluded.size,
  };
}

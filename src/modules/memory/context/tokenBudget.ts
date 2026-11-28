/**
 * Conservative token estimation used for context budgeting.
 *
 * Exact counts require the model tokenizer; budgeting must also work before a
 * model is loaded and must be fast, so we use a deliberately *pessimistic*
 * estimate: overestimating only means slightly less history is included,
 * underestimating could overflow the KV cache.
 *
 * - CJK / non-Latin script characters: ~1 token each.
 * - Other text: ~1 token per 3 characters (Qwen BPE averages closer to ~4 for English).
 * - Per-message overhead for chat-template control tokens.
 */
export const PER_MESSAGE_OVERHEAD = 6;

const WIDE_CHAR = /[Ѐ-ӿ֐-ۿऀ-෿฀-๿ᄀ-ᇿ぀-ヿ㐀-鿿가-힯豈-﫿]/g;

export function estimateTokens(text: string): number {
  if (!text) {
    return 0;
  }
  const wide = text.match(WIDE_CHAR)?.length ?? 0;
  const narrow = text.length - wide;
  return wide + Math.ceil(narrow / 3);
}

export function estimateMessageTokens(content: string): number {
  return estimateTokens(content) + PER_MESSAGE_OVERHEAD;
}

export interface TokenBudget {
  /** Tokens available for the prompt (system + history + new message). */
  readonly promptTokens: number;
  readonly reservedForGeneration: number;
}

/**
 * Splits the context window between prompt and generation, keeping a safety
 * margin for template tokens the estimator cannot see.
 */
export function computeBudget(
  contextTokens: number,
  maxNewTokens: number,
  safetyRatio = 0.08,
): TokenBudget {
  const safety = Math.max(32, Math.floor(contextTokens * safetyRatio));
  const reserved = Math.min(maxNewTokens, Math.floor(contextTokens / 2));
  return {
    promptTokens: Math.max(0, contextTokens - reserved - safety),
    reservedForGeneration: reserved,
  };
}

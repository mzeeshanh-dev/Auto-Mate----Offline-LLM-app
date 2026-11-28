import { logger } from '../../core/logging/logger';
import type {
  MessageRepository,
  SummaryRepository,
} from '../chat/repositories/ConversationRepository';
import type { SummaryPort } from '../chat/services/ports';
import { SUMMARY_SYSTEM_PROMPT } from '../chat/services/prompts';
import { stripThinking } from '../chat/services/thinking';
import type { InferenceEngine } from '../models/runtime/types';
import { estimateTokens } from './context/tokenBudget';

/**
 * Summarises the part of a conversation that no longer fits the context window,
 * using the same local model. Runs only when the engine is idle; never blocks
 * chat. The summary is stored per conversation and only used for that
 * conversation (no cross-conversation leakage).
 */
export class SummaryService implements SummaryPort {
  private running = false;

  constructor(
    private readonly engine: InferenceEngine,
    private readonly messages: MessageRepository,
    private readonly summaries: SummaryRepository,
    private readonly maxInputTokens = 1200,
  ) {}

  async maybeSummarize(conversationId: string, droppedUntilSeq: number): Promise<void> {
    if (this.running || this.engine.state.getSnapshot().status !== 'loaded') {
      return;
    }
    const existing = await this.summaries.latest(conversationId);
    if (existing && existing.coversUntilSeq >= droppedUntilSeq) {
      return;
    }
    this.running = true;
    try {
      const all = await this.messages.list(conversationId);
      const toSummarize = all.filter(
        m =>
          m.seq <= droppedUntilSeq &&
          m.role !== 'system' &&
          m.status !== 'error' &&
          m.content.trim(),
      );
      // Include the previous summary so information is carried forward.
      const lines: string[] = existing ? [`Earlier summary:\n${existing.content}`] : [];
      let budget = this.maxInputTokens - estimateTokens(lines.join('\n'));
      for (const m of toSummarize.filter(x => !existing || x.seq > existing.coversUntilSeq)) {
        const line = `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.content}`;
        const cost = estimateTokens(line);
        if (cost > budget) {
          break;
        }
        lines.push(line);
        budget -= cost;
      }
      if (lines.length === 0) {
        return;
      }
      const result = await this.engine.generate(
        [
          { role: 'system', content: SUMMARY_SYSTEM_PROMPT },
          { role: 'user', content: lines.join('\n') },
        ],
        {
          temperature: 0.2,
          topP: 0.9,
          maxNewTokens: 200,
          repetitionPenalty: 1.1,
          enableThinking: false,
        },
        () => undefined,
      );
      const text = stripThinking(result.text).trim();
      if (result.finishReason !== 'cancelled' && text) {
        await this.summaries.save(conversationId, droppedUntilSeq, text);
        logger.info('memory.summary_saved', { untilSeq: droppedUntilSeq });
      }
    } catch {
      logger.warn('memory.summary_failed');
    } finally {
      this.running = false;
    }
  }
}

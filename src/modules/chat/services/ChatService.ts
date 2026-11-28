import { AppError, toAppError, type AppErrorCode } from '../../../core/errors/AppError';
import { logger } from '../../../core/logging/logger';
import { Store, type ReadableStore } from '../../../core/state/Store';
import type { SettingsService } from '../../settings/SettingsService';
import type { InferenceEngine, GenerationResult } from '../../models/runtime/types';
import { buildContext } from '../../memory/context/ContextBuilder';
import { computeBudget, estimateMessageTokens } from '../../memory/context/tokenBudget';
import type { SourceRecord } from '../../search/types';
import type {
  ConversationRepository,
  MessageRepository,
  SummaryRepository,
} from '../repositories/ConversationRepository';
import {
  deriveTitle,
  MAX_MESSAGE_LENGTH,
  type Grounding,
  type Message,
  type MessageNotice,
} from '../types';
import type { MemoryPort, MetricsPort, ModelPort, ResearchPort, SummaryPort } from './ports';
import { systemPromptFor } from './prompts';
import { isInsideThinking, stripThinking } from './thinking';

/** User-visible activity. These map to real pipeline stages, never decoration. */
export type ChatPhase =
  | 'idle'
  | 'loading_model'
  | 'understanding'
  | 'searching'
  | 'reviewing'
  | 'reading'
  | 'preparing'
  | 'thinking'
  | 'generating';

export interface ChatState {
  readonly conversationId: string | null;
  readonly messages: readonly Message[];
  readonly sources: Readonly<Record<string, readonly SourceRecord[]>>;
  readonly phase: ChatPhase;
  readonly busy: boolean;
  readonly errorCode: AppErrorCode | null;
  readonly errorMessage: string | null;
}

const INITIAL: ChatState = {
  conversationId: null,
  messages: [],
  sources: {},
  phase: 'idle',
  busy: false,
  errorCode: null,
  errorMessage: null,
};

export interface ChatServiceDeps {
  readonly conversations: ConversationRepository;
  readonly messages: MessageRepository;
  readonly summaries: SummaryRepository;
  readonly settings: SettingsService;
  readonly engine: InferenceEngine | null;
  readonly models: ModelPort;
  readonly research?: ResearchPort | null;
  readonly memory?: MemoryPort | null;
  readonly summarizer?: SummaryPort | null;
  readonly metrics?: MetricsPort | null;
  readonly now?: () => number;
  /** Store-update throttle for streamed tokens (ms). */
  readonly uiThrottleMs?: number;
  /** DB-flush throttle for streamed tokens (ms). */
  readonly persistThrottleMs?: number;
}

export interface SendOptions {
  /** User explicitly asked to research the web for this message. */
  readonly forceResearch?: boolean;
  /** The message was spoken; the reply will be read aloud (short, no markdown). */
  readonly voice?: boolean;
}

export class ChatService {
  private readonly store = new Store<ChatState>(INITIAL);
  private readonly now: () => number;
  private stopRequested = false;
  private readonly finished = new Set<string>();

  constructor(private readonly deps: ChatServiceDeps) {
    this.now = deps.now ?? Date.now;
  }

  get state(): ReadableStore<ChatState> {
    return this.store;
  }

  /** Startup recovery: mark generations that were cut off by process death. */
  async recover(): Promise<number> {
    const n = await this.deps.messages.recoverInterrupted(this.now());
    if (n > 0) {
      logger.info('chat.recovered_interrupted', { count: n });
    }
    return n;
  }

  newConversation(): void {
    if (this.store.getSnapshot().busy) {
      return;
    }
    this.store.set({ ...INITIAL });
  }

  async openConversation(id: string): Promise<void> {
    if (this.store.getSnapshot().busy) {
      throw new AppError('RUNTIME_BUSY', 'Wait for the current response to finish');
    }
    const conversation = await this.deps.conversations.get(id);
    if (!conversation) {
      throw new AppError('NOT_FOUND', 'Conversation not found');
    }
    const messages = await this.deps.messages.list(id);
    const sources = await this.loadSources(messages);
    this.store.set({ ...INITIAL, conversationId: id, messages, sources });
  }

  /** Called when a conversation is deleted elsewhere (history screen). */
  async onConversationDeleted(id: string): Promise<void> {
    if (this.store.getSnapshot().conversationId === id) {
      this.store.set({ ...INITIAL });
    }
  }

  clearError(): void {
    this.store.update(s => ({ ...s, errorCode: null, errorMessage: null }));
  }

  stop(): void {
    if (!this.store.getSnapshot().busy) {
      return;
    }
    this.stopRequested = true;
    this.deps.engine?.stop();
    logger.info('chat.stop_requested');
  }

  async send(text: string, options: SendOptions = {}): Promise<void> {
    const trimmed = text.trim();
    if (!trimmed) {
      return;
    }
    if (trimmed.length > MAX_MESSAGE_LENGTH) {
      this.fail(
        new AppError(
          'VALIDATION_FAILED',
          `Messages are limited to ${MAX_MESSAGE_LENGTH} characters.`,
        ),
      );
      return;
    }
    if (this.store.getSnapshot().busy) {
      this.fail(new AppError('RUNTIME_BUSY', 'A response is already being generated.'));
      return;
    }
    const model = this.deps.models.getActiveModel();
    if (!model || !this.deps.engine) {
      this.fail(new AppError('MODEL_NOT_INSTALLED', 'No model installed'));
      return;
    }

    this.stopRequested = false;
    this.store.update(s => ({
      ...s,
      busy: true,
      phase: 'understanding',
      errorCode: null,
      errorMessage: null,
    }));

    let conversationId = this.store.getSnapshot().conversationId;
    try {
      if (!conversationId) {
        const conversation = await this.deps.conversations.create(deriveTitle(trimmed), this.now());
        conversationId = conversation.id;
        this.store.update(s => ({ ...s, conversationId }));
      }
      const history = this.store.getSnapshot().messages;
      const userMessage = await this.deps.messages.append(
        { conversationId, role: 'user', content: trimmed, status: 'complete', grounding: 'none' },
        this.now(),
      );
      this.store.update(s => ({ ...s, messages: [...s.messages, userMessage] }));
      await this.generateReply(conversationId, history, trimmed, options);
    } catch (e) {
      this.fail(toAppError(e, 'GENERATION_FAILED'));
    } finally {
      this.store.update(s => ({ ...s, busy: false, phase: 'idle' }));
    }
  }

  /** Regenerates the last assistant reply for the last user message. */
  async regenerate(): Promise<void> {
    const snap = this.store.getSnapshot();
    if (snap.busy || !snap.conversationId) {
      return;
    }
    const msgs = [...snap.messages];
    let lastUserIdx = -1;
    for (let i = msgs.length - 1; i >= 0; i--) {
      if (msgs[i]!.role === 'user') {
        lastUserIdx = i;
        break;
      }
    }
    if (lastUserIdx === -1) {
      return;
    }
    const model = this.deps.models.getActiveModel();
    if (!model || !this.deps.engine) {
      this.fail(new AppError('MODEL_NOT_INSTALLED', 'No model installed'));
      return;
    }
    const userMessage = msgs[lastUserIdx]!;
    const after = msgs.slice(lastUserIdx + 1);
    this.stopRequested = false;
    this.store.update(s => ({
      ...s,
      busy: true,
      phase: 'understanding',
      errorCode: null,
      errorMessage: null,
    }));
    try {
      for (const m of after) {
        await this.deps.messages.delete(m.id);
      }
      const kept = msgs.slice(0, lastUserIdx + 1);
      this.store.update(s => ({ ...s, messages: kept }));
      await this.generateReply(
        snap.conversationId,
        msgs.slice(0, lastUserIdx),
        userMessage.content,
        {},
      );
    } catch (e) {
      this.fail(toAppError(e, 'GENERATION_FAILED'));
    } finally {
      this.store.update(s => ({ ...s, busy: false, phase: 'idle' }));
    }
  }

  // ---------------------------------------------------------------------------

  private async generateReply(
    conversationId: string,
    history: readonly Message[],
    userText: string,
    options: SendOptions,
  ): Promise<void> {
    const model = this.deps.models.getActiveModel();
    if (!model) {
      throw new AppError('MODEL_NOT_INSTALLED', 'No model installed');
    }

    // 1. Decide whether research is needed.
    const grounding: Grounding = 'local';
    let notice: MessageNotice | null = null;
    let researchQuery: string | null = null;
    const research = this.deps.research ?? null;
    if (research) {
      const decision = await research.decide(
        options.forceResearch ? `search the web: ${userText}` : userText,
      );
      if (decision.kind === 'web') {
        researchQuery = decision.query;
      } else if (decision.kind === 'unavailable') {
        notice = decision.notice;
      }
    } else if (options.forceResearch) {
      notice = 'search_not_configured';
    }

    // 2. Create the assistant placeholder so research sources can attach to it.
    const assistant = await this.deps.messages.append(
      {
        conversationId,
        role: 'assistant',
        content: '',
        status: 'streaming',
        grounding,
        modelId: model.modelId,
      },
      this.now(),
    );
    this.store.update(s => ({ ...s, messages: [...s.messages, assistant] }));

    try {
      await this.runTurn(
        assistant,
        conversationId,
        history,
        userText,
        grounding,
        notice,
        researchQuery,
        options.voice === true,
      );
    } catch (e) {
      const error = toAppError(e, 'GENERATION_FAILED');
      if (!this.finished.has(assistant.id)) {
        await this.finishMessage(assistant, '', 'error', grounding, notice, error.code).catch(
          () => undefined,
        );
      }
      throw error;
    } finally {
      this.finished.delete(assistant.id);
    }
  }

  private async runTurn(
    assistant: Message,
    conversationId: string,
    history: readonly Message[],
    userText: string,
    initialGrounding: Grounding,
    initialNotice: MessageNotice | null,
    researchQuery: string | null,
    voice: boolean,
  ): Promise<void> {
    const engine = this.deps.engine!;
    const model = this.deps.models.getActiveModel();
    if (!model) {
      throw new AppError('MODEL_NOT_INSTALLED', 'No model installed');
    }
    const settings = this.deps.settings.current;
    const research = this.deps.research ?? null;
    let grounding = initialGrounding;
    let notice = initialNotice;
    let evidence: string | null = null;
    let sources: readonly SourceRecord[] = [];

    // 3. Research.
    if (research && researchQuery) {
      const outcome = await research.research(researchQuery, assistant.id, phase => {
        this.store.update(s => ({ ...s, phase }));
      });
      if (outcome.ok) {
        evidence = outcome.evidence;
        sources = outcome.sources;
        grounding = 'web';
        this.store.update(s => ({
          ...s,
          sources: { ...s.sources, [assistant.id]: outcome.sources },
        }));
      } else {
        notice = outcome.notice;
      }
    }

    if (this.stopRequested) {
      await this.finishMessage(assistant, '', 'interrupted', grounding, notice, null);
      return;
    }

    // If research ran and found nothing usable, abstain rather than letting the model guess.
    if (notice === 'no_reliable_sources') {
      await this.finishMessage(assistant, '', 'complete', 'none', notice, null);
      return;
    }

    // 4. Memory (user-approved only).
    let memories: string[] = [];
    if (settings.memoryEnabled && this.deps.memory) {
      memories = await this.deps.memory.relevantMemories(userText, 5);
      if (memories.length > 0 && grounding === 'local') {
        grounding = 'memory';
      }
    }

    // 5. Background work (summaries, benchmark) never blocks the user: preempt it.
    await this.preemptBackgroundGeneration(engine);

    // 5b. Ensure the model is loaded.
    const runtime = engine.state.getSnapshot();
    if (runtime.status !== 'loaded' || runtime.modelId !== model.modelId) {
      this.store.update(s => ({ ...s, phase: 'loading_model' }));
      await this.deps.models.preloadCheck(model.modelId);
      await engine.load(model);
    }

    // 6. Build the context within budget.
    const contextTokens = Math.min(
      settings.generation.contextTokens,
      model.contextLength,
      engine.contextCapacity() ?? Number.POSITIVE_INFINITY,
    );
    const budget = computeBudget(contextTokens, settings.generation.maxNewTokens);
    const summary = await this.deps.summaries.latest(conversationId);
    const context = buildContext({
      systemPrompt: systemPromptFor({
        grounded: evidence !== null,
        voice,
        // Small windows (low-memory devices): the full prompt would crowd out history.
        compact:
          estimateMessageTokens(systemPromptFor({ grounded: false, voice })) >
          budget.promptTokens * 0.35,
      }),
      maxHistoryMessages: model.historyLimit,
      history,
      userMessage: userText,
      promptBudgetTokens: budget.promptTokens,
      summary,
      memories,
      evidence,
    });

    // 7. Generate with streaming.
    this.store.update(s => ({
      ...s,
      phase: settings.generation.enableThinking ? 'thinking' : 'generating',
    }));
    let raw = '';
    let lastUi = 0;
    let lastPersist = 0;
    const uiThrottle = this.deps.uiThrottleMs ?? 50;
    const persistThrottle = this.deps.persistThrottleMs ?? 1500;
    const publish = (force: boolean): void => {
      const t = this.now();
      const visible = stripThinking(raw);
      if (force || t - lastUi >= uiThrottle) {
        lastUi = t;
        const phase: ChatPhase = isInsideThinking(raw) ? 'thinking' : 'generating';
        this.store.update(s => ({
          ...s,
          phase,
          messages: s.messages.map(m => (m.id === assistant.id ? { ...m, content: visible } : m)),
        }));
      }
      if (!force && t - lastPersist >= persistThrottle) {
        lastPersist = t;
        void this.deps.messages
          .update(assistant.id, { content: visible }, t)
          .catch(() => undefined);
      }
    };

    let result: GenerationResult;
    try {
      result = await engine.generate(
        context.messages,
        {
          temperature: settings.generation.temperature,
          topP: settings.generation.topP,
          maxNewTokens: Math.min(settings.generation.maxNewTokens, budget.reservedForGeneration),
          repetitionPenalty: settings.generation.repetitionPenalty,
          enableThinking: settings.generation.enableThinking,
        },
        token => {
          raw += token;
          publish(false);
        },
      );
    } catch (e) {
      const error = toAppError(e, 'GENERATION_FAILED');
      const partial = stripThinking(raw);
      await this.finishMessage(
        assistant,
        partial,
        partial ? 'interrupted' : 'error',
        grounding,
        notice,
        error.code,
      );
      throw error;
    }

    raw = result.text || raw;
    let finalText = stripThinking(raw).trim();
    if (result.finishReason === 'length' && !notice) {
      notice = 'length_limit';
    }

    // 8. Citations: keep only markers that map to retrieved sources.
    if (research && grounding === 'web') {
      const finalized = await research.finalizeCitations(assistant.id, finalText, sources);
      finalText = finalized.text;
      notice = finalized.notice ?? notice;
    }

    const cancelled = result.finishReason === 'cancelled' || this.stopRequested;
    await this.finishMessage(
      assistant,
      finalText,
      cancelled ? 'interrupted' : 'complete',
      grounding,
      notice,
      null,
      result.stats.generatedTokens,
    );

    if (this.deps.models.recordGeneration) {
      void this.deps.models
        .recordGeneration(model.modelId, {
          tokensPerSecond: result.stats.tokensPerSecond,
          generatedTokens: result.stats.generatedTokens,
        })
        .catch(() => undefined);
    }
    if (this.deps.metrics) {
      void this.deps.metrics.record(model.modelId, 'chat', result.stats).catch(() => undefined);
    }
    logger.info('chat.generated', {
      tokens: result.stats.generatedTokens,
      tps: Math.round(result.stats.tokensPerSecond * 10) / 10,
      ttftMs: result.stats.timeToFirstTokenMs ?? -1,
      dropped: context.droppedCount,
      grounding,
      finish: result.finishReason,
    });

    // 9. Summarise dropped history in the background for future turns.
    if (
      context.droppedUntilSeq !== null &&
      !context.usedSummary &&
      this.deps.summarizer &&
      !cancelled
    ) {
      const until = context.droppedUntilSeq;
      void this.deps.summarizer.maybeSummarize(conversationId, until).catch(() => undefined);
    }
  }

  private async finishMessage(
    message: Message,
    content: string,
    status: Message['status'],
    grounding: Grounding,
    notice: MessageNotice | null,
    errorCode: string | null,
    tokenCount: number | null = null,
  ): Promise<void> {
    const t = this.now();
    this.finished.add(message.id);
    await this.deps.messages.update(
      message.id,
      { content, status, grounding, notice, errorCode, tokenCount },
      t,
    );
    this.store.update(s => ({
      ...s,
      messages: s.messages.map(m =>
        m.id === message.id
          ? { ...m, content, status, grounding, notice, errorCode, tokenCount, updatedAt: t }
          : m,
      ),
    }));
  }

  private async preemptBackgroundGeneration(engine: InferenceEngine): Promise<void> {
    if (engine.state.getSnapshot().status !== 'generating') {
      return;
    }
    engine.stop();
    const deadline = this.now() + 10_000;
    while (engine.state.getSnapshot().status === 'generating' && this.now() < deadline) {
      await new Promise<void>(resolve => setTimeout(resolve, 50));
    }
  }

  private async loadSources(messages: readonly Message[]): Promise<Record<string, SourceRecord[]>> {
    const research = this.deps.research;
    if (!research) {
      return {};
    }
    const ids = messages.filter(m => m.grounding === 'web').map(m => m.id);
    return ids.length > 0 ? research.sourcesForMessages(ids) : {};
  }

  private fail(error: AppError): void {
    logger.warn('chat.error', { code: error.code });
    this.store.update(s => ({ ...s, errorCode: error.code, errorMessage: error.message }));
  }
}

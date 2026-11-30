import { AppError, toAppError, type AppErrorCode } from '../../../core/errors/AppError';
import { logger } from '../../../core/logging/logger';
import { Store, type ReadableStore } from '../../../core/state/Store';
import type { SettingsService } from '../../settings/SettingsService';
import type { InferenceEngine, GenerationResult, PromptMessage } from '../../models/runtime/types';
import { followUpSuggestions, isRomanUrdu } from '../agent/suggestions';
import {
  TOOLS_SYSTEM_SECTION,
  formatToolCall,
  parseToolCall,
  runLocalTool,
  visibleBeforeToolCall,
  type ToolCall,
} from '../agent/tools';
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
import { hasIndicScript, toRomanUrdu } from '../../voice/text/romanUrdu';
import { alignSelfGender } from '../../voice/text/selfGender';
import type { TranslatorPort } from '../../translation/MyMemoryTranslator';
import type { CloudAgent } from '../../cloud/CloudAgent';
import type { CloudMessage } from '../../cloud/GroqClient';
import { cloudSystemPrompt } from './prompts';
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
  | 'generating'
  | 'awaiting_approval'
  | 'using_tool'
  | 'translating';

/** A decision the assistant needs from the user before it continues. */
export interface PendingAction {
  readonly id: string;
  readonly kind: 'web_search';
  readonly query: string;
  readonly messageId: string;
}

export type ApprovalChoice = 'once' | 'always' | 'decline';

/** Upper bound on tool calls per reply (agent loop). */
export const MAX_TOOL_ROUNDS = 2;

export interface ChatState {
  readonly conversationId: string | null;
  readonly messages: readonly Message[];
  readonly sources: Readonly<Record<string, readonly SourceRecord[]>>;
  readonly phase: ChatPhase;
  readonly busy: boolean;
  readonly errorCode: AppErrorCode | null;
  readonly errorMessage: string | null;
  /** Set while the assistant waits for the user's decision (for example to search the web). */
  readonly pendingAction: PendingAction | null;
  /** Follow-up suggestions for the latest assistant reply, by message id. */
  readonly suggestions: Readonly<Record<string, readonly string[]>>;
  /** Urdu-script form of translated replies, by message id, for the Urdu voice. */
  readonly spoken: Readonly<Record<string, string>>;
}

const INITIAL: ChatState = {
  conversationId: null,
  messages: [],
  sources: {},
  phase: 'idle',
  busy: false,
  errorCode: null,
  errorMessage: null,
  pendingAction: null,
  suggestions: {},
  spoken: {},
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
  /** Online Roman Urdu ⇄ English translation; used only when the user enabled it. */
  readonly translator?: TranslatorPort | null;
  /** Groq agent (cloud); the on-device model is the fallback. */
  readonly cloud?: CloudAgent | null;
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
  private approvalResolver: ((choice: ApprovalChoice) => void) | null = null;
  private actionSeq = 0;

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
    this.approvalResolver?.('decline');
    this.deps.engine?.stop();
    this.deps.cloud?.stop();
    logger.info('chat.stop_requested');
  }

  /** The user's answer to the pending action (Search / Always / Answer without). */
  respondToAction(id: string, choice: ApprovalChoice): void {
    const pending = this.store.getSnapshot().pendingAction;
    if (!pending || pending.id !== id || !this.approvalResolver) {
      return;
    }
    const resolve = this.approvalResolver;
    this.approvalResolver = null;
    this.store.update(s => ({ ...s, pendingAction: null }));
    logger.info('chat.action_answered', { kind: pending.kind, choice });
    resolve(choice);
  }

  private async requestApproval(messageId: string, query: string): Promise<ApprovalChoice> {
    const action: PendingAction = {
      id: `a${++this.actionSeq}`,
      kind: 'web_search',
      query,
      messageId,
    };
    this.store.update(s => ({ ...s, pendingAction: action, phase: 'awaiting_approval' }));
    const choice = await new Promise<ApprovalChoice>(resolve => {
      this.approvalResolver = resolve;
    });
    this.store.update(s => ({ ...s, pendingAction: null }));
    if (choice !== 'decline') {
      await this.deps.research?.rememberApproval?.(choice);
    }
    return choice;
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
    if (!this.canAnswer()) {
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
      suggestions: {},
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
      this.approvalResolver = null;
      this.store.update(s => ({ ...s, busy: false, phase: 'idle', pendingAction: null }));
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
    if (!this.canAnswer()) {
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

  /** An answer can come from the cloud (Groq) or the installed on-device model. */
  canAnswer(): boolean {
    const local = !!this.deps.models.getActiveModel() && !!this.deps.engine;
    return local || (this.deps.cloud?.available() ?? false);
  }

  // ---------------------------------------------------------------------------

  private async generateReply(
    conversationId: string,
    history: readonly Message[],
    userText: string,
    options: SendOptions,
  ): Promise<void> {
    const cloud = this.deps.cloud ?? null;
    if (cloud?.available()) {
      const assistant = await this.deps.messages.append(
        {
          conversationId,
          role: 'assistant',
          content: '',
          status: 'streaming',
          grounding: 'local',
          modelId: `groq:${cloud.model}`,
        },
        this.now(),
      );
      this.store.update(s => ({ ...s, messages: [...s.messages, assistant] }));
      let published = false;
      try {
        await this.runCloudTurn(
          cloud,
          assistant,
          conversationId,
          history,
          userText,
          options,
          () => {
            published = true;
          },
        );
        return;
      } catch (e) {
        const error = toAppError(e, 'GENERATION_FAILED');
        const localReady = !!this.deps.models.getActiveModel() && !!this.deps.engine;
        if (error.code !== 'CLOUD_UNAVAILABLE' || published || !localReady || this.stopRequested) {
          if (!this.finished.has(assistant.id)) {
            await this.finishMessage(assistant, '', 'error', 'local', null, error.code).catch(
              () => undefined,
            );
          }
          throw error;
        }
        // Nothing was shown yet: answer with the on-device model instead.
        logger.info('chat.cloud_fallback');
        await this.deps.messages.delete(assistant.id).catch(() => undefined);
        this.store.update(s => ({ ...s, messages: s.messages.filter(m => m.id !== assistant.id) }));
      } finally {
        this.finished.delete(assistant.id);
      }
    }

    const model = this.deps.models.getActiveModel();
    if (!model) {
      throw new AppError('MODEL_NOT_INSTALLED', 'No model installed');
    }

    // 1. Decide whether research is needed.
    const grounding: Grounding = 'local';
    let notice: MessageNotice | null = null;
    let researchQuery: string | null = null;
    let researchNeedsApproval = false;
    const research = this.deps.research ?? null;
    if (research) {
      const decision = await research.decide(
        options.forceResearch ? `search the web: ${userText}` : userText,
      );
      if (decision.kind === 'web') {
        researchQuery = decision.query;
        // An explicit request ("search the web …", globe button) is itself the user's decision.
        researchNeedsApproval =
          decision.needsApproval && !decision.explicit && !options.forceResearch;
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
        researchNeedsApproval,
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
    researchNeedsApproval = false,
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

    // 3. Research (intent-detected). Asks the user first when required.
    const runResearch = async (query: string): Promise<boolean> => {
      if (!research) {
        return false;
      }
      const outcome = await research.research(query, assistant.id, phase => {
        this.store.update(s => ({ ...s, phase }));
      });
      if (outcome.ok) {
        evidence = outcome.evidence;
        sources = outcome.sources;
        grounding = 'web';
        notice = null;
        this.store.update(s => ({
          ...s,
          sources: { ...s.sources, [assistant.id]: outcome.sources },
        }));
        return true;
      }
      notice = outcome.notice;
      return false;
    };
    let searched = false;
    if (research && researchQuery) {
      const choice = researchNeedsApproval
        ? await this.requestApproval(assistant.id, researchQuery)
        : 'once';
      if (this.stopRequested) {
        await this.finishMessage(assistant, '', 'interrupted', grounding, notice, null);
        return;
      }
      if (choice === 'decline') {
        notice = 'search_declined';
      } else {
        searched = true;
        await runResearch(researchQuery);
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

    // 3b. Translation bridge (opt-in): the model reads and answers English, which small
    // models handle far better than Roman Urdu; the answer is translated back afterwards.
    const voiceGender = settings.voice.voiceGender;
    let modelUserText = userText;
    let bridged = false;
    if (settings.translationEnabled && this.deps.translator && isRomanUrdu(userText)) {
      this.store.update(s => ({ ...s, phase: 'translating' }));
      const english = await this.deps.translator.translate(userText, 'ur', 'en');
      if (english && english.trim()) {
        modelUserText = english.trim();
        bridged = true;
        logger.info('chat.translated_in', { chars: userText.length });
      } else {
        logger.info('chat.translation_unavailable');
      }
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

    // 6. Context budget.
    const contextTokens = Math.min(
      settings.generation.contextTokens,
      model.contextLength,
      engine.contextCapacity() ?? Number.POSITIVE_INFINITY,
    );
    const budget = computeBudget(contextTokens, settings.generation.maxNewTokens);
    const summary = await this.deps.summaries.latest(conversationId);
    const compact =
      estimateMessageTokens(systemPromptFor({ grounded: false, voice })) >
      budget.promptTokens * 0.35;
    const withTools = (base: string) =>
      toolsAllowed() ? `${base}\n\n${TOOLS_SYSTEM_SECTION}` : base;
    // Tools are offered for ordinary (not yet grounded) answers when the window has room.
    const toolsAllowed = (): boolean => evidence === null && !compact;
    const buildTurnContext = () => {
      const base = systemPromptFor({
        grounded: evidence !== null,
        voice,
        compact,
        mode: settings.assistantMode,
      });
      return buildContext({
        // No extra per-turn language reminder: on device it pushed Qwen3 0.6B from a
        // coherent English reply into Devanagari text. Script is enforced after generation.
        systemPrompt: withTools(base),
        maxHistoryMessages: model.historyLimit,
        history,
        userMessage: modelUserText,
        promptBudgetTokens: budget.promptTokens,
        summary,
        memories,
        evidence,
      });
    };

    // 7. Agent loop: generate; if the model calls a tool, run it and generate again.
    let toolMessages: PromptMessage[] = [];
    let context = buildTurnContext();
    let result!: GenerationResult;
    let raw = '';
    let lastUi = 0;
    let lastPersist = 0;
    const uiThrottle = this.deps.uiThrottleMs ?? 50;
    const persistThrottle = this.deps.persistThrottleMs ?? 1500;
    const publish = (force: boolean): void => {
      const t = this.now();
      const shown = visibleBeforeToolCall(stripThinking(raw));
      const visible = alignSelfGender(
        hasIndicScript(shown) ? toRomanUrdu(shown) : shown,
        voiceGender,
      );
      if (bridged) {
        // The English draft is not shown or spoken; the translated answer replaces it.
        if (force || t - lastUi >= uiThrottle) {
          lastUi = t;
          const phase: ChatPhase = isInsideThinking(raw) ? 'thinking' : 'generating';
          this.store.update(s => (s.phase === phase ? s : { ...s, phase }));
        }
        return;
      }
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

    for (let round = 0; ; round++) {
      this.store.update(s => ({
        ...s,
        phase: settings.generation.enableThinking ? 'thinking' : 'generating',
      }));
      raw = '';
      try {
        result = await engine.generate(
          [...context.messages, ...toolMessages],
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
        const partial = visibleBeforeToolCall(stripThinking(raw));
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
      const call: ToolCall | null =
        toolsAllowed() && round < MAX_TOOL_ROUNDS && !this.stopRequested
          ? parseToolCall(stripThinking(raw))
          : null;
      if (!call) {
        break;
      }
      logger.info('chat.tool_call', { tool: call.name, round });
      this.store.update(s => ({
        ...s,
        phase: 'using_tool',
        messages: s.messages.map(m => (m.id === assistant.id ? { ...m, content: '' } : m)),
      }));
      const callText = formatToolCall(call);
      if (call.name !== 'web_search') {
        toolMessages = [
          ...toolMessages,
          { role: 'assistant', content: callText },
          { role: 'tool', content: runLocalTool(call, new Date(this.now())) },
        ];
        continue;
      }
      // Model-requested web search: same consent rules as intent-detected research.
      const toolError = (message: string) => {
        toolMessages = [
          ...toolMessages,
          { role: 'assistant', content: callText },
          { role: 'tool', content: JSON.stringify({ error: message }) },
        ];
      };
      if (searched || !research?.availability) {
        toolError('Web search is not available for this answer. Answer from your own knowledge.');
        continue;
      }
      const available = await research.availability();
      if (!available.ok) {
        notice = available.notice;
        toolError(
          'Web search is unavailable right now. Answer from your own knowledge and say it may be outdated.',
        );
        continue;
      }
      const choice = available.needsApproval
        ? await this.requestApproval(assistant.id, call.args.query)
        : 'once';
      if (this.stopRequested) {
        break;
      }
      if (choice === 'decline') {
        notice = 'search_declined';
        toolError(
          'The user declined the web search. Answer from your own knowledge and mention it may be outdated.',
        );
        continue;
      }
      searched = true;
      if (await runResearch(call.args.query)) {
        // Grounded answer from here on: rebuild the prompt with the evidence and citation rules.
        toolMessages = [];
        context = buildTurnContext();
      } else {
        toolError(
          'The web search found nothing reliable. Answer from your own knowledge and say it is unverified.',
        );
      }
      if (notice === 'no_reliable_sources') {
        await this.finishMessage(assistant, '', 'complete', 'none', notice, null);
        return;
      }
    }

    let finalText = visibleBeforeToolCall(stripThinking(raw)).trim();
    // Replies are always English or Roman Urdu: Devanagari/Urdu script from the model
    // is written back in Roman letters (small models drift into it; seen on device).
    if (hasIndicScript(finalText)) {
      finalText = toRomanUrdu(finalText);
      logger.info('chat.reply_romanised');
    }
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

    // 8b. Translate a bridged answer back to Urdu: Urdu script for the voice, Roman Urdu on screen.
    if (bridged && finalText && !cancelled && this.deps.translator) {
      this.store.update(s => ({ ...s, phase: 'translating' }));
      const urdu = await this.deps.translator.translate(finalText, 'en', 'ur');
      if (urdu && hasIndicScript(urdu)) {
        const gendered = alignSelfGender(urdu, voiceGender);
        // Line by line, so lists and paragraphs keep their shape.
        finalText = gendered.split('\n').map(toRomanUrdu).join('\n');
        this.store.update(s => ({ ...s, spoken: { ...s.spoken, [assistant.id]: gendered } }));
        logger.info('chat.translated_out', { chars: finalText.length });
      } else {
        logger.info('chat.translation_back_unavailable');
      }
    }
    finalText = alignSelfGender(finalText, voiceGender);
    await this.finishMessage(
      assistant,
      finalText,
      cancelled ? 'interrupted' : 'complete',
      grounding,
      notice,
      null,
      result.stats.generatedTokens,
    );
    if (!cancelled && finalText) {
      const suggestions = followUpSuggestions({
        userText,
        usedWeb: grounding === 'web',
        answerLength: finalText.length,
      });
      this.store.update(s => ({ ...s, suggestions: { [assistant.id]: suggestions } }));
    }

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

  /** One answer from Groq with tools; throws CLOUD_UNAVAILABLE when Groq cannot be used. */
  private async runCloudTurn(
    cloud: CloudAgent,
    assistant: Message,
    conversationId: string,
    history: readonly Message[],
    userText: string,
    options: SendOptions,
    onPublished: () => void,
  ): Promise<void> {
    const settings = this.deps.settings.current;
    const research = this.deps.research ?? null;
    const voice = options.voice === true;
    const voiceGender = settings.voice.voiceGender;
    let webAllowed = false;
    let notice: MessageNotice | null = null;
    if (research?.availability) {
      const available = await research.availability();
      webAllowed = available.ok;
      if (!available.ok && options.forceResearch) {
        notice = available.notice;
      }
    }
    let memories: string[] = [];
    if (settings.memoryEnabled && this.deps.memory) {
      memories = await this.deps.memory.relevantMemories(userText, 5);
    }
    const summary = await this.deps.summaries.latest(conversationId);
    const context = buildContext({
      systemPrompt: cloudSystemPrompt({
        voice,
        mode: settings.assistantMode,
        webTools: webAllowed,
        today: new Date(this.now()).toDateString(),
      }),
      maxHistoryMessages: 24,
      history,
      userMessage:
        options.forceResearch && webAllowed
          ? `${userText}\n\n(The user asked you to search the web for this.)`
          : userText,
      promptBudgetTokens: 7000,
      summary,
      memories,
      evidence: null,
    });
    const messages: CloudMessage[] = context.messages.map(m => ({
      role: m.role === 'tool' ? 'user' : m.role,
      content: m.content,
    }));
    const show = (text: string) => {
      const visible = alignSelfGender(hasIndicScript(text) ? toRomanUrdu(text) : text, voiceGender);
      onPublished();
      this.store.update(s => ({
        ...s,
        messages: s.messages.map(m => (m.id === assistant.id ? { ...m, content: visible } : m)),
      }));
    };
    const result = await cloud.run({
      messages,
      assistantMessageId: assistant.id,
      webAllowed,
      onText: show,
      onPhase: phase => this.store.update(s => ({ ...s, phase })),
      requestApproval: query => this.requestApproval(assistant.id, query),
      stopped: () => this.stopRequested,
      now: new Date(this.now()),
    });
    let finalText = result.text.trim();
    if (hasIndicScript(finalText)) {
      finalText = toRomanUrdu(finalText);
    }
    finalText = alignSelfGender(finalText, voiceGender);
    notice = result.notice ?? notice;
    let grounding: Grounding = 'local';
    if (research && result.sources.length > 0) {
      const finalized = await research.finalizeCitations(assistant.id, finalText, result.sources);
      finalText = finalized.text;
      notice = finalized.notice ?? notice;
      grounding = 'web';
      this.store.update(s => ({ ...s, sources: { ...s.sources, [assistant.id]: result.sources } }));
    }
    if (result.finishReason === 'length' && !notice) {
      notice = 'length_limit';
    }
    const cancelled = result.finishReason === 'cancelled' || this.stopRequested;
    await this.finishMessage(
      assistant,
      finalText,
      cancelled ? 'interrupted' : 'complete',
      grounding,
      notice,
      null,
      result.tokens,
    );
    if (!cancelled && finalText) {
      this.store.update(s => ({
        ...s,
        suggestions: {
          [assistant.id]: followUpSuggestions({
            userText,
            usedWeb: grounding === 'web',
            answerLength: finalText.length,
          }),
        },
      }));
    }
    logger.info('chat.cloud_generated', {
      tokens: result.tokens,
      grounding,
      finish: result.finishReason,
    });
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

/**
 * Real on-device inference with React Native ExecuTorch 0.11.1 (XNNPACK, CPU).
 *
 * - Model and tokenizer load on a worklet runtime thread; prefill and decode run
 *   there too (never on the JS/UI thread). Tokens are forwarded to JS with
 *   scheduleOnRN.
 * - We own the prompt: the ContextBuilder decides which messages are sent; this
 *   engine renders them with the model's own Jinja chat template.
 * - KV-cache prefix reuse: if the new message list extends the previously
 *   processed one, only the new suffix is prefilled. Any mismatch (history
 *   trimmed, system prompt changed, template non-monotonic) falls back to a
 *   full re-prefill. Correctness first; reuse is an optimisation.
 * - The library's remote fetcher is never used (local absolute paths only), and
 *   its download telemetry is disabled at startup.
 */
import RNBlobUtil from 'react-native-blob-util';
import { scheduleOnRN } from 'react-native-worklets';
import {
  defaultWorkletRuntime,
  llm,
  setTelemetryEnabled,
  wrapAsync,
} from 'react-native-executorch';
import { AppError, type AppErrorCode } from '../../core/errors/AppError';
import { logger } from '../../core/logging/logger';
import { Store, type ReadableStore } from '../../core/state/Store';
import {
  INITIAL_RUNTIME_STATE,
  type GenerationParams,
  type GenerationResult,
  type InferenceEngine,
  type InstalledModelFiles,
  type PromptMessage,
  type RuntimeState,
} from '../../modules/models/runtime/types';

// Disable Software Mansion download analytics (we never use their fetcher anyway).
setTelemetryEnabled(false);

interface GenerateOutput {
  readonly response: string;
  readonly stats: llm.LLMGenerationStats;
}

function generateWorklet(
  runner: llm.LLMRunner,
  prompt: string,
  config: llm.LLMGenerationConfig,
  stopTokens: readonly string[],
  onToken: (token: string) => void,
): GenerateOutput {
  'worklet';
  let response = '';
  const stats = runner.generate(prompt, config, (token: string) => {
    if (stopTokens.includes(token)) {
      return;
    }
    response += token;
    scheduleOnRN(onToken, token);
  });
  return { response, stats };
}

const generateOnWorklet = wrapAsync(generateWorklet, defaultWorkletRuntime);

interface Loaded {
  readonly files: InstalledModelFiles;
  readonly runner: llm.LLMRunner;
  readonly preprocessor: llm.ChatPreprocessor;
  readonly stopTokens: readonly string[];
  readonly prefill: (
    prompt: llm.Prompt,
    options?: Pick<llm.LLMGenerationConfig, 'prefillLen'>,
  ) => Promise<llm.LLMPrefillStats>;
}

interface PrefixCache {
  readonly messages: readonly PromptMessage[];
  readonly pos: number;
  readonly enableThinking: boolean;
}

function sameMessage(a: PromptMessage, b: PromptMessage): boolean {
  return a.role === b.role && a.content === b.content;
}

export function isPrefix(
  prefix: readonly PromptMessage[],
  full: readonly PromptMessage[],
): boolean {
  if (prefix.length === 0 || prefix.length >= full.length) {
    return false;
  }
  return prefix.every((m, i) => sameMessage(m, full[i]!));
}

function errorCodeOf(e: unknown): string {
  return typeof e === 'object' && e !== null && 'code' in e
    ? String((e as { code: unknown }).code)
    : '';
}

export class ExecuTorchEngine implements InferenceEngine {
  private readonly store = new Store<RuntimeState>(INITIAL_RUNTIME_STATE);
  private loaded: Loaded | null = null;
  private loading: Promise<void> | null = null;
  private cache: PrefixCache | null = null;
  private stopRequested = false;

  get state(): ReadableStore<RuntimeState> {
    return this.store;
  }

  /** Maximum context the exported model supports, once loaded. */
  contextCapacity(): number | null {
    return this.loaded ? this.loaded.runner.getKVCacheState().maxContextLen : null;
  }

  async load(files: InstalledModelFiles): Promise<void> {
    if (
      this.loaded &&
      this.loaded.files.modelId === files.modelId &&
      this.loaded.files.version === files.version
    ) {
      return;
    }
    if (this.loading) {
      // Prevent duplicate concurrent loads: wait for the in-flight one.
      await this.loading;
      if (this.loaded?.files.modelId === files.modelId) {
        return;
      }
    }
    if (this.store.getSnapshot().status === 'generating') {
      throw new AppError('RUNTIME_BUSY', 'Cannot switch models while generating');
    }
    this.loading = this.doLoad(files).finally(() => {
      this.loading = null;
    });
    await this.loading;
  }

  private async doLoad(files: InstalledModelFiles): Promise<void> {
    if (this.loaded) {
      await this.unload();
    }
    const started = Date.now();
    this.store.set({ status: 'loading', modelId: files.modelId, errorCode: null, loadMs: null });
    let preprocessor: llm.ChatPreprocessor | null = null;
    try {
      const raw = await RNBlobUtil.fs.readFile(files.tokenizerConfigPath, 'utf8');
      const config = llm.parseTokenizerConfig(JSON.parse(raw));
      preprocessor = llm.createChatPreprocessor({
        chatTemplate: config.chatTemplate,
        bosToken: config.bosToken,
        eosToken: config.eosToken,
      });
      const runner = await llm.createLLMRunner(
        files.modelPath,
        files.tokenizerPath,
        undefined,
        defaultWorkletRuntime,
      );
      this.loaded = {
        files,
        runner,
        preprocessor,
        stopTokens: Array.from(new Set([...config.stopTokens, config.eosToken])),
        prefill: wrapAsync(runner.prefill, defaultWorkletRuntime),
      };
      this.cache = null;
      const loadMs = Date.now() - started;
      this.store.set({ status: 'loaded', modelId: files.modelId, errorCode: null, loadMs });
      logger.info('runtime.loaded', {
        modelId: files.modelId,
        loadMs,
        maxContext: runner.getKVCacheState().maxContextLen,
      });
    } catch (e) {
      preprocessor?.dispose();
      const code: AppErrorCode = /memory|alloc|oom/i.test(String((e as Error)?.message))
        ? 'INSUFFICIENT_MEMORY'
        : 'RUNTIME_LOAD_FAILED';
      this.store.set({ status: 'error', modelId: files.modelId, errorCode: code, loadMs: null });
      logger.error('runtime.load_failed', { modelId: files.modelId, native: errorCodeOf(e) });
      throw new AppError(code, 'The model could not be loaded', { cause: e });
    }
  }

  async unload(): Promise<void> {
    const loaded = this.loaded;
    if (!loaded) {
      if (this.store.getSnapshot().status !== 'unloaded') {
        this.store.set(INITIAL_RUNTIME_STATE);
      }
      return;
    }
    if (this.store.getSnapshot().status === 'generating') {
      this.stop();
    }
    this.loaded = null;
    this.cache = null;
    try {
      loaded.preprocessor.dispose();
      loaded.runner.dispose();
    } catch (e) {
      logger.warn('runtime.dispose_failed', { native: errorCodeOf(e) });
    }
    this.store.set(INITIAL_RUNTIME_STATE);
    logger.info('runtime.unloaded', { modelId: loaded.files.modelId });
  }

  stop(): void {
    if (this.loaded && this.store.getSnapshot().status === 'generating') {
      this.stopRequested = true;
      this.loaded.runner.stop();
    }
  }

  async countTokens(): Promise<number | null> {
    // A second tokenizer instance would cost tens of MB of RAM on low-end
    // devices; budgeting uses a conservative estimator instead (see tokenBudget.ts).
    return null;
  }

  async generate(
    messages: readonly PromptMessage[],
    params: GenerationParams,
    onToken: (token: string) => void,
  ): Promise<GenerationResult> {
    const loaded = this.loaded;
    if (!loaded) {
      throw new AppError('RUNTIME_NOT_LOADED', 'Model is not loaded');
    }
    if (this.store.getSnapshot().status === 'generating') {
      throw new AppError('RUNTIME_BUSY', 'A response is already being generated');
    }
    this.stopRequested = false;
    this.store.update(s => ({ ...s, status: 'generating' }));

    const { runner, preprocessor } = loaded;
    const chat: llm.ChatMessage[] = messages.map(m =>
      m.role === 'tool'
        ? { role: 'tool', content: m.content }
        : { role: m.role, content: m.content },
    );
    const thinking = params.enableThinking;
    const started = Date.now();
    let firstTokenAt: number | null = null;

    try {
      // 1. Prefill (reusing the KV cache prefix when possible).
      let prefillPrompt: llm.Prompt | null = null;
      const cache = this.cache;
      if (cache && cache.enableThinking === thinking && isPrefix(cache.messages, messages)) {
        try {
          prefillPrompt = preprocessor.process(chat, messages.length - cache.messages.length, {
            addGenPrompt: false,
            enableThinking: thinking,
          });
          runner.reset(cache.pos);
        } catch {
          prefillPrompt = null; // non-monotonic render: fall back to full prefill
        }
      }
      if (prefillPrompt === null) {
        runner.reset(0);
        prefillPrompt = preprocessor.process(chat, chat.length, {
          addGenPrompt: false,
          enableThinking: thinking,
        });
      }
      this.cache = null;
      const prefillStats = await loaded.prefill(prefillPrompt);
      preprocessor.clear();
      const posAfterPrompt = runner.getKVCacheState().pos;

      if (this.stopRequested) {
        runner.reset(0);
        return this.result(
          '',
          'cancelled',
          prefillStats.numTokens,
          prefillStats.durationMs,
          0,
          started,
          null,
        );
      }

      // 2. Generate from the assistant header.
      const header = preprocessor.process(chat, 0, {
        addGenPrompt: true,
        enableThinking: thinking,
      });
      preprocessor.clear();
      const kv = runner.getKVCacheState();
      const maxNewTokens = Math.max(1, Math.min(params.maxNewTokens, kv.remainingTokens - 16));
      const config: llm.LLMGenerationConfig = {
        temperature: params.temperature,
        topP: params.topP,
        repetitionPenalty: params.repetitionPenalty,
        maxNewTokens,
        enableThinking: thinking,
      };
      const output = await generateOnWorklet(
        runner,
        typeof header === 'string' ? header : String(header),
        config,
        loaded.stopTokens,
        token => {
          if (firstTokenAt === null) {
            firstTokenAt = Date.now();
          }
          onToken(token);
        },
      );

      // 3. Rewind to the end of the prompt so the next turn can append the
      //    template-rendered assistant message instead of raw generated tokens.
      runner.reset(posAfterPrompt);
      this.cache = { messages: [...messages], pos: posAfterPrompt, enableThinking: thinking };

      const cancelled = this.stopRequested;
      const finish: GenerationResult['finishReason'] = cancelled
        ? 'cancelled'
        : output.stats.numTokens >= maxNewTokens
        ? 'length'
        : 'stop';
      return this.result(
        output.response,
        finish,
        prefillStats.numTokens,
        prefillStats.durationMs + output.stats.prefill.durationMs,
        output.stats.durationMs,
        started,
        firstTokenAt,
        output.stats.numTokens,
        output.stats.tokensPerSecond,
      );
    } catch (e) {
      this.cache = null;
      try {
        runner.reset(0);
      } catch {
        // ignore
      }
      logger.error('runtime.generate_failed', { native: errorCodeOf(e) });
      throw new AppError('GENERATION_FAILED', 'The model failed while generating', { cause: e });
    } finally {
      this.stopRequested = false;
      if (this.loaded === loaded) {
        this.store.update(s => ({ ...s, status: 'loaded' }));
      }
    }
  }

  private result(
    text: string,
    finishReason: GenerationResult['finishReason'],
    promptTokens: number,
    prefillMs: number,
    decodeMs: number,
    started: number,
    firstTokenAt: number | null,
    generatedTokens = 0,
    tokensPerSecond = 0,
  ): GenerationResult {
    return {
      text,
      finishReason,
      stats: {
        generatedTokens,
        promptTokens,
        timeToFirstTokenMs: firstTokenAt === null ? null : firstTokenAt - started,
        prefillMs,
        decodeMs,
        totalMs: Date.now() - started,
        tokensPerSecond,
      },
    };
  }
}

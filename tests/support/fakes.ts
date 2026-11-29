/**
 * Test doubles. These live under tests/ only and are never bundled in the app.
 */
import { Store } from '../../src/core/state/Store';
import {
  INITIAL_RUNTIME_STATE,
  type GenerationParams,
  type GenerationResult,
  type InferenceEngine,
  type InstalledModelFiles,
  type PromptMessage,
  type RuntimeState,
} from '../../src/modules/models/runtime/types';
import type { ActiveModel, ModelPort } from '../../src/modules/chat/services/ports';

export const TEST_MODEL: ActiveModel = {
  modelId: 'qwen3-0.6b',
  version: 'test',
  displayName: 'Qwen3 0.6B',
  modelPath: '/data/models/m.pte',
  tokenizerPath: '/data/models/tokenizer.json',
  tokenizerConfigPath: '/data/models/tokenizer_config.json',
  contextLength: 8192,
};

export class FakeModelPort implements ModelPort {
  constructor(public model: ActiveModel | null = TEST_MODEL) {}
  preloadError: Error | null = null;
  getActiveModel(): ActiveModel | null {
    return this.model;
  }
  async preloadCheck(): Promise<void> {
    if (this.preloadError) {
      throw this.preloadError;
    }
  }
}

export interface FakeEngineScript {
  tokens: string[];
  /** Per-call token lists (agent loop); falls back to `tokens` after the last entry. */
  responses?: string[][];
  finishReason?: GenerationResult['finishReason'];
  failWith?: Error;
  failAfterTokens?: number;
  loadFails?: Error;
}

export class FakeEngine implements InferenceEngine {
  readonly state = new Store<RuntimeState>(INITIAL_RUNTIME_STATE);
  readonly calls: { messages: readonly PromptMessage[]; params: GenerationParams }[] = [];
  loads = 0;
  private stopped = false;

  constructor(public script: FakeEngineScript = { tokens: ['Hello', ' world'] }) {}

  async load(files: InstalledModelFiles): Promise<void> {
    if (this.script.loadFails) {
      this.state.set({
        ...INITIAL_RUNTIME_STATE,
        status: 'error',
        errorCode: 'RUNTIME_LOAD_FAILED',
      });
      throw this.script.loadFails;
    }
    this.loads++;
    this.state.set({ status: 'loaded', modelId: files.modelId, errorCode: null, loadMs: 1 });
  }

  async unload(): Promise<void> {
    this.state.set(INITIAL_RUNTIME_STATE);
  }

  async generate(
    messages: readonly PromptMessage[],
    params: GenerationParams,
    onToken: (t: string) => void,
  ): Promise<GenerationResult> {
    this.calls.push({ messages, params });
    this.stopped = false;
    let text = '';
    let n = 0;
    const tokens = this.script.responses?.[this.calls.length - 1] ?? this.script.tokens;
    for (const t of tokens) {
      if (this.stopped) {
        break;
      }
      if (this.script.failWith && this.script.failAfterTokens === n) {
        throw this.script.failWith;
      }
      await Promise.resolve();
      onToken(t);
      text += t;
      n++;
    }
    if (this.script.failWith && this.script.failAfterTokens === undefined) {
      throw this.script.failWith;
    }
    return {
      text,
      finishReason: this.stopped ? 'cancelled' : this.script.finishReason ?? 'stop',
      stats: {
        generatedTokens: n,
        promptTokens: 10,
        timeToFirstTokenMs: 5,
        prefillMs: 5,
        decodeMs: 10,
        totalMs: 15,
        tokensPerSecond: n / 0.01,
      },
    };
  }

  stop(): void {
    this.stopped = true;
  }

  capacity: number | null = null;

  async countTokens(): Promise<number | null> {
    return null;
  }

  contextCapacity(): number | null {
    return this.state.getSnapshot().status === 'unloaded' ? null : this.capacity;
  }
}

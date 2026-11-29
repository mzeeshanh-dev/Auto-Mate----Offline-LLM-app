import type { ReadableStore } from '../../../core/state/Store';
import type { AppErrorCode } from '../../../core/errors/AppError';

export interface PromptMessage {
  /** 'tool' carries a tool result back to the model (rendered by the chat template). */
  readonly role: 'system' | 'user' | 'assistant' | 'tool';
  readonly content: string;
}

export interface GenerationParams {
  readonly temperature: number;
  readonly topP: number;
  readonly maxNewTokens: number;
  readonly repetitionPenalty: number;
  readonly enableThinking: boolean;
}

export interface GenerationStats {
  readonly generatedTokens: number;
  readonly promptTokens: number;
  readonly timeToFirstTokenMs: number | null;
  readonly prefillMs: number;
  readonly decodeMs: number;
  readonly totalMs: number;
  readonly tokensPerSecond: number;
}

export interface GenerationResult {
  readonly text: string;
  readonly finishReason: 'stop' | 'cancelled' | 'length';
  readonly stats: GenerationStats;
}

/** Local files of an installed, integrity-verified model. */
export interface InstalledModelFiles {
  readonly modelId: string;
  readonly version: string;
  readonly modelPath: string;
  readonly tokenizerPath: string;
  readonly tokenizerConfigPath: string;
  readonly contextLength: number;
}

export type RuntimeStatus = 'unloaded' | 'loading' | 'loaded' | 'generating' | 'error';

export interface RuntimeState {
  readonly status: RuntimeStatus;
  readonly modelId: string | null;
  readonly errorCode: AppErrorCode | null;
  readonly loadMs: number | null;
}

export const INITIAL_RUNTIME_STATE: RuntimeState = {
  status: 'unloaded',
  modelId: null,
  errorCode: null,
  loadMs: null,
};

/**
 * Port for on-device inference. The only production implementation is the
 * ExecuTorch engine (Stage 4). Tests use fakes; there is no mock in the app.
 */
export interface InferenceEngine {
  readonly state: ReadableStore<RuntimeState>;
  load(files: InstalledModelFiles): Promise<void>;
  unload(): Promise<void>;
  generate(
    messages: readonly PromptMessage[],
    params: GenerationParams,
    onToken: (token: string) => void,
  ): Promise<GenerationResult>;
  stop(): void;
  /** Exact token count using the model tokenizer when loaded, otherwise null. */
  countTokens(text: string): Promise<number | null>;
  /** Real KV-cache capacity of the loaded model (tokens), or null when not loaded. */
  contextCapacity(): number | null;
}

/** Local files of an installed, integrity-verified speech-recognition model. */
export interface InstalledSpeechFiles {
  readonly modelId: string;
  readonly version: string;
  readonly modelPath: string;
  readonly tokenizerPath: string;
  readonly vadPath: string;
}

/** What the model manager needs from the speech runtime (to unload before deleting files). */
export interface SpeechRuntimePort {
  loadedModelId(): string | null;
  unload(): Promise<void>;
}

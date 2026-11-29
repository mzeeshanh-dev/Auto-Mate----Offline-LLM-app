import type { InstalledModelFiles, GenerationStats } from '../../models/runtime/types';
import type { MessageNotice } from '../types';
import type {
  ResearchDecision,
  ResearchOutcome,
  ResearchPhase,
  SourceRecord,
} from '../../search/types';

export interface ActiveModel extends InstalledModelFiles {
  readonly displayName: string;
  /** Max history messages sent per turn for this model (smaller for tiny models). */
  readonly historyLimit?: number;
}

/** Which installed model the chat should use. Implemented by the model manager. */
export interface ModelPort {
  getActiveModel(): ActiveModel | null;
  /** Throws INSUFFICIENT_MEMORY when the device clearly cannot load the model right now. */
  preloadCheck(modelId: string): Promise<void>;
  /** Feeds measured speed (and, after a fresh load, memory footprint) to the device calibration. */
  recordGeneration?(
    modelId: string,
    stats: { tokensPerSecond: number; generatedTokens: number },
  ): Promise<void>;
}

/** Web research. Implemented in Stage 5; absent means research is unavailable in this build. */
export interface ResearchPort {
  decide(userText: string): Promise<ResearchDecision>;
  /** Whether a model-requested search can run now, and whether the user must approve it. */
  availability?(): Promise<
    { ok: true; needsApproval: boolean } | { ok: false; notice: MessageNotice }
  >;
  /** Persists an "always allow" answer. */
  rememberApproval?(choice: 'once' | 'always'): Promise<void>;
  research(
    query: string,
    assistantMessageId: string,
    onPhase: (phase: ResearchPhase) => void,
  ): Promise<ResearchOutcome>;
  /** Validates citation markers against retrieved sources and persists citations. */
  finalizeCitations(
    assistantMessageId: string,
    text: string,
    sources: readonly SourceRecord[],
  ): Promise<{ text: string; notice: MessageNotice | null }>;
  sourcesForMessages(messageIds: readonly string[]): Promise<Record<string, SourceRecord[]>>;
}

/** User-approved memory retrieval. */
export interface MemoryPort {
  relevantMemories(query: string, limit: number): Promise<string[]>;
}

/** Summarises dropped history. */
export interface SummaryPort {
  maybeSummarize(conversationId: string, droppedUntilSeq: number): Promise<void>;
}

export interface MetricsPort {
  record(modelId: string, source: 'chat' | 'benchmark', stats: GenerationStats): Promise<void>;
}

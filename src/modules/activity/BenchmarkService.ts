import { AppError, toAppError } from '../../core/errors/AppError';
import { logger } from '../../core/logging/logger';
import { Store, type ReadableStore } from '../../core/state/Store';
import type { ModelFilePort } from '../../infrastructure/native/AutoMateNative';
import type { ModelPort } from '../chat/services/ports';
import type { InferenceEngine } from '../models/runtime/types';
import type { MetricsRepository } from './MetricsRepository';

/** Fixed, documented benchmark prompts (docs/benchmarks/protocol.md). */
export const BENCHMARK_PROMPTS: readonly string[] = [
  'Explain in three sentences why the sky appears blue.',
  'Write a short, friendly email asking a colleague to reschedule a meeting to Friday.',
  'List five tips for saving battery on a smartphone.',
];

export interface BenchmarkRun {
  readonly prompt: number;
  readonly ttftMs: number | null;
  readonly tokensPerSecond: number;
  readonly generatedTokens: number;
  readonly promptTokens: number;
  readonly totalMs: number;
  readonly peakPssKb: number | null;
}

export interface BenchmarkState {
  readonly running: boolean;
  readonly progress: string;
  readonly coldLoadMs: number | null;
  readonly runs: readonly BenchmarkRun[];
  readonly batteryStart: number | null;
  readonly batteryEnd: number | null;
  readonly thermalStart: number | null;
  readonly thermalEnd: number | null;
  readonly errorCode: string | null;
  readonly completedAt: number | null;
}

const INITIAL: BenchmarkState = {
  running: false,
  progress: '',
  coldLoadMs: null,
  runs: [],
  batteryStart: null,
  batteryEnd: null,
  thermalStart: null,
  thermalEnd: null,
  errorCode: null,
  completedAt: null,
};

/**
 * Runs a reproducible on-device benchmark and stores the *measured* results.
 * Memory is sampled every 500 ms during generation (process PSS).
 */
export class BenchmarkService {
  private readonly store = new Store<BenchmarkState>(INITIAL);
  private cancelled = false;

  constructor(
    private readonly engine: InferenceEngine,
    private readonly models: ModelPort,
    private readonly files: ModelFilePort,
    private readonly metrics: MetricsRepository,
  ) {}

  get state(): ReadableStore<BenchmarkState> {
    return this.store;
  }

  cancel(): void {
    this.cancelled = true;
    this.engine.stop();
  }

  async run(
    options: { coldLoad: boolean; maxNewTokens: number } = { coldLoad: true, maxNewTokens: 128 },
  ): Promise<void> {
    if (this.store.getSnapshot().running) {
      return;
    }
    const model = this.models.getActiveModel();
    if (!model) {
      this.store.set({ ...INITIAL, errorCode: 'MODEL_NOT_INSTALLED' });
      return;
    }
    if (this.engine.state.getSnapshot().status === 'generating') {
      this.store.set({ ...INITIAL, errorCode: 'RUNTIME_BUSY' });
      return;
    }
    this.cancelled = false;
    const startMetrics = await this.files.getRuntimeMetrics();
    const device = await this.files.getDeviceInfo().catch(() => null);
    const deviceLabel = device
      ? `${device.manufacturer} ${device.model} · API ${device.apiLevel}`
      : null;
    this.store.set({
      ...INITIAL,
      running: true,
      progress: 'Preparing',
      batteryStart: startMetrics.batteryPct,
      thermalStart: startMetrics.thermalStatus,
    });

    try {
      let coldLoadMs: number | null = null;
      if (options.coldLoad) {
        this.store.update(s => ({ ...s, progress: 'Unloading model' }));
        await this.engine.unload();
        this.store.update(s => ({ ...s, progress: 'Loading model (cold)' }));
        const t0 = Date.now();
        await this.engine.load(model);
        coldLoadMs = Date.now() - t0;
        this.store.update(s => ({ ...s, coldLoadMs }));
      } else if (this.engine.state.getSnapshot().status !== 'loaded') {
        await this.engine.load(model);
      }

      for (let i = 0; i < BENCHMARK_PROMPTS.length; i++) {
        if (this.cancelled) {
          throw new AppError('UNKNOWN', 'Benchmark cancelled');
        }
        this.store.update(s => ({
          ...s,
          progress: `Prompt ${i + 1} of ${BENCHMARK_PROMPTS.length}`,
        }));
        let peak: number | null = null;
        const sampler = setInterval(() => {
          void this.files
            .getRuntimeMetrics()
            .then(m => {
              peak = peak === null ? m.pssKb : Math.max(peak, m.pssKb);
            })
            .catch(() => undefined);
        }, 500);
        let result;
        try {
          result = await this.engine.generate(
            [
              { role: 'system', content: 'You are a helpful assistant.' },
              { role: 'user', content: BENCHMARK_PROMPTS[i]! },
            ],
            {
              temperature: 0,
              topP: 1,
              maxNewTokens: options.maxNewTokens,
              repetitionPenalty: 1,
              enableThinking: false,
            },
            () => undefined,
          );
        } finally {
          clearInterval(sampler);
        }
        const after = await this.files.getRuntimeMetrics();
        peak = peak === null ? after.pssKb : Math.max(peak, after.pssKb);
        if (result.finishReason === 'cancelled') {
          throw new AppError('UNKNOWN', 'Benchmark cancelled');
        }
        const run: BenchmarkRun = {
          prompt: i + 1,
          ttftMs: result.stats.timeToFirstTokenMs,
          tokensPerSecond: result.stats.tokensPerSecond,
          generatedTokens: result.stats.generatedTokens,
          promptTokens: result.stats.promptTokens,
          totalMs: result.stats.totalMs,
          peakPssKb: peak,
        };
        await this.metrics.record(model.modelId, 'benchmark', result.stats, {
          loadMs: i === 0 ? coldLoadMs : null,
          peakPssKb: peak,
          thermalStatus: after.thermalStatus,
          batteryStart: startMetrics.batteryPct,
          batteryEnd: after.batteryPct,
          device: deviceLabel,
        });
        this.store.update(s => ({ ...s, runs: [...s.runs, run] }));
      }
      const end = await this.files.getRuntimeMetrics();
      this.store.update(s => ({
        ...s,
        running: false,
        progress: 'Completed',
        batteryEnd: end.batteryPct,
        thermalEnd: end.thermalStatus,
        completedAt: Date.now(),
      }));
      logger.info('benchmark.completed', { runs: BENCHMARK_PROMPTS.length });
    } catch (e) {
      const error = toAppError(e);
      this.store.update(s => ({
        ...s,
        running: false,
        progress: this.cancelled ? 'Cancelled' : 'Failed',
        errorCode: this.cancelled ? null : error.code,
      }));
      logger.warn('benchmark.failed', { code: error.code, cancelled: this.cancelled });
    }
  }
}

export const THERMAL_LABELS: Record<number, string> = {
  [-1]: 'Not available (Android < 10)',
  0: 'None',
  1: 'Light',
  2: 'Moderate',
  3: 'Severe (throttling likely)',
  4: 'Critical',
  5: 'Emergency',
  6: 'Shutdown',
};

import {
  readNullableNumber,
  readNullableString,
  readNumber,
  readString,
  type SqlDatabase,
} from '../../core/database/SqlDatabase';
import { createId } from '../../core/ids';
import type { GenerationStats } from '../models/runtime/types';
import type { MetricsPort } from '../chat/services/ports';

export interface MetricRecord {
  readonly id: string;
  readonly modelId: string;
  readonly source: 'chat' | 'benchmark';
  readonly promptTokens: number;
  readonly generatedTokens: number;
  readonly ttftMs: number | null;
  readonly prefillMs: number;
  readonly decodeMs: number;
  readonly totalMs: number;
  readonly tokensPerSecond: number;
  readonly loadMs: number | null;
  readonly peakPssKb: number | null;
  readonly thermalStatus: number | null;
  readonly batteryStart: number | null;
  readonly batteryEnd: number | null;
  readonly device: string | null;
  readonly createdAt: number;
}

export interface MetricExtras {
  readonly loadMs?: number | null;
  readonly peakPssKb?: number | null;
  readonly thermalStatus?: number | null;
  readonly batteryStart?: number | null;
  readonly batteryEnd?: number | null;
  readonly device?: string | null;
}

/** Stores *measured* inference metrics only. Nothing here is estimated or synthetic. */
export class MetricsRepository implements MetricsPort {
  constructor(private readonly db: SqlDatabase, private readonly now: () => number = Date.now) {}

  async record(
    modelId: string,
    source: 'chat' | 'benchmark',
    stats: GenerationStats,
    extras: MetricExtras = {},
  ): Promise<void> {
    const t = this.now();
    await this.db.execute(
      `INSERT INTO inference_metric (id, model_id, source, prompt_tokens, generated_tokens, ttft_ms, prefill_ms, decode_ms,
        total_ms, tokens_per_second, load_ms, peak_pss_kb, thermal_status, battery_start, battery_end, device, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        createId(t),
        modelId,
        source,
        stats.promptTokens,
        stats.generatedTokens,
        stats.timeToFirstTokenMs,
        Math.round(stats.prefillMs),
        Math.round(stats.decodeMs),
        Math.round(stats.totalMs),
        stats.tokensPerSecond,
        extras.loadMs ?? null,
        extras.peakPssKb ?? null,
        extras.thermalStatus ?? null,
        extras.batteryStart ?? null,
        extras.batteryEnd ?? null,
        extras.device ?? null,
        t,
      ],
    );
    // Retention: keep the most recent 500 measurements.
    await this.db.execute(
      'DELETE FROM inference_metric WHERE id NOT IN (SELECT id FROM inference_metric ORDER BY created_at DESC LIMIT 500)',
    );
  }

  async list(limit = 50, source?: 'chat' | 'benchmark'): Promise<MetricRecord[]> {
    const r = source
      ? await this.db.execute(
          'SELECT * FROM inference_metric WHERE source = ? ORDER BY created_at DESC LIMIT ?',
          [source, limit],
        )
      : await this.db.execute('SELECT * FROM inference_metric ORDER BY created_at DESC LIMIT ?', [
          limit,
        ]);
    return r.rows.map(row => ({
      id: readString(row, 'id'),
      modelId: readString(row, 'model_id'),
      source: readString(row, 'source') as 'chat' | 'benchmark',
      promptTokens: readNumber(row, 'prompt_tokens'),
      generatedTokens: readNumber(row, 'generated_tokens'),
      ttftMs: readNullableNumber(row, 'ttft_ms'),
      prefillMs: readNumber(row, 'prefill_ms'),
      decodeMs: readNumber(row, 'decode_ms'),
      totalMs: readNumber(row, 'total_ms'),
      tokensPerSecond: readNumber(row, 'tokens_per_second'),
      loadMs: readNullableNumber(row, 'load_ms'),
      peakPssKb: readNullableNumber(row, 'peak_pss_kb'),
      thermalStatus: readNullableNumber(row, 'thermal_status'),
      batteryStart: readNullableNumber(row, 'battery_start'),
      batteryEnd: readNullableNumber(row, 'battery_end'),
      device: readNullableString(row, 'device'),
      createdAt: readNumber(row, 'created_at'),
    }));
  }

  async clear(): Promise<void> {
    await this.db.execute('DELETE FROM inference_metric');
  }
}

export interface MetricSummary {
  readonly count: number;
  readonly medianTps: number | null;
  readonly medianTtftMs: number | null;
  readonly minTps: number | null;
  readonly maxTps: number | null;
}

function median(values: number[]): number | null {
  if (values.length === 0) {
    return null;
  }
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

export function summarize(records: readonly MetricRecord[]): MetricSummary {
  const tps = records.filter(r => r.generatedTokens > 0).map(r => r.tokensPerSecond);
  const ttft = records.map(r => r.ttftMs).filter((v): v is number => v !== null);
  return {
    count: records.length,
    medianTps: median(tps),
    medianTtftMs: median(ttft),
    minTps: tps.length ? Math.min(...tps) : null,
    maxTps: tps.length ? Math.max(...tps) : null,
  };
}

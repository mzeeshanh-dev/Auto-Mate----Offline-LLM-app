/**
 * Groq API keys added by the admin, used in round robin with a 97% cutoff.
 *
 * Groq limits each organisation (key) per model on four counters: requests per
 * minute (RPM), requests per day (RPD), tokens per minute (TPM) and tokens per
 * day (TPD). Responses carry headers for RPD and TPM (limit, remaining, reset);
 * RPM and TPD are counted here from this app's own requests against the limits
 * the admin entered (from the Groq console's limits page).
 *
 * A key is frozen when any counter reaches 97% of its limit, until that
 * counter resets; a 429 freezes it for the retry-after time; a 401 disables it.
 * The admin can enable or disable keys at any time.
 *
 * Keys themselves are stored encrypted (Android Keystore) under groq_key_<id>;
 * the database holds only a label, the last 4 characters and usage.
 */
import { z } from 'zod';
import { AppError } from '../../core/errors/AppError';
import { createId } from '../../core/ids';
import { logger } from '../../core/logging/logger';
import { Store, type ReadableStore } from '../../core/state/Store';
import {
  readNullableNumber,
  readNullableString,
  readNumber,
  readString,
  type SqlDatabase,
  type SqlRow,
} from '../../core/database/SqlDatabase';
import type { SecretPort } from '../../infrastructure/native/secrets';

export const CUTOFF = 0.97;
const MINUTE = 60_000;
const DAY = 86_400_000;

export const LimitsSchema = z.object({
  rpm: z.number().int().min(1).max(1_000_000),
  rpd: z.number().int().min(1).max(100_000_000),
  tpm: z.number().int().min(1).max(100_000_000),
  tpd: z.number().int().min(1).max(10_000_000_000),
});
export type KeyLimits = z.infer<typeof LimitsSchema>;

/**
 * Starting values for a new key; the admin should copy the real numbers for the
 * chosen model from console.groq.com/settings/limits. RPD and TPM are corrected
 * automatically from Groq's response headers.
 */
export const DEFAULT_LIMITS: KeyLimits = { rpm: 30, rpd: 1000, tpm: 6000, tpd: 100_000 };

const StateSchema = z.object({
  limits: LimitsSchema.default(DEFAULT_LIMITS),
  /** Request times in the last 24 h with tokens used: [timestamp, tokens]. */
  usage: z
    .array(z.tuple([z.number(), z.number()]))
    .max(20_000)
    .default([]),
  /** From Groq headers. */
  headerRpd: z.number().nullable().default(null),
  headerRpdRemaining: z.number().nullable().default(null),
  headerRpdResetAt: z.number().nullable().default(null),
  headerTpm: z.number().nullable().default(null),
  headerTpmRemaining: z.number().nullable().default(null),
  headerTpmResetAt: z.number().nullable().default(null),
  totalRequests: z.number().default(0),
  totalTokens: z.number().default(0),
});
type KeyState = z.infer<typeof StateSchema>;

export interface GroqKeyInfo {
  readonly id: string;
  readonly label: string;
  readonly last4: string;
  readonly enabled: boolean;
  readonly frozenUntil: number;
  readonly freezeReason: string | null;
  readonly lastValidatedAt: number | null;
  readonly lastError: string | null;
  readonly createdAt: number;
  readonly limits: KeyLimits;
  readonly used: { rpm: number; rpd: number; tpm: number; tpd: number };
  readonly totalRequests: number;
  readonly totalTokens: number;
}

export interface RateHeaders {
  readonly [name: string]: string | undefined;
}

/** Parses Groq reset durations like "2m59.56s", "7.66s", "1h2m3s", "120ms". */
export function parseResetMs(value: string | undefined): number | null {
  if (!value) {
    return null;
  }
  const re = /(\d+(?:\.\d+)?)(ms|h|m|s)/g;
  let total = 0;
  let matched = false;
  let m: RegExpExecArray | null;
  while ((m = re.exec(value)) !== null) {
    matched = true;
    const n = Number(m[1]);
    total += m[2] === 'h' ? n * 3_600_000 : m[2] === 'm' ? n * MINUTE : m[2] === 's' ? n * 1000 : n;
  }
  if (!matched) {
    const seconds = Number(value);
    return Number.isFinite(seconds) ? seconds * 1000 : null;
  }
  return Math.ceil(total);
}

function num(value: string | undefined): number | null {
  if (value === undefined) {
    return null;
  }
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** Usage within the window ending now. */
function used(state: KeyState, now: number) {
  let rpm = 0;
  let rpd = 0;
  let tpm = 0;
  let tpd = 0;
  for (const [t, tokens] of state.usage) {
    if (now - t < DAY) {
      rpd++;
      tpd += tokens;
      if (now - t < MINUTE) {
        rpm++;
        tpm += tokens;
      }
    }
  }
  return { rpm, rpd, tpm, tpd };
}

/**
 * When the key must rest, and why: the earliest moment every counter is back
 * under the cutoff. Returns 0 when the key can be used now.
 */
export function freezeUntil(
  state: KeyState,
  now: number,
): { until: number; reason: string | null } {
  const u = used(state, now);
  const { limits } = state;
  const candidates: { until: number; reason: string }[] = [];
  // Oldest entry inside a window: when it expires, the count drops by one.
  const expiryOf = (window: number) => {
    const inside = state.usage.filter(([t]) => now - t < window).map(([t]) => t);
    return inside.length ? Math.min(...inside) + window : now;
  };
  if (u.rpm >= limits.rpm * CUTOFF) {
    candidates.push({ until: expiryOf(MINUTE), reason: 'RPM at 97%' });
  }
  if (u.tpm >= limits.tpm * CUTOFF) {
    candidates.push({ until: expiryOf(MINUTE), reason: 'TPM at 97%' });
  }
  const rpdLimit = state.headerRpd ?? limits.rpd;
  if (u.rpd >= rpdLimit * CUTOFF) {
    candidates.push({ until: expiryOf(DAY), reason: 'RPD at 97%' });
  }
  if (u.tpd >= limits.tpd * CUTOFF) {
    candidates.push({ until: expiryOf(DAY), reason: 'TPD at 97%' });
  }
  // Groq's own counters (more accurate when present).
  if (
    state.headerRpd !== null &&
    state.headerRpdRemaining !== null &&
    state.headerRpdResetAt !== null &&
    state.headerRpdResetAt > now &&
    state.headerRpdRemaining <= state.headerRpd * (1 - CUTOFF)
  ) {
    candidates.push({ until: state.headerRpdResetAt, reason: 'RPD at 97% (Groq)' });
  }
  if (
    state.headerTpm !== null &&
    state.headerTpmRemaining !== null &&
    state.headerTpmResetAt !== null &&
    state.headerTpmResetAt > now &&
    state.headerTpmRemaining <= state.headerTpm * (1 - CUTOFF)
  ) {
    candidates.push({ until: state.headerTpmResetAt, reason: 'TPM at 97% (Groq)' });
  }
  if (candidates.length === 0) {
    return { until: 0, reason: null };
  }
  // Every exhausted counter must recover, so wait for the latest one.
  const worst = candidates.reduce((a, b) => (b.until > a.until ? b : a));
  return worst;
}

interface KeyRow {
  readonly id: string;
  readonly label: string;
  readonly last4: string;
  readonly enabled: boolean;
  readonly frozenUntil: number;
  readonly freezeReason: string | null;
  readonly lastValidatedAt: number | null;
  readonly lastError: string | null;
  readonly createdAt: number;
  readonly state: KeyState;
}

function parseState(json: string): KeyState {
  try {
    return StateSchema.parse(JSON.parse(json));
  } catch {
    return StateSchema.parse({});
  }
}

function toRow(row: SqlRow): KeyRow {
  return {
    id: readString(row, 'id'),
    label: readString(row, 'label'),
    last4: readString(row, 'last4'),
    enabled: readNumber(row, 'enabled') === 1,
    frozenUntil: readNumber(row, 'frozen_until'),
    freezeReason: readNullableString(row, 'freeze_reason'),
    lastValidatedAt: readNullableNumber(row, 'last_validated_at'),
    lastError: readNullableString(row, 'last_error'),
    createdAt: readNumber(row, 'created_at'),
    state: parseState(readString(row, 'state_json')),
  };
}

export const secretNameFor = (id: string) => `groq_key_${id}` as const;

export type KeyValidator = (
  apiKey: string,
) => Promise<{ ok: boolean; models: string[]; error?: string }>;

export interface LeasedKey {
  readonly id: string;
  readonly apiKey: string;
  readonly secretName: string;
}

export class GroqKeyPool {
  private readonly store = new Store<readonly GroqKeyInfo[]>([]);
  private rows: KeyRow[] = [];
  private cursor = 0;
  private models: string[] = [];

  constructor(
    private readonly db: SqlDatabase,
    private readonly secrets: SecretPort,
    private readonly validator: KeyValidator,
    private readonly now: () => number = Date.now,
  ) {}

  get keys(): ReadableStore<readonly GroqKeyInfo[]> {
    return this.store;
  }

  /** Models reported by Groq at the last successful validation. */
  get availableModels(): readonly string[] {
    return this.models;
  }

  async init(): Promise<void> {
    await this.reload();
  }

  private async reload(): Promise<void> {
    const res = await this.db.execute('SELECT * FROM groq_key ORDER BY sort_order, created_at');
    this.rows = res.rows.map(toRow);
    this.publish();
  }

  private publish(): void {
    const now = this.now();
    this.store.set(
      this.rows.map(r => ({
        id: r.id,
        label: r.label,
        last4: r.last4,
        enabled: r.enabled,
        frozenUntil: r.frozenUntil > now ? r.frozenUntil : 0,
        freezeReason: r.frozenUntil > now ? r.freezeReason : null,
        lastValidatedAt: r.lastValidatedAt,
        lastError: r.lastError,
        createdAt: r.createdAt,
        limits: r.state.limits,
        used: used(r.state, now),
        totalRequests: r.state.totalRequests,
        totalTokens: r.state.totalTokens,
      })),
    );
  }

  private async save(row: KeyRow): Promise<void> {
    await this.db.execute(
      `UPDATE groq_key SET label = ?, enabled = ?, frozen_until = ?, freeze_reason = ?, state_json = ?,
        last_validated_at = ?, last_error = ? WHERE id = ?`,
      [
        row.label,
        row.enabled ? 1 : 0,
        row.frozenUntil,
        row.freezeReason,
        JSON.stringify(row.state),
        row.lastValidatedAt,
        row.lastError,
        row.id,
      ],
    );
    this.rows = this.rows.map(r => (r.id === row.id ? row : r));
    this.publish();
  }

  /** True when at least one key can serve a request now. */
  hasUsableKey(): boolean {
    const now = this.now();
    return this.rows.some(
      r => r.enabled && r.frozenUntil <= now && freezeUntil(r.state, now).until <= now,
    );
  }

  hasAnyKey(): boolean {
    return this.rows.some(r => r.enabled);
  }

  // ---- Admin ---------------------------------------------------------------

  /** Validates with Groq, then stores the key encrypted. */
  async addKey(
    label: string,
    apiKey: string,
    limits: KeyLimits = DEFAULT_LIMITS,
  ): Promise<GroqKeyInfo> {
    const key = apiKey.trim();
    if (!/^gsk_[A-Za-z0-9]{20,200}$/.test(key)) {
      throw new AppError(
        'VALIDATION_FAILED',
        'That does not look like a Groq key (it starts with gsk_).',
      );
    }
    if (this.rows.length >= 50) {
      throw new AppError('VALIDATION_FAILED', 'At most 50 keys.');
    }
    const check = await this.validator(key);
    if (!check.ok) {
      throw new AppError('VALIDATION_FAILED', check.error ?? 'Groq rejected this key.');
    }
    this.models = check.models;
    const id = createId(this.now());
    await this.secrets.set(secretNameFor(id), key);
    const state = StateSchema.parse({ limits: LimitsSchema.parse(limits) });
    await this.db.execute(
      `INSERT INTO groq_key (id, label, last4, enabled, sort_order, state_json, last_validated_at, created_at)
       VALUES (?, ?, ?, 1, ?, ?, ?, ?)`,
      [
        id,
        label.trim().slice(0, 40) || `Key ${this.rows.length + 1}`,
        key.slice(-4),
        this.rows.length,
        JSON.stringify(state),
        this.now(),
        this.now(),
      ],
    );
    logger.info('groq.key_added', { keys: this.rows.length + 1 });
    await this.reload();
    return this.store.getSnapshot().find(k => k.id === id)!;
  }

  async revalidate(id: string): Promise<boolean> {
    const row = this.rows.find(r => r.id === id);
    if (!row) {
      return false;
    }
    const key = await this.secrets.get(secretNameFor(id));
    if (!key) {
      await this.save({ ...row, enabled: false, lastError: 'Key missing from secure storage' });
      return false;
    }
    const check = await this.validator(key);
    if (check.ok) {
      this.models = check.models;
    }
    await this.save({
      ...row,
      lastValidatedAt: this.now(),
      lastError: check.ok ? null : check.error ?? 'Rejected by Groq',
      // A key that works again is unfrozen if it was disabled by a 401.
      enabled: check.ok ? row.enabled || row.freezeReason === 'invalid' : row.enabled,
      freezeReason: check.ok && row.freezeReason === 'invalid' ? null : row.freezeReason,
    });
    return check.ok;
  }

  async setEnabled(id: string, enabled: boolean): Promise<void> {
    const row = this.rows.find(r => r.id === id);
    if (row) {
      await this.save({ ...row, enabled });
    }
  }

  /** Clears a freeze by hand (the admin knows the limit was reset). */
  async unfreeze(id: string): Promise<void> {
    const row = this.rows.find(r => r.id === id);
    if (row) {
      await this.save({
        ...row,
        frozenUntil: 0,
        freezeReason: null,
        state: { ...row.state, usage: [], headerRpdRemaining: null, headerTpmRemaining: null },
      });
    }
  }

  async setLimits(id: string, limits: KeyLimits): Promise<void> {
    const row = this.rows.find(r => r.id === id);
    if (row) {
      await this.save({ ...row, state: { ...row.state, limits: LimitsSchema.parse(limits) } });
    }
  }

  async rename(id: string, label: string): Promise<void> {
    const row = this.rows.find(r => r.id === id);
    if (row) {
      await this.save({ ...row, label: label.trim().slice(0, 40) || row.label });
    }
  }

  async removeKey(id: string): Promise<void> {
    await this.secrets.remove(secretNameFor(id));
    await this.db.execute('DELETE FROM groq_key WHERE id = ?', [id]);
    await this.reload();
  }

  // ---- Use -----------------------------------------------------------------

  /** Next usable key in round robin, or null when every key is disabled or frozen. */
  async lease(): Promise<LeasedKey | null> {
    const now = this.now();
    const count = this.rows.length;
    for (let i = 0; i < count; i++) {
      const row = this.rows[(this.cursor + i) % count]!;
      if (!row.enabled) {
        continue;
      }
      if (row.frozenUntil > now) {
        continue;
      }
      const freeze = freezeUntil(row.state, now);
      if (freeze.until > now) {
        await this.save({ ...row, frozenUntil: freeze.until, freezeReason: freeze.reason });
        logger.info('groq.key_frozen', { reason: freeze.reason ?? '' });
        continue;
      }
      const apiKey = await this.secrets.get(secretNameFor(row.id));
      if (!apiKey) {
        await this.save({ ...row, enabled: false, lastError: 'Key missing from secure storage' });
        continue;
      }
      this.cursor = (this.cursor + i + 1) % count;
      return { id: row.id, apiKey, secretName: secretNameFor(row.id) };
    }
    return null;
  }

  /** Records a finished request: tokens used and Groq's rate-limit headers. */
  async report(
    id: string,
    outcome: { status: number; tokens: number; headers: RateHeaders },
  ): Promise<void> {
    const row = this.rows.find(r => r.id === id);
    if (!row) {
      return;
    }
    const now = this.now();
    const h = outcome.headers;
    const rpdReset = parseResetMs(h['x-ratelimit-reset-requests']);
    const tpmReset = parseResetMs(h['x-ratelimit-reset-tokens']);
    const state: KeyState = {
      ...row.state,
      usage: [
        ...row.state.usage.filter(([t]) => now - t < DAY),
        [now, Math.max(0, outcome.tokens)],
      ],
      headerRpd: num(h['x-ratelimit-limit-requests']) ?? row.state.headerRpd,
      headerRpdRemaining: num(h['x-ratelimit-remaining-requests']) ?? row.state.headerRpdRemaining,
      headerRpdResetAt: rpdReset !== null ? now + rpdReset : row.state.headerRpdResetAt,
      headerTpm: num(h['x-ratelimit-limit-tokens']) ?? row.state.headerTpm,
      headerTpmRemaining: num(h['x-ratelimit-remaining-tokens']) ?? row.state.headerTpmRemaining,
      headerTpmResetAt: tpmReset !== null ? now + tpmReset : row.state.headerTpmResetAt,
      totalRequests: row.state.totalRequests + 1,
      totalTokens: row.state.totalTokens + Math.max(0, outcome.tokens),
    };
    // Groq's TPM limit header is authoritative for that counter.
    if (state.headerTpm !== null) {
      state.limits = { ...state.limits, tpm: state.headerTpm };
    }
    let next: KeyRow = { ...row, state };
    if (outcome.status === 429) {
      const retry = parseResetMs(h['retry-after']) ?? MINUTE;
      next = {
        ...next,
        frozenUntil: now + Math.max(retry, 1000),
        freezeReason: 'Rate limited (429)',
      };
    } else if (outcome.status === 401 || outcome.status === 403) {
      next = {
        ...next,
        enabled: false,
        freezeReason: 'invalid',
        lastError: `Rejected by Groq (${outcome.status})`,
      };
    } else {
      const freeze = freezeUntil(state, now);
      next =
        freeze.until > now
          ? { ...next, frozenUntil: freeze.until, freezeReason: freeze.reason }
          : { ...next, lastError: outcome.status >= 400 ? `HTTP ${outcome.status}` : null };
    }
    await this.save(next);
  }
}

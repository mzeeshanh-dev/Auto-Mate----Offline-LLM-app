/**
 * Privacy-preserving structured logger.
 *
 * Design rules:
 * - Callers log an *event name* plus scalar metadata. There is no free-form
 *   message parameter, so conversation content cannot be logged by accident.
 * - Metadata keys that look like they carry user content are redacted.
 * - String values are truncated.
 * - Entries are kept in an in-memory ring buffer (for the Activity screen) and
 *   never persisted or sent anywhere. No telemetry.
 */
export type LogLevel = 'debug' | 'info' | 'warn' | 'error';
export type LogMeta = Record<string, string | number | boolean | null | undefined>;

export interface LogEntry {
  readonly timestamp: number;
  readonly level: LogLevel;
  readonly event: string;
  readonly meta: Readonly<Record<string, string | number | boolean | null>>;
}

export interface Logger {
  debug(event: string, meta?: LogMeta): void;
  info(event: string, meta?: LogMeta): void;
  warn(event: string, meta?: LogMeta): void;
  error(event: string, meta?: LogMeta): void;
  entries(): readonly LogEntry[];
  subscribe(listener: () => void): () => void;
}

const SENSITIVE_KEY =
  /(content|prompt|message|text|query|token|answer|response|body|memory|key|secret|password)/i;
const MAX_STRING = 120;
const LEVEL_ORDER: Record<LogLevel, number> = { debug: 0, info: 1, warn: 2, error: 3 };

export function sanitizeMeta(
  meta: LogMeta | undefined,
): Record<string, string | number | boolean | null> {
  const out: Record<string, string | number | boolean | null> = {};
  if (!meta) {
    return out;
  }
  for (const [key, value] of Object.entries(meta)) {
    if (value === undefined) {
      continue;
    }
    if (SENSITIVE_KEY.test(key) && typeof value === 'string') {
      out[key] = `[redacted:${value.length}]`;
      continue;
    }
    out[key] =
      typeof value === 'string' && value.length > MAX_STRING
        ? `${value.slice(0, MAX_STRING)}…`
        : value;
  }
  return out;
}

export interface LoggerOptions {
  readonly minLevel: LogLevel;
  readonly capacity: number;
  readonly sink?: (entry: LogEntry) => void;
  readonly now?: () => number;
}

export function createLogger(options: LoggerOptions): Logger {
  const buffer: LogEntry[] = [];
  const listeners = new Set<() => void>();
  const now = options.now ?? Date.now;

  const write = (level: LogLevel, event: string, meta?: LogMeta): void => {
    if (LEVEL_ORDER[level] < LEVEL_ORDER[options.minLevel]) {
      return;
    }
    const entry: LogEntry = { timestamp: now(), level, event, meta: sanitizeMeta(meta) };
    buffer.push(entry);
    if (buffer.length > options.capacity) {
      buffer.splice(0, buffer.length - options.capacity);
    }
    options.sink?.(entry);
    listeners.forEach(l => l());
  };

  return {
    debug: (e, m) => write('debug', e, m),
    info: (e, m) => write('info', e, m),
    warn: (e, m) => write('warn', e, m),
    error: (e, m) => write('error', e, m),
    entries: () => buffer.slice(),
    subscribe: listener => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

const consoleSink = (entry: LogEntry): void => {
  if (entry.level === 'error') {
    console.error(`[${entry.event}]`, entry.meta);
  } else if (entry.level === 'warn') {
    console.warn(`[${entry.event}]`, entry.meta);
  }
};

/** App-wide logger. Debug builds keep debug entries; release builds keep info+. */
export const logger: Logger = createLogger({
  minLevel: typeof __DEV__ !== 'undefined' && __DEV__ ? 'debug' : 'info',
  capacity: 500,
  sink: consoleSink,
});

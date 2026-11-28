/**
 * Auto Mate search proxy.
 *
 *   POST /v1/research  {"query": "..."}  ->  ResearchResponse
 *   GET  /health
 *
 * Holds the search API key; performs NO LLM inference; stores nothing
 * (queries are not logged). Rate limited per client and per day.
 */
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import { createFetcher, type WebPageFetcher } from './fetcher.ts';
import { BraveSearchProvider, ProviderError, type WebSearchProvider } from './providers.ts';
import { RateLimiter } from './rateLimit.ts';
import { research, validateQuery } from './research.ts';

export interface ServerConfig {
  readonly provider: WebSearchProvider;
  readonly fetcher: WebPageFetcher;
  readonly perClientLimit: number;
  readonly perClientWindowMs: number;
  readonly dailyLimit: number;
  readonly trustProxy: boolean;
  readonly maxBodyBytes: number;
}

function send(res: ServerResponse, status: number, body: unknown): void {
  const json = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'content-length': Buffer.byteLength(json),
  });
  res.end(json);
}

function clientId(req: IncomingMessage, trustProxy: boolean): string {
  if (trustProxy) {
    const fwd = String(req.headers['x-forwarded-for'] ?? '')
      .split(',')[0]
      ?.trim();
    if (fwd) {
      return fwd;
    }
  }
  return req.socket.remoteAddress ?? 'unknown';
}

async function readBody(req: IncomingMessage, max: number): Promise<string | null> {
  return new Promise(resolve => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > max) {
        // Stop buffering but keep the socket open so a 413 can be sent.
        resolve(null);
        req.removeAllListeners('data');
        req.resume();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', () => resolve(null));
  });
}

export function createHandler(config: ServerConfig) {
  const perClient = new RateLimiter(config.perClientLimit, config.perClientWindowMs);
  const daily = new RateLimiter(config.dailyLimit, 24 * 60 * 60 * 1000);

  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    try {
      const url = new URL(req.url ?? '/', 'http://localhost');
      if (req.method === 'GET' && url.pathname === '/health') {
        send(res, 200, { ok: true, provider: config.provider.name });
        return;
      }
      if (req.method !== 'POST' || url.pathname !== '/v1/research') {
        send(res, 404, { error: 'not_found' });
        return;
      }
      if (!String(req.headers['content-type'] ?? '').startsWith('application/json')) {
        send(res, 415, { error: 'unsupported_media_type' });
        return;
      }
      const id = clientId(req, config.trustProxy);
      if (!perClient.take(id)) {
        send(res, 429, { error: 'rate_limited' });
        return;
      }
      if (!daily.take('global')) {
        send(res, 429, { error: 'daily_limit' });
        return;
      }
      const raw = await readBody(req, config.maxBodyBytes);
      if (raw === null) {
        send(res, 413, { error: 'body_too_large' });
        return;
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        send(res, 400, { error: 'invalid_json' });
        return;
      }
      const query = validateQuery((parsed as { query?: unknown })?.query);
      if (!query) {
        send(res, 400, { error: 'invalid_query' });
        return;
      }
      const result = await research(query, { provider: config.provider, fetcher: config.fetcher });
      send(res, 200, result);
    } catch (e) {
      // Never echo internals or the query back.
      const status = e instanceof ProviderError ? 502 : 500;
      send(res, status, { error: status === 502 ? 'provider_failed' : 'internal_error' });
    }
  };
}

function intEnv(name: string, fallback: number): number {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v > 0 ? v : fallback;
}

if (process.argv[1] && /server\.ts$/.test(process.argv[1])) {
  const apiKey = process.env.BRAVE_API_KEY ?? '';
  if (!apiKey) {
    console.error('BRAVE_API_KEY is not set. Refusing to start.');
    process.exit(1);
  }
  const handler = createHandler({
    provider: new BraveSearchProvider(apiKey),
    fetcher: createFetcher({
      timeoutMs: 8000,
      maxBytes: 2_000_000,
      maxRedirects: 3,
      userAgent: 'AutoMateResearch/1.0',
    }),
    perClientLimit: intEnv('RATE_LIMIT_PER_CLIENT', 30),
    perClientWindowMs: intEnv('RATE_LIMIT_WINDOW_MS', 10 * 60 * 1000),
    dailyLimit: intEnv('DAILY_LIMIT', 2000),
    trustProxy: process.env.TRUST_PROXY === '1',
    maxBodyBytes: 4096,
  });
  const port = intEnv('PORT', 8787);
  http
    .createServer((req, res) => void handler(req, res))
    .listen(port, () => {
      console.warn(`Auto Mate search proxy listening on :${port}`);
    });
}

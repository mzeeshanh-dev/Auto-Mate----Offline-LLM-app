/**
 * Search proxy pipeline and HTTP handler, run against a real local HTTP server
 * with a fake provider and fake page fetcher (no external network).
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  canonicalUrl,
  extractPublishedDate,
  extractTitle,
  isLikelyPrimary,
  relevantExcerpt,
} from '../../proxy/src/extract';
import type { FetchedPage, WebPageFetcher } from '../../proxy/src/fetcher';
import {
  BraveSearchProvider,
  type SearchResult,
  type WebSearchProvider,
} from '../../proxy/src/providers';
import { RateLimiter } from '../../proxy/src/rateLimit';
import { research, validateQuery } from '../../proxy/src/research';
import { createHandler } from '../../proxy/src/server';

const page = (title: string, body: string, date?: string): string =>
  `<html><head><title>${title}</title>${
    date ? `<meta property="article:published_time" content="${date}">` : ''
  }</head><body><article>${body}</article></body></html>`;

const LONG = (topic: string) =>
  `<p>${topic} is discussed in this paragraph with enough words to be considered a useful excerpt for the reader.</p><p>Unrelated filler paragraph that talks about something else entirely and has no matching words.</p>`;

class FakeProvider implements WebSearchProvider {
  readonly name = 'fake';
  constructor(private readonly results: SearchResult[]) {}
  async search(): Promise<SearchResult[]> {
    return this.results;
  }
}

class FakeFetcher implements WebPageFetcher {
  constructor(private readonly pages: Record<string, FetchedPage | Error>) {}
  async fetch(url: string): Promise<FetchedPage> {
    const p = this.pages[url];
    if (!p || p instanceof Error) {
      throw p ?? new Error('not found');
    }
    return p;
  }
}

const results: SearchResult[] = [
  {
    url: 'https://news.example.com/a?utm_source=x',
    title: 'A',
    snippet: 'Snippet about battery life and charging habits.',
    providerDate: null,
  },
  { url: 'https://news.example.com/a', title: 'A again', snippet: 'dup', providerDate: null },
  { url: 'http://insecure.example.com/', title: 'insecure', snippet: 'x', providerDate: null },
  { url: 'https://127.0.0.1/admin', title: 'internal', snippet: 'x', providerDate: null },
  {
    url: 'https://www.energy.gov/b',
    title: 'B',
    snippet: 'Snippet about battery degradation in heat conditions.',
    providerDate: null,
  },
  {
    url: 'https://broken.example.org/c',
    title: 'C',
    snippet: 'Snippet about battery.',
    providerDate: null,
  },
];

const fetcher = new FakeFetcher({
  'https://news.example.com/a?utm_source=x': {
    finalUrl: 'https://news.example.com/a?utm_source=x',
    contentType: 'text/html; charset=utf-8',
    body: page('Battery article', LONG('Battery charging'), '2026-03-04T10:00:00Z'),
  },
  'https://www.energy.gov/b': {
    finalUrl: 'https://www.energy.gov/b',
    contentType: 'text/html',
    body: page('Energy.gov', LONG('Battery degradation in heat')),
  },
  'https://broken.example.org/c': new Error('timeout'),
});

describe('research pipeline', () => {
  it('dedupes, blocks unsafe URLs, fetches pages and normalises sources', async () => {
    const r = await research('battery charging heat', {
      provider: new FakeProvider(results),
      fetcher,
      now: () => 1234,
    });
    expect(r.sources.map(s => s.url)).toEqual([
      'https://news.example.com/a',
      'https://www.energy.gov/b',
    ]);
    const [a, b] = r.sources;
    expect(a!.title).toBe('Battery article');
    expect(a!.publishedAt).toBe('2026-03-04');
    expect(a!.retrievedAt).toBe(1234);
    expect(a!.fetched).toBe(true);
    expect(a!.excerpt).toContain('Battery charging is discussed');
    expect(b!.domain).toBe('energy.gov');
    expect(b!.isPrimary).toBe(true);
    expect(b!.publishedAt).toBeNull(); // never guessed
  });

  it('falls back to snippets flagged fetched=false when no page can be read', async () => {
    const r = await research('battery', {
      provider: new FakeProvider(results),
      fetcher: new FakeFetcher({}),
    });
    expect(r.sources.length).toBeGreaterThan(0);
    expect(r.sources.every(s => !s.fetched)).toBe(true);
  });

  it('validates queries', () => {
    expect(validateQuery('  ok query ')).toBe('ok query');
    expect(validateQuery('a')).toBeNull();
    expect(validateQuery('x'.repeat(301))).toBeNull();
    expect(validateQuery(42)).toBeNull();
    expect(validateQuery('a\u0000b')).toBe('a b');
  });
});

describe('normalisation helpers', () => {
  it('canonicalises URLs by dropping tracking params and fragments', () => {
    expect(canonicalUrl('https://Ex.com/a?utm_medium=x&id=3#top')).toBe('https://ex.com/a?id=3');
  });
  it('extracts title and only well-formed, non-future dates', () => {
    expect(extractTitle('<title>Hello &amp; world</title>')).toBe('Hello & world');
    expect(
      extractPublishedDate('<meta property="article:published_time" content="2099-01-01">'),
    ).toBeNull();
    expect(extractPublishedDate('<time datetime="2025-12-24">x</time>')).toBe('2025-12-24');
    expect(extractPublishedDate('<p>no date</p>')).toBeNull();
  });
  it('labels institutional domains as primary', () => {
    expect(isLikelyPrimary('nasa.gov')).toBe(true);
    expect(isLikelyPrimary('ox.ac.uk')).toBe(true);
    expect(isLikelyPrimary('developer.android.com')).toBe(true);
    expect(isLikelyPrimary('randomblog.com')).toBe(false);
  });
  it('selects relevant paragraphs within the size limit', () => {
    const text = [
      'alpha beta gamma '.repeat(5),
      'battery charging tips '.repeat(5),
      'zeta '.repeat(20),
    ].join('\n');
    const ex = relevantExcerpt(text, 'battery charging', 120);
    expect(ex).toContain('battery charging');
    expect(ex.length).toBeLessThanOrEqual(120);
  });
});

describe('Brave provider', () => {
  it('sends the key as a header (never in the URL) and parses results', async () => {
    let seenUrl = '';
    let seenHeaders: Record<string, string> = {};
    const fetchImpl = (async (url: URL, init: { headers: Record<string, string> }) => {
      seenUrl = url.toString();
      seenHeaders = init.headers;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          web: {
            results: [
              {
                url: 'https://a.com',
                title: '<strong>A</strong>',
                description: 'd &amp; e',
                page_age: '2026-01-01',
              },
              { url: 'http://insecure.com', title: 'x' },
              'garbage',
            ],
          },
        }),
      };
    }) as unknown as typeof fetch;
    const p = new BraveSearchProvider('secret-key', 1000, fetchImpl);
    const r = await p.search('q', 5);
    expect(seenUrl).not.toContain('secret-key');
    expect(seenHeaders['x-subscription-token']).toBe('secret-key');
    expect(r).toEqual([
      { url: 'https://a.com', title: 'A', snippet: 'd & e', providerDate: '2026-01-01' },
    ]);
  });
});

describe('rate limiter', () => {
  it('limits per key per window', () => {
    let t = 0;
    const rl = new RateLimiter(2, 1000, () => t);
    expect([rl.take('a'), rl.take('a'), rl.take('a'), rl.take('b')]).toEqual([
      true,
      true,
      false,
      true,
    ]);
    t = 1000;
    expect(rl.take('a')).toBe(true);
  });
});

describe('HTTP handler', () => {
  let server: http.Server;
  let base = '';
  beforeAll(done => {
    const handler = createHandler({
      provider: new FakeProvider(results),
      fetcher,
      perClientLimit: 3,
      perClientWindowMs: 60_000,
      dailyLimit: 100,
      trustProxy: false,
      maxBodyBytes: 256,
    });
    server = http.createServer((req, res) => void handler(req, res));
    server.listen(0, '127.0.0.1', () => {
      base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      done();
    });
  });
  afterAll(done => {
    server.close(() => done());
  });

  const post = (body: string, type = 'application/json') =>
    fetch(`${base}/v1/research`, { method: 'POST', headers: { 'content-type': type }, body });

  it('serves health and 404s unknown routes', async () => {
    expect((await fetch(`${base}/health`)).status).toBe(200);
    expect((await fetch(`${base}/admin`)).status).toBe(404);
  });

  it('returns research results for a valid query', async () => {
    const res = await post(JSON.stringify({ query: 'battery charging' }));
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const json = (await res.json()) as { sources: unknown[] };
    expect(json.sources.length).toBe(2);
  });

  it('rejects bad input without echoing it, and rate limits', async () => {
    expect((await post('not json')).status).toBe(400);
    const tooBig = await post(JSON.stringify({ query: 'x'.repeat(1000) }));
    expect([400, 413]).toContain(tooBig.status);
    const limited = await post(JSON.stringify({ query: 'battery' }));
    expect(limited.status).toBe(429);
    expect(await limited.text()).not.toContain('battery');
  });

  it('rejects non-JSON content types', async () => {
    expect((await post('query=x', 'application/x-www-form-urlencoded')).status).toBe(415);
  });
});

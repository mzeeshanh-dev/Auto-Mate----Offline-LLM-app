/**
 * Tavily (https://tavily.com): a search API built for AI agents. It returns
 * the relevant passage of each page, so answers can quote current sources.
 * The admin adds the key in the admin panel; it is stored encrypted and only
 * the search query (or page URL) is sent.
 *
 * All returned text is untrusted web content: it is length-limited, control
 * tokens are neutralised, and URLs must be public http(s) addresses.
 */
import { z } from 'zod';
import { AppError } from '../../../core/errors/AppError';
import type { ProxyResponse, ProxySource, SearchClient } from '../services/SearchClient';
import { canonicalUrl, domainOf, isLikelyPrimary, neutralizeControlTokens } from './extract';
import { isPublicWebUrl } from './pageGuard';

const API = 'https://api.tavily.com';
const EXCERPT_CHARS = 1800;
const PAGE_CHARS = 8000;

const SearchSchema = z.object({
  results: z
    .array(
      z.object({
        title: z.string().max(500).default(''),
        url: z.string().max(2048),
        content: z.string().max(20_000).default(''),
        published_date: z.string().max(60).nullable().optional(),
      }),
    )
    .max(20)
    .default([]),
});

const ExtractSchema = z.object({
  results: z
    .array(z.object({ url: z.string().max(2048), raw_content: z.string().nullable().optional() }))
    .max(5)
    .default([]),
});

type FetchLike = typeof fetch;

async function post(
  fetchImpl: FetchLike,
  path: string,
  apiKey: string,
  body: object,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onAbort = () => controller.abort();
  signal?.addEventListener('abort', onAbort);
  try {
    const res = await fetchImpl(`${API}${path}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(body),
      signal: controller.signal,
      credentials: 'omit',
    });
    if (res.status === 401 || res.status === 403) {
      throw new AppError('SEARCH_NOT_CONFIGURED', 'Tavily rejected the API key');
    }
    if (!res.ok) {
      throw new AppError('SEARCH_FAILED', `Tavily returned ${res.status}`);
    }
    return await res.json();
  } catch (e) {
    if (e instanceof AppError) {
      throw e;
    }
    throw new AppError('SEARCH_FAILED', 'Tavily could not be reached', { cause: e });
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

export class TavilyClient implements SearchClient {
  constructor(
    private readonly apiKey: string,
    private readonly fetchImpl: FetchLike = fetch,
    private readonly now: () => number = Date.now,
  ) {}

  async research(query: string, signal?: AbortSignal): Promise<ProxyResponse> {
    const json = await post(
      this.fetchImpl,
      '/search',
      this.apiKey,
      {
        query: query.slice(0, 380),
        search_depth: 'advanced',
        max_results: 6,
        include_answer: false,
        include_raw_content: false,
      },
      15_000,
      signal,
    );
    const parsed = SearchSchema.safeParse(json);
    if (!parsed.success) {
      throw new AppError('SEARCH_FAILED', 'Tavily returned an unexpected response');
    }
    const retrievedAt = this.now();
    const seen = new Set<string>();
    const sources: ProxySource[] = [];
    for (const r of parsed.data.results) {
      if (!isPublicWebUrl(r.url) || !r.content.trim()) {
        continue;
      }
      const url = canonicalUrl(r.url);
      if (seen.has(url)) {
        continue;
      }
      seen.add(url);
      const domain = domainOf(url);
      sources.push({
        url,
        title: neutralizeControlTokens(r.title || domain).slice(0, 400),
        domain,
        publishedAt: r.published_date ? r.published_date.slice(0, 40) : null,
        retrievedAt,
        excerpt: neutralizeControlTokens(r.content).slice(0, EXCERPT_CHARS),
        fetched: true,
        isPrimary: isLikelyPrimary(domain),
      });
      if (sources.length >= 5) {
        break;
      }
    }
    return { query, provider: 'tavily', sources };
  }

  /** Main text of one public page (for the read_webpage tool). */
  async readPage(url: string, signal?: AbortSignal): Promise<string | null> {
    if (!isPublicWebUrl(url)) {
      return null;
    }
    const json = await post(
      this.fetchImpl,
      '/extract',
      this.apiKey,
      { urls: [url] },
      20_000,
      signal,
    );
    const parsed = ExtractSchema.safeParse(json);
    const text = parsed.success ? parsed.data.results[0]?.raw_content ?? null : null;
    return text ? neutralizeControlTokens(text).slice(0, PAGE_CHARS) : null;
  }
}

/** Checks a Tavily key with one small search. */
export async function validateTavilyKey(
  apiKey: string,
  fetchImpl: FetchLike = fetch,
): Promise<{ ok: boolean; error?: string }> {
  try {
    await new TavilyClient(apiKey, fetchImpl).research('Pakistan');
    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      error:
        e instanceof AppError && e.code === 'SEARCH_NOT_CONFIGURED'
          ? 'Tavily says this key is invalid.'
          : 'Could not check the key. Check the internet connection.',
    };
  }
}

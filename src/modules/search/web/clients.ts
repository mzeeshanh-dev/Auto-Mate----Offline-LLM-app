import { z } from 'zod';
import { AppError } from '../../../core/errors/AppError';
import type { ProxyResponse, ProxySource, SearchClient } from '../services/SearchClient';
import {
  canonicalUrl,
  domainOf,
  extractPublishedDate,
  htmlToText,
  isLikelyPrimary,
  neutralizeControlTokens,
  relevantExcerpt,
} from './extract';
import { MAX_PAGE_BYTES, PAGE_TIMEOUT_MS, isPublicWebUrl } from './pageGuard';
import { keywordQuery, relevanceScore } from './query';

/**
 * Web research clients that run on the device (no server needed).
 * All of them return the same shape as the self-hosted proxy, so the rest of
 * the pipeline (evidence sanitising, citation validation, abstention) is shared.
 * Only the search query leaves the phone; conversation text never does.
 */

type FetchLike = typeof fetch;

/** Identifies the client to public APIs as their policies ask; contains no user data. */
export const USER_AGENT = 'AutoMate/1.1 (on-device assistant; React Native)';
const EXCERPT_CHARS = 1400;

async function fetchWithTimeout(
  fetchImpl: FetchLike,
  url: string,
  init: RequestInit,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onAbort = () => controller.abort();
  signal?.addEventListener('abort', onAbort);
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal, credentials: 'omit' });
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

// ---------------------------------------------------------------------------
// Wikipedia (MediaWiki Action API): keyless, CC BY-SA content.

const WikiResponseSchema = z.object({
  query: z
    .object({
      pages: z
        .array(
          z.object({
            title: z.string().max(400),
            index: z.number().optional(),
            extract: z.string().max(40_000).optional(),
            fullurl: z.string().max(2048).optional(),
            touched: z.string().max(40).optional(),
            missing: z.boolean().optional(),
          }),
        )
        .max(10),
    })
    .optional(),
});

export class WikipediaClient implements SearchClient {
  constructor(
    private readonly fetchImpl: FetchLike = fetch,
    private readonly now: () => number = Date.now,
    private readonly host = 'en.wikipedia.org',
  ) {}

  async research(query: string, signal?: AbortSignal): Promise<ProxyResponse> {
    const params = [
      'action=query',
      'format=json',
      'formatversion=2',
      'generator=search',
      `gsrsearch=${encodeURIComponent(keywordQuery(query))}`,
      'gsrlimit=4',
      'prop=extracts%7Cinfo',
      'explaintext=1',
      'exlimit=4',
      // Intro sections only: whole-article extracts are limited to one page per request.
      'exintro=1',
      'inprop=url',
      'redirects=1',
    ].join('&');
    const url = `https://${this.host}/w/api.php?${params}`;
    let res: Response;
    try {
      res = await fetchWithTimeout(
        this.fetchImpl,
        url,
        { headers: { accept: 'application/json', 'Api-User-Agent': USER_AGENT } },
        12_000,
        signal,
      );
    } catch (e) {
      throw new AppError('SEARCH_FAILED', 'Wikipedia could not be reached', { cause: e });
    }
    if (!res.ok) {
      throw new AppError('SEARCH_FAILED', `Wikipedia returned ${res.status}`);
    }
    const parsed = WikiResponseSchema.safeParse(await res.json());
    if (!parsed.success) {
      throw new AppError('SEARCH_FAILED', 'Wikipedia returned an unexpected response');
    }
    const retrievedAt = this.now();
    const pages = [...(parsed.data.query?.pages ?? [])]
      .filter(p => !p.missing && p.extract && p.fullurl && isPublicWebUrl(p.fullurl))
      .sort((a, b) => (a.index ?? 99) - (b.index ?? 99));
    const ranked = pages
      .map(p => ({ p, score: relevanceScore(query, p.title, p.extract ?? '') }))
      .sort((a, b) => b.score - a.score || (a.p.index ?? 99) - (b.p.index ?? 99))
      .map(r => r.p);
    // Intros rarely name the current office holder, latest result, etc. For the best
    // page, read the whole article (the API allows one full extract per request).
    const fullTop = ranked[0] ? await this.fullText(ranked[0].title, signal) : null;
    const focus = recencyFocusedQuery(
      `${keywordQuery(query)}${RECENCY_WORDS.test(query) ? ' current' : ''}`,
      new Date(retrievedAt).getUTCFullYear(),
    );
    const sources: ProxySource[] = ranked.map((p, i) => {
      const text = neutralizeControlTokens(i === 0 && fullTop ? fullTop : p.extract!);
      return {
        url: canonicalUrl(p.fullurl!),
        title: p.title,
        domain: domainOf(p.fullurl!),
        // Wikipedia pages have no publication date; "touched" is the last update.
        publishedAt: p.touched ? p.touched.slice(0, 10) : null,
        retrievedAt,
        excerpt: relevantExcerpt(text, focus, EXCERPT_CHARS),
        fetched: true,
        isPrimary: false,
      };
    });
    return { query, provider: 'wikipedia', sources };
  }

  /** Whole-article plain text of one page, or null on any problem (the intro is used instead). */
  private async fullText(title: string, signal?: AbortSignal): Promise<string | null> {
    const url = `https://${
      this.host
    }/w/api.php?action=query&format=json&formatversion=2&prop=extracts&explaintext=1&redirects=1&titles=${encodeURIComponent(
      title,
    )}`;
    try {
      const res = await fetchWithTimeout(
        this.fetchImpl,
        url,
        { headers: { accept: 'application/json', 'Api-User-Agent': USER_AGENT } },
        12_000,
        signal,
      );
      if (!res.ok) {
        return null;
      }
      const parsed = WikiFullTextSchema.safeParse(await res.json());
      const text = parsed.success ? parsed.data.query?.pages[0]?.extract : undefined;
      return text && text.length > 200 ? text : null;
    } catch {
      return null;
    }
  }
}

const WikiFullTextSchema = z.object({
  query: z
    .object({
      pages: z.array(z.object({ extract: z.string().max(400_000).optional() })).max(2),
    })
    .optional(),
});

const RECENCY_WORDS =
  /\b(current|currently|latest|now|today|recent|recently|incumbent|abhi|aaj|kal|naya|nayi|taaza)\b/i;

/**
 * For "current/latest" questions, steer paragraph selection towards recent
 * facts: recent years and words that announce a change of holder or result.
 */
export function recencyFocusedQuery(query: string, year: number): string {
  if (!RECENCY_WORDS.test(query)) {
    return query;
  }
  return `${query} ${year} ${year - 1} ${year - 2} incumbent elected appointed current`;
}

// ---------------------------------------------------------------------------
// Brave Search API with the user's own key (stored encrypted on the device).

const BraveResponseSchema = z.object({
  web: z
    .object({
      results: z
        .array(
          z.object({
            title: z.string().max(500),
            url: z.string().max(2048),
            description: z.string().max(4000).optional(),
            page_age: z.string().max(60).optional(),
            age: z.string().max(60).optional(),
            extra_snippets: z.array(z.string().max(2000)).max(10).optional(),
          }),
        )
        .max(20),
    })
    .optional(),
});

/** Fetches one page and returns readable text, or null when unsafe/unusable. */
export async function readPage(
  fetchImpl: FetchLike,
  url: string,
  signal?: AbortSignal,
): Promise<{ text: string; publishedAt: string | null } | null> {
  if (!isPublicWebUrl(url)) {
    return null;
  }
  let res: Response;
  try {
    res = await fetchWithTimeout(
      fetchImpl,
      url,
      { headers: { accept: 'text/html,application/xhtml+xml', 'user-agent': USER_AGENT } },
      PAGE_TIMEOUT_MS,
      signal,
    );
  } catch {
    return null;
  }
  // Redirects are followed by the platform; the final address must pass the same check.
  if (!res.ok || (res.url && !isPublicWebUrl(res.url))) {
    return null;
  }
  const type = res.headers.get('content-type') ?? '';
  if (!/text\/html|application\/xhtml/i.test(type)) {
    return null;
  }
  const length = Number(res.headers.get('content-length') ?? '0');
  if (length > MAX_PAGE_BYTES) {
    return null;
  }
  const html = (await res.text()).slice(0, MAX_PAGE_BYTES);
  return { text: htmlToText(html), publishedAt: extractPublishedDate(html) };
}

export class BraveClient implements SearchClient {
  constructor(
    private readonly apiKey: string,
    private readonly fetchImpl: FetchLike = fetch,
    private readonly now: () => number = Date.now,
    private readonly pagesToRead = 3,
  ) {
    if (!/^[A-Za-z0-9_-]{10,200}$/.test(apiKey)) {
      throw new AppError('SEARCH_NOT_CONFIGURED', 'The Brave Search API key looks invalid');
    }
  }

  async research(query: string, signal?: AbortSignal): Promise<ProxyResponse> {
    const url = `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(
      query,
    )}&count=8&safesearch=moderate&extra_snippets=true&text_decorations=false`;
    let res: Response;
    try {
      res = await fetchWithTimeout(
        this.fetchImpl,
        url,
        { headers: { accept: 'application/json', 'X-Subscription-Token': this.apiKey } },
        12_000,
        signal,
      );
    } catch (e) {
      throw new AppError('SEARCH_FAILED', 'Brave Search could not be reached', { cause: e });
    }
    if (res.status === 401 || res.status === 403) {
      throw new AppError('SEARCH_NOT_CONFIGURED', 'The Brave Search API key was rejected');
    }
    if (res.status === 429) {
      throw new AppError('SEARCH_FAILED', 'Brave Search rate limit reached; try again later');
    }
    if (!res.ok) {
      throw new AppError('SEARCH_FAILED', `Brave Search returned ${res.status}`);
    }
    const parsed = BraveResponseSchema.safeParse(await res.json());
    if (!parsed.success) {
      throw new AppError('SEARCH_FAILED', 'Brave Search returned an unexpected response');
    }
    const retrievedAt = this.now();
    const seen = new Set<string>();
    const results = (parsed.data.web?.results ?? []).filter(r => {
      if (!isPublicWebUrl(r.url)) {
        return false;
      }
      const key = canonicalUrl(r.url);
      if (seen.has(key)) {
        return false;
      }
      seen.add(key);
      return true;
    });

    const sources: ProxySource[] = [];
    for (const [i, r] of results.slice(0, 6).entries()) {
      const snippet = neutralizeControlTokens(
        htmlToText([r.description ?? '', ...(r.extra_snippets ?? [])].join('\n')),
      );
      let excerpt = snippet;
      let fetched = false;
      let publishedAt: string | null = r.page_age ? r.page_age.slice(0, 10) : null;
      if (i < this.pagesToRead) {
        const page = await readPage(this.fetchImpl, r.url, signal);
        if (page && page.text.length > 200) {
          excerpt = relevantExcerpt(page.text, query, EXCERPT_CHARS);
          fetched = true;
          publishedAt = page.publishedAt ?? publishedAt;
        }
      }
      const domain = domainOf(r.url);
      sources.push({
        url: canonicalUrl(r.url),
        title: neutralizeControlTokens(htmlToText(r.title)).slice(0, 300),
        domain,
        publishedAt: publishedAt && /^\d{4}-\d{2}-\d{2}$/.test(publishedAt) ? publishedAt : null,
        retrievedAt,
        excerpt: excerpt.slice(0, 5000),
        fetched,
        isPrimary: isLikelyPrimary(domain),
      });
    }
    return { query, provider: 'brave', sources };
  }
}

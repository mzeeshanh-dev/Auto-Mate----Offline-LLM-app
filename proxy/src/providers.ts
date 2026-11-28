/** WebSearchProvider abstraction and the Brave Search API implementation. */

export interface SearchResult {
  readonly url: string;
  readonly title: string;
  readonly snippet: string;
  /** Provider-reported page date (string as given), if any. */
  readonly providerDate: string | null;
}

export interface WebSearchProvider {
  readonly name: string;
  search(query: string, count: number): Promise<SearchResult[]>;
}

export class ProviderError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = 'ProviderError';
  }
}

function str(v: unknown, max: number): string {
  return typeof v === 'string' ? v.slice(0, max) : '';
}

/** Strips HTML tags/entities that Brave puts in snippets (e.g. <strong>). */
function plain(s: string): string {
  return s
    .replace(/<[^>]*>/g, '')
    .replace(
      /&(amp|lt|gt|quot|#39);/g,
      m => ({ '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" }[m] ?? m),
    )
    .trim();
}

/**
 * Brave Search API (https://api.search.brave.com/res/v1/web/search).
 * Requires a subscription token, which stays on the server.
 */
export class BraveSearchProvider implements WebSearchProvider {
  readonly name = 'brave';

  constructor(
    private readonly apiKey: string,
    private readonly timeoutMs = 8000,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {
    if (!apiKey) {
      throw new Error('BRAVE_API_KEY is required');
    }
  }

  async search(query: string, count: number): Promise<SearchResult[]> {
    const url = new URL('https://api.search.brave.com/res/v1/web/search');
    url.searchParams.set('q', query);
    url.searchParams.set('count', String(Math.min(Math.max(count, 1), 20)));
    url.searchParams.set('safesearch', 'moderate');
    url.searchParams.set('text_decorations', 'false');
    const res = await this.fetchImpl(url, {
      headers: { accept: 'application/json', 'x-subscription-token': this.apiKey },
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!res.ok) {
      throw new ProviderError(`provider_http_${res.status}`, res.status);
    }
    const data = (await res.json()) as { web?: { results?: unknown[] } };
    const results = Array.isArray(data?.web?.results) ? data.web.results : [];
    const out: SearchResult[] = [];
    for (const r of results) {
      if (typeof r !== 'object' || r === null) {
        continue;
      }
      const o = r as Record<string, unknown>;
      const link = str(o.url, 2048);
      if (!link.startsWith('https://')) {
        continue;
      }
      out.push({
        url: link,
        title: plain(str(o.title, 300)) || link,
        snippet: plain(str(o.description, 600)),
        providerDate: str(o.page_age, 40) || null,
      });
    }
    return out;
  }
}

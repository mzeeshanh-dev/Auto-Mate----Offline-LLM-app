/**
 * Research pipeline: search -> select -> fetch -> extract -> normalise.
 * Pure function of its dependencies, so it is fully testable offline.
 * It performs NO language-model inference; generation happens on the phone.
 */
import {
  canonicalUrl,
  domainOf,
  extractPublishedDate,
  extractTitle,
  htmlToText,
  isLikelyPrimary,
  neutralizeControlTokens,
  relevantExcerpt,
} from './extract.ts';
import type { WebPageFetcher } from './fetcher.ts';
import { assertSafeUrl } from './netguard.ts';
import type { WebSearchProvider } from './providers.ts';

export interface ResearchSource {
  readonly url: string;
  readonly title: string;
  readonly domain: string;
  readonly publishedAt: string | null;
  readonly retrievedAt: number;
  /** Text actually read from the page (fetched=true) or the provider snippet (fetched=false). */
  readonly excerpt: string;
  readonly fetched: boolean;
  readonly isPrimary: boolean;
}

export interface ResearchResponse {
  readonly query: string;
  readonly provider: string;
  readonly sources: readonly ResearchSource[];
}

export interface ResearchDeps {
  readonly provider: WebSearchProvider;
  readonly fetcher: WebPageFetcher;
  readonly now?: () => number;
  readonly maxSources?: number;
  readonly excerptChars?: number;
  readonly candidates?: number;
}

export function validateQuery(raw: unknown): string | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const q = raw
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (q.length < 2 || q.length > 300) {
    return null;
  }
  return q;
}

export async function research(query: string, deps: ResearchDeps): Promise<ResearchResponse> {
  const now = deps.now ?? Date.now;
  const maxSources = deps.maxSources ?? 4;
  const excerptChars = deps.excerptChars ?? 1500;
  const results = await deps.provider.search(query, deps.candidates ?? 8);

  // Deduplicate by canonical URL and keep at most 2 results per domain.
  const seen = new Set<string>();
  const perDomain = new Map<string, number>();
  const candidates = results.filter(r => {
    try {
      assertSafeUrl(r.url);
      const key = canonicalUrl(r.url);
      const domain = domainOf(r.url);
      if (seen.has(key) || (perDomain.get(domain) ?? 0) >= 2) {
        return false;
      }
      seen.add(key);
      perDomain.set(domain, (perDomain.get(domain) ?? 0) + 1);
      return true;
    } catch {
      return false;
    }
  });

  const pick = candidates.slice(0, maxSources + 2);
  const fetched = await Promise.all(
    pick.map(async (r): Promise<ResearchSource | null> => {
      try {
        const page = await deps.fetcher.fetch(r.url);
        const text = page.contentType.startsWith('text/plain')
          ? neutralizeControlTokens(page.body)
          : htmlToText(page.body);
        const excerpt = relevantExcerpt(text, query, excerptChars);
        if (excerpt.length < 80) {
          return null;
        }
        return {
          url: canonicalUrl(page.finalUrl),
          title: (page.contentType.includes('html') ? extractTitle(page.body) : null) ?? r.title,
          domain: domainOf(page.finalUrl),
          publishedAt: page.contentType.includes('html') ? extractPublishedDate(page.body) : null,
          retrievedAt: now(),
          excerpt,
          fetched: true,
          isPrimary: isLikelyPrimary(domainOf(page.finalUrl)),
        };
      } catch {
        return null;
      }
    }),
  );

  let sources = fetched.filter((s): s is ResearchSource => s !== null);
  const finalSeen = new Set<string>();
  sources = sources
    .filter(s => {
      if (finalSeen.has(s.url)) {
        return false;
      }
      finalSeen.add(s.url);
      return true;
    })
    .slice(0, maxSources);

  // If no page could be read, fall back to provider snippets, clearly flagged as not fetched.
  if (sources.length === 0) {
    sources = candidates
      .filter(r => r.snippet.length >= 40)
      .slice(0, maxSources)
      .map(
        (r): ResearchSource => ({
          url: canonicalUrl(r.url),
          title: neutralizeControlTokens(r.title),
          domain: domainOf(r.url),
          publishedAt: null,
          retrievedAt: now(),
          excerpt: neutralizeControlTokens(r.snippet),
          fetched: false,
          isPrimary: isLikelyPrimary(domainOf(r.url)),
        }),
      );
  }
  return { query, provider: deps.provider.name, sources };
}

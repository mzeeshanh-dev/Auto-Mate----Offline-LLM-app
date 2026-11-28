# ADR-0006: Search through a minimal proxy with a provider abstraction

- Status: Accepted (provider account and hosting are chosen by the deployer)

## Decision
- The app calls only `POST {proxy}/v1/research {"query": "..."}`.
- The proxy (`proxy/`, Node ≥ 22.18, zero runtime dependencies) holds the API key. It implements:
  - `WebSearchProvider` (first implementation: **Brave Search API**),
  - `WebPageFetcher` (SSRF-safe),
  - `ContentExtractor` and `SourceNormalizer`.
- It returns cleaned, query-relevant excerpts with metadata. The app implements `CitationManager`-equivalent
  validation (`finalizeCitations`).
- The proxy performs **no LLM inference**, stores nothing and does not log queries.

## Rejected
- Search API keys inside the app: they can be extracted from the APK.
- DuckDuckGo Instant Answer API: it is not a full web results API.
- Scraping search engines as the primary provider: it is fragile and against their terms.

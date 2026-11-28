# Web research and citations

## When research happens (`src/modules/search/services/intent.ts`)

Rule-based and deterministic. It does not rely on the model's confidence.

| Input | Decision |
|---|---|
| Greetings, small talk | local |
| Offline tasks (write, translate, rewrite, explain this code) | local |
| Explicit requests ("search the web", "look up … online", "with sources", globe toggle) | web (explicit) |
| Current information (latest, news, today, price, weather, scores, releases, election, years 2024+) | web (auto, if enabled) |
| Anything else | local |

`ResearchService.decide` then applies consent and availability:

| Condition | Result |
|---|---|
| Research disabled | `search_disabled_unverified` notice and a local answer |
| No proxy URL | `search_not_configured` |
| Offline | `offline_unverified` |
| Auto research off | only explicit requests search |

## Pipeline

```
App                                   Proxy (no LLM)                         Web
ResearchService.research(query) ──►  POST /v1/research
                                      validate query, rate limit
                                      WebSearchProvider.search (Brave) ───► results
                                      dedupe (canonical URL), ≤2 per domain, SSRF check
                                      WebPageFetcher.fetch (https, DNS guard, limits) ─► pages
                                      htmlToText (strip hidden/script), excerpt by relevance
                                      title, published date (only if stated), retrievedAt
            ◄──────────────────────── {sources[]}  (snippets only if no page readable: fetched=false)
zod re-validation, https-only, dedupe
prefer fetched pages, ≤3 sources
persist search_session + search_source (markers 1..n)
buildEvidence (sanitised, delimited)
local model generates with GROUNDED_SYSTEM_PROMPT
finalizeCitations: keep valid [n], drop others, remove invented URLs, flag uncited answers
persist citations; UI shows sources with domain, URL, published/retrieved dates, primary/secondary, snippet-only
```

The user sees real stage labels: *Searching the web → Reviewing search results → Reading sources → Preparing an answer
→ Generating response*. Raw reasoning is never shown.

## Abstention and honesty rules

- If research ran and nothing usable came back, the app shows *"I couldn't verify this information from reliable
  sources."*. The model is not called.
- If research failed, was off or was offline, the model answers locally, but the message carries an explicit
  "not verified online" notice and a *Local model · unverified* badge.
- Previously retrieved sources remain available offline (Sources tab), with their original retrieval timestamps.

## Primary vs secondary

Primary is a heuristic label for institutional domains (gov, mil, edu, int, ac.*, standards bodies, `docs.*` /
`developer.*`). It helps the user and is documented as a heuristic, not a guarantee.

## Disagreeing sources

The grounded prompt instructs the model to say that sources disagree and to cite each. This is model-dependent, and a
0.6B model may not do it reliably (see the QA report).

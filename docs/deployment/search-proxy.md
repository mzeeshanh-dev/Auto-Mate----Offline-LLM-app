# Deploying the search proxy

The proxy (`proxy/`) is a single Node.js process with zero runtime dependencies. It holds the search API key, searches,
fetches pages safely, and returns cleaned excerpts. It does **not** run any language model.

## Requirements

- Node.js ≥ 22.18. It runs TypeScript directly via type stripping, so there is no build step.
- A Brave Search API subscription token (https://brave.com/search/api/).
- HTTPS termination in front of it (the app accepts only `https://` proxy URLs).

## Run

```bash
cd proxy
BRAVE_API_KEY=... PORT=8787 node src/server.ts
```

| Variable | Default | Meaning |
|---|---|---|
| `BRAVE_API_KEY` | — (required) | Search API token. The process refuses to start without it. |
| `PORT` | 8787 | Listen port |
| `RATE_LIMIT_PER_CLIENT` | 30 | Requests per client per window |
| `RATE_LIMIT_WINDOW_MS` | 600000 | Window length |
| `DAILY_LIMIT` | 2000 | Global requests per day (caps API cost) |
| `TRUST_PROXY` | unset | Set to `1` behind a reverse proxy so `X-Forwarded-For` is used for rate limiting |

## Hosting notes

- Put it behind a TLS reverse proxy (Caddy or nginx) or a PaaS that terminates TLS. Use `TRUST_PROXY=1` only when a
  trusted proxy sets `X-Forwarded-For`.
- Egress: the server needs outbound HTTPS. Its SSRF guard blocks private and metadata addresses, but run it on a host
  with no sensitive internal services anyway (defence in depth).
- Logs: the proxy does not log queries. Keep platform request logs minimal.
- The endpoint is anonymous, so anyone with the URL can use it within the rate limits. Monitor usage and rotate the
  key if abused. Device attestation is a possible future control (see SECURITY.md).

## Verify

```bash
curl https://your-proxy.example.com/health
curl -X POST https://your-proxy.example.com/v1/research -H 'content-type: application/json' -d '{"query":"android 16 release"}'
```

Then, in the app, go to **Settings → Web research**: enable it and enter the URL.

## Status

The proxy has been tested with fakes, a local HTTP server and SSRF and injection suites. **It has not yet been run
against the real Brave API**, because no key was available during development.

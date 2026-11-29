# ADR 0012: On-device web search, the agent loop, and least privilege

- **Status:** Accepted (phase 3), 2026-11-29
- **Context:**
  - Web research never ran in v1.0/1.1. It needed a separately hosted proxy plus a Brave key, and neither existed.
  - The owner asked for:
    - working search for current information;
    - tool calling with an agent loop that asks the user before acting;
    - follow-up suggestions;
    - a source list under answers;
    - a security review;
    - a real app icon;
    - install prompts for missing voice components.

## Decisions

### 1. Search providers (Settings → Web research → Search provider)

| Provider | Default | Key | Where the query goes | Notes |
|---|---|---|---|---|
| **Wikipedia** | yes | none | `en.wikipedia.org/w/api.php` (MediaWiki Action API) | Intro extracts (`exintro`, since whole-article extracts are limited to 1 page per request). `touched` (last edit) shown as the date |
| **Brave** | no | the user's own free key | `api.search.brave.com`, then the top result pages | Key encrypted with an Android Keystore AES-256-GCM key; only sent in Brave's `X-Subscription-Token` header |
| **Proxy** | no | held by the proxy | the user's own proxy | Unchanged from v1 |

Rejected:

| Option | Reason |
|---|---|
| GDELT | Rate limited ("one request every 5 seconds") and returned no data during testing |
| Bing News RSS | Now returns an HTML page |
| Google News RSS | Its terms allow only rendering in a personal feed reader, so feeding it to an AI is not covered |
| DuckDuckGo HTML scraping | Against its terms |

All providers return the proxy's response shape. Evidence sanitising, citation validation and abstention are shared.
The page-text extractor is an on-device copy of `proxy/src/extract.ts`, and a test asserts both produce identical output.

### 2. Device-side fetch safety

`pageGuard.isPublicWebUrl` allows only:
- https on the default port;
- no credentials in the URL;
- a public DNS name.

It blocks:
- IP literals and single-label hosts;
- local suffixes (`.local`, `.lan`, `.home.arpa`, `.internal`, …);
- numeric or hex host tricks.

Additional rules:
- After React Native follows redirects, the final URL is checked again; a local destination discards the content.
- Only HTML is read, with a 1.5 MB cap, a 9 s timeout, and `credentials: 'omit'`.
- Release builds forbid cleartext HTTP.

### 3. Agent loop (`src/modules/chat/agent/*`, `ChatService.runTurn`)

- **Tools:**

  | Tool | Runs | Needs the user's approval |
  |---|---|---|
  | `web_search(query)` | online | yes, unless "always allow" |
  | `get_current_datetime()` | locally | no |
  | `calculator(expression)` | locally (own parser, no `eval`) | no |

- **Tool descriptions:** written in Qwen3's native chat-template wording (`# Tools`, `<tools>`, `<tool_call>`). Results return in the `tool` role, which the template renders as `<tool_response>`.
- **Validation:** every call is validated with a strict schema (allowlisted name, typed and bounded arguments). Unknown or invalid calls are never executed.
- **Limits:** at most 2 tool rounds per reply.
- **Hidden markup:** tool-call markup is never shown to the user, including half-streamed tags.
- **Two paths to search:**
  - intent rules (fast and reliable);
  - the model's own `web_search` call.
- **The user's decision:**
  - Before searching, the chat (and the voice screen) shows a card with the exact query: **Search** / **Always allow** / **Answer without searching**.
  - An explicit request (globe button or "search the web …") counts as the decision.
  - Declining is recorded on the answer (`search_declined` notice).
  - Stop cancels a pending decision.
- **After a search:** the prompt is rebuilt with the grounded rules and the sanitised evidence. The source list renders under the answer.
- **Follow-up chips:** built from the conversation (topic words, Roman Urdu detection, whether the web was used), not from an extra model call, so they add no wait and invent no facts.

### 4. Least privilege and other hardening

- The manifest removes what `react-native-blob-util` adds but the app never uses:
  - `READ/WRITE_EXTERNAL_STORAGE`;
  - `DOWNLOAD_WITHOUT_NOTIFICATION`;
  - an **exported** `DOWNLOAD_COMPLETE` receiver.
- Verified in the release APK: `allowBackup=false`, `usesCleartextTraffic=false`.
- The remaining exported components are the launcher activity and WorkManager components protected by `BIND_JOB_SERVICE` and `DUMP`.
- Secret names are allowlisted on the native side. Secrets are never logged and never stored in settings (a test checks this).
- The hygiene tests now check:
  - no key-shaped strings anywhere;
  - no `process.env` or build-config keys;
  - the Brave header used only by the Brave client.

### 5. Voice component prompts

- With no voice model installed, the Voice tab offers the Whisper Base download right away and shows its progress.
- With no TTS voice data for the chosen language, a prompt opens Android's own voice-data installer (`ACTION_INSTALL_TTS_DATA`, with a fallback to TTS settings).

### 6. Launcher icon

The icon is an adaptive vector (forest-green gradient, mint speech bubble with a sound wave, emerald spark) with a monochrome layer for themed icons. The default React Native PNGs were removed (minSdk 26 always uses the adaptive icon).

## Measured on the Nubia (2026-11-29, v1.1 build)

| Measure | Value |
|---|---|
| Qwen3 0.6B decode speed | **6.2 tokens/s** |
| Memory with 0.6B loaded | Native Heap **2.45 GB** (`dumpsys meminfo`) |
| First-principles estimate | 1.1 GB |
| Calibration factor (stored) | ≈ 2.1 |

- The gap between the estimate and the measurement exists because ExecuTorch loads the program into memory and XNNPACK packs the weights again.
- Consequence: on this phone only 0.6B fits. 1.7B and 4B are hidden, with the reason shown.

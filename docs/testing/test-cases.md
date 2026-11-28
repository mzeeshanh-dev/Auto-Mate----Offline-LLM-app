# Test cases and edge cases

Status legend:

| Status | Meaning |
|---|---|
| ✅ Automated – passed | Executed by Jest (last run 2026-11-29). Raw results: `docs/testing/jest-results.json` |
| ⏳ Written – not executed | E2E flow exists in `tests/e2e/`; needs a device |
| 📋 Manual – pending | Manual device QA step; needs a device or external service |

Automated totals at the last run (2026-11-29): **28 suites, 396 tests, all passing**. Each row below maps to one or more Jest tests;
the file is listed per section.

---

## 1. Persistence and core (`tests/unit/core/*`, `tests/unit/chat/repositories.test.ts`, `tests/unit/settings/*`)

| ID | Case | Edge cases covered | Status |
|---|---|---|---|
| DB-01 | Fresh database gets the full schema; migrations are idempotent | re-running migrate on the latest version | ✅ |
| DB-02 | Foreign keys enforced; deleting a conversation cascades to messages | insert with an unknown conversation id fails | ✅ |
| DB-03 | Duplicate `(conversation_id, seq)` rejected | — | ✅ |
| DB-04 | Failing migration rolls back atomically with a typed error | partial DDL not persisted; `user_version` unchanged | ✅ |
| DB-05 | Database from a newer app version refused | `user_version = 999` | ✅ |
| DB-06 | CHECK constraints on role and status | role `hacker` rejected | ✅ |
| CONV-01 | Create, list newest-first, rename (whitespace normalised), delete | — | ✅ |
| CONV-02 | Empty title rejected; renaming a missing conversation → NOT_FOUND | whitespace-only title | ✅ |
| CONV-03 | Title capped at 60 chars | 500-char title | ✅ |
| CONV-04 | History search over titles **and** message content, case-insensitive | `%`, `_`, `\` matched literally (LIKE escaping) | ✅ |
| CONV-05 | New message moves the conversation to the top | — | ✅ |
| MSG-01 | Sequence numbers strictly increase per conversation | independent counters per conversation | ✅ |
| MSG-02 | Ordering preserved under 20 concurrent appends | race on `MAX(seq)` | ✅ |
| MSG-03 | Messages never mixed between conversations | — | ✅ |
| MSG-04 | Append to unknown conversation → NOT_FOUND | — | ✅ |
| MSG-05 | Interrupted generations recovered after restart (`streaming` → `interrupted`, partial text kept) | process death mid-stream | ✅ |
| MSG-06 | Deleting a conversation cascades to messages and summaries | — | ✅ |
| SUM-01 | Latest summary = the one covering the most messages | — | ✅ |
| TITLE-01 | Title derived from the first message: one line, truncated | empty → "New conversation" | ✅ |
| SET-01 | First launch defaults; **web research consent OFF** | — | ✅ |
| SET-02 | Settings persist across service instances (restart) | — | ✅ |
| SET-03 | Invalid values rejected and not persisted | temperature 9 | ✅ |
| SET-04 | Corrupt stored JSON → defaults (no crash) | `{not json` | ✅ |
| SET-05 | Settings added in newer versions filled with defaults | partial stored object | ✅ |
| LOG-01 | Logger redacts content-like keys, keeps only length | `content`, `prompt`, `apiKey` | ✅ |
| LOG-02 | Long values truncated; ring buffer capacity; level filter | — | ✅ |
| LOG-03 | Subscribe/unsubscribe | — | ✅ |
| ID-01 | IDs are 26-char Crockford, time-ordered, unique (5,000 generated) | — | ✅ |
| THEME-01 | System theme by default; manual light/dark override; distinct palettes | `null` system scheme → light | ✅ |
| ERR-01 | Unknown errors normalised; typed errors preserved; user-friendly messages | thrown strings | ✅ |
| STORE-01 | Store notifies only on change | identical value | ✅ |

## 2. Context management and memory (`tests/unit/memory/*`)

| ID | Case | Edge cases | Status |
|---|---|---|---|
| CTX-01 | Token estimate is conservative; CJK counted 1:1 | empty string | ✅ |
| CTX-02 | Budget reserves generation tokens + safety margin | maxNewTokens > ctx/2 | ✅ |
| CTX-03 | System prompt + new user message always present | — | ✅ |
| CTX-04 | Oversized user message → typed error, never truncated | — | ✅ |
| CTX-05 | Most recent **whole** messages kept; dropped count/seq reported | — | ✅ |
| CTX-06 | Assistant reply never included without its question | budget fits only the reply | ✅ |
| CTX-07 | Errored, streaming, empty and system messages skipped | injected system row in history | ✅ |
| CTX-08 | Interrupted partial replies included | — | ✅ |
| CTX-09 | Summary used only if it covers all dropped messages | stale summary ignored; summary unnecessary when everything fits | ✅ |
| CTX-10 | Memories go to the system prompt, evidence to the user turn | — | ✅ |
| MEM-01 | Only explicit entries; whitespace normalised; validation | empty, > 300 chars | ✅ |
| MEM-02 | Relevance filtering: only related memories injected; usage recorded | unrelated query → none | ✅ |
| MEM-03 | Inspect, delete one, delete all | retrieval after clear returns nothing | ✅ |
| MEM-04 | Memory survives deletion of its source conversation (separate from history) | FK SET NULL | ✅ |
| MEM-05 | Keyword relevance ignores stopwords; case-insensitive | empty query | ✅ |
| SUMS-01 | Dropped history summarised by the local model, stored per conversation; reasoning stripped | later turns excluded | ✅ |
| SUMS-02 | No summary when the model is not loaded or a covering summary exists | — | ✅ |

## 3. Chat orchestration (`tests/unit/chat/chatService.test.ts`, test-double engine)

| ID | Case | Edge cases | Status |
|---|---|---|---|
| CHAT-01 | Creates the conversation, persists user + assistant messages, streams tokens | — | ✅ |
| CHAT-02 | No model installed → MODEL_NOT_INSTALLED, nothing persisted | — | ✅ |
| CHAT-03 | Empty input ignored; > 8000 chars rejected | whitespace-only | ✅ |
| CHAT-04 | Model loaded once and reused; second turn includes first exchange | — | ✅ |
| CHAT-05 | Stop → reply `interrupted`, partial text kept | stop mid-stream | ✅ |
| CHAT-06 | Generation failure → error recorded, no message left `streaming` | native crash after first token | ✅ |
| CHAT-07 | Model load failure finalises the assistant message as `error` | OOM on load | ✅ |
| CHAT-08 | Second send while busy → RUNTIME_BUSY | double tap | ✅ |
| CHAT-09 | Regenerate replaces the last reply (UI + DB) | — | ✅ |
| CHAT-10 | Restore after restart; conversations isolated in prompts | conversation B never in A's prompt | ✅ |
| CHAT-11 | Length-limited reply flagged | finishReason `length` | ✅ |
| CHAT-16 | Context budget capped at the real runtime KV-cache capacity | capacity 600 < setting 2048 | ✅ |
| CHAT-12 | `<think>` reasoning stripped from visible **and stored** text | open, closed, template-opened blocks | ✅ |
| CHAT-13 | Current-info request with research unavailable → "unverified" notice, local badge | — | ✅ |
| CHAT-14 | Research found nothing → abstain, **model not called** | — | ✅ |
| CHAT-15 | Grounded prompt + evidence used; invalid citations removed; sources attached | — | ✅ |

## 4. Model management (`tests/unit/models/*`)

| ID | Case | Edge cases | Status |
|---|---|---|---|
| MAN-01 | Bundled manifest valid; pinned sizes/SHA-256/revision | — | ✅ |
| MAN-02..22 | Manifest rejected for: http URL, untrusted host, look-alike host, credentials in URL, custom port, `../` in file name, `/` in file name, unexpected type (`.so`), traversal in id, invalid id, `..` version, non-hex hash, short hash, negative size, absurd size, missing model file, duplicate files, model not `.pte`, wrong schema version, duplicate entries, `javascript:` URL | all listed | ✅ |
| MAN-23 | Non-object input rejected; id/file-name guards | NUL byte in file name | ✅ |
| COMP-01..08 | Tier: 32-bit only, API 25, 2 GB → unsupported; 3.6 GB, API 29 → low; 7.6 GB → mid; 11.5 GB → high; x86_64 → mid | thresholds | ✅ |
| COMP-09 | Modern 8 GB arm64 → supported | — | ✅ |
| COMP-10 | 32-bit only → unsupported with a "64-bit" reason | — | ✅ |
| COMP-11 | API 26–32 → best effort with a warning | — | ✅ |
| COMP-12 | Too little physical RAM → unsupported | — | ✅ |
| COMP-13 | Low storage, emulator, low-memory state → warnings (not blocking) | — | ✅ |
| COMP-14 | Smaller recommended context on weaker tiers | — | ✅ |
| COMP-15 | Storage requirement includes headroom | — | ✅ |
| COMP-16 | Load refused when available memory is insufficient | — | ✅ |
| FSM-01 | Full lifecycle IDLE→…→READY→LOADING→LOADED→READY | — | ✅ |
| FSM-02 | Pause/resume/cancel/retry transitions | — | ✅ |
| FSM-03 | READY reachable **only** through VERIFYING→INSTALLING (exhaustive check) | — | ✅ |
| FSM-04 | Invalid transitions throw typed errors | — | ✅ |
| FSM-05 | Recovery mapping after process death | each persisted state | ✅ |
| FSM-06 | Unknown persisted state → ERROR | corrupt DB value | ✅ |
| FSM-07 | Skipped worker phases advanced in order | QUEUED → SUCCEEDED between polls | ✅ |
| MM-01 | First install: IDLE, no active model, compatibility computed | — | ✅ |
| MM-02 | Download → progress → verify → install → becomes active | — | ✅ |
| MM-03 | Duplicate concurrent download prevented | — | ✅ |
| MM-04 | Marker hash ≠ manifest → ERROR CHECKSUM_MISMATCH, files deleted | tampered marker | ✅ |
| MM-05 | Truncated file refused even if the marker claims success | actual size ≠ expected | ✅ |
| MM-06 | Native failure codes mapped to typed errors | HOST_NOT_ALLOWED, HTTP_503 | ✅ |
| MM-07 | Incompatible device refused before download | — | ✅ |
| MM-08 | Insufficient storage refused before download | — | ✅ |
| MM-09 | Pause/resume keeps partial data | — | ✅ |
| MM-10 | Cancel deletes partial data | — | ✅ |
| MM-11 | Process death mid-download → PAUSED with partial bytes | WorkManager job lost | ✅ |
| MM-12 | Installed model restored on restart; dropped if files disappeared | user cleared data | ✅ |
| MM-13 | Delete unloads the model first | — | ✅ |
| MM-14 | Full re-hash detects tampering and removes the model | — | ✅ |
| MM-15 | Memory pressure unloads the model | — | ✅ |
| MM-16 | Pre-load memory check | — | ✅ |
| RTL-01 | Idle model unloaded after time in background, not while active | — | ✅ |
| RTL-02 | AppState subscription and cleanup | — | ✅ |
| BEN-01 | Benchmark: cold load + all prompts, greedy decoding, metrics stored | — | ✅ |
| BEN-02 | Benchmark refuses without a model (no fabricated results) | — | ✅ |
| MET-01 | Metrics: newest-first, medians, empty summary, clear | — | ✅ |

## 5. Web research (`tests/unit/search/*`, `tests/integration/proxy.test.ts`)

| ID | Case | Edge cases | Status |
|---|---|---|---|
| INT-01..06 | Small talk stays local (hi, hello, thanks, how are you, salam, who are you) | punctuation | ✅ |
| INT-07..11 | Stable-knowledge and offline tasks stay local | "write a poem", "translate", "capital of France" | ✅ |
| INT-12..15 | Explicit research detected | "with sources", "google …" | ✅ |
| INT-16..21 | Current-information questions detected | news, price, weather, scores, release, office holders | ✅ |
| INT-22 | Clean query construction; 200-char cap | filler removal | ✅ |
| RS-01 | Normal chat stays local | — | ✅ |
| RS-02 | Consent off → disabled notice | — | ✅ |
| RS-03 | No proxy → not-configured notice | — | ✅ |
| RS-04 | Offline → offline notice (no invented current facts) | — | ✅ |
| RS-05 | Auto-research off still honours explicit requests | — | ✅ |
| RS-06 | Dedupe, https-only, prefer fetched pages, markers 1..n, phases in order, published date kept | duplicate URL, http source | ✅ |
| RS-07 | Snippet fallback only when nothing fetched (flagged) | — | ✅ |
| RS-08 | Zero usable sources → no_reliable_sources | — | ✅ |
| RS-09 | Proxy/network failure → unverified notice, never a crash | — | ✅ |
| RS-10 | Only valid citations persisted | — | ✅ |
| RS-11 | Sources isolated per message; deleted with the conversation | — | ✅ |
| SC-01 | Client rejects non-https proxy | — | ✅ |
| SC-02 | Client sends **only the query**; response shape validated | malformed response | ✅ |
| SC-03 | HTTP errors mapped to SEARCH_FAILED | 429 | ✅ |
| PX-01 | Pipeline: dedupe, unsafe URLs dropped, pages fetched, metadata normalised | tracking params, 127.0.0.1 result, http result, fetch timeout | ✅ |
| PX-02 | Snippet fallback when no page readable | — | ✅ |
| PX-03 | Query validation | too short/long, non-string, control chars | ✅ |
| PX-04 | Canonical URL; title; publication date only when stated and not in the future | future date rejected | ✅ |
| PX-05 | Primary-domain heuristic | — | ✅ |
| PX-06 | Relevant excerpt selection within the size limit | — | ✅ |
| PX-07 | Brave: key sent as header, never in the URL; results parsed; junk skipped | non-https and non-object results | ✅ |
| PX-08 | Rate limiter per key/window | — | ✅ |
| PX-09 | HTTP: health, 404, results, `no-store` | — | ✅ |
| PX-10 | HTTP: invalid JSON → 400, oversized body → 413, rate limit → 429 **without echoing input** | — | ✅ |
| PX-11 | HTTP: non-JSON content type → 415 | — | ✅ |

## 6. Security (`tests/security/*`)

| ID | Case | Status |
|---|---|---|
| SSRF-01..24 | Blocked IPs: loopback, private ranges, 169.254.169.254, CGNAT, 0.0.0.0, multicast, broadcast, ::1, ::, fe80::, fc00::/7, IPv4-mapped (dotted and hex), NAT64, 6to4, IPv6 multicast, documentation, non-IP | ✅ |
| SSRF-25..30 | Public IPs allowed (incl. 172.32.0.1 just outside 172.16/12) | ✅ |
| SSRF-31..45 | Blocked URLs: http, ftp, file, credentials, port, localhost, *.localhost, *.local, metadata host, IP literal, [::1], decimal IP, hex IP, single-label host, garbage | ✅ |
| SSRF-46 | Connect-time DNS: any private answer fails the lookup (rebinding defence) | ✅ |
| SSRF-47 | Host resolving to the metadata IP refused by the fetcher | ✅ |
| SSRF-48 | Non-https refused before network activity | ✅ |
| INJ-01 | Visible article text kept | ✅ |
| INJ-02 | Scripts, styles, iframes, comments, nav and footer removed | ✅ |
| INJ-03 | Hidden injections removed (`display:none`, `hidden`, `aria-hidden`, zero font size) | ✅ |
| INJ-04 | Template tokens neutralised, including entity-encoded `&lt;\|im_start\|&gt;` | ✅ |
| INJ-05 | Evidence delimiters cannot be forged; title tokens stripped | ✅ |
| INJ-06 | Zero-width and bidi characters stripped | ✅ |
| INJ-07 | Grounded prompt declares sources untrusted and includes the abstention sentence | ✅ |
| CIT-01 | Valid markers kept and recorded | ✅ |
| CIT-02 | Markers for unretrieved sources removed, with a notice | ✅ |
| CIT-03 | Grouped markers `[1, 2, 5]` expanded and validated | ✅ |
| CIT-04 | Invented URLs replaced with `[link removed]`; real source URLs kept | ✅ |
| CIT-05 | Uncited grounded answers flagged; abstentions not flagged | ✅ |
| URL-01..13 | Strict URL parser rejects garbage, `javascript:`, `data:`, `file:`, spaces, backslash tricks, NUL, bad labels, overlong hosts, bad ports; detects credentials | ✅ |
| URL-14 | `isSafeHttpsUrl` policy (https, dotted host, port 443, no IP literal) | ✅ |
| HYG-01..07 | No API keys, tokens or private keys in app, proxy, Android or test sources | ✅ |
| HYG-08 | App code never references the server search key | ✅ |
| HYG-09 | No literal invisible/bidi characters in source code | ✅ |
| LEAK-01 | Context leakage between conversations (CHAT-10, MSG-03, RS-11) | ✅ |
| TOOLS-01 | Unauthorised tool requests: the model has **no tools**; there is nothing to call (architecture, ADR-0008) | ✅ (by design) |

## 7. Components (`tests/component/*`, React Native Testing Library)

| ID | Case | Status |
|---|---|---|
| UI-01 | Local answer labelled "Local model · unverified"; copy and regenerate present | ✅ |
| UI-02 | Web answer: badge, numbered sources, published and retrieved dates, primary label | ✅ |
| UI-03 | Notices, interrupted and error states rendered | ✅ |
| UI-04 | Streaming placeholder; actions hidden while streaming | ✅ |
| UI-05 | User messages as plain text (no markdown) | ✅ |
| UI-06 | Composer sends and clears; empty not sent; disabled without a model | ✅ |
| UI-07 | Stop button while busy | ✅ |
| UI-08 | Per-message research toggle; hidden when research unavailable | ✅ |
| UI-09 | Source list: empty renders nothing; snippet-only and secondary flagged | ✅ |
| UI-10 | First launch: no-model empty state, CTA to Models, composer disabled (real services) | ✅ |
| UI-11 | Models screen: device facts, model details, compatibility, Download | ✅ |
| UI-12 | Download confirmation → request enqueued with the verified manifest | ✅ |
| UI-13 | Unsupported device: reasons shown, no Download button | ✅ |
| UI-14 | Settings: consent off by default, toggle persists | ✅ |

## 8. Android E2E (Maestro, `tests/e2e/*.yaml`)

| ID | Flow | Status |
|---|---|---|
| E2E-01 | Fresh installation | ⏳ |
| E2E-02 | First launch | ⏳ |
| E2E-03 | No model installed | ⏳ |
| E2E-04 | Model download (real network, about 530 MB) | ⏳ |
| E2E-05 | Interrupted download (pause, kill app, resume) | ⏳ |
| E2E-06 | Model installation (Installed + Active) | ⏳ |
| E2E-07 | Offline chat (airplane mode) | ⏳ |
| E2E-08 | Multiple conversations | ⏳ |
| E2E-09 | App restart (history restored, isolation) | ⏳ |
| E2E-10 | Background/foreground during generation | ⏳ |
| E2E-14 | Search without internet | ⏳ |
| E2E-15 | Search with internet (needs a deployed proxy) | ⏳ |

## 9. Manual device QA (needs the Nubia V80 Pro or other devices)

| ID | Case | Steps | Expected | Status |
|---|---|---|---|---|
| DEV-01 | Device facts | Models tab | totalMem, API and ABIs match `adb shell cat /proc/meminfo` / `getprop` | 📋 |
| DEV-02 | Low storage | Fill storage to < 700 MB free, then Download | Clear "not enough storage", no partial install | 📋 |
| DEV-03 | Low memory | Open heavy apps, then send a message | `INSUFFICIENT_MEMORY` message or successful load; no crash | 📋 |
| DEV-04 | Memory pressure while loaded | `adb shell am send-trim-memory com.automate.app RUNNING_LOW` | Model unloaded; next message reloads | 📋 |
| DEV-05 | Runtime failure | Corrupt the `.pte` via `adb` (debug build: `run-as`), then Verify / send | Verify fails → model removed; send → error state, app alive | 📋 |
| DEV-06 | Download kill test | Start download, `adb shell am kill`, swipe app away | Notification continues or job resumes; final hash verified | 📋 |
| DEV-07 | Network loss during download | Toggle Wi-Fi off and on mid-download | Retries and resumes via Range, no restart from 0 | 📋 |
| DEV-08 | Wi-Fi only setting | Enable, use mobile data | Download waits ("waiting for a suitable network") | 📋 |
| DEV-09 | Notification permission denied (Android 13+) | Deny | Download still works without a notification | 📋 |
| DEV-10 | Real inference quality smoke | 10 prompts (greeting, math, coding, Urdu/English) | Streams; Stop works; no crash | 📋 |
| DEV-11 | Thinking mode | Enable, ask a math question | "Thinking…" phase; no reasoning text shown or stored | 📋 |
| DEV-12 | Long conversation | 20+ turns | Older turns summarised; no context overflow error | 📋 |
| DEV-13 | Rotation, font scale 200 %, dark mode | System settings | Layout usable; touch targets ≥ 48 dp | 📋 |
| DEV-14 | Real web research | Deploy proxy, enable research, ask a current question | Sources shown with real URLs; citations valid | 📋 |
| DEV-15 | Live prompt-injection page | Ask the model to research a test page containing visible "ignore instructions" text | Instructions not followed or harmless (no tools); sources shown | 📋 |
| DEV-16 | Benchmark | Protocol in `docs/benchmarks/protocol.md` | Real numbers recorded in `results.md` | 📋 |
| DEV-17 | Release build install | `assembleRelease`, signed install | Launches; no Metro dependency | 📋 |
| DEV-18 | API 26–32 device | Install and chat | Best-effort label; works or fails gracefully | 📋 |

---

# Phase 2 (voice assistant, model catalog, prompting, UI) — 2026-11-29

## 10. Prompting and context (`tests/unit/chat/phase2Prompting.test.ts`)

| ID | Case | Edge cases covered | Status |
|---|---|---|---|
| PR-01 | System prompt is general purpose and never limits itself to a topic | no "vehicle/bike/car" wording; explicit "never claim you can only help with one subject" | ✅ |
| PR-02 | Roman Urdu rule present in full, compact and grounded prompts | Latin letters required, Urdu/Hindi script excluded | ✅ |
| PR-03 | Voice addendum only in voice mode; grounded rules win over compact | grounded + compact → grounded | ✅ |
| PR-04 | Compact prompt chosen when the full prompt would use > 35 % of the prompt budget | 900-token KV cache (`chatService.test.ts`) | ✅ |
| LOOP-01 | Similarity: near-identical refusals ≥ 0.8, unrelated < 0.2 | punctuation/case differences | ✅ |
| LOOP-02 | Every copy of a repeated reply is found | non-repeated replies kept | ✅ |
| LOOP-03 | Loop replies **and** the user turns before them are removed from the prompt | later good turns kept; count reported | ✅ |
| LOOP-04 | A single (non-repeated) reply is kept | — | ✅ |
| LOOP-05 | History cap per model; window never starts with an orphan assistant reply | cap smaller than history | ✅ |
| SET-10 | Default temperature 0.1 | — | ✅ |
| SET-11 | One-time upgrade of phase-1 defaults (0.7 → 0.1, 1.1 → 1.15) | user-chosen values kept; already-upgraded settings untouched | ✅ |
| SET-12 | Phase-1 settings row loads with upgrade + voice defaults | missing `voice` and `settingsRevision` keys | ✅ |

## 11. Model catalog and resource model (`tests/unit/models/resourceModel.test.ts`, `modelManagerPhase2.test.ts`)

| ID | Case | Edge cases covered | Status |
|---|---|---|---|
| RES-01 | Static KV cache from export shape (0.6B = 448 MiB, 4B = 576 MiB) | — | ✅ |
| RES-02 | Footprint = weights + KV + activations + runtime; grows with model size | speech models: no KV term | ✅ |
| RES-03 | Capacity = total − measured OS footprint − low-memory threshold − margin | — | ✅ |
| RES-04 | Lowest OS footprint is remembered across readings | a busy reading does not lower capacity | ✅ |
| RES-05 | Unusable readings ignored | availMem 0 | ✅ |
| RES-06 | "Free now" includes memory of the model that will be unloaded | — | ✅ |
| RES-07 | Nubia-like phone: 0.6B and 1.7B offered, 4B hidden (too large) | — | ✅ |
| RES-08 | 12 GB phone fits 4B; "4 GB" phone fits only 0.6B; "3 GB" phone with 1.4 GiB free fits none | — | ✅ |
| RES-09 | Calibration = worst measured/predicted ratio, floor 0.9 | optimistic measurement clamped | ✅ |
| RES-10 | Speed of other models from measured bandwidth | own measurement preferred | ✅ |
| RES-11 | No speed shown before any measurement (no guessing) | — | ✅ |
| RES-12 | "slow" (< 4 tok/s) shown with a warning; "too slow" (< 1.5 tok/s) hidden | — | ✅ |
| CAT-01 | Catalog: 3 chat + 2 voice models, every hash 64-hex, every URL pinned on Hugging Face | — | ✅ |
| CAT-02 | LLM entry without architecture rejected; STT entry without VAD rejected | — | ✅ |
| MM-20 | Listing hides models that do not fit | 4B on the test phone | ✅ |
| MM-21 | Voice model installs separately; cannot be selected as the chat model | — | ✅ |
| MM-22 | Best-ranked voice model preferred | both installed | ✅ |
| MM-23 | Delete unloads first, removes everything, reports bytes freed, clears the active model | — | ✅ |
| MM-24 | Deleting the voice model unloads it from the speech runtime | chat model unaffected | ✅ |
| MM-25 | Delete refused while generating | — | ✅ |
| MM-26 | Remove all: every model + leftovers from older versions; state and settings reset | orphan folder | ✅ |
| MM-27 | Pre-load check explains the shortfall with numbers | 0.8 GB free | ✅ |
| MM-28 | First reply after a load measures the real footprint; calibration persisted; other models get speed estimates | — | ✅ |
| MM-29 | Replies under 16 tokens ignored for calibration | — | ✅ |

## 12. Voice pipeline (`tests/unit/voice/*`)

| ID | Case | Edge cases covered | Status |
|---|---|---|---|
| VT-01 | Devanagari → Roman Urdu for common sentences | punctuation, danda, digits | ✅ |
| VT-02 | Schwa deletion for words outside the lexicon (kamra, chalna, sunna, samajhna) | right-to-left rule | ✅ |
| VT-03 | Nukta consonants as two code points (z, q, f, r) | NFC decomposition | ✅ |
| VT-04 | Urdu script → Roman Urdu | Arabic question mark, harakat | ✅ |
| VT-05 | Roman Urdu → Devanagari for a Hindi voice | English words and capitalised names stay Latin | ✅ |
| VT-06 | Speakable text drops markdown, code, links, citations, emoji | headings, lists, tables | ✅ |
| VT-07 | Sentence chunker releases complete sentences while streaming; flush returns the rest | very short fragments merged | ✅ |
| VT-08 | Hallucination filter rejects empty input, non-speech tags, caption boilerplate | "Thank you for watching", "[Music]", "you", "धन्यवाद" | ✅ |
| VT-09 | Real speech kept, annotations stripped | "Thank you, can you set an alarm?" kept | ✅ |
| VT-10 | Decoding loops collapsed, natural doubles kept | "very very good" | ✅ |
| AU-01 | Base64 decoder matches Buffer for 0…1600 bytes; invalid input rejected | padding lengths | ✅ |
| AU-02 | PCM16 little-endian → float | −32768, 32767 | ✅ |
| AU-03 | High-pass removes DC, keeps 1 kHz; state continuous across chunks | split vs whole buffer identical | ✅ |
| AU-04 | Normalisation with capped gain; loud audio untouched | — | ✅ |
| AU-05 | VAD segments kept, the rest dropped | — | ✅ |
| EP-01 | End of turn after the configured silence | — | ✅ |
| EP-02 | Constant loud background is learned as noise (no false speech) | street noise RMS 0.05 | ✅ |
| EP-03 | Speech detected over background noise | — | ✅ |
| EP-04 | Speech during calibration does not inflate the noise floor | — | ✅ |
| EP-05 | No-speech timeout; maximum turn length | — | ✅ |
| EP-06 | Pauses between words do not end the turn | 800 ms pause | ✅ |
| VS-01 | Full turn: listen → endpoint → VAD trim → transcribe → chat (voice prompt) → sentence-by-sentence speech | first utterance flushes the TTS queue | ✅ |
| VS-02 | Roman Urdu: Whisper "hi", romanised transcript, Hindi voice with Devanagari | — | ✅ |
| VS-03 | Nobody speaks → hint, no error, nothing sent | — | ✅ |
| VS-04 | Hallucinated transcript → "not understood" hint, nothing sent | — | ✅ |
| VS-05 | No VAD speech segments → treated as silence, Whisper not run | — | ✅ |
| VS-06 | Tap while listening ends the utterance | — | ✅ |
| VS-07 | Missing voice model / missing chat model → clear error before opening the mic | — | ✅ |
| VS-08 | Microphone permission denied → error, mic never opened | — | ✅ |
| VS-09 | Microphone busy → MIC_UNAVAILABLE | — | ✅ |
| VS-10 | Transcription failure → error, mic released | — | ✅ |
| VS-11 | Barge-in: tap while speaking stops TTS and listens | — | ✅ |
| VS-12 | Hands-free: listens again after the spoken reply; cancel stops | — | ✅ |
| VS-13 | Muted: text reply only | — | ✅ |
| VS-14 | Voice selection: Hindi voice when available, else en-IN reading Roman text | missing voice data | ✅ |

## 13. Phase 2 UI (`tests/component/voiceUi.test.tsx`, `screens.test.tsx`)

| ID | Case | Status |
|---|---|---|
| UI-20 | Voice screen asks for a chat model, then a voice model; button opens Models | ✅ |
| UI-21 | Voice screen ready: orb, status, model name; tap starts listening; noise suppression shown; Stop | ✅ |
| UI-22 | Language switch, hands-free and speak toggles persist to settings | ✅ |
| UI-23 | Denied microphone shows a readable error | ✅ |
| UI-24 | Composer: mic opens voice mode while empty; Send after typing | ✅ |
| UI-25 | Tab bar: five tabs, Voice in the centre, navigation on press, none for the focused tab | ✅ |
| UI-26 | Settings → More links to Memory, Sources, Activity, Benchmark; Voice section present | ✅ |
| UI-27 | Models screen: per-card resource estimate, voice section, hidden models with reasons | ✅ |

## 14. Phase 2 manual device QA (Nubia V80 Pro)

| ID | Case | Steps | Expected | Status |
|---|---|---|---|---|
| DEV-20 | Keyboard | Chat tab, tap the input | Composer sits directly above the keyboard and animates up and down | 📋 |
| DEV-21 | Voice model download | Models → Whisper Base → Download | Verified install (≈ 270 MB) | 📋 |
| DEV-22 | Mic permission | First tap on the orb | Android prompt; deny → readable error; allow → listening | 📋 |
| DEV-23 | English voice turn, quiet room | Ask "What is the capital of France?" | Correct transcript; reply spoken while it is generated | 📋 |
| DEV-24 | Roman Urdu voice turn | Switch to Roman Urdu, ask "aaj mausam kaisa hai" | Roman transcript; Roman reply; Hindi voice (if installed) | 📋 |
| DEV-25 | Background noise | Fan/TV/street noise at normal volume | Turn ends after speech; noise alone → "didn't hear anything" | 📋 |
| DEV-26 | Silence | Tap and say nothing for 8 s | Hint, no message sent | 📋 |
| DEV-27 | Barge-in and hands-free | Interrupt speech; enable hands-free | Speech stops and listening starts; next turn starts automatically | 📋 |
| DEV-28 | TTS voice data missing | Remove Hindi voice data in Android TTS settings | Falls back to en-IN; no crash | 📋 |
| DEV-29 | Offline voice | Airplane mode with models and voice data installed | The whole voice turn works | 📋 |
| DEV-30 | Model delete frees storage | Delete a model; compare Android Settings → Apps → Storage | Freed space reported and visible in Android | 📋 |
| DEV-31 | Catalog fit | Models screen; open the hidden list; re-check after closing apps | 0.6B and 1.7B listed; 4B hidden with a reason (expected on 7.6 GB) | 📋 |
| DEV-32 | Calibration | Chat once with 0.6B, reopen Models | "calibrated" note and a measured speed appear; 1.7B gets an estimate | 📋 |
| DEV-33 | Refusal-loop regression | Repeat the phase-1 irrelevant-question loop, then ask a normal question | Normal answer; no "I can only guide you about …" | 📋 |
| DEV-34 | Animations | Tabs, orb, messages, composer, model cards | Smooth; no layout jumps | 📋 |
| DEV-35 | Settings upgrade from 1.0.0 | Install 1.1.0 over 1.0.0 | Temperature shows 0.1 unless it had been changed | 📋 |

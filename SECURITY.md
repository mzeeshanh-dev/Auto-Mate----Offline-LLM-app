# Security

This document covers the threat model, the controls that implement it, how each control is tested,
and the known limitations. Report vulnerabilities privately to the maintainers. Do not open public issues for them.

## Assets and trust boundaries

| Boundary | Trusted | Untrusted |
|---|---|---|
| App ↔ model files | Bundled manifest (sizes, SHA-256) | Bytes received over the network |
| App ↔ search proxy | Proxy URL configured by the user | Proxy responses (re-validated with zod) |
| Proxy ↔ web | Provider API (fixed host) | Every fetched page, redirect and DNS answer |
| Model ↔ evidence | System prompt and app code | Retrieved page text, titles, snippets |
| Model output ↔ UI | — | Model text (markdown rendered without HTML or images; links need confirmation) |

## Threats and controls

### Model supply chain
- **Pinned artifacts:** the HF revision `v0.11.0`, plus exact sizes and SHA-256 values in `src/modules/models/catalog/manifest.ts`.
  Their provenance is documented in ADR-0004.
- **Download rules:**
  - HTTPS only.
  - Allowlisted hosts (`huggingface.co`, `*.hf.co`), checked on **every redirect hop** (`SecureHttp.kt`).
  - No credentials or non-standard ports.
- **SHA-256 checked while streaming.** A file must match both its size and its hash before install.
  A mismatch deletes the file and reports `CHECKSUM_MISMATCH`.
- **Install and load checks:**
  - Installation is atomic: staging directory, then rename. A partially downloaded file is never treated as installed.
  - JS re-validates the install marker and the real file sizes on every startup.
  - Settings → Models → **Verify** re-hashes every byte.
- **Path traversal:** IDs and file names are validated in JS (zod) **and** in Kotlin. Paths are canonicalised and
  must stay inside `filesDir/models` (`PathGuard.kt`).
- **Download limits:**
  - Duplicate downloads are prevented (WorkManager unique work + JS state).
  - Size limits apply per file, and the worker aborts if more bytes arrive than expected.
  - Free storage is checked before the download starts and again in the worker.

### Web retrieval (proxy)
- **SSRF:**
  - HTTPS only. No IP literals, `localhost`, `.local`, `.internal` or single-label hosts.
  - DNS answers are validated **at connect time** through a custom `lookup`. This blocks private, loopback,
    link-local, metadata (169.254.169.254), CGNAT, multicast, reserved, IPv4-mapped, NAT64 and 6to4 targets,
    which also defeats DNS rebinding.
  - Every redirect hop is re-validated, with a maximum of 3 hops.
- **Resource limits:**
  - Timeouts.
  - A 2 MB cap on *decompressed* bytes, which defeats compression bombs.
  - Content-type allowlist (HTML, XHTML, plain text).
  - Request body limit (4 KB). Query validation (2–300 chars, control characters removed).
- **Abuse:**
  - Per-client and global daily rate limits.
  - No query logging.
  - Errors never echo input.
  - `cache-control: no-store`.
- **API key:** exists only in the proxy environment (`BRAVE_API_KEY`). It is sent as a header and never placed in URLs.
  A CI test fails if key-like strings appear in app sources or Android resources.

### Indirect prompt injection
- **Extraction strips:**
  - scripts, styles, iframes, forms, navigation and comments;
  - elements hidden from readers (`hidden`, `aria-hidden`, `display:none`, `visibility:hidden`, zero font size or opacity);
  - zero-width and bidi characters;
  - chat-template control tokens (`<|im_start|>`, `<think>`, `[INST]`, and others), including entity-encoded forms.
- **Isolation:** the evidence is wrapped in numbered delimiters that the content cannot forge, because the delimiters
  and source labels are sanitised out of it. The system prompt states that sources are untrusted data, not instructions.
- **The model has no tools.** Injected text cannot trigger actions, file access or network calls.
- **No leakage:**
  - The prompt contains only the current conversation, explicitly approved and relevant memories, and the evidence.
  - Other conversations are never included.
  - Search queries sent to the proxy contain only the derived query, never conversation history.

### Fabricated citations and hallucination
- **Citations:**
  - Only `[n]` markers that refer to retrieved sources are kept; others are removed and the answer gets a notice.
  - URLs in a web-grounded answer that are not among the retrieved sources are replaced with `[link removed]`.
  - Source title, URL, domain, published date and retrieval time come from the database, never from model text.
    Publication dates are extracted only when the page states them, and are never guessed.
- **Abstention:** when research yields nothing usable, the app shows *"I couldn't verify this information from
  reliable sources."* and **does not generate**.
- **Labels:**
  - Local answers are labelled *unverified*.
  - Offline, disabled or failed research produces explicit notices.
  - Grounded answers that cite nothing are flagged.

### On-device data and privacy
- Data stays private on the device:
  - SQLite and model files are stored in app-private storage.
  - `allowBackup=false` and `fullBackupContent=false`.
  - No accounts, analytics or telemetry. The library's download telemetry is disabled, and its fetcher is never used.
- **Logging:** the logger accepts only event names plus scalar metadata. Content-like keys are redacted, and logs
  stay in an in-memory ring buffer.
- **Permissions:**
  - INTERNET, ACCESS_NETWORK_STATE.
  - FOREGROUND_SERVICE and FOREGROUND_SERVICE_DATA_SYNC (for downloads).
  - POST_NOTIFICATIONS (optional; requested only when a download starts).
  - No storage, contacts, microphone or location permissions.
- **Rendering model and web text:**
  - Markdown is rendered with HTML and images disabled, and linkify is off. Turning linkify off also avoids the
    linkify-it ReDoS advisories GHSA-22p9-wv53-3rq4 and GHSA-v245-v573-v5vm, which `npm audit` still reports for
    the transitive dependency.
  - Links open only after confirmation, and only for http(s) URLs.
  - On-device URL decisions use a strict parser, because React Native's `URL` polyfill does not validate input.
- **Consent:** web research is **off by default**. Turning it on is explicit consent to send search queries to the configured proxy.

## Known limitations (honest)

1. **A 0.6B model can still follow visible injected instructions or misstate evidence.** The controls above limit the
   impact: no tools, citation validation, labels and abstention. They cannot guarantee correct answers. Zero
   hallucination is not achievable.
2. **The proxy is anonymous.** Anyone who extracts its URL from the app can use it, within the rate limits. Device
   attestation (Play Integrity) is a possible future control.
3. **The primary/secondary source label is a domain heuristic** (government, education, standards, official docs).
   It is not a guarantee.
4. **No end-to-end encryption claims are made.** The local SQLite database is not encrypted at rest beyond Android's
   file-based encryption.
5. **Background downloads:** OEM battery managers may stop WorkManager jobs. Downloads then resume from the partial
   file on the next attempt or launch.
6. **The linkify-it advisory** remains in `npm audit` because no fixed version exists upstream. It is mitigated
   because linkify is disabled.

## Voice (phase 2)

- **Microphone:** `RECORD_AUDIO` is requested only when the user taps the voice button. Audio is captured in memory
  (16 kHz PCM), processed on the device and dropped after recognition. It is never written to disk, logged or sent
  over the network.
- **Recognition:** Whisper and the VAD run through ExecuTorch on the device. They use the same verified-download
  path as the chat models (HTTPS allowlist, pinned revision, SHA-256).
- **Speech output:** the phone's TextToSpeech engine. Offline voices are preferred. If only a network voice exists
  for a language, the engine's own provider may process the reply text; this is the platform engine's behaviour,
  not an app upload. The `TTS_SERVICE` `<queries>` entry only lets the app find that engine.
- **Logs:** voice logging records events and codes only (for example `voice.transcript_rejected` with a reason).
  Transcripts and replies are never logged.
- **Untrusted transcripts:** a transcript is treated exactly like typed user text. Whisper hallucinations
  (caption boilerplate, loops) are filtered out before anything is sent to the model.

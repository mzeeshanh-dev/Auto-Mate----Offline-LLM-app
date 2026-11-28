# ADR-0004: Model artifact pinning and our own secure downloader

- Status: Accepted

## Artifact
Qwen3-0.6B, XNNPACK 8da4w, from `software-mansion/Qwen3-ExecuTorch` (formerly `react-native-executorch-qwen-3`),
revision **v0.11.0**, license Apache-2.0.

| File | Bytes | SHA-256 | Provenance |
|---|---|---|---|
| `0_6b/xnnpack/qwen_3_0_6b_xnnpack_8da4w.pte` | 518271616 | `b2d89784a861ecf3e42a682bdfaa7b6d336fb73898907a4fc99cf2cb341d8118` | HF tree API (LFS oid) for revision v0.11.0, confirmed by the `X-Linked-ETag` header of the resolve URL |
| `tokenizer.json` | 11422654 | `aeb13307a71acd8fe81861d94ad54ab689df773318809eed3cbe794b4492dae4` | HF tree API (LFS oid) |
| `tokenizer_config.json` | 8426 | `40baaad5ff41e28668add0a761c0e004fc7d79ff4b3c37e83762363f1cabae03` | Downloaded at the pinned revision. Its git blob id `1c303c2d…` matched the HF API, then it was hashed locally |

## Why not the library's `download()`
Inspecting the 0.11.1 source showed:
- no checksum verification;
- download telemetry enabled by default;
- a Hugging Face counter request that fires even when telemetry is disabled;
- a cache location controlled by the library.

## Decision
Use our own downloader:
- a WorkManager `CoroutineWorker` in Kotlin, running as a dataSync foreground service when allowed;
- HTTPS-only, with an allowlist of `huggingface.co` and `*.hf.co` checked on every redirect hop. HF redirects to a CDN
  under `*.hf.co`, which was observed during development;
- resume via Range, SHA-256 computed while streaming, size checks, atomic install;
- a JS re-check against the bundled manifest.

The runtime receives absolute local paths. `setTelemetryEnabled(false)` is also called, as defence in depth.

## Alternatives considered
`@kesha-antonov/react-native-background-downloader`. It provides no hashing, and its v5 conflicts with the
bare-resource-fetcher's peer range. We needed hashing and path guards in native code anyway.

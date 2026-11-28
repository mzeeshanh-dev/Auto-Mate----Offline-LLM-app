# Device compatibility

## Signals (read natively, `AutoMateNativeModule.getDeviceInfo`)

`totalMem` / `availMem` / `lowMemory` (ActivityManager), `SDK_INT`, `SUPPORTED_ABIS`, free bytes in `filesDir`
(StatFs), manufacturer and model, `SOC_MODEL` (API 31+), core count, emulator heuristic, thermal status (API 29+) and
battery. **Virtual or "extended" RAM is never counted.** `totalMem` is what the kernel reports.

## Tiers (`src/modules/models/compatibility/compatibility.ts`)

| Tier | Rule | Behaviour for Qwen3-0.6B |
|---|---|---|
| Unsupported | no arm64-v8a/x86_64, **or** API < 26, **or** totalMem < 2.6 GiB | No download; the reasons are shown |
| Low | < 5.2 GiB, or API 26–32 | Best effort; recommended context 1024 |
| Mid | < 10.5 GiB, API 33+ | Supported; recommended context 2048 |
| High | ≥ 10.5 GiB | Supported; recommended context 4096 |

Thresholds sit below marketed RAM sizes because `totalMem` excludes kernel reservations (a "4 GB" phone reports about
3.6 GiB). **They are initial values and must be recalibrated with real measurements.**

## Runtime guards

- Download: free storage ≥ artifacts × 1.2 + 300 MB, checked in JS and again in the worker.
- Load: `availMem` ≥ about 1.3 × the model file size, otherwise `INSUFFICIENT_MEMORY` and no load attempt.
- Low-battery hint before a large download; "Wi-Fi only" option.
- `onTrimMemory ≥ RUNNING_LOW` unloads the model. The next message reloads it.

## Test matrix (to execute; nothing below has been measured yet)

| Device | Purpose | Status |
|---|---|---|
| Nubia V80 Pro (adb model `Z2575`) | Primary development device | **Connected 2026-11-27; facts read via adb (below). App install/inference not yet tested** |
| Low-memory phone, API 26–29 | Best-effort path, memory guards | Pending |
| Modern mid-range, API 34+ | Baseline | Pending |
| Modern high-end, API 35+ | Upper bound | Pending |
| x86_64 emulator | UI and E2E only, never performance | Pending |

Results go to `docs/benchmarks/results.md` using the protocol in `docs/benchmarks/protocol.md`.

## Verified facts: Nubia V80 Pro (read with adb on 2026-11-27, nothing installed)

| Property | Value | Source |
|---|---|---|
| Manufacturer / model | nubia / Z2575 | `getprop ro.product.*` |
| Android | 16 (API 36) | `ro.build.version.*` |
| ABIs | arm64-v8a, armeabi-v7a, armeabi | `ro.product.cpu.abilist` |
| SoC (reported) | UMS9230S | `ro.soc.model` |
| CPU | 2 × Cortex-A75 (part 0xd0a) + 6 × Cortex-A55 (part 0xd05) | `/proc/cpuinfo` |
| Physical RAM | MemTotal 7,986,484 kB (≈ 7.62 GiB) | `/proc/meminfo` |
| Available RAM (at read time) | 3,322,400 kB (≈ 3.17 GiB) | `/proc/meminfo` |
| Swap ("virtual RAM") | 4,951,616 kB, **not counted** for compatibility | `/proc/meminfo` |
| Free storage (/data) | 141 GB of 218 GB | `df -h /data` |
| Page size | 4096 bytes | `getconf PAGE_SIZE` |

Expected classification under current rules: **mid tier, supported, recommended context 2048**
(7.62 GiB < 10.5 GiB, API 36 ≥ 33, arm64). This is to be confirmed on the app's Models screen.
The CPU confirms the Stage 0 finding: Cortex-A75, not A76.

## Phase 2: computed fit per model (ADR 0011)

The tiers above still drive the *recommended context* and the best-effort label. Whether a model is **offered** is
now computed per model by `src/modules/models/compatibility/resourceModel.ts`:

| Quantity | Formula | Inputs |
|---|---|---|
| Model footprint | (weights + KV cache + activations + 160 MiB runtime) × calibration | `.pte` size; KV = 2 × layers × KV heads × head dim × export length (2048) × 4 B; activations = export length × hidden × 4 B × 6 |
| Calibration | max(0.9, measured PSS growth ÷ prediction), from the first reply after a load | `Debug.getPss()` before load and after the reply |
| Capacity | total RAM − lowest measured OS footprint − `MemoryInfo.threshold` − 256 MiB | `totalMem`, `availMem`, own PSS, `threshold` |
| Free now (load check) | `availMem` − `threshold` + footprint of the model being unloaded | live reading |
| Speed | measured bandwidth (tok/s × weights) ÷ weights of the other model | a real reply; nothing is shown before one exists |

Predictions for the catalog with fp32 KV cache (uncalibrated):

| Model | Weights | KV cache | Activations | Total |
|---|---|---|---|---|
| Qwen3 0.6B | 494 MiB | 448 MiB | 48 MiB | ≈ 1.12 GiB |
| Qwen3 1.7B | 1247 MiB | 448 MiB | 96 MiB | ≈ 1.90 GiB |
| Qwen3 4B | 2561 MiB | 576 MiB | 120 MiB | ≈ 3.34 GiB |
| Whisper Base + VAD | 256 MiB | — | — | ≈ 0.41 GiB |

With the readings taken over adb on 2026-11-27 (7.62 GiB total, 3.17 GiB available; the app was not running, and a 256 MiB low-memory threshold is assumed because adb did not report it), capacity is about 2.7 GiB, so
0.6B and 1.7B are offered and 4B is hidden. This is a prediction from formulas and one adb reading; the in-app
measurement replaces it.

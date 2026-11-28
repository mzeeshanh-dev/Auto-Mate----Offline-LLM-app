# Benchmark protocol

Use the in-app **Activity → Open benchmark → Run benchmark** screen (`BenchmarkService`). It records measured values
only.

## Procedure

1. Use a release build, which is faster than debug and is the shipping configuration. Record the device, Android
   version, RAM (from the Models screen) and the build type.
2. Charge to ≥ 50 % and unplug (charging changes thermals and battery readings). Room temperature. Close other apps.
3. Run the benchmark three times, waiting 2 minutes between runs. Note the thermal status at each start.
4. Each run does the following:
   - unloads, then **cold-loads** the model (load time is measured);
   - runs 3 fixed prompts (see `BENCHMARK_PROMPTS`) with temperature 0, at most 128 new tokens and thinking off;
   - samples process PSS every 500 ms;
   - records time to first token, prefill time, decode tokens/s and total time;
   - records the battery % and thermal status before and after.
5. Report the median and range across the 3 runs × 3 prompts. Never report a single best run.

## Additional measurements (manual)

- Download time: the Models screen shows "Downloaded in …" after install.
- App startup: `adb shell am start -W com.automate.app/.MainActivity` (TotalTime), 5 runs.
- Long conversation: 20 turns in one conversation; note TTFT growth and whether summaries trigger.
- Responsiveness: scrolling, typing and the Stop action during generation, plus `adb shell dumpsys gfxinfo com.automate.app`.

## Limits of these measurements

- Battery % is coarse (whole percent). Use it only for trends over long runs.
- PSS includes the whole process (JS, UI and model), not only the model.
- Thermal status needs API 29 or later.

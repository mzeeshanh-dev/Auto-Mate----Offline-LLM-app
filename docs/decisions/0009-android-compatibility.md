# ADR-0009: Android compatibility strategy

- Status: Accepted (user-approved baseline)

- `minSdk 26`. **API 33+ is the supported baseline**; API 26–32 is best effort until tested on a device.
  Upstream docs say "Android 13+" while its Gradle default is 26.
- ABIs: `arm64-v8a` and `x86_64` only, which is what ExecuTorch ships. 32-bit-only devices are refused clearly before
  download.
- Tiers use `ActivityManager.MemoryInfo.totalMem` (physical RAM only; "virtual RAM" is never counted), API level and
  ABI. Thresholds are in `compatibility.ts` and are to be recalibrated with device measurements.
- Before loading, the app checks `availMem` and requires about 1.3× the model file size to be free.
- Emulators are for UI and E2E checks only. They are never used for performance or compatibility claims.

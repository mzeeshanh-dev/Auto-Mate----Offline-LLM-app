# ADR-0001: On-device inference with React Native ExecuTorch

- Status: Accepted (2026-11-27)

## Context
The LLM must run locally on Android, with streaming and off-UI-thread execution. We need a maintained runtime that
supports Qwen3 artifacts.

## Decision
Use `react-native-executorch@0.11.1`, pinned exactly, with only the XNNPACK (CPU) backend
(`"react-native-executorch": {"backends": ["xnnpack"]}` in package.json).

- We use the low-level `llm.createLLMRunner` + `llm.createChatPreprocessor` API instead of `useLLMChatSession`.
  This gives us full control of the prompt, the context budget and KV-cache prefix reuse.
- Inference runs on the library's worklet runtime (`wrapAsync`). Tokens reach JS through `scheduleOnRN`.

## Consequences
- The library requires New Architecture, RN ≥ 0.83 and `react-native-worklets >=0.10 <0.14`. That pins Reanimated to 4.7.x.
- 1.0.0 nightlies exist. Upgrading is a deliberate change: model artifacts are tied to the runtime version.
- The library's remote fetcher and its telemetry are not used (see ADR-0004).
- Vulkan is not used: no Vulkan Qwen3 artifact exists, and the Mali-G57 MP1 is a weak GPU.

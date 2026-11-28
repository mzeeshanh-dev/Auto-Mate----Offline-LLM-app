# ADR-0002: Bare React Native CLI (not Expo), RN 0.88

- Status: Accepted (user-approved 2026-11-27)

## Decision
Use the bare React Native 0.88.1 CLI template with the New Architecture and Hermes. The project lives at
`C:\dev\automate`, a short path without spaces, for reliable native builds on Windows.

## Rationale
We need a custom Kotlin TurboModule and a WorkManager worker for downloads, and direct Gradle control. Expo would add
layers without benefit.

## Consequences
The RN Gradle plugin uses a JDK 17 toolchain. With only JDK 21 installed, Gradle auto-provisions Temurin 17 through
the foojay resolver on the first build.

# Release build

1. Create an upload keystore. Keep it out of git; `*.keystore` is ignored.
   ```bash
   keytool -genkeypair -v -keystore automate-upload.keystore -alias automate -keyalg RSA -keysize 4096 -validity 10000
   ```
2. Put the credentials in `~/.gradle/gradle.properties` (not in the repo):
   ```
   AUTOMATE_UPLOAD_STORE_FILE=C:/secure/automate-upload.keystore
   AUTOMATE_UPLOAD_KEY_ALIAS=automate
   AUTOMATE_UPLOAD_STORE_PASSWORD=...
   AUTOMATE_UPLOAD_KEY_PASSWORD=...
   ```
3. Add a `release` signingConfig in `android/app/build.gradle` that reads those properties. The template signs release
   with the debug key, which is acceptable for local testing only.
4. Build: `npm run android:release` produces `android/app/build/outputs/apk/release/app-release.apk`.
5. Before distributing:
   - `npm run verify` is green;
   - `unzip -l app-release.apk | grep -i pte` returns nothing, confirming no model is bundled;
   - run `tests/security/sourceHygiene.test.ts` and grep the APK for key patterns;
   - E2E flows pass on device;
   - complete the device QA checklist.

R8/minification is off (template default). Enabling it requires keep rules for ExecuTorch, op-sqlite and the app
TurboModule. Test thoroughly before turning it on.

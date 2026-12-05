# Knowledge Hub Android app

The Android app packages the existing Knowledge Hub interface with Capacitor. Its local web assets ship inside the APK. Articles, topics, categories, and tags are also saved in IndexedDB on the device, so the library remains available without a connection after the first successful sync.

The app checks for changes at launch, when connectivity returns, every 15 minutes, and when the cloud icon is tapped. It uses `https://adel.tharavad.xyz/api/v1` by default, or `VITE_API_URL` when supplied at build time. The `/api/v1/sync` endpoint accepts a `since` timestamp and returns only changed records after the initial snapshot. Until that server endpoint is deployed, the app bootstraps from the existing API and uses its activity feed to fetch only changed articles. Article soft deletions are retained in the local trash.

## Build a debug APK

From this directory:

```sh
npm install
npm run android:add       # first time only; creates the native Android project
npm run android:debug
```

The APK is written to `android/app/build/outputs/apk/debug/app-debug.apk`.

For a release APK, run `npm run android:release`; Android signing must be configured for distribution. Set `VITE_API_URL` at build time if the API is hosted somewhere other than the production Knowledge Hub service.

Requirements: Node.js 22 or newer, JDK 21, Android SDK platform/build tools supported by Capacitor 8, and network access for the first dependency and Gradle downloads.

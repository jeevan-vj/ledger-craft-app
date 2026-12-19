# EasyBizInvoice mobile

Expo SDK 58 app in this directory. It is outside the pnpm workspace. Install and test with npm. Web, API, and deploy steps are in the repository [README](../README.md).

```bash
npm ci
npm start
npm run ios
npm run android
npm test
npm run lint
npm run type-check
```

`EXPO_PUBLIC_API_URL` defaults to `http://127.0.0.1:3001` (`mobile/src/features/auth/api/http.ts`).

Android EAS scripts in `mobile/package.json`: `npm run build:android`, `npm run build:android:preview`, `npm run build:android:development`, and `npm run submit:android`. Pull-request CI exports the iOS bundle with `npx expo export --platform ios` and sets `SENTRY_DISABLE_AUTO_UPLOAD=true`.

Crash reporting uses `@sentry/react-native`. Preview and production profiles in `eas.json` set `EXPO_PUBLIC_SENTRY_DSN`. Local `npm start`, Jest, CI, and the development profiles leave the DSN unset. When you copy Expo values from the repository `.env.example` into `mobile/.env`, leave `EXPO_PUBLIC_SENTRY_DSN` unset. Setup, scrubbing, and the optional source-map token are in [SENTRY.md](./SENTRY.md).

## TestFlight

From a clean, up-to-date `main`, `npm run release:ios` runs lint, typecheck and Jest. It then raises `ios.buildNumber` in `app.json`, commits and pushes that to `main`, and only then builds the iOS production profile on EAS and submits it to TestFlight (`scripts/testflight.js`). Git always matches what is in TestFlight. `eas.json` auto-increments Android only, so EAS never bumps iOS a second time. Add `-- --wait` to stay attached, or `-- --skip-checks` to skip local checks. It needs `eas login` once; signing, the App Store Connect key and `EXPO_PUBLIC_API_URL` come from EAS, not `.env`.

Production iOS builds use the Xcode 27 EAS image pinned in `eas.json` (`build.production.ios.image`). App Store Connect requires the iOS 27 SDK from April 2027, so the script refuses to build without an Xcode 27 or later image. Raise the image when Expo pairs a newer Xcode with the SDK.

## Remote updates

See [EAS Update](./EAS_UPDATE.md) for the one-time native rollout, preview and
production publishing commands, compatibility rules, and device verification.

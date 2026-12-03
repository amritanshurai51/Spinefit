# SpineFit (React Native / Expo)

## Run
Use the Node version pinned in `.nvmrc`. Firebase requires Node 24.12 or newer;
Node 22 produces package engine warnings. EAS build profiles use the same pinned
Node version.

    nvm install
    nvm use
    npm ci
    cp .env.example .env      # first setup only; set the backend URL
    npx expo start --clear --dev-client --lan

This project uses Expo SDK 58 and React Native 0.88. Install a matching SpineFit
development build on your phone. Expo Go does not include the app's native Google
Sign-In, Health Connect, and HealthKit modules. With the Android SDK configured,
build locally using `npx expo run:android --device`; EAS builds must use the
`development` profile for Metro testing.

Keep the phone and computer on the same network. Open the QR link in the
development build, or enter `http://<computer-LAN-IP>:8081` in its launcher.
SDK 58's `exp+spinefit://?__expo_url=...` links are valid but cannot be parsed by
an SDK 57 development launcher. Rebuild the APK when changing Expo SDK or native
dependencies; `--clear` only clears Metro's cache.

After switching branches with different dependencies, run `nvm use`, `npm ci`,
and restart Metro. Check TypeScript with `npx tsc --noEmit`.

The optional install scripts for `@firebase/util` and `protobufjs` are explicitly
disabled in `package.json`. Firebase is configured by the app, so its automatic
configuration script is unnecessary; the protobuf script only prints version
warnings.

## Android builds

This checkout is linked to the Expo project
[`@aston10/spinefit`](https://expo.dev/accounts/aston10/projects/spinefit).
Use that account when building. The project's `.npmrc` enables
`legacy-peer-deps` for consistent local and EAS installs.

Build an installable testing APK with the `preview` profile:

    nvm use
    npm ci
    npx eas-cli@latest whoami
    npx eas-cli@latest build --platform android --profile preview

The preview APK includes the JavaScript bundle and runs without Metro. Download
it from the build link printed by EAS and install it on an Android phone.
After testing the APK, build the Play Store AAB separately:

    npx eas-cli@latest build --platform android --profile production

EAS manages Android version codes remotely; the production profile increments
the version code automatically. Keep the existing Android package name and
reuse the Android keystore stored in the project's Expo credentials.

The current Firebase project is `fitnessapp-969b6`. For Google sign-in, add the
new keystore's SHA-1 to its Android app (`com.fineurspinefitness.app`). View the
fingerprint with `npx eas-cli@latest credentials --platform android`. For Play
Store installs, also register the Play Console app-signing SHA-1. Replace
`google-services.json` if Firebase provides an updated configuration.

## Legal documents

Edit the source HTML in `src/assets/legal/`:

- `user-agreement.html` → `legalDocuments.userAgreement`
- `terms-of-service.html` → `legalDocuments.termsOfService`
- `privacy-policy.html` → `legalDocuments.privacyPolicy`

Signup and Profile display these documents offline through `LegalDocumentModal`.
`src/assets/legalDocuments.ts` is generated from the HTML. Metro synchronizes it
on startup for development and builds. After editing HTML while Metro is already
running, run `npm run legal:sync` or restart Metro. Use `npm run legal:check` to
verify that the bundled content matches all three source files.

Links inside the documents open in the browser or email app. The hosted Google
Sites policies and account-deletion instructions are separate published copies;
updating the bundled HTML does not publish changes to those pages. Health Connect
uses the hosted Privacy Policy URL configured in `app.json` and `src/config.ts`.

## Flow
Welcome (logo, Get Started, "Already member? Login") -> Login
(Welcome back, Forgot email/password, Create account) -> Tabs: Home, Fitness Tips, Tracker, Library, Profile.
Profile -> Subscription opens the paywall (only in builds with RevenueCat keys).

## Subscriptions
RevenueCat (`react-native-purchases`) with custom screens: one monthly plan plus
patient promo codes. Setup, keys, store configuration and testing are in
[docs/BILLING.md](docs/BILLING.md). The promo-code and subscription-sync backend
endpoints are not implemented yet; the required contract is in
[docs/PROMO_CODE_API.md](docs/PROMO_CODE_API.md). Use public SDK keys only, and
put the RevenueCat Test Store key in development builds only; EAS builds run
`npm run eas-build-pre-install` to enforce this.

## Backend and authentication
Email/password sign-in, account creation, and password reset use Firebase Authentication.
Set the Firebase web config values in `src/config.ts` before running the app.

The API base URL and video/profile/favourite endpoints are defined in `src/config.ts` and
`src/api/endpoints.ts`. Authenticated API requests use a current Firebase ID token.
Wellness tips and plans remain static in-app data because the backend does not provide those endpoints.

## Theme
Light / Dark / System in Profile (src/theme/themes.ts to tweak colours).

## Notifications
Local reminders (steps, water, exercise) respect quiet hours 9PM-7AM (src/services/notifications.ts).
registerForNotifications() returns a push token - send it to the backend for remote push (FCM/APNs).
Remote push on Android/iOS needs FCM + APNs credentials (via EAS).

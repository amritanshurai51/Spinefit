# Subscriptions (RevenueCat)

The app uses `react-native-purchases` with its own paywall screens. It does not
use RevenueCat's hosted paywalls. Payments always go through the native store
checkout: Google Play Billing on Android, and StoreKit or Apple's offer-code
redemption on iOS. The app has no card form.

## Flow

```
Profile → Subscription ─▶ PlansScreen (standard, ₹ price from the store)
                            │ Continue to payment ─▶ store checkout (monthly base plan)
                            │ Apply promo code ─▶ POST /promo-codes/validate
                            ▼
                         DiscountedPlanScreen (store offer price, duration, renewal)
                            │ Continue to payment ─▶ POST /promo-codes/checkout
                            │   Android: purchase the developer-determined offer
                            │   iOS:     Apple one-time offer code (redeem URL / sheet)
                            │ Remove promo code ─▶ back to PlansScreen
                            ▼
                         entitlement "fineurspine_fitness" active → POST /subscriptions/sync
                            → POST /promo-codes/redeem (backend verifies) → Main
```

- RevenueCat App User ID = Firebase UID. The SDK is configured at first sign-in
  (no anonymous RevenueCat users), switches with `logIn`, and calls `logOut`
  on sign-out or account deletion (`SubscriptionContext`).
- The paywall is reachable from **Profile → Subscription**. That row appears
  only in builds with RevenueCat keys, so builds without keys, such as the
  current closed test, are unchanged. **Nothing is gated yet.** Whether and
  where to require a subscription is a product decision, and enforcement
  belongs on the backend.
- Validating a code does not redeem it. Cancelled or failed payments clear the
  local reminder and never consume the code. Pending payments and "paid but
  entitlement not visible yet" keep it, and `SubscriptionContext` finalises it
  when the entitlement appears.
- Duplicate purchases are guarded three ways: buttons are disabled while busy,
  only one store operation runs app-wide, and the app checks for an existing
  active entitlement before opening the store.

Backend endpoints are **not implemented yet**. See
[PROMO_CODE_API.md](PROMO_CODE_API.md).

## Code

| File | Purpose |
| --- | --- |
| `src/services/billing/config.ts` | Platform key selection, Test Store gating, identifiers |
| `src/services/billing/revenueCat.ts` | SDK identity, offerings and offers, purchases, restore, error mapping |
| `src/services/billing/promoRedemption.ts` | Pending redemption record, backend finalisation and sync |
| `src/api/billing.ts` | Isolated backend client for promo codes and subscription sync |
| `src/store/SubscriptionContext.tsx` | Identity sync and the subscription entitlement state |
| `src/components/paywall/*` | Shared paywall layout and purchase/restore flow |
| `src/screens/PlansScreen.tsx` | Standard subscription screen |
| `src/screens/DiscountedPlanScreen.tsx` | Patient discount screen |
| `scripts/check-billing-env.cjs` | EAS pre-install guard against Test Store or secret keys |

## Configuration

Public SDK keys only (RevenueCat → Project settings → API keys):

| Variable | Value | Where |
| --- | --- | --- |
| `EXPO_PUBLIC_REVENUECAT_ANDROID_API_KEY` | `goog_…` | EAS env (all profiles), local `.env` |
| `EXPO_PUBLIC_REVENUECAT_IOS_API_KEY` | `appl_…` | EAS env (all profiles), local `.env` |
| `EXPO_PUBLIC_REVENUECAT_TEST_STORE_API_KEY` | `test_…` | **Development only**: local `.env` or the EAS `development` environment |
| `EXPO_PUBLIC_REVENUECAT_USE_TEST_STORE` | `true` to use the Test Store | Development only |

Never put a secret key (`sk_…`), Google service-account JSON or an App Store
Connect key in the app. These belong to the backend. The app refuses to start
billing if a secret key is supplied.

The Test Store key cannot reach a store build, for three reasons:

1. It is read only when `__DEV__` is true. In a release bundle the expression
   folds away. Verified on 2026-12-03 by exporting a production Android bundle
   with a marker key: the `goog_` marker was present and the `test_` marker was
   absent.
2. `npm run eas-build-pre-install` (run by EAS) fails any non-`development`
   profile that has a Test Store key or `USE_TEST_STORE=true`, and any build
   with a secret key. Run it locally with `npm run billing:check -- production`.
3. The RevenueCat SDK deliberately crashes a release build that uses a Test
   Store key. The app never sets `forceAllowTestStoreInReleaseBuilds`.

Identifiers in `src/services/billing/config.ts`:

- Entitlement **`fineurspine_fitness`**. This was verified on 2026-12-03 with
  RevenueCat's read-only product→entitlement mapping. In the Test Store, only
  **`monthly_subscription_1`** grants it; the sample products `monthly`,
  `yearly` and `lifetime` grant nothing. **No Google Play product is attached
  to any entitlement yet.**
- Offering: the **current** offering, unless `offeringId` is set. The monthly
  package is `$rc_monthly` if present. Otherwise the app uses the offering's
  Monthly-type package, or its only one-month package. Development builds log
  the offering, package and product they used.
- Test Store discount offering `patient_discount_test` (not created yet; it is
  only needed once the promo backend exists).

Development builds also warn if the package is missing, the period is not one
month, the INR price is not ₹299, a Google offer lacks `rc-ignore-offer`, or a
purchase grants no entitlement or a different one.

## Testing: RevenueCat Test Store, then Google Play (Apple later)

Both rounds use a **development build** and the local Metro server, which reads
`.env`. The JS reloads from Metro, so identifier fixes need no rebuild. Adding
`react-native-purchases` is a native change, so build a new development
client once:

    nvm use && npm ci
    npx eas-cli@latest build --platform android --profile development
    npx expo start --clear --dev-client --lan

Install the APK from the EAS link, open it, sign in, then go to **Profile →
Subscription**.

### Round 1: RevenueCat Test Store

1. `.env`: `EXPO_PUBLIC_REVENUECAT_TEST_STORE_API_KEY` and
   `EXPO_PUBLIC_REVENUECAT_USE_TEST_STORE=true`.
2. RevenueCat: the current offering's monthly package must contain
   `monthly_subscription_1`, or `monthly` must be attached to
   `fineurspine_fitness`.
3. Check each case:
   - **Price:** the card shows the Test Store product's price and currency.
   - **Successful purchase:** you land on Home with "Welcome to Premium", and
     Profile shows "Premium is active".
   - **Failed purchase:** "Payment failed" appears and nothing is unlocked.
   - **Cancel:** "Payment cancelled" appears and nothing is unlocked.
   - **Second purchase:** refused while premium is active.
   - **Restore purchase:** finds the active subscription.
   - **Another account:** a different Firebase account is not premium.
4. In RevenueCat → Customers (sandbox data), the App User ID equals the
   Firebase UID. Test Store subscriptions renew about every 5 minutes, up to
   5 times.

### Round 2: Google Play billing

1. `.env`: `EXPO_PUBLIC_REVENUECAT_USE_TEST_STORE=false`. Restart Metro with
   `--clear`.
2. Play Console:
   - Play only allows subscriptions once a build that includes billing has
     been uploaded. Upload a build of this branch to the **internal testing**
     track (not the closed track, so closed testers are unaffected). For that
     EAS build, set `EXPO_PUBLIC_REVENUECAT_ANDROID_API_KEY` in the EAS
     environment; `.env` is not uploaded.
   - Create the subscription with an active monthly base plan at ₹299. The
     patient offer can wait until the promo backend exists.
   - Add tester Google accounts under **License testing**, and have them open
     the internal-test opt-in link. Changes can take a few hours to apply.
3. RevenueCat:
   - The Android app uses package `com.fineurspinefitness.app`, with Google
     service-account credentials uploaded.
   - Import the product `<subscriptionId>:<basePlanId>`, attach it to
     `fineurspine_fitness`, and add it to the current offering's monthly
     package.
4. Use the same development build. License testers can buy in sideloaded or
   debug-signed builds when the package name matches. Check each case:
   - **Test card that always approves:** the purchase succeeds and you go to
     Home.
   - **Declined test card:** an error appears.
   - **Slow test card:** "Payment pending" appears; when the card approves,
     premium unlocks without reopening the paywall.
   - **Cancel:** shows the cancelled notice.
   - **Restore:** finds the subscription.
   - **Cancel in Play Store → Subscriptions:** the subscription stops renewing.
   - Test renewals are accelerated, and tester subscriptions end after six
     renewals.

Promo codes need the backend's `/promo-codes/*` endpoints. Until they exist,
Apply shows "Promo codes aren't available yet".

`react-refresh` is pinned as a dev dependency because `legacy-peer-deps=true`
made `npm ci` skip it, which broke the local Metro dev server.

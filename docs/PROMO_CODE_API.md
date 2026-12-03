# Patient promo codes and subscription sync — required backend API

**Status: proposed, not implemented.** Checked 2026-12-03: the SpineFit backend
(`devin-schema-seed-video-order` and `work/dashboard-backend`) has no promo-code,
billing or RevenueCat routes, and the client-dashboard handoff lists promo codes
as "coming separately". The app calls these endpoints only through
`src/api/billing.ts`. Until they exist, the backend's generic `404 not_found` is
shown as "Promo codes aren't available yet", and standard purchases still work.

Build this on `work/dashboard-backend`. Do not deploy it to the backend that
serves the active Google Play closed test without a separate decision.

## Rules the contract enforces

1. **Validation never redeems.** It places a short hold bound to the signed-in
   Firebase UID.
2. **Redemption happens only after the backend verifies** a discounted store
   transaction for that UID. A cancelled, failed or abandoned payment leaves the
   code usable.
3. **The app never asserts entitlement, price or redemption.** The backend reads
   RevenueCat and, where needed, Google Play or App Store server APIs, using
   credentials that never leave the server.
4. **Sandbox and production are stored separately.** Every subscription and
   redemption row records `environment` (`sandbox` or `production`).
5. Codes are single-use, case-insensitive and high-entropy, for example 12
   characters from an unambiguous alphabet. Validation is rate-limited per user
   because codes are bearer secrets.

## Conventions

These match the existing API: `Authorization: Bearer <Firebase ID token>`, JSON
bodies, and errors shaped `{ "code": "...", "detail": "..." }`. The app branches
on `code`. Promo-specific failures must use the `promo_*` codes below. The
generic `404 not_found` means "route missing" to the app.

`platform` is one of `android`, `ios` or `test_store`. `test_store` is the
RevenueCat Test Store, used only in development builds; it always produces
sandbox data.

## `POST /promo-codes/validate`

```json
{ "code": "PAT7KQ29XME2", "platform": "android" }
```

The app sends the code trimmed, without spaces, and upper-cased. The backend
owns canonical normalisation.

Behaviour: look up the code. Reject it if it is unknown, disabled, expired or
redeemed. Optionally reject it if the user already has an active entitlement.
Create or refresh a hold for `(code, uid)`, for example 30 minutes. If another
UID holds the code, return `409 promo_code_in_use`. Do **not** set any
redemption field.

`200`:

```json
{
  "code": "PAT7KQ29XME2",
  "hold_id": "hold_01J…",
  "hold_expires_at": "2026-12-03T12:30:00Z",
  "discount": { "percent": 20, "label": "Patient discount" },
  "terms": { "cycles": 3, "period": "P1M" },
  "offer": {
    "android": { "subscription_option_id": "monthly:patient-20" },
    "ios": { "mechanism": "offer_code" }
  }
}
```

- `offer.android.subscription_option_id` is RevenueCat's
  `basePlanId:offerId` for the Google Play developer-determined offer. The
  app requires it to exist on the store product and shows the **store's**
  prices. If it is missing, the app refuses to sell the discount; it never
  falls back to charging the full price without telling the user.
- `terms` mirrors the store offer configuration (number of discounted billing
  cycles and the ISO-8601 period). On Android, store data wins. On iOS, StoreKit
  cannot show offer-code pricing before redemption, so the app uses `terms`
  and `percent` for an **estimate** that is clearly labelled. Apple's sheet
  shows the binding price.
- `ios.mechanism` is always `offer_code`. Apple promotional offers apply only
  to current or lapsed subscribers, so most patients could not use them.

## `POST /promo-codes/checkout`

Called when the user taps **Continue to payment** on the discounted screen.

```json
{ "hold_id": "hold_01J…", "platform": "ios" }
```

Behaviour: check that the hold belongs to the UID and has not expired. Re-check
the code (disabled, expired or redeemed since validation). Create a **checkout
attempt** and extend the hold long enough for store checkout, for example
24 hours.

- **iOS:** assign, or reuse the one already assigned, one **Apple one-time-use
  offer code** from a pool imported from App Store Connect, and return it.
  Apple generates these codes in batches of 500–25,000. They are valid for
  up to 6 months, and each app can generate up to 1 million per quarter.
  Assign one Apple code per patient code permanently. Revealing it is not a
  redemption.
- **Android:** echo the subscription option. The app aborts if it changed since
  validation.

`200`:

```json
{
  "attempt_id": "att_01J…",
  "hold_expires_at": "2026-12-04T12:00:00Z",
  "android": { "subscription_option_id": "monthly:patient-20" },
  "ios": {
    "offer_code": "A1B2C3D4E5F6G7H8",
    "redeem_url": "https://apps.apple.com/redeem?ctx=offercodes&id=<APPLE_APP_ID>&code=A1B2C3D4E5F6G7H8"
  }
}
```

Include only the platform's object. The app opens `redeem_url` only when it
starts with `https://apps.apple.com/redeem?`. Otherwise it presents Apple's
native redemption sheet and shows the code for the user to type.

## `POST /promo-codes/redeem`

The app sends this after the store reports success and the
`fineurspine_fitness` entitlement is active. It is **idempotent per attempt**; the app retries it
after pending payments, restarts and outages.

```json
{
  "attempt_id": "att_01J…",
  "platform": "android",
  "product_id": "spinefit_premium:monthly",
  "subscription_option_id": "monthly:patient-20",
  "store_transaction_id": "GPA.1234-5678-9012-34567",
  "purchase_token": "…"
}
```

`purchase_token` is sent only on Android, and only when the purchase happened
in this session. `store_transaction_id` may be null when the app could not read
it, for example after an Apple redemption outside the app.

Behaviour:

1. Check that the attempt belongs to the UID.
2. Fetch the RevenueCat customer for `app_user_id = uid` server-side with the
   **secret** key. Find the transaction for `product_id`, and check that it
   belongs to this UID and records the same environment.
3. Verify that the **discount** was actually purchased:
   - Google Play: `purchases.subscriptionsv2.get` →
     `lineItems[].offerDetails.offerId` equals the patient offer.
   - App Store: App Store Server API transaction → `offerType = 3` (offer
     code), and the offer identifier matches the patient offer code
     configuration. Apple does not reveal *which* one-time code was used, so
     the attempt binds the code to the patient.
   - Test Store: the RevenueCat transaction is `TEST_STORE` sandbox data for
     the configured test discount product.
4. Atomically set `redeemed_at` (server time), `redeemed_by_uid`, `store`,
   `store_transaction_id`, `original_transaction_id` and `environment`. Only
   do this if the code is still unredeemed (`UPDATE … WHERE redeemed_at IS NULL`).
   Use a unique index so one store transaction cannot redeem two codes.

Responses:

- `200 { "status": "redeemed", "redeemed_at": "…", "store_transaction_id": "…" }`
  when the code is newly or already redeemed by this attempt.
- `202 { "status": "pending_verification" }` when RevenueCat or the store does
  not show the transaction yet. The app keeps the attempt and retries.

**Server-side reconciliation is required.** Do not rely on the app. On RevenueCat
webhooks such as `INITIAL_PURCHASE` (deduplicated by event id), run the same
verification for the UID's open attempts. This covers pending Android payments,
Apple redemptions finished outside the app, and apps that were closed.

## `POST /subscriptions/sync`

```json
{ "reason": "purchase" }
```

`reason` is `purchase`, `restore` or `redemption`. The app sends no entitlement
data. The backend fetches the RevenueCat customer for the UID and upserts its
state per `(uid, environment, entitlement_id)`.

`200`:

```json
{
  "entitlement_id": "fineurspine_fitness",
  "active": true,
  "expires_at": "2027-01-03T10:00:00Z",
  "store": "PLAY_STORE",
  "environment": "sandbox",
  "will_renew": true
}
```

Production access checks, such as the existing `require_subscriber` TODO,
should read only `production` rows. They may also read `sandbox` rows for an
explicit tester allow-list, if that is approved.

## Error codes

| HTTP | `code` | Endpoints | App shows |
| ---: | --- | --- | --- |
| 422 | `invalid_request` | all | Enter the code exactly as given |
| 404 | `promo_code_invalid` | validate, checkout | Code isn't valid |
| 410 | `promo_code_expired` | validate, checkout | Code has expired |
| 403 | `promo_code_disabled` | validate, checkout | Code is no longer active |
| 409 | `promo_code_redeemed` | validate, checkout, redeem | Code already used |
| 409 | `promo_code_in_use` | validate | Being used on another account |
| 409 | `already_subscribed` | validate | Already subscribed |
| 410 | `promo_hold_expired` | checkout | Session expired; apply again |
| 409 | `promo_platform_unavailable` | checkout | Not available on this device (for example, the Apple code pool is empty) |
| 404 | `promo_attempt_not_found` | redeem | Session expired |
| 409 | `promo_transaction_mismatch` | redeem | Contact support (the transaction is not the patient offer or not this user) |
| 429 | `rate_limited` | all | Wait and retry |
| 5xx | any | all | Try again later |

## Suggested tables

- `promo_codes`: `id`, `code` (unique), `discount_percent`, `status`,
  `expires_at`, `created_by_uid`, `created_at`, `disabled_at`,
  `apple_offer_code` (unique, nullable), `redeemed_at`, `redeemed_by_uid`,
  `redeemed_store`, `redeemed_store_transaction_id` (unique),
  `redeemed_original_transaction_id`, `redeemed_environment`
- `promo_code_holds` and `promo_checkout_attempts`: owner UID, platform,
  expiry and status
- `apple_offer_code_pool`: code, offer reference, batch, expiry, assignment
- `user_subscriptions`: `uid`, `environment`, `entitlement_id`, `active`,
  `expires_at`, `store`, `product_id`, `will_renew`, `period_type`,
  `original_transaction_id`, `updated_at`; unique on
  `(uid, environment, entitlement_id)`
- `billing_events`: RevenueCat webhook `event.id` (unique) for deduplication

Doctor-dashboard routes (generate, list, disable) are separate admin endpoints
and are not called by the app. Account deletion should also delete the
RevenueCat customer server-side. That does not cancel a store subscription,
which the user manages in Google Play or the App Store.

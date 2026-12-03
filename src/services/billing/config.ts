import { Platform } from 'react-native';

/**
 * RevenueCat configuration.
 *
 * Only *public* SDK keys belong in the app (`appl_…` for iOS, `goog_…` for
 * Android, `test_…` for the RevenueCat Test Store). Secret keys (`sk_…`) and
 * store credentials must stay on the backend; `resolveBillingConfig` refuses
 * to start billing if one is supplied.
 *
 * Identifiers below must match the RevenueCat dashboard. The entitlement was
 * verified on 2026-12-03 through RevenueCat's product→entitlement mapping
 * (Test Store: `monthly_subscription_1` → `fineurspine_fitness`). Offering and
 * package ids are resolved leniently and logged in development builds.
 */
export const BILLING_IDS = {
  /** Entitlement that unlocks the paid app. */
  entitlementId: 'fineurspine_fitness',
  /** Offering to show. `null` uses the offering marked "current" in the dashboard. */
  offeringId: null as string | null,
  /**
   * Preferred monthly package id (RevenueCat's default). If absent, the
   * offering's MONTHLY-type package, or its only one-month package, is used.
   */
  monthlyPackageId: '$rc_monthly',
  /**
   * Test Store only: an offering whose monthly package uses a separately
   * priced test product that stands in for the discounted store offer.
   * The Test Store has no Google offers or Apple offer codes, so this is how
   * the discounted screen and backend redemption are exercised end to end.
   */
  testStoreDiscountOfferingId: 'patient_discount_test',
} as const;

/** Development-only sanity checks for the current pricing requirement. */
export const DEV_EXPECTED_PRICING = { currencyCode: 'INR', monthlyPrice: 299, discountPercent: 20 } as const;

export type BillingStore = 'app_store' | 'play_store' | 'test_store';

export type BillingConfig =
  | { available: true; apiKey: string; store: BillingStore }
  | { available: false; reason: string };

const PUBLIC_KEY_PREFIX: Record<BillingStore, string> = {
  app_store: 'appl_',
  play_store: 'goog_',
  test_store: 'test_',
};

function readKeys() {
  const ios = process.env.EXPO_PUBLIC_REVENUECAT_IOS_API_KEY?.trim() || undefined;
  const android = process.env.EXPO_PUBLIC_REVENUECAT_ANDROID_API_KEY?.trim() || undefined;
  // The Test Store key is read only in development bundles. Metro replaces
  // __DEV__ with `false` in release bundles, so this expression folds to
  // `undefined` and the key is not included in a store build. The SDK also
  // crashes on purpose if a Test Store key reaches a release build; we never
  // set its `forceAllowTestStoreInReleaseBuilds` override.
  const testStore = __DEV__ && process.env.EXPO_PUBLIC_REVENUECAT_USE_TEST_STORE === 'true'
    ? process.env.EXPO_PUBLIC_REVENUECAT_TEST_STORE_API_KEY?.trim() || undefined
    : undefined;
  return { ios, android, testStore };
}

export function resolveBillingConfig(): BillingConfig {
  if (Platform.OS !== 'ios' && Platform.OS !== 'android') {
    return { available: false, reason: 'Subscriptions are available in the iOS and Android apps.' };
  }
  const keys = readKeys();
  const candidates = [keys.ios, keys.android, keys.testStore].filter(Boolean) as string[];
  if (candidates.some(key => /^(sk_|rcsk_)/i.test(key))) {
    // A secret key in a client bundle would let anyone modify subscribers.
    return { available: false, reason: 'Billing is misconfigured: a secret RevenueCat key was supplied to the app.' };
  }

  let store: BillingStore;
  let apiKey: string | undefined;
  if (keys.testStore) {
    store = 'test_store';
    apiKey = keys.testStore;
  } else if (Platform.OS === 'ios') {
    store = 'app_store';
    apiKey = keys.ios;
  } else {
    store = 'play_store';
    apiKey = keys.android;
  }

  if (!apiKey) return { available: false, reason: 'Subscriptions are not configured in this build.' };
  if (!apiKey.startsWith(PUBLIC_KEY_PREFIX[store])) {
    return { available: false, reason: `Billing is misconfigured: expected a ${PUBLIC_KEY_PREFIX[store]}… public SDK key for ${store}.` };
  }
  if (!__DEV__ && store === 'test_store') {
    return { available: false, reason: 'The RevenueCat Test Store cannot be used in a release build.' };
  }
  return { available: true, apiKey, store };
}

export const billingConfig = resolveBillingConfig();

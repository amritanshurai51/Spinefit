import { NativeModules, Platform } from 'react-native';
import Purchases, { CustomerInfo, PurchasesEntitlementInfo, PurchasesPackage, StoreProductChangeInfo } from 'react-native-purchases';
import { REVENUECAT_ENTITLEMENT_ID, REVENUECAT_GOOGLE_PLAY_KEY, REVENUECAT_TEST_STORE_KEY } from '../config';
import { entitlementMatchesProduct, subscriptionProductId } from './subscriptionPlans';

let configured = false;

// RevenueCat identity changes, purchases and restores run one at a time, so a
// sign-out or another account's sign-in can never interleave with a purchase.
let queue: Promise<unknown> = Promise.resolve();
function serial<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task);
  queue = run.catch(() => undefined);
  return run;
}

/**
 * Expo Go (and web) have no RevenueCat native module, so react-native-purchases
 * runs its JavaScript Preview API Mode instead. That mode only works with the
 * Test Store, keeps no CustomerInfo cache (every read asks RevenueCat), and does
 * not support some native methods, such as invalidateCustomerInfoCache and
 * syncPurchases. This is the same check the SDK makes. Native Google Play and
 * Apple builds, including development builds, have the native module.
 */
export function usingPreviewApiMode() {
  return Platform.OS === 'web' || !NativeModules.RNPurchases;
}

/**
 * Development builds and Expo Go use the RevenueCat Test Store; release builds use
 * Google Play. Preview API Mode always needs the Test Store key, even in a
 * production-mode bundle.
 */
export function usingTestStore() {
  return __DEV__ || usingPreviewApiMode();
}

export function configureRevenueCat() {
  const apiKey = usingTestStore()
    ? REVENUECAT_TEST_STORE_KEY
    : Platform.OS === 'android'
      ? REVENUECAT_GOOGLE_PLAY_KEY
      : null;

  if (!apiKey) return false;
  if (!configured) {
    try {
      Purchases.configure({ apiKey });
    } catch (error) {
      console.warn('Could not set up RevenueCat:', error);
      return false;
    }
    configured = true;
  }
  return true;
}

async function linkNow(uid: string): Promise<boolean> {
  if (!configureRevenueCat()) return false;
  try {
    if (!(await Purchases.isConfigured())) return false;
    if ((await Purchases.getAppUserID()) !== uid) await Purchases.logIn(uid);
    return (await Purchases.getAppUserID()) === uid;
  } catch (error) {
    console.warn('Could not link the RevenueCat customer to this account:', error);
    return false;
  }
}

/**
 * Makes the Firebase UID the RevenueCat App User ID. True only when the SDK
 * confirms it is now that UID; purchases and restores require this.
 */
export function linkRevenueCatUser(uid: string): Promise<boolean> {
  return serial(() => linkNow(uid));
}

/**
 * Signs the RevenueCat SDK out of the previous account (it switches to a new
 * anonymous ID). Called on every sign-out, after account deletion, and at
 * launch without a signed-in user, because the SDK remembers the last ID.
 */
export function resetRevenueCatUser(): Promise<void> {
  return serial(async () => {
    if (!configureRevenueCat()) return;
    try {
      if (!(await Purchases.isConfigured())) return;
      if (await Purchases.isAnonymous()) return;
      await Purchases.logOut();
    } catch (error: any) {
      if (error?.code !== Purchases.PURCHASES_ERROR_CODE.LOG_OUT_ANONYMOUS_USER_ERROR) {
        console.warn('Could not sign RevenueCat out of the previous account:', error);
      }
    }
  });
}

/** The active fineurspine_fitness entitlement, or null. Other entitlements never count. */
export function activeEntitlement(customerInfo: CustomerInfo): PurchasesEntitlementInfo | null {
  return customerInfo.entitlements.active[REVENUECAT_ENTITLEMENT_ID] ?? null;
}

export function hasEntitlement(customerInfo: CustomerInfo) {
  return activeEntitlement(customerInfo) !== null;
}

/**
 * Makes the next getCustomerInfo() ask RevenueCat instead of the SDK's cache.
 *
 * Native builds: clear the cache. Preview API Mode (Expo Go): skip it. That mode
 * has no CustomerInfo cache, so the next read is already fresh, and it does not
 * support invalidateCustomerInfoCache. In react-native-purchases 10.16 the call
 * would also start the unsupported method without awaiting it, so its rejection
 * escapes as an unhandled promise rejection that no try/catch here can catch.
 */
async function invalidateCache() {
  if (usingPreviewApiMode()) return;
  try {
    await Purchases.invalidateCustomerInfoCache();
  } catch (error) {
    console.warn('Could not clear the cached RevenueCat customer:', error);
  }
}

/**
 * The signed-in account's RevenueCat customer, or null if it could not be linked
 * or read. `fresh` skips the SDK's cache (it can be a few minutes old), e.g. when
 * the user returns from managing the subscription in Google Play.
 */
export function customerInfoForUser(uid: string, options: { fresh?: boolean } = {}): Promise<CustomerInfo | null> {
  return serial(async () => {
    if (!(await linkNow(uid))) return null;
    try {
      if (options.fresh) await invalidateCache();
      return await Purchases.getCustomerInfo();
    } catch (error) {
      console.warn('Could not check the RevenueCat subscription:', error);
      return null;
    }
  });
}

export type PurchaseOutcome =
  | { status: 'success'; customerInfo: CustomerInfo }
  | { status: 'not_entitled'; customerInfo: CustomerInfo }
  | { status: 'pending' }
  | { status: 'cancelled' }
  | { status: 'not_linked' }
  // Already subscribed: these never open the store.
  | { status: 'already_subscribed'; customerInfo: CustomerInfo }
  | { status: 'switch_required'; customerInfo: CustomerInfo }
  | { status: 'manage_elsewhere'; customerInfo: CustomerInfo }
  | { status: 'failed'; message: string };

/**
 * Whether an active subscription can be replaced from this app. Google Play
 * replaces a subscription (another base plan of fineurspine_premium, or another
 * subscription) through its replacement flow. The RevenueCat Test Store in Expo
 * Go ignores replacement information, and App Store or web subscriptions can't
 * be replaced through Google Play, so those are managed in their own store.
 */
export function canSwitchInPlace(entitlement: PurchasesEntitlementInfo) {
  return Platform.OS === 'android' && !usingTestStore() && entitlement.store === 'PLAY_STORE';
}

export type RestoreOutcome =
  | { status: 'restored'; customerInfo: CustomerInfo }
  | { status: 'nothing_to_restore'; customerInfo: CustomerInfo }
  | { status: 'not_linked' }
  | { status: 'failed'; message: string };

function purchaseError(error: any): PurchaseOutcome {
  const codes = Purchases.PURCHASES_ERROR_CODE;
  if (error?.userCancelled || error?.code === codes.PURCHASE_CANCELLED_ERROR) return { status: 'cancelled' };
  if (error?.code === codes.PAYMENT_PENDING_ERROR) return { status: 'pending' };
  return { status: 'failed', message: error?.message ?? 'Please try again.' };
}

/**
 * Buys a package for the signed-in Firebase UID. Never runs while RevenueCat is
 * on another ID, and never starts a second, independent subscription: an
 * existing fineurspine_fitness subscription is either the same plan
 * (already_subscribed), replaced in place on Google Play once the user has
 * confirmed (switch_required → confirmedSwitch), or managed in its own store.
 */
export function purchaseForUser(
  uid: string,
  pkg: PurchasesPackage,
  options: { confirmedSwitch?: boolean } = {},
): Promise<PurchaseOutcome> {
  return serial(async (): Promise<PurchaseOutcome> => {
    if (!(await linkNow(uid))) return { status: 'not_linked' };
    let before: CustomerInfo;
    try {
      // A cached state could miss a subscription bought or ended elsewhere.
      await invalidateCache();
      before = await Purchases.getCustomerInfo();
    } catch (error: any) {
      // Without the current state a purchase could duplicate a subscription.
      return { status: 'failed', message: 'Could not check your current subscription. Please try again.' };
    }
    const current = activeEntitlement(before);
    let productChangeInfo: StoreProductChangeInfo | null = null;
    if (current) {
      if (entitlementMatchesProduct(current, pkg.product.identifier)) return { status: 'already_subscribed', customerInfo: before };
      if (!canSwitchInPlace(current)) return { status: 'manage_elsewhere', customerInfo: before };
      if (!options.confirmedSwitch) return { status: 'switch_required', customerInfo: before };
      productChangeInfo = {
        oldProductIdentifier: subscriptionProductId(current.productIdentifier),
        // Immediate change; the unused value of the old plan is credited as time
        // on the new one. Works for both longer and shorter billing periods.
        replacementMode: Purchases.STORE_REPLACEMENT_MODE.WITH_TIME_PRORATION,
      };
    }
    try {
      const { customerInfo } = await Purchases.purchasePackage(pkg, null, productChangeInfo);
      return hasEntitlement(customerInfo)
        ? { status: 'success', customerInfo }
        : { status: 'not_entitled', customerInfo };
    } catch (error) {
      return purchaseError(error);
    }
  });
}

/** Restores the store account's purchases onto the signed-in Firebase UID. */
export function restoreForUser(uid: string): Promise<RestoreOutcome> {
  return serial(async (): Promise<RestoreOutcome> => {
    if (!(await linkNow(uid))) return { status: 'not_linked' };
    try {
      const customerInfo = await Purchases.restorePurchases();
      return hasEntitlement(customerInfo)
        ? { status: 'restored', customerInfo }
        : { status: 'nothing_to_restore', customerInfo };
    } catch (error: any) {
      return { status: 'failed', message: error?.message ?? 'Could not restore purchases. Please try again.' };
    }
  });
}

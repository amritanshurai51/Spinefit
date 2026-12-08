import { Platform } from 'react-native';
import Purchases, { CustomerInfo, PurchasesEntitlementInfo, PurchasesPackage } from 'react-native-purchases';
import { REVENUECAT_ENTITLEMENT_ID, REVENUECAT_GOOGLE_PLAY_KEY, REVENUECAT_TEST_STORE_KEY } from '../config';

let configured = false;

// RevenueCat identity changes, purchases and restores run one at a time, so a
// sign-out or another account's sign-in can never interleave with a purchase.
let queue: Promise<unknown> = Promise.resolve();
function serial<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task);
  queue = run.catch(() => undefined);
  return run;
}

/** Development builds and Expo Go use the RevenueCat Test Store; release builds use Google Play. */
export function usingTestStore() {
  return __DEV__;
}

export function configureRevenueCat() {
  const apiKey = usingTestStore()
    ? REVENUECAT_TEST_STORE_KEY
    : Platform.OS === 'android'
      ? REVENUECAT_GOOGLE_PLAY_KEY
      : null;

  if (!apiKey) return false;
  if (!configured) {
    Purchases.configure({ apiKey });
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

/** The signed-in account's RevenueCat customer, or null if it could not be linked or read. */
export function customerInfoForUser(uid: string): Promise<CustomerInfo | null> {
  return serial(async () => {
    if (!(await linkNow(uid))) return null;
    try {
      return await Purchases.getCustomerInfo();
    } catch (error) {
      console.warn('Could not check the RevenueCat subscription:', error);
      return null;
    }
  });
}

export async function hasActiveRevenueCatEntitlement(uid: string) {
  const customerInfo = await customerInfoForUser(uid);
  return customerInfo ? hasEntitlement(customerInfo) : false;
}

export type PurchaseOutcome =
  | { status: 'success'; customerInfo: CustomerInfo }
  | { status: 'not_entitled'; customerInfo: CustomerInfo }
  | { status: 'pending' }
  | { status: 'cancelled' }
  | { status: 'not_linked' }
  | { status: 'failed'; message: string };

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

/** Buys a package for the signed-in Firebase UID. Never runs while RevenueCat is on another ID. */
export function purchaseForUser(uid: string, pkg: PurchasesPackage): Promise<PurchaseOutcome> {
  return serial(async (): Promise<PurchaseOutcome> => {
    if (!(await linkNow(uid))) return { status: 'not_linked' };
    try {
      const { customerInfo } = await Purchases.purchasePackage(pkg);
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

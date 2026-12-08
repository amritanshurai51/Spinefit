import { Platform } from 'react-native';
import Purchases from 'react-native-purchases';
import { REVENUECAT_GOOGLE_PLAY_KEY, REVENUECAT_TEST_STORE_KEY } from '../config';

let configured = false;
let linkedAppUserId: string | null = null;
let pendingLogin: { userId: string; promise: Promise<void> } | null = null;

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

export async function identifyRevenueCatUser(appUserId: string) {
  if (!configureRevenueCat()) return;
  if (linkedAppUserId === appUserId) return;
  if (pendingLogin?.userId === appUserId) return pendingLogin.promise;
  const promise = (async () => {
    try {
      if (!(await Purchases.isConfigured())) return;
      const currentId = await Purchases.getAppUserID();
      if (currentId !== appUserId) await Purchases.logIn(appUserId);
      linkedAppUserId = appUserId;
    } catch (error) {
      // Billing identity should not block account creation or sign-in.
      console.warn('Could not associate the RevenueCat customer:', error);
    }
  })();
  pendingLogin = { userId: appUserId, promise };
  await promise;
  if (pendingLogin?.promise === promise) pendingLogin = null;
}

export async function hasActiveRevenueCatEntitlement() {
  if (!configureRevenueCat()) return false;
  try {
    if (!(await Purchases.isConfigured())) return false;
    const customerInfo = await Purchases.getCustomerInfo();
    return Object.keys(customerInfo.entitlements.active).length > 0;
  } catch (error) {
    console.warn('Could not check the RevenueCat subscription:', error);
    return false;
  }
}

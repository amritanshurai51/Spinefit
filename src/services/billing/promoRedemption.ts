import AsyncStorage from '@react-native-async-storage/async-storage';
import type { CustomerInfo } from 'react-native-purchases';
import { PromoCodesApi, PromoError, SubscriptionsApi, type PromoPlatform } from '../../api/billing';
import { premiumEntitlement, type PurchaseSuccess } from './revenueCat';

/**
 * A promo checkout that has started but whose redemption the backend has not
 * yet confirmed. It is stored *before* the store sheet opens so a pending
 * payment, an app restart or a backend outage cannot lose the link between
 * the purchase and the patient code.
 *
 * The record is only a reminder for the client to ask the backend to verify.
 * Deleting it never consumes or releases a code; the backend owns that state.
 */
export type PendingPromoRedemption = {
  uid: string;
  attemptId: string;
  platform: PromoPlatform;
  productId: string;
  subscriptionOptionId: string | null;
  createdAt: number;
};

const KEY_PREFIX = 'billing.pendingPromoRedemption.v1:';
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
// Outcomes after which retrying cannot succeed.
const TERMINAL = new Set(['transaction_mismatch', 'attempt_not_found', 'redeemed', 'invalid_format']);

const keyFor = (uid: string) => KEY_PREFIX + uid;

export async function savePendingRedemption(record: PendingPromoRedemption) {
  await AsyncStorage.setItem(keyFor(record.uid), JSON.stringify(record));
}

export async function loadPendingRedemption(uid: string): Promise<PendingPromoRedemption | null> {
  try {
    const raw = await AsyncStorage.getItem(keyFor(uid));
    const record = raw ? (JSON.parse(raw) as PendingPromoRedemption) : null;
    if (record && (record.uid !== uid || Date.now() - record.createdAt > MAX_AGE_MS)) {
      await clearPendingRedemption(uid);
      return null;
    }
    return record;
  } catch {
    return null;
  }
}

export async function clearPendingRedemption(uid: string) {
  await AsyncStorage.removeItem(keyFor(uid)).catch(() => {});
}

export type RedemptionOutcome = 'redeemed' | 'pending' | 'rejected' | 'none';

const inFlight = new Map<string, Promise<RedemptionOutcome>>();

/**
 * Asks the backend to verify the discounted store transaction and finalise
 * the code. Requires an active premium entitlement; safe to call repeatedly
 * (the backend endpoint is idempotent per attempt).
 */
export function finalizePendingRedemption(
  uid: string,
  customerInfo: CustomerInfo,
  purchase?: PurchaseSuccess | null,
): Promise<RedemptionOutcome> {
  const running = inFlight.get(uid);
  if (running) {
    // A background attempt (from a customer-info update) may lack the store
    // transaction details this caller has; retry with them if it was inconclusive.
    return purchase
      ? running.then(outcome => (outcome === 'pending' ? finalizePendingRedemption(uid, customerInfo, purchase) : outcome))
      : running;
  }
  const task = (async (): Promise<RedemptionOutcome> => {
    const record = await loadPendingRedemption(uid);
    if (!record) return 'none';
    const entitlement = premiumEntitlement(customerInfo);
    if (!entitlement) return 'pending';

    const productId = purchase?.productId ?? entitlement.productIdentifier;
    const subscription = customerInfo.subscriptionsByProductIdentifier[productId]
      ?? customerInfo.subscriptionsByProductIdentifier[entitlement.productIdentifier];
    try {
      const result = await PromoCodesApi.redeem({
        attempt_id: record.attemptId,
        platform: record.platform,
        product_id: productId,
        subscription_option_id: record.subscriptionOptionId,
        store_transaction_id: purchase?.transaction?.transactionIdentifier ?? subscription?.storeTransactionId ?? null,
        purchase_token: purchase?.transaction?.purchaseToken ?? null,
      });
      if (result.status !== 'redeemed') return 'pending';
      await clearPendingRedemption(uid);
      return 'redeemed';
    } catch (error) {
      if (error instanceof PromoError && TERMINAL.has(error.kind)) {
        if (__DEV__) console.warn('[billing] Promo redemption rejected by the backend:', error.kind);
        await clearPendingRedemption(uid);
        return 'rejected';
      }
      return 'pending';
    }
  })().finally(() => inFlight.delete(uid));
  inFlight.set(uid, task);
  return task;
}

/**
 * Tells the backend to refresh this account's subscription from RevenueCat.
 * Never blocks access: the store already charged the user, and the backend
 * also reconciles from RevenueCat webhooks.
 */
export async function syncSubscriptionWithBackend(reason: 'purchase' | 'restore' | 'redemption') {
  try {
    await SubscriptionsApi.sync(reason);
    return true;
  } catch (error) {
    if (__DEV__) console.warn('[billing] Backend subscription sync failed:', error instanceof PromoError ? error.kind : error);
    return false;
  }
}

import { api, ApiError } from './client';
import type { Access } from './endpoints';

// POST /subscriptions/sync, as described in the backend's
// docs/FRONTEND_AUTH_BILLING.md (section 4). The backend that is deployed today
// does not have this route yet and answers 404; the app then simply relies on
// RevenueCat, which is already the source of truth for the purchase.

export type SyncReason = 'purchase' | 'restore' | 'app_open';

export type SubscriptionSyncResult = {
  entitlement_id: string;
  active: boolean;
  expires_at: string | null;
  store: string | null;
  environment: 'sandbox' | 'production' | null;
  will_renew: boolean | null;
  management_url: string | null;
  access: Access;
};

export const SubscriptionsApi = {
  sync: (reason: SyncReason) => api<SubscriptionSyncResult>('POST', '/subscriptions/sync', { reason }),
};

export type SyncOutcome =
  | { status: 'synced'; result: SubscriptionSyncResult }
  // The deployed backend has no /subscriptions/sync route yet.
  | { status: 'unsupported' }
  // 503 billing_not_configured: the server has no RevenueCat key.
  | { status: 'not_configured' }
  // 502 billing_unavailable, 429 rate_limited or no connection: try again later.
  | { status: 'retry_later'; code: string }
  | { status: 'failed'; code: string };

/** Never throws: the purchase has already succeeded in RevenueCat, so a failed sync must not look like a failed payment. */
export async function syncSubscription(reason: SyncReason): Promise<SyncOutcome> {
  try {
    return { status: 'synced', result: await SubscriptionsApi.sync(reason) };
  } catch (error) {
    if (!(error instanceof ApiError)) return { status: 'failed', code: 'unknown' };
    // A missing route is a plain 404; profile_missing is the new backend's 404 for an account without a profile.
    if (error.status === 404 && error.code !== 'profile_missing') return { status: 'unsupported' };
    if (error.status === 503 && error.code === 'billing_not_configured') return { status: 'not_configured' };
    if (error.status === 502 || error.status === 429 || error.status === 0) return { status: 'retry_later', code: error.code };
    return { status: 'failed', code: error.code };
  }
}

/**
 * Tells the backend about a purchase or restore without delaying the user. One
 * retry after `retryDelayMs` when the backend asks for it, only if the same
 * account is still signed in. `onSynced` runs after a successful sync.
 */
export function syncSubscriptionInBackground(
  reason: SyncReason,
  stillSameAccount: () => boolean,
  onSynced?: (result: SubscriptionSyncResult) => void,
  retryDelayMs = 30_000,
): Promise<SyncOutcome> {
  return (async () => {
    let outcome = await syncSubscription(reason);
    if (outcome.status === 'retry_later') {
      await new Promise(resolve => setTimeout(resolve, retryDelayMs));
      if (!stillSameAccount()) return outcome;
      outcome = await syncSubscription(reason);
    }
    if (outcome.status === 'synced' && stillSameAccount()) onSynced?.(outcome.result);
    return outcome;
  })();
}

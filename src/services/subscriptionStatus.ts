import type { CustomerInfo, PurchasesEntitlementInfo, PurchasesSubscriptionInfo } from 'react-native-purchases';
import { REVENUECAT_ENTITLEMENT_ID } from '../config';
import { formatBillingDate, storeName } from './subscriptionPlans';

/**
 * The account's fineurspine_fitness subscription, derived only from RevenueCat's
 * CustomerInfo:
 * - active:        entitled and auto-renewing (or granted access with no renewal)
 * - cancelled:     entitled, auto-renewal turned off; access continues until the period ends
 * - billing_issue: the store could not take a renewal payment. Entitled during a
 *                  grace period; not entitled while the store holds the account
 * - expired:       had the entitlement before, no longer entitled
 * - refunded:      no longer entitled, and RevenueCat reports a refund for the subscription
 * - none:          never had the entitlement
 */
export type SubscriptionState = 'none' | 'active' | 'cancelled' | 'billing_issue' | 'expired' | 'refunded';

export type SubscriptionStatus = {
  state: SubscriptionState;
  /** fineurspine_fitness is active right now (includes cancelled-but-paid and grace periods). */
  entitled: boolean;
  /** The active entitlement, or the latest inactive one from entitlements.all. */
  entitlement: PurchasesEntitlementInfo | null;
  /** The matching record in subscriptionsByProductIdentifier, when RevenueCat sends one. */
  subscription: PurchasesSubscriptionInfo | null;
  willRenew: boolean;
  /** First purchase of this entitlement. */
  startedAt: string | null;
  /** Next renewal (state active, auto-renewing). */
  renewsAt: string | null;
  /** Access lasts until this date (active, cancelled, grace period). */
  accessUntil: string | null;
  /** When access ended (expired, refunded). */
  endedAt: string | null;
  refundedAt: string | null;
  /** Milliseconds of access left while entitled. */
  msRemaining: number | null;
  store: string | null;
  isSandbox: boolean;
  managementURL: string | null;
};

const NO_SUBSCRIPTION: SubscriptionStatus = {
  state: 'none',
  entitled: false,
  entitlement: null,
  subscription: null,
  willRenew: false,
  startedAt: null,
  renewsAt: null,
  accessUntil: null,
  endedAt: null,
  refundedAt: null,
  msRemaining: null,
  store: null,
  isSandbox: false,
  managementURL: null,
};

const splitProduct = (identifier: string) => {
  const [base, plan] = identifier.split(':');
  return { base, plan: plan ?? null };
};

/** The subscription record behind an entitlement: same product (and base plan on Google Play), latest purchase. */
export function subscriptionForEntitlement(
  customerInfo: CustomerInfo,
  entitlement: PurchasesEntitlementInfo,
): PurchasesSubscriptionInfo | null {
  const wanted = splitProduct(entitlement.productIdentifier);
  const wantedPlan = entitlement.productPlanIdentifier ?? wanted.plan;
  const candidates = Object.values(customerInfo.subscriptionsByProductIdentifier ?? {}).filter(item => {
    const found = splitProduct(item.productIdentifier);
    const foundPlan = item.productPlanIdentifier ?? found.plan;
    return found.base === wanted.base && (!wantedPlan || !foundPlan || foundPlan === wantedPlan);
  });
  candidates.sort((a, b) => Date.parse(b.purchaseDate) - Date.parse(a.purchaseDate));
  return candidates[0] ?? null;
}

const remaining = (until: string | null, now: number) =>
  until ? Math.max(0, Date.parse(until) - now) : null;

export function subscriptionStatus(customerInfo: CustomerInfo | null, now = Date.now()): SubscriptionStatus {
  if (!customerInfo) return NO_SUBSCRIPTION;
  const active = customerInfo.entitlements.active[REVENUECAT_ENTITLEMENT_ID] ?? null;
  const entitlement = active ?? customerInfo.entitlements.all?.[REVENUECAT_ENTITLEMENT_ID] ?? null;
  if (!entitlement) return { ...NO_SUBSCRIPTION, managementURL: customerInfo.managementURL ?? null };

  const subscription = subscriptionForEntitlement(customerInfo, entitlement);
  const expiration = entitlement.expirationDate;
  const billingIssue = entitlement.billingIssueDetectedAt ?? subscription?.billingIssuesDetectedAt ?? null;
  const base: SubscriptionStatus = {
    ...NO_SUBSCRIPTION,
    entitled: active !== null,
    entitlement,
    subscription,
    willRenew: entitlement.willRenew,
    startedAt: entitlement.originalPurchaseDate ?? null,
    store: entitlement.store,
    isSandbox: entitlement.isSandbox,
    managementURL: subscription?.managementURL ?? customerInfo.managementURL ?? null,
  };

  if (active) {
    if (billingIssue) {
      // Grace period: still entitled while the store retries the payment.
      const until = subscription?.gracePeriodExpiresDate ?? expiration;
      return { ...base, state: 'billing_issue', accessUntil: until, msRemaining: remaining(until, now) };
    }
    if (entitlement.willRenew) {
      return { ...base, state: 'active', renewsAt: expiration, accessUntil: expiration, msRemaining: remaining(expiration, now) };
    }
    if (entitlement.store === 'PROMOTIONAL') {
      // Access granted in RevenueCat: nothing to renew, so it was never "cancelled".
      return { ...base, state: 'active', accessUntil: expiration, msRemaining: remaining(expiration, now) };
    }
    return { ...base, state: 'cancelled', accessUntil: expiration, msRemaining: remaining(expiration, now) };
  }

  if (subscription?.refundedAt) {
    return { ...base, state: 'refunded', refundedAt: subscription.refundedAt, endedAt: expiration ?? subscription.refundedAt };
  }
  if (billingIssue && entitlement.willRenew && !entitlement.unsubscribeDetectedAt) {
    // Account hold: no access, but the store is still trying to collect the payment.
    return { ...base, state: 'billing_issue' };
  }
  return { ...base, state: 'expired', endedAt: expiration };
}

// ---- Wording shared by Profile and the plans screen --------------------------
// Prices are deliberately absent: RevenueCat does not report what a subscriber
// pays at renewal, and the offering's price is only today's price for new purchases.

const DAY_MS = 86_400_000;
const date = (iso: string | null) => formatBillingDate(iso);

/** "14 days of access left", "Less than a day of access left", or null. */
export function remainingAccessLabel(msRemaining: number | null): string | null {
  if (msRemaining === null || msRemaining <= 0) return null;
  if (msRemaining < DAY_MS) return 'Less than a day of access left';
  const days = Math.floor(msRemaining / DAY_MS);
  return `${days} ${days === 1 ? 'day' : 'days'} of access left`;
}

/** The status line, e.g. "Auto-renewal cancelled — Access until 12 Jan 2027". */
export function subscriptionStatusLine(status: SubscriptionStatus): string {
  const until = date(status.accessUntil);
  switch (status.state) {
    case 'none':
      return 'No subscription';
    case 'active':
      if (status.renewsAt) return date(status.renewsAt) ? `Active · Renews on ${date(status.renewsAt)}` : 'Active';
      return until ? `Active · Access until ${until}` : 'Active';
    case 'cancelled':
      return `Auto-renewal cancelled — Access until ${until ?? 'the end of the billing period'}`;
    case 'billing_issue':
      return status.entitled ? `Payment problem — Access until ${until ?? 'the grace period ends'}` : 'Payment problem — Access paused';
    case 'expired':
      return date(status.endedAt) ? `Expired on ${date(status.endedAt)}` : 'Expired';
    case 'refunded':
      return date(status.refundedAt) ? `Refunded on ${date(status.refundedAt)}` : 'Refunded';
  }
}

/** The payment warning for a billing problem, or null. */
export function paymentWarning(status: SubscriptionStatus): string | null {
  if (status.state !== 'billing_issue') return null;
  const where = storeName(status.store);
  return status.entitled
    ? `${where} could not take your renewal payment. Update your payment method to keep your subscription.`
    : `Your last payment failed, so access is paused. Update your payment method in ${where} to restore it.`;
}

/** Detail lines under the status: billing frequency, start, time left, auto-renewal, test purchases. */
export function subscriptionDetails(status: SubscriptionStatus, billingPeriod: string | null): string[] {
  if (status.state === 'none') return [];
  const lines: string[] = [];
  if (billingPeriod) lines.push(`Billed ${billingPeriod}`);
  if (date(status.startedAt)) lines.push(`Started ${date(status.startedAt)}`);
  if (status.entitled) {
    const left = remainingAccessLabel(status.msRemaining);
    if (left) lines.push(left);
  }
  if (status.entitled || status.state === 'billing_issue') {
    if (status.store !== 'PROMOTIONAL') lines.push(`Automatic renewal: ${status.willRenew ? 'On' : 'Off'}`);
  }
  if (status.state === 'expired' || status.state === 'refunded') lines.push('Choose a plan below to subscribe again.');
  if (status.store === 'TEST_STORE') lines.push('RevenueCat Test Store purchase. No real payment was taken.');
  else if (status.isSandbox) lines.push('Test purchase');
  return lines;
}

/** The Profile → Subscription row, worded like the plans screen. */
export function profileSubscriptionSubtitle(status: SubscriptionStatus): string {
  switch (status.state) {
    case 'none': return 'View the plans and subscribe';
    case 'billing_issue': return `${subscriptionStatusLine(status)} · Tap to manage`;
    case 'expired':
    case 'refunded': return `${subscriptionStatusLine(status)} · Subscribe again`;
    default: return subscriptionStatusLine(status);
  }
}


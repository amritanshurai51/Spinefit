import type { PurchasesPackage } from 'react-native-purchases';

export type PlanId = 'monthly' | 'quarterly' | 'halfYearly' | 'annual';

// The four plans and the RevenueCat package type each one uses. Prices, currency
// and billing periods always come from the store product RevenueCat returns.
export const PLANS: { id: PlanId; name: string; packageType: string }[] = [
  { id: 'monthly', name: 'Monthly', packageType: 'MONTHLY' },
  { id: 'quarterly', name: 'Quarterly', packageType: 'THREE_MONTH' },
  { id: 'halfYearly', name: 'Half-yearly', packageType: 'SIX_MONTH' },
  { id: 'annual', name: 'Annual', packageType: 'ANNUAL' },
];

const UNITS: Record<string, [string, string]> = {
  D: ['day', 'days'],
  W: ['week', 'weeks'],
  M: ['month', 'months'],
  Y: ['year', 'years'],
};

/** ISO 8601 store period to text: P1M → "per month", P3M → "every 3 months", P1Y → "per year". */
export function billingPeriodLabel(isoPeriod: string | null | undefined): string | null {
  const match = /^P(\d+)([DWMY])$/.exec(isoPeriod ?? '');
  if (!match) return null;
  const count = Number(match[1]);
  if (match[2] === 'M' && count === 12) return 'per year';
  if (match[2] === 'D' && count === 7) return 'per week';
  const [one, many] = UNITS[match[2]];
  return count === 1 ? `per ${one}` : `every ${count} ${many}`;
}

/** Google Play store products are "subscriptionId:basePlanId"; the subscription ID is the part before ":". */
export function subscriptionProductId(productIdentifier: string) {
  return productIdentifier.split(':')[0];
}

type EntitlementProduct = { productIdentifier: string; productPlanIdentifier: string | null };

/**
 * Whether an active entitlement came from this store product. Google Play reports the
 * subscription ID and base plan separately; the Test Store reports one product ID.
 */
export function entitlementMatchesProduct(entitlement: EntitlementProduct, productIdentifier: string) {
  if (entitlement.productPlanIdentifier && !entitlement.productIdentifier.includes(':')) {
    return `${entitlement.productIdentifier}:${entitlement.productPlanIdentifier}` === productIdentifier;
  }
  return entitlement.productIdentifier === productIdentifier;
}

/** The plan the active entitlement belongs to, if it is one of the offering's packages. */
export function currentPlanId(
  packages: Partial<Record<PlanId, PurchasesPackage>>,
  entitlement: EntitlementProduct | null,
): PlanId | null {
  if (!entitlement) return null;
  const match = PLANS.find(plan => {
    const pkg = packages[plan.id];
    return pkg ? entitlementMatchesProduct(entitlement, pkg.product.identifier) : false;
  });
  return match?.id ?? null;
}

export type CheckoutAction = 'sign_in' | 'unavailable' | 'buy' | 'manage' | 'switch' | 'manage_elsewhere';

/**
 * What the checkout button does. A subscribed user never starts a second,
 * independent subscription: their own plan opens subscription management, and
 * another plan is either a Google Play in-place switch or, when the
 * subscription can't be replaced from this app, management in its store.
 */
export function checkoutAction(state: {
  signedIn: boolean;
  hasPackage: boolean;
  subscribed: boolean;
  isCurrentPlan: boolean;
  canSwitchInPlace: boolean;
  /** A renewal payment failed (grace period or account hold): fix it in the store first. */
  paymentProblem?: boolean;
}): CheckoutAction {
  if (!state.signedIn) return 'sign_in';
  if (state.paymentProblem) return 'manage';
  if (state.subscribed && state.isCurrentPlan) return 'manage';
  if (!state.hasPackage) return 'unavailable';
  if (!state.subscribed) return 'buy';
  return state.canSwitchInPlace ? 'switch' : 'manage_elsewhere';
}

/** "12 Jan 2027" from an ISO date, or null. */
export function formatBillingDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

/** Where a subscription is managed, for messages. */
export function storeName(store: string | null | undefined): string {
  switch (store) {
    case 'PLAY_STORE': return 'Google Play';
    case 'APP_STORE':
    case 'MAC_APP_STORE': return 'the App Store';
    case 'TEST_STORE': return 'the RevenueCat Test Store';
    default: return 'the store where you bought it';
  }
}

/** Matches the offering's packages to the four plans by RevenueCat package type. */
export function packagesByPlan(available: PurchasesPackage[]): Partial<Record<PlanId, PurchasesPackage>> {
  const result: Partial<Record<PlanId, PurchasesPackage>> = {};
  for (const plan of PLANS) {
    const item = available.find(pkg => String(pkg.packageType) === plan.packageType);
    if (item) result[plan.id] = item;
  }
  return result;
}

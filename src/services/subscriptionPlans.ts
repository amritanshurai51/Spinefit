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

/** Matches the offering's packages to the four plans by RevenueCat package type. */
export function packagesByPlan(available: PurchasesPackage[]): Partial<Record<PlanId, PurchasesPackage>> {
  const result: Partial<Record<PlanId, PurchasesPackage>> = {};
  for (const plan of PLANS) {
    const item = available.find(pkg => String(pkg.packageType) === plan.packageType);
    if (item) result[plan.id] = item;
  }
  return result;
}

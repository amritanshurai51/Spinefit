import { Linking } from 'react-native';
import Purchases, {
  LOG_LEVEL,
  PURCHASES_ERROR_CODE,
  RECURRENCE_MODE,
  type CustomerInfo,
  type PricingPhase,
  type PurchasesEntitlementInfo,
  type PurchasesPackage,
  type PurchasesStoreTransaction,
  type SubscriptionOption,
} from 'react-native-purchases';
import { BILLING_IDS, DEV_EXPECTED_PRICING, billingConfig, type BillingStore } from './config';
import type { PromoCheckout, ValidatedPromo } from '../../api/billing';

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

export type BillingErrorKind =
  | 'unavailable'
  | 'configuration'
  | 'cancelled'
  | 'pending'
  | 'in_progress'
  | 'already_purchased'
  | 'already_active'
  | 'other_account'
  | 'network'
  | 'not_allowed'
  | 'offer_unavailable'
  | 'not_entitled'
  | 'store'
  | 'failed';

export class BillingError extends Error {
  constructor(public kind: BillingErrorKind, message: string, public detail?: string) {
    super(message);
  }
}

const BILLING_MESSAGES: Record<BillingErrorKind, string> = {
  unavailable: 'Subscriptions aren’t available in this build.',
  configuration: 'The subscription isn’t set up correctly in the store. Please try again later.',
  cancelled: 'Payment cancelled. You haven’t been charged.',
  pending: 'Your payment is pending. Premium unlocks as soon as the store confirms it.',
  in_progress: 'A payment is already in progress.',
  already_purchased: 'This store account already has this subscription. Try Restore purchase.',
  already_active: 'You already have an active FineUrSpine subscription.',
  other_account: 'This subscription belongs to a different FineUrSpine account. Sign in with that account, or contact support.',
  network: 'No internet connection. Please try again.',
  not_allowed: 'Purchases aren’t allowed on this device. Check your store account or parental controls.',
  offer_unavailable: 'This discount isn’t available from the store right now.',
  not_entitled: 'Your payment went through, but Premium isn’t active yet. Tap Restore purchase in a moment.',
  store: 'The store had a problem processing your payment. Please try again.',
  failed: 'Payment failed. You haven’t been charged.',
};

export const billingErrorMessage = (kind: BillingErrorKind) => BILLING_MESSAGES[kind];

const fail = (kind: BillingErrorKind, detail?: string) => new BillingError(kind, BILLING_MESSAGES[kind], detail);

export function toBillingError(error: any): BillingError {
  if (error instanceof BillingError) return error;
  const E = PURCHASES_ERROR_CODE;
  const byCode: Partial<Record<string, BillingErrorKind>> = {
    [E.PURCHASE_CANCELLED_ERROR]: 'cancelled',
    [E.PAYMENT_PENDING_ERROR]: 'pending',
    [E.OPERATION_ALREADY_IN_PROGRESS_ERROR]: 'in_progress',
    [E.PRODUCT_ALREADY_PURCHASED_ERROR]: 'already_purchased',
    [E.RECEIPT_ALREADY_IN_USE_ERROR]: 'other_account',
    [E.RECEIPT_IN_USE_BY_OTHER_SUBSCRIBER_ERROR]: 'other_account',
    [E.PURCHASE_BELONGS_TO_OTHER_USER]: 'other_account',
    [E.NETWORK_ERROR]: 'network',
    [E.OFFLINE_CONNECTION_ERROR]: 'network',
    [E.PURCHASE_NOT_ALLOWED_ERROR]: 'not_allowed',
    [E.INSUFFICIENT_PERMISSIONS_ERROR]: 'not_allowed',
    [E.PRODUCT_NOT_AVAILABLE_FOR_PURCHASE_ERROR]: 'configuration',
    [E.CONFIGURATION_ERROR]: 'configuration',
    [E.INVALID_CREDENTIALS_ERROR]: 'configuration',
    [E.INELIGIBLE_ERROR]: 'offer_unavailable',
    [E.INVALID_PROMOTIONAL_OFFER_ERROR]: 'offer_unavailable',
    [E.STORE_PROBLEM_ERROR]: 'store',
    [E.PRODUCT_REQUEST_TIMED_OUT_ERROR]: 'store',
  };
  const kind = error?.userCancelled ? 'cancelled' : byCode[String(error?.code)] ?? 'failed';
  return fail(kind, error?.underlyingErrorMessage || error?.message);
}

// ---------------------------------------------------------------------------
// Configuration and identity (Firebase UID == RevenueCat App User ID)
// ---------------------------------------------------------------------------

let configured = false;
let identityChain: Promise<void> = Promise.resolve();
const customerInfoListeners = new Set<(info: CustomerInfo) => void>();
const forwardCustomerInfo = (info: CustomerInfo) => customerInfoListeners.forEach(listener => listener(info));

export const billingAvailable = billingConfig.available;
export const billingStore: BillingStore | null = billingConfig.available ? billingConfig.store : null;
export const billingUnavailableReason = billingConfig.available ? null : billingConfig.reason;

/**
 * Keeps RevenueCat's App User ID equal to the signed-in Firebase UID. The SDK
 * is configured lazily at first sign-in, so no anonymous RevenueCat user is
 * created. Calls are serialised so quick account switches cannot interleave.
 */
export function syncBillingIdentity(uid: string | null): Promise<void> {
  if (!billingConfig.available) return Promise.resolve();
  const { apiKey } = billingConfig;
  identityChain = identityChain.then(async () => {
    if (uid) {
      if (!configured) {
        if (__DEV__) await Purchases.setLogLevel(LOG_LEVEL.DEBUG);
        Purchases.configure({ apiKey, appUserID: uid });
        Purchases.addCustomerInfoUpdateListener(forwardCustomerInfo);
        configured = true;
        return;
      }
      if ((await Purchases.getAppUserID()) !== uid) await Purchases.logIn(uid);
    } else if (configured && !(await Purchases.isAnonymous())) {
      await Purchases.logOut();
    }
  }).catch(error => {
    if (__DEV__) console.warn('[billing] Could not sync the RevenueCat identity:', error);
  });
  return identityChain;
}

async function ensureIdentity(uid: string) {
  if (!billingConfig.available) throw fail('unavailable', billingConfig.reason);
  await syncBillingIdentity(uid);
  if (!configured) throw fail('unavailable');
  // Purchases must be attributed to the Firebase UID, never an anonymous ID.
  if ((await Purchases.getAppUserID()) !== uid) throw fail('failed', 'RevenueCat identity does not match the signed-in user.');
}

export function onCustomerInfoUpdate(listener: (info: CustomerInfo) => void) {
  customerInfoListeners.add(listener);
  return () => { customerInfoListeners.delete(listener); };
}

export async function getCustomerInfo(uid: string, { forceRefresh = false } = {}): Promise<CustomerInfo> {
  await ensureIdentity(uid);
  try {
    if (forceRefresh) await Purchases.invalidateCustomerInfoCache();
    return await Purchases.getCustomerInfo();
  } catch (error) {
    throw toBillingError(error);
  }
}

export function premiumEntitlement(info: CustomerInfo | null): PurchasesEntitlementInfo | null {
  const entitlement = info?.entitlements.active[BILLING_IDS.entitlementId];
  return entitlement?.isActive ? entitlement : null;
}

// ---------------------------------------------------------------------------
// Price formatting helpers
// ---------------------------------------------------------------------------

type PeriodUnit = 'DAY' | 'WEEK' | 'MONTH' | 'YEAR';
type SimplePeriod = { unit: PeriodUnit; value: number };

export function parseIsoPeriod(iso: string | null | undefined): SimplePeriod | null {
  const match = /^P(\d+)([DWMY])$/.exec(iso ?? '');
  if (!match) return null;
  const unit = ({ D: 'DAY', W: 'WEEK', M: 'MONTH', Y: 'YEAR' } as const)[match[2] as 'D' | 'W' | 'M' | 'Y'];
  return { unit, value: Number(match[1]) };
}

const unitName = (unit: PeriodUnit, count: number) => `${unit.toLowerCase()}${count === 1 ? '' : 's'}`;

/** "month", "3 months". */
export function periodLabel(period: SimplePeriod | null) {
  if (!period) return 'period';
  return period.value === 1 ? unitName(period.unit, 1) : `${period.value} ${unitName(period.unit, period.value)}`;
}

/** "for your first month", "for your first 3 months". */
function durationLabel(period: SimplePeriod | null, cycles: number | null) {
  if (!period || !cycles) return null;
  const total = period.value * cycles;
  return total === 1 ? `for your first ${unitName(period.unit, 1)}` : `for your first ${total} ${unitName(period.unit, total)}`;
}

function formatMoney(amount: number, currencyCode: string) {
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency: currencyCode }).format(amount);
  } catch {
    return `${currencyCode} ${amount.toFixed(2)}`;
  }
}

const toSimplePeriod = (phase: PricingPhase | null): SimplePeriod | null =>
  phase ? parseIsoPeriod(phase.billingPeriod.iso8601) : null;

// ---------------------------------------------------------------------------
// Catalog: the monthly package and its store price
// ---------------------------------------------------------------------------

export type SubscriptionCatalog = {
  store: BillingStore;
  monthly: PurchasesPackage;
  /** Google Play base plan, bought explicitly so no restricted offer is auto-applied. */
  basePlanOption: SubscriptionOption | null;
  productId: string;
  /** Localised store price of the regular monthly plan, e.g. "₹299.00". */
  price: string;
  priceAmount: number;
  currencyCode: string;
  period: SimplePeriod | null;
};

function findMonthlyPackage(packages: PurchasesPackage[], monthlyTyped: PurchasesPackage | null): PurchasesPackage | null {
  const oneMonth = packages.filter(pkg => pkg.product.subscriptionPeriod === 'P1M');
  return packages.find(pkg => pkg.identifier === BILLING_IDS.monthlyPackageId)
    ?? monthlyTyped
    ?? (oneMonth.length === 1 ? oneMonth[0] : null);
}

export async function loadCatalog(uid: string): Promise<SubscriptionCatalog> {
  await ensureIdentity(uid);
  let offerings;
  try {
    offerings = await Purchases.getOfferings();
  } catch (error) {
    throw toBillingError(error);
  }
  const offering = BILLING_IDS.offeringId ? offerings.all[BILLING_IDS.offeringId] : offerings.current;
  const monthly = offering ? findMonthlyPackage(offering.availablePackages, offering.monthly) : null;
  if (__DEV__ && offering && monthly) {
    console.log(`[billing] Using offering "${offering.identifier}", package "${monthly.identifier}", product "${monthly.product.identifier}".`);
  }
  if (!offering || !monthly) {
    if (__DEV__) {
      console.warn('[billing] Monthly package not found.', {
        expectedOffering: BILLING_IDS.offeringId ?? '(current)',
        expectedPackage: BILLING_IDS.monthlyPackageId,
        offerings: Object.values(offerings.all).map(o => ({ id: o.identifier, packages: o.availablePackages.map(p => p.identifier) })),
      });
    }
    throw fail('configuration', 'Monthly package not found in the RevenueCat offering.');
  }

  const product = monthly.product;
  let basePlanOption: SubscriptionOption | null = null;
  let price = product.priceString;
  let priceAmount = product.price;
  let currencyCode = product.currencyCode;
  let period = parseIsoPeriod(product.subscriptionPeriod);

  if (billingConfig.available && billingConfig.store === 'play_store') {
    // product.priceString reflects defaultOption, which could be a discount
    // offer. Always price and buy the base plan for regular customers.
    basePlanOption = product.subscriptionOptions?.find(option => option.isBasePlan) ?? null;
    const phase = basePlanOption?.fullPricePhase ?? null;
    if (!basePlanOption || !phase) throw fail('configuration', 'Google Play base plan not found for the monthly product.');
    price = phase.price.formatted;
    priceAmount = phase.price.amountMicros / 1_000_000;
    currencyCode = phase.price.currencyCode;
    period = toSimplePeriod(phase);
  }

  const catalog: SubscriptionCatalog = {
    store: billingConfig.available ? billingConfig.store : 'test_store',
    monthly,
    basePlanOption,
    productId: product.identifier,
    price,
    priceAmount,
    currencyCode,
    period,
  };
  if (__DEV__) verifyCatalog(catalog);
  return catalog;
}

function verifyCatalog(catalog: SubscriptionCatalog) {
  const issues: string[] = [];
  if (catalog.period?.unit !== 'MONTH' || catalog.period.value !== 1) issues.push(`monthly package period is ${JSON.stringify(catalog.period)}`);
  if (catalog.currencyCode === DEV_EXPECTED_PRICING.currencyCode && Math.abs(catalog.priceAmount - DEV_EXPECTED_PRICING.monthlyPrice) > 0.001) {
    issues.push(`monthly price is ${catalog.price}, expected ₹${DEV_EXPECTED_PRICING.monthlyPrice}`);
  }
  if (catalog.basePlanOption) {
    for (const option of catalog.monthly.product.subscriptionOptions ?? []) {
      if (!option.isBasePlan && !option.tags.includes('rc-ignore-offer')) {
        issues.push(`Google Play offer "${option.id}" has no rc-ignore-offer tag; tag restricted patient offers so they are never auto-selected`);
      }
    }
  }
  if (issues.length) console.warn('[billing] Store configuration check:\n- ' + issues.join('\n- '));
}

// ---------------------------------------------------------------------------
// Discount offer resolution
// ---------------------------------------------------------------------------

export type DiscountOffer = {
  kind: 'play_offer' | 'apple_offer_code' | 'test_store_package';
  percentOff: number;
  /** Store-configured discounted price, or an estimate on iOS (see priceIsEstimate). */
  discountedPrice: string | null;
  discountedPriceSuffix: string;
  priceIsEstimate: boolean;
  /** e.g. "for your first 3 months"; null when the store/backend did not say. */
  duration: string | null;
  /** e.g. "₹299.00/month" */
  renewalPrice: string;
  option?: SubscriptionOption;
  pkg?: PurchasesPackage;
  productId: string;
};

function discountedPhase(option: SubscriptionOption): PricingPhase | null {
  const full = option.fullPricePhase;
  if (!full) return null;
  return option.pricingPhases.find(phase =>
    phase !== full
    && phase.price.amountMicros > 0
    && phase.price.amountMicros < full.price.amountMicros
    && phase.recurrenceMode !== RECURRENCE_MODE.INFINITE_RECURRING,
  ) ?? null;
}

export async function resolveDiscountOffer(uid: string, catalog: SubscriptionCatalog, promo: ValidatedPromo): Promise<DiscountOffer> {
  const renewalPrice = `${catalog.price}/${periodLabel(catalog.period)}`;
  const termsPeriod = parseIsoPeriod(promo.terms?.period);
  const termsDuration = durationLabel(termsPeriod, promo.terms?.cycles ?? null);

  if (catalog.store === 'play_store') {
    const optionId = promo.offer.android?.subscription_option_id;
    const option = catalog.monthly.product.subscriptionOptions?.find(candidate => candidate.id === optionId) ?? null;
    const phase = option && !option.isBasePlan ? discountedPhase(option) : null;
    if (!option || !phase) {
      if (__DEV__) console.warn('[billing] Patient offer not found on the Google Play product.', { optionId, available: catalog.monthly.product.subscriptionOptions?.map(o => o.id) });
      throw fail('offer_unavailable');
    }
    const phasePeriod = toSimplePeriod(phase);
    const full = option.fullPricePhase!;
    const samePeriod = phase.billingPeriod.iso8601 === full.billingPeriod.iso8601;
    const storePercent = samePeriod ? Math.round((1 - phase.price.amountMicros / full.price.amountMicros) * 100) : null;
    if (__DEV__ && storePercent !== null && storePercent !== promo.discount.percent) {
      console.warn(`[billing] Google Play offer is ${storePercent}% off but the backend says ${promo.discount.percent}%. Showing the store value.`);
    }
    const recurring = phase.recurrenceMode === RECURRENCE_MODE.FINITE_RECURRING;
    return {
      kind: 'play_offer',
      percentOff: storePercent ?? promo.discount.percent,
      discountedPrice: phase.price.formatted,
      discountedPriceSuffix: recurring ? `per ${periodLabel(phasePeriod)}` : `for ${periodLabel(phasePeriod)}`,
      priceIsEstimate: false,
      duration: durationLabel(phasePeriod, recurring ? phase.billingCycleCount : 1),
      renewalPrice: `${full.price.formatted}/${periodLabel(toSimplePeriod(full))}`,
      option,
      productId: option.storeProductId,
    };
  }

  if (catalog.store === 'app_store') {
    // Apple promotional offers only apply to current or lapsed subscribers, so
    // patients (usually new subscribers) redeem an Apple one-time offer code.
    // StoreKit does not expose offer-code prices before redemption; show an
    // estimate and let Apple's sheet show the binding price.
    if (promo.offer.ios?.mechanism !== 'offer_code') throw fail('offer_unavailable');
    return {
      kind: 'apple_offer_code',
      percentOff: promo.discount.percent,
      discountedPrice: formatMoney(catalog.priceAmount * (1 - promo.discount.percent / 100), catalog.currencyCode),
      discountedPriceSuffix: `per ${periodLabel(catalog.period)}`,
      priceIsEstimate: true,
      duration: termsDuration,
      renewalPrice,
      productId: catalog.productId,
    };
  }

  // RevenueCat Test Store (development builds only).
  await ensureIdentity(uid);
  let offerings;
  try {
    offerings = await Purchases.getOfferings();
  } catch (error) {
    throw toBillingError(error);
  }
  const pkg = offerings.all[BILLING_IDS.testStoreDiscountOfferingId]?.monthly ?? null;
  if (!pkg) {
    if (__DEV__) console.warn(`[billing] Test Store discount offering "${BILLING_IDS.testStoreDiscountOfferingId}" with a monthly package was not found.`);
    throw fail('offer_unavailable');
  }
  return {
    kind: 'test_store_package',
    percentOff: promo.discount.percent,
    discountedPrice: pkg.product.priceString,
    discountedPriceSuffix: `per ${periodLabel(parseIsoPeriod(pkg.product.subscriptionPeriod))}`,
    priceIsEstimate: false,
    duration: termsDuration,
    renewalPrice,
    pkg,
    productId: pkg.product.identifier,
  };
}

// ---------------------------------------------------------------------------
// Purchases
// ---------------------------------------------------------------------------

export type PurchaseSuccess = {
  customerInfo: CustomerInfo;
  entitlement: PurchasesEntitlementInfo;
  transaction: PurchasesStoreTransaction | null;
  productId: string;
};

let purchaseInFlight = false;

/** One store operation at a time, app-wide (guards double taps and parallel screens). */
async function exclusive<T>(operation: () => Promise<T>): Promise<T> {
  if (purchaseInFlight) throw fail('in_progress');
  purchaseInFlight = true;
  try {
    return await operation();
  } finally {
    purchaseInFlight = false;
  }
}

/** Re-reads customer info and requires the premium entitlement to be active. */
async function confirmEntitlement(uid: string, transaction: PurchasesStoreTransaction | null, productId: string): Promise<PurchaseSuccess> {
  let info = await getCustomerInfo(uid);
  let entitlement = premiumEntitlement(info);
  if (!entitlement) {
    info = await getCustomerInfo(uid, { forceRefresh: true });
    entitlement = premiumEntitlement(info);
  }
  if (!entitlement) {
    const active = Object.keys(info.entitlements.active);
    if (__DEV__) {
      console.warn(active.length
        ? `[billing] Purchase granted ${active.join(', ')} but not "${BILLING_IDS.entitlementId}". Check BILLING_IDS.entitlementId.`
        : `[billing] Product "${productId}" granted no entitlement. Attach it to "${BILLING_IDS.entitlementId}" in RevenueCat.`);
    }
    throw fail('not_entitled');
  }
  return { customerInfo: info, entitlement, transaction, productId };
}

async function assertNotSubscribed(uid: string) {
  if (premiumEntitlement(await getCustomerInfo(uid))) throw fail('already_active');
}

export function purchaseStandard(uid: string, catalog: SubscriptionCatalog): Promise<PurchaseSuccess> {
  return exclusive(async () => {
    await assertNotSubscribed(uid);
    try {
      const result = catalog.basePlanOption
        ? await Purchases.purchaseSubscriptionOption(catalog.basePlanOption)
        : await Purchases.purchasePackage(catalog.monthly);
      return await confirmEntitlement(uid, result.transaction ?? null, result.productIdentifier);
    } catch (error) {
      throw toBillingError(error);
    }
  });
}

/** Google Play offer or Test Store stand-in. Apple uses redeemAppleOfferCode. */
export function purchaseDiscount(uid: string, offer: DiscountOffer): Promise<PurchaseSuccess> {
  return exclusive(async () => {
    await assertNotSubscribed(uid);
    try {
      let result;
      if (offer.kind === 'play_offer' && offer.option) result = await Purchases.purchaseSubscriptionOption(offer.option);
      else if (offer.kind === 'test_store_package' && offer.pkg) result = await Purchases.purchasePackage(offer.pkg);
      else throw fail('offer_unavailable');
      return await confirmEntitlement(uid, result.transaction ?? null, result.productIdentifier);
    } catch (error) {
      throw toBillingError(error);
    }
  });
}

const APPLE_REDEEM_URL = /^https:\/\/apps\.apple\.com\/redeem\?/;

/**
 * Opens Apple's native offer-code redemption. A prefilled redemption URL is
 * preferred because RevenueCat reports the in-app sheet as unreliable; the
 * sheet is the fallback (the user types the code shown in the app).
 */
export function redeemAppleOfferCode(uid: string, ios: NonNullable<PromoCheckout['ios']>): Promise<'url' | 'sheet'> {
  return exclusive(async () => {
    await assertNotSubscribed(uid);
    const url = ios.redeem_url;
    if (url && APPLE_REDEEM_URL.test(url) && await Linking.canOpenURL(url)) {
      await Linking.openURL(url);
      return 'url';
    }
    try {
      await Purchases.presentCodeRedemptionSheet();
      return 'sheet';
    } catch (error) {
      throw toBillingError(error);
    }
  });
}

/** After the user returns from Apple's redemption flow. */
export async function confirmAppleRedemption(uid: string, productId: string): Promise<PurchaseSuccess> {
  await ensureIdentity(uid);
  try {
    await Purchases.syncPurchases();
  } catch (error) {
    throw toBillingError(error);
  }
  const success = await confirmEntitlement(uid, null, productId);
  const subscription = success.customerInfo.subscriptionsByProductIdentifier[success.entitlement.productIdentifier];
  return {
    ...success,
    productId: success.entitlement.productIdentifier,
    transaction: subscription?.storeTransactionId
      ? { transactionIdentifier: subscription.storeTransactionId, productIdentifier: subscription.productIdentifier, purchaseDate: subscription.purchaseDate, purchaseToken: null, originalJson: null, signature: null }
      : null,
  };
}

export function restorePurchases(uid: string): Promise<CustomerInfo> {
  return exclusive(async () => {
    await ensureIdentity(uid);
    try {
      return await Purchases.restorePurchases();
    } catch (error) {
      throw toBillingError(error);
    }
  });
}

/**
 * Backend integration for patient promo codes and subscription sync.
 *
 * NOT IMPLEMENTED ON THE BACKEND YET. As of 2026-12-03 neither
 * `devin-schema-seed-video-order` nor `work/dashboard-backend` has promo-code
 * or billing routes, and the client-dashboard handoff lists promo codes as
 * "coming separately". Every request shape here is the *proposed* contract in
 * docs/PROMO_CODE_API.md. Until the backend ships it, these calls return the
 * backend's generic `404 not_found`, which is surfaced as `service_unavailable`
 * rather than as an invalid code.
 *
 * The app never tells the backend that a user is entitled or that a code is
 * redeemed. The backend verifies both against RevenueCat/the stores.
 */
import { api, ApiError } from './client';
import type { BillingStore } from '../services/billing/config';

export type PromoPlatform = 'android' | 'ios' | 'test_store';

export type ValidatedPromo = {
  code: string;
  hold_id: string;
  hold_expires_at: string;
  discount: { percent: number; label?: string | null };
  /** Display hint mirroring the store offer configuration. Store data wins on Android. */
  terms?: { cycles: number; period: string } | null;
  offer: {
    android?: { subscription_option_id: string } | null;
    ios?: { mechanism: 'offer_code' } | null;
  };
};

export type PromoCheckout = {
  attempt_id: string;
  hold_expires_at: string;
  android?: { subscription_option_id: string } | null;
  /** One-time Apple offer code reserved for this patient code, revealed only at checkout. */
  ios?: { offer_code: string; redeem_url?: string | null } | null;
};

export type PromoRedemptionRequest = {
  attempt_id: string;
  platform: PromoPlatform;
  product_id: string;
  subscription_option_id?: string | null;
  store_transaction_id?: string | null;
  /** Android only: lets the backend query Google Play for the offer actually purchased. */
  purchase_token?: string | null;
};

export type PromoRedemptionResult =
  | { status: 'redeemed'; redeemed_at: string; store_transaction_id: string }
  | { status: 'pending_verification' };

export type SubscriptionSyncResult = {
  entitlement_id: string;
  active: boolean;
  expires_at: string | null;
  store: string | null;
  environment: 'sandbox' | 'production' | null;
  will_renew: boolean | null;
};

export type PromoErrorKind =
  | 'invalid_format'
  | 'invalid'
  | 'expired'
  | 'disabled'
  | 'redeemed'
  | 'in_use'
  | 'hold_expired'
  | 'already_subscribed'
  | 'platform_unavailable'
  | 'transaction_mismatch'
  | 'attempt_not_found'
  | 'rate_limited'
  | 'service_unavailable'
  | 'network'
  | 'unknown';

export class PromoError extends Error {
  constructor(public kind: PromoErrorKind, message: string, public status = 0) {
    super(message);
  }
}

const PROMO_MESSAGES: Record<PromoErrorKind, string> = {
  invalid_format: 'Enter the promo code exactly as your doctor gave it to you.',
  invalid: "This promo code isn't valid. Check the code and try again.",
  expired: 'This promo code has expired. Please ask your doctor for a new one.',
  disabled: 'This promo code is no longer active. Please ask your doctor for a new one.',
  redeemed: 'This promo code has already been used.',
  in_use: 'This promo code is being used on another account. Try again later or contact your doctor.',
  hold_expired: 'Your promo code session expired. Please apply the code again.',
  already_subscribed: 'You already have an active subscription, so a promo code can’t be applied.',
  platform_unavailable: 'This discount isn’t available on this device yet. Please contact support.',
  transaction_mismatch: 'We couldn’t match your payment to this promo code. Please contact support.',
  attempt_not_found: 'Your promo code session expired. Please apply the code again.',
  rate_limited: 'Too many attempts. Please wait a minute and try again.',
  service_unavailable: 'Promo codes aren’t available yet. You can still subscribe at the standard price.',
  network: 'No internet connection. Please try again.',
  unknown: 'Something went wrong. Please try again.',
};

const CODE_TO_KIND: Record<string, PromoErrorKind> = {
  invalid_request: 'invalid_format',
  promo_code_invalid: 'invalid',
  promo_code_expired: 'expired',
  promo_code_disabled: 'disabled',
  promo_code_redeemed: 'redeemed',
  promo_code_in_use: 'in_use',
  promo_hold_expired: 'hold_expired',
  already_subscribed: 'already_subscribed',
  promo_platform_unavailable: 'platform_unavailable',
  promo_transaction_mismatch: 'transaction_mismatch',
  promo_attempt_not_found: 'attempt_not_found',
  rate_limited: 'rate_limited',
  network: 'network',
};

function toPromoError(error: unknown): PromoError {
  if (error instanceof PromoError) return error;
  if (error instanceof ApiError) {
    // `not_found` / `method_not_allowed` are the backend's generic "no such
    // route" codes. Promo-specific failures use distinct `promo_*` codes, so
    // these mean the endpoint has not been deployed yet.
    const routeMissing = (error.status === 404 && error.code === 'not_found') || error.status === 405;
    const kind = routeMissing ? 'service_unavailable' : CODE_TO_KIND[error.code] ?? (error.status >= 500 ? 'service_unavailable' : 'unknown');
    return new PromoError(kind, PROMO_MESSAGES[kind], error.status);
  }
  return new PromoError('unknown', PROMO_MESSAGES.unknown);
}

export const promoErrorMessage = (kind: PromoErrorKind) => PROMO_MESSAGES[kind];

/** Trim, drop inner spaces and upper-case. The backend owns canonical normalisation. */
export function normalizePromoCode(input: string) {
  return input.replace(/\s+/g, '').toUpperCase();
}

const PROMO_CODE_PATTERN = /^[A-Z0-9-]{4,64}$/;

export function promoPlatformFor(store: BillingStore): PromoPlatform {
  return store === 'app_store' ? 'ios' : store === 'play_store' ? 'android' : 'test_store';
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  try {
    return await api<T>(method, path, body);
  } catch (error) {
    throw toPromoError(error);
  }
}

export const PromoCodesApi = {
  /**
   * Validates a code and places a short, account-bound hold on it.
   * Validation never redeems the code.
   */
  validate(code: string, platform: PromoPlatform) {
    const normalized = normalizePromoCode(code);
    if (!PROMO_CODE_PATTERN.test(normalized)) {
      return Promise.reject(new PromoError('invalid_format', PROMO_MESSAGES.invalid_format));
    }
    return call<ValidatedPromo>('POST', '/promo-codes/validate', { code: normalized, platform });
  },

  /** Re-checks the hold right before payment and returns platform checkout details. */
  checkout(holdId: string, platform: PromoPlatform) {
    return call<PromoCheckout>('POST', '/promo-codes/checkout', { hold_id: holdId, platform });
  },

  /**
   * Asks the backend to verify the store transaction and finalise redemption.
   * Idempotent per attempt; safe to retry.
   */
  redeem(request: PromoRedemptionRequest) {
    return call<PromoRedemptionResult>('POST', '/promo-codes/redeem', request);
  },
};

export const SubscriptionsApi = {
  /**
   * Asks the backend to refresh this account's entitlement from RevenueCat
   * (server-to-server, using its secret key). The client sends no entitlement
   * claims. Sandbox and production states are kept separate by the backend.
   */
  sync(reason: 'purchase' | 'restore' | 'redemption') {
    return call<SubscriptionSyncResult>('POST', '/subscriptions/sync', { reason });
  },
};

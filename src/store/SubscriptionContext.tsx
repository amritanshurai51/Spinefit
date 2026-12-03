import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { CustomerInfo, PurchasesEntitlementInfo } from 'react-native-purchases';
import { useAuth } from './AuthContext';
import type { BillingStore } from '../services/billing/config';
import {
  billingAvailable,
  billingStore,
  billingUnavailableReason,
  getCustomerInfo,
  onCustomerInfoUpdate,
  premiumEntitlement,
  syncBillingIdentity,
} from '../services/billing/revenueCat';
import { finalizePendingRedemption } from '../services/billing/promoRedemption';

type SubscriptionState = {
  available: boolean;
  unavailableReason: string | null;
  store: BillingStore | null;
  customerInfo: CustomerInfo | null;
  premium: PurchasesEntitlementInfo | null;
  isPremium: boolean;
  /** Re-reads customer info from RevenueCat for the signed-in user. */
  refresh: () => Promise<CustomerInfo | null>;
  /** Records customer info returned by a purchase or restore. */
  setCustomerInfo: (info: CustomerInfo) => void;
};

const Ctx = createContext<SubscriptionState | null>(null);

/**
 * Keeps the RevenueCat App User ID equal to the Firebase UID and exposes the
 * premium entitlement. It does not gate any screen: access enforcement for
 * paid content belongs on the backend (and to a later product decision), so
 * existing closed-test users keep their current access.
 */
export function SubscriptionProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const uid: string | null = user?.uid ?? null;
  const uidRef = useRef<string | null>(uid);
  const [customerInfo, setInfo] = useState<CustomerInfo | null>(null);

  const accept = useCallback((info: CustomerInfo | null) => {
    setInfo(info);
    const currentUid = uidRef.current;
    // A purchase that completed later (pending payment, Apple redemption
    // outside the app) is finalised as soon as the entitlement appears.
    if (info && currentUid && premiumEntitlement(info)) void finalizePendingRedemption(currentUid, info);
  }, []);

  useEffect(() => {
    uidRef.current = uid;
    setInfo(null);
    if (!billingAvailable) return;
    let cancelled = false;
    syncBillingIdentity(uid).then(async () => {
      if (!uid || cancelled) return;
      try {
        const info = await getCustomerInfo(uid);
        if (!cancelled && uidRef.current === uid) accept(info);
      } catch (error) {
        if (__DEV__) console.warn('[billing] Could not load customer info:', error);
      }
    });
    return () => { cancelled = true; };
  }, [uid, accept]);

  useEffect(() => onCustomerInfoUpdate(info => {
    if (uidRef.current) accept(info);
  }), [accept]);

  const refresh = useCallback(async () => {
    const currentUid = uidRef.current;
    if (!billingAvailable || !currentUid) return null;
    const info = await getCustomerInfo(currentUid);
    if (uidRef.current === currentUid) accept(info);
    return info;
  }, [accept]);

  const value = useMemo<SubscriptionState>(() => {
    const premium = premiumEntitlement(customerInfo);
    return {
      available: billingAvailable,
      unavailableReason: billingUnavailableReason,
      store: billingStore,
      customerInfo,
      premium,
      isPremium: Boolean(premium),
      refresh,
      setCustomerInfo: accept,
    };
  }, [customerInfo, refresh, accept]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSubscription() {
  const value = useContext(Ctx);
  if (!value) throw new Error('useSubscription must be used inside SubscriptionProvider');
  return value;
}

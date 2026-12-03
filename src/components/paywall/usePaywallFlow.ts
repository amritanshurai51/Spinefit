import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert } from 'react-native';
import { useAuth } from '../../store/AuthContext';
import { useSubscription } from '../../store/SubscriptionContext';
import { PromoError } from '../../api/billing';
import {
  premiumEntitlement,
  restorePurchases,
  toBillingError,
  type PurchaseSuccess,
} from '../../services/billing/revenueCat';
import { finalizePendingRedemption, syncSubscriptionWithBackend } from '../../services/billing/promoRedemption';

export type BusyState = 'purchase' | 'restore' | 'check' | null;
export type NoticeState = { tone: 'info' | 'error'; text: string } | null;

const STORE_NAMES = { app_store: 'App Store', play_store: 'Google Play', test_store: 'RevenueCat Test Store' } as const;

/** Purchase/restore orchestration shared by the standard and discounted screens. */
export function usePaywallFlow(navigation: any) {
  const { user } = useAuth();
  const uid: string | null = user?.uid ?? null;
  const subscription = useSubscription();
  const [busy, setBusy] = useState<BusyState>(null);
  const [notice, setNotice] = useState<NoticeState>(null);
  const busyRef = useRef(false);
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; }, []);

  const goToApp = useCallback(() => {
    navigation.reset({ index: 0, routes: [{ name: 'Main' }] });
  }, [navigation]);

  const close = useCallback(() => {
    if (navigation.canGoBack()) navigation.goBack();
    else goToApp();
  }, [navigation, goToApp]);

  const handleError = useCallback((error: unknown, options: { quietNotEntitled?: boolean } = {}) => {
    if (error instanceof PromoError) {
      Alert.alert('Promo code', error.message);
      return;
    }
    const billingError = toBillingError(error);
    switch (billingError.kind) {
      case 'cancelled':
        setNotice({ tone: 'info', text: billingError.message });
        return;
      case 'already_active':
        void subscription.refresh().catch(() => null);
        Alert.alert('Already subscribed', billingError.message, [{ text: 'Continue', onPress: goToApp }]);
        return;
      case 'pending':
        setNotice({ tone: 'info', text: billingError.message });
        Alert.alert('Payment pending', billingError.message);
        return;
      case 'not_entitled':
        if (options.quietNotEntitled) return;
        Alert.alert('Almost there', billingError.message);
        return;
      default:
        if (__DEV__ && billingError.detail) console.warn('[billing]', billingError.kind, billingError.detail);
        setNotice({ tone: 'error', text: billingError.message });
        Alert.alert('Payment not completed', billingError.message);
    }
  }, [goToApp, subscription]);

  /** Runs one store operation at a time for this screen; errors are shown to the user. */
  const run = useCallback(async (kind: Exclude<BusyState, null>, task: () => Promise<void>, options?: { quietNotEntitled?: boolean }) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(kind);
    setNotice(null);
    try {
      await task();
    } catch (error) {
      if (mounted.current) handleError(error, options);
    } finally {
      busyRef.current = false;
      if (mounted.current) setBusy(null);
    }
  }, [handleError]);

  /**
   * After the store reports success and the entitlement is confirmed active:
   * sync the backend, finalise a promo redemption (backend-verified) and
   * enter the app. Backend failures never take away access the user paid for.
   */
  const complete = useCallback(async (success: PurchaseSuccess, { promo }: { promo: boolean }) => {
    if (!uid) return;
    await syncSubscriptionWithBackend(promo ? 'redemption' : 'purchase');
    const redemption = promo ? await finalizePendingRedemption(uid, success.customerInfo, success) : 'none';
    subscription.setCustomerInfo(success.customerInfo);
    goToApp();
    const detail = redemption === 'pending'
      ? ' Your patient discount is being confirmed and will appear on your account shortly.'
      : redemption === 'rejected'
        ? ' We couldn’t confirm your promo code automatically. Please contact support so we can check it.'
        : '';
    Alert.alert('Welcome to Premium', `Your subscription is active.${detail}`);
  }, [uid, subscription, goToApp]);

  const restore = useCallback(() => run('restore', async () => {
    if (!uid) return;
    const info = await restorePurchases(uid);
    subscription.setCustomerInfo(info);
    if (premiumEntitlement(info)) {
      await syncSubscriptionWithBackend('restore');
      goToApp();
      Alert.alert('Purchases restored', 'Your subscription is active.');
    } else {
      const store = subscription.store ? STORE_NAMES[subscription.store] : 'store';
      Alert.alert('No subscription found', `We couldn’t find an active FineUrSpine subscription for this ${store} account.`);
    }
  }), [run, uid, subscription, goToApp]);

  return { uid, subscription, busy, notice, setNotice, run, complete, restore, close, goToApp };
}

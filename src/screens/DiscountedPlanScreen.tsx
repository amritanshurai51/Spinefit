import React from 'react';
import { ActivityIndicator, Alert, AppState, Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '../components/Typography';
import { Notice, PAYWALL_COLORS, PaywallLayout, PlanCard, PrimaryButton, paywallStyles } from '../components/paywall/PaywallLayout';
import { usePaywallFlow } from '../components/paywall/usePaywallFlow';
import { PromoCodesApi, PromoError, promoPlatformFor, type ValidatedPromo } from '../api/billing';
import {
  BillingError,
  billingErrorMessage,
  confirmAppleRedemption,
  loadCatalog,
  purchaseDiscount,
  redeemAppleOfferCode,
  resolveDiscountOffer,
  toBillingError,
  type DiscountOffer,
  type SubscriptionCatalog,
} from '../services/billing/revenueCat';
import { clearPendingRedemption, savePendingRedemption } from '../services/billing/promoRedemption';

// Failures after which the store may still complete the payment, so the
// local redemption reminder is kept. Anything else means nothing was bought.
const KEEP_PENDING_ON = new Set(['pending', 'not_entitled', 'network', 'store']);

/** Shown after the backend validates a patient promo code. */
export default function DiscountedPlanScreen({ navigation, route }: any) {
  const promo: ValidatedPromo = route.params.promo;
  const flow = usePaywallFlow(navigation);
  const { uid, subscription, busy, run, complete } = flow;
  const [catalog, setCatalog] = React.useState<SubscriptionCatalog | null>(null);
  const [offer, setOffer] = React.useState<DiscountOffer | null>(null);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  // Apple only: the user left for Apple's redemption flow and will come back.
  const [appleRedemption, setAppleRedemption] = React.useState<{ code: string; mode: 'url' | 'sheet' } | null>(null);
  const completedRef = React.useRef(false);

  const load = React.useCallback(async () => {
    if (!uid || !subscription.available) return;
    setLoadError(null);
    try {
      const nextCatalog = await loadCatalog(uid);
      setCatalog(nextCatalog);
      setOffer(await resolveDiscountOffer(uid, nextCatalog, promo));
    } catch (error) {
      setLoadError(toBillingError(error).message);
    }
  }, [uid, subscription.available, promo]);

  React.useEffect(() => { void load(); }, [load]);

  const removePromo = () => {
    // The hold expires on its own; nothing was redeemed.
    if (navigation.canGoBack()) navigation.goBack();
    else navigation.replace('Plans');
  };

  const checkAppleRedemption = React.useCallback(() => run('check', async () => {
    if (!uid || !offer || completedRef.current) return;
    const success = await confirmAppleRedemption(uid, offer.productId);
    completedRef.current = true;
    await complete(success, { promo: true });
  }, { quietNotEntitled: true }), [run, complete, uid, offer]);

  // Returning from Apple's redemption page or sheet.
  React.useEffect(() => {
    if (!appleRedemption) return;
    const listener = AppState.addEventListener('change', state => {
      if (state === 'active') void checkAppleRedemption();
    });
    return () => listener.remove();
  }, [appleRedemption, checkAppleRedemption]);

  // Apple may confirm later (the SDK pushes a customer-info update).
  React.useEffect(() => {
    if (appleRedemption && subscription.isPremium && !completedRef.current) void checkAppleRedemption();
  }, [appleRedemption, subscription.isPremium, checkAppleRedemption]);

  const pay = () => run('purchase', async () => {
    if (!uid || !offer || !subscription.store) return;
    const platform = promoPlatformFor(subscription.store);
    // Re-checks the code (expired/disabled/redeemed since validation) and
    // returns the platform details for this attempt. Nothing is redeemed yet.
    let checkout;
    try {
      checkout = await PromoCodesApi.checkout(promo.hold_id, platform);
    } catch (error) {
      if (error instanceof PromoError && ['hold_expired', 'attempt_not_found', 'expired', 'disabled', 'redeemed'].includes(error.kind)) {
        // The code can no longer be used from this screen; explain, then return to the standard plan.
        Alert.alert('Promo code', error.message);
        removePromo();
        return;
      }
      throw error;
    }

    if (offer.kind === 'play_offer' && checkout.android?.subscription_option_id && checkout.android.subscription_option_id !== offer.option?.id) {
      throw new BillingError('offer_unavailable', billingErrorMessage('offer_unavailable'), 'Backend offer changed since validation.');
    }
    if (offer.kind === 'apple_offer_code' && !checkout.ios?.offer_code) {
      throw new PromoError('platform_unavailable', 'This discount isn’t available on this device yet. Please contact support.');
    }

    await savePendingRedemption({
      uid,
      attemptId: checkout.attempt_id,
      platform,
      productId: offer.productId,
      subscriptionOptionId: offer.option?.id ?? null,
      createdAt: Date.now(),
    });

    try {
      if (offer.kind === 'apple_offer_code') {
        const mode = await redeemAppleOfferCode(uid, checkout.ios!);
        setAppleRedemption({ code: checkout.ios!.offer_code, mode });
        return;
      }
      const success = await purchaseDiscount(uid, offer);
      completedRef.current = true;
      await complete(success, { promo: true });
    } catch (error) {
      // A cancelled or failed payment must not consume the code. The backend
      // never redeemed it; drop the local reminder so nothing retries.
      if (!KEEP_PENDING_ON.has(toBillingError(error).kind)) await clearPendingRedemption(uid);
      throw error;
    }
  });

  const terms = !offer
    ? null
    : offer.duration
      ? `${offer.discountedPrice ?? 'Discounted price'} ${offer.duration}, then ${offer.renewalPrice}`
      : `Renews at ${offer.renewalPrice} after the discount period`;
  const ctaTitle = appleRedemption ? 'Check redemption status' : 'Continue to payment';

  return (
    <PaywallLayout onClose={flow.close} onRestore={flow.restore} restoring={busy === 'restore'} disabled={!!busy}>
      <PlanCard>
        <View style={paywallStyles.planRow}>
          <Text style={paywallStyles.planName}>Monthly</Text>
          <View style={paywallStyles.badge}>
            <Text style={paywallStyles.badgeText}>{offer?.percentOff ?? promo.discount.percent}% OFF</Text>
          </View>
        </View>

        {loadError ? (
          <View>
            <Text style={[paywallStyles.planHint, styles.cardMessage]}>{loadError}</Text>
            <Pressable onPress={() => { void load(); }} accessibilityRole="button" hitSlop={8}>
              <Text style={styles.link}>Try again</Text>
            </Pressable>
          </View>
        ) : catalog && offer ? (
          <>
            <Text style={paywallStyles.strike} accessibilityLabel={`Original price ${catalog.price}`}>{catalog.price}</Text>
            <Text style={[paywallStyles.planPrice, { marginTop: 2 }]}>{offer.discountedPrice ?? `${offer.percentOff}% off`}</Text>
            <Text style={paywallStyles.planHint}>
              {offer.priceIsEstimate ? 'Estimated discounted price' : 'Discounted price'} {offer.discountedPriceSuffix}
            </Text>
            {terms ? <Text style={[paywallStyles.planHint, styles.terms]}>{terms}. Cancel anytime.</Text> : null}
            {offer.priceIsEstimate ? (
              <Text style={[paywallStyles.planHint, styles.terms]}>
                Apple shows the exact discounted price{offer.duration ? '' : ', its duration'} and renewal terms before you confirm.
              </Text>
            ) : null}
          </>
        ) : (
          <View style={styles.loadingRow}>
            <ActivityIndicator color={PAYWALL_COLORS.ink} />
            <Text style={paywallStyles.planHint}>Loading your discounted price…</Text>
          </View>
        )}
      </PlanCard>

      <View style={styles.appliedRow}>
        <Ionicons name="checkmark-circle" size={20} color={PAYWALL_COLORS.success} />
        <Text style={styles.appliedText}>{promo.discount.label || 'Patient discount'} applied</Text>
      </View>
      <Text style={styles.appliedDetail}>Promo code {promo.code} was applied successfully.</Text>

      {appleRedemption ? (
        <View style={styles.appleBox}>
          <Text style={styles.appleText}>
            {appleRedemption.mode === 'sheet'
              ? 'Enter this code in Apple’s redemption sheet:'
              : 'Complete the redemption in the App Store, then come back here. Your code:'}
          </Text>
          <Text selectable style={styles.appleCode}>{appleRedemption.code}</Text>
        </View>
      ) : null}

      <Pressable onPress={removePromo} disabled={!!busy} accessibilityRole="button" hitSlop={8} style={styles.removeWrap}>
        <Text style={styles.link}>Remove promo code</Text>
      </Pressable>

      <PrimaryButton
        title={ctaTitle}
        onPress={appleRedemption ? () => { void checkAppleRedemption(); } : pay}
        loading={busy === 'purchase' || busy === 'check'}
        disabled={!offer || !!busy}
      />
      {flow.notice ? <Notice tone={flow.notice.tone} text={flow.notice.text} /> : null}
      {appleRedemption && !busy && !subscription.isPremium ? (
        <Notice tone="info" text="We haven’t received Apple’s confirmation yet. If you completed the redemption, tap Check redemption status or Restore purchase." />
      ) : null}
    </PaywallLayout>
  );
}

const styles = StyleSheet.create({
  cardMessage: { marginTop: 12, lineHeight: 18 },
  loadingRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 16 },
  terms: { marginTop: 8, lineHeight: 17 },
  link: { color: PAYWALL_COLORS.ink, fontSize: 14, fontWeight: '600', textDecorationLine: 'underline', marginTop: 4 },
  appliedRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 20 },
  appliedText: { color: PAYWALL_COLORS.success, fontSize: 15, fontWeight: '700' },
  appliedDetail: { color: PAYWALL_COLORS.mutedCardText, fontSize: 12, marginTop: 5, marginLeft: 28 },
  removeWrap: { alignSelf: 'flex-start', marginTop: 14 },
  appleBox: { marginTop: 16, borderRadius: 14, backgroundColor: '#FFFFFFCC', padding: 12 },
  appleText: { color: PAYWALL_COLORS.cardText, fontSize: 12, lineHeight: 17 },
  appleCode: { color: PAYWALL_COLORS.ink, fontSize: 18, fontWeight: '800', letterSpacing: 1.2, marginTop: 6 },
});

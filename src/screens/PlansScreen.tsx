import React from 'react';
import { ActivityIndicator, Alert, Keyboard, Linking, Pressable, StyleSheet, View } from 'react-native';
import { Text, TextInput } from '../components/Typography';
import { Notice, PAYWALL_COLORS, PaywallLayout, PlanCard, PrimaryButton, paywallStyles } from '../components/paywall/PaywallLayout';
import { usePaywallFlow } from '../components/paywall/usePaywallFlow';
import { PromoCodesApi, PromoError, promoErrorMessage, promoPlatformFor } from '../api/billing';
import { loadCatalog, periodLabel, purchaseStandard, toBillingError, type SubscriptionCatalog } from '../services/billing/revenueCat';

/** Standard subscription screen: one monthly plan, optional patient promo code. */
export default function PlansScreen({ navigation }: any) {
  const flow = usePaywallFlow(navigation);
  const { uid, subscription, busy } = flow;
  const [catalog, setCatalog] = React.useState<SubscriptionCatalog | null>(null);
  const [catalogError, setCatalogError] = React.useState<string | null>(null);
  const [code, setCode] = React.useState('');
  const [promoError, setPromoError] = React.useState<string | null>(null);
  const [validating, setValidating] = React.useState(false);

  const load = React.useCallback(async () => {
    if (!uid || !subscription.available) return;
    setCatalogError(null);
    try {
      setCatalog(await loadCatalog(uid));
    } catch (error) {
      setCatalogError(toBillingError(error).message);
    }
  }, [uid, subscription.available]);

  React.useEffect(() => { void load(); }, [load]);

  const applyPromo = async () => {
    if (validating || busy) return;
    Keyboard.dismiss();
    if (!code.trim()) {
      setPromoError('Enter your promo code.');
      return;
    }
    if (!subscription.available || !subscription.store) {
      setPromoError(subscription.unavailableReason);
      return;
    }
    if (subscription.isPremium) {
      setPromoError(promoErrorMessage('already_subscribed'));
      return;
    }
    setValidating(true);
    setPromoError(null);
    try {
      // Validation only places a short hold; the code is redeemed after a
      // verified discounted purchase.
      const promo = await PromoCodesApi.validate(code, promoPlatformFor(subscription.store));
      setCode('');
      navigation.navigate('DiscountedPlan', { promo });
    } catch (error) {
      setPromoError(error instanceof PromoError ? error.message : promoErrorMessage('unknown'));
    } finally {
      setValidating(false);
    }
  };

  const buyStandard = () => flow.run('purchase', async () => {
    if (!uid || !catalog) return;
    const success = await purchaseStandard(uid, catalog);
    await flow.complete(success, { promo: false });
  });

  const continueToPayment = () => {
    if (code.trim()) {
      Alert.alert('Apply your promo code?', 'You entered a promo code but haven’t applied it yet.', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Pay standard price', onPress: buyStandard },
        { text: 'Apply code', onPress: () => { void applyPromo(); } },
      ]);
      return;
    }
    buyStandard();
  };

  const manage = () => {
    const url = subscription.customerInfo?.managementURL;
    if (url) void Linking.openURL(url).catch(() => Alert.alert('Unable to open', 'Please manage your subscription from your store account.'));
    else flow.goToApp();
  };

  const premium = subscription.premium;
  const renewalDate = premium?.expirationDate ? new Date(premium.expirationDate).toLocaleDateString() : null;
  const inputDisabled = validating || !!busy;

  return (
    <PaywallLayout onClose={flow.close} onRestore={flow.restore} restoring={busy === 'restore'} disabled={!!busy || !subscription.available}>
      <PlanCard>
        <Text style={paywallStyles.planName}>Monthly subscription</Text>
        {premium ? (
          <>
            <Text style={paywallStyles.planPrice}>Premium active</Text>
            {renewalDate ? <Text style={paywallStyles.planHint}>{premium.willRenew ? 'Renews' : 'Ends'} on {renewalDate}</Text> : null}
          </>
        ) : !subscription.available ? (
          <Text style={[paywallStyles.planHint, styles.cardMessage]}>{subscription.unavailableReason}</Text>
        ) : catalogError ? (
          <View>
            <Text style={[paywallStyles.planHint, styles.cardMessage]}>{catalogError}</Text>
            <Pressable onPress={() => { void load(); }} accessibilityRole="button" hitSlop={8}>
              <Text style={styles.link}>Try again</Text>
            </Pressable>
          </View>
        ) : catalog ? (
          <>
            <Text style={paywallStyles.planPrice}>{catalog.price}</Text>
            <Text style={paywallStyles.planHint}>per {periodLabel(catalog.period)}</Text>
            <Text style={paywallStyles.planHint}>Cancel anytime</Text>
          </>
        ) : (
          <View style={styles.loadingRow}>
            <ActivityIndicator color={PAYWALL_COLORS.ink} />
            <Text style={paywallStyles.planHint}>Loading price…</Text>
          </View>
        )}
      </PlanCard>

      {premium ? (
        <PrimaryButton title={subscription.customerInfo?.managementURL ? 'Manage subscription' : 'Continue'} onPress={manage} />
      ) : (
        <>
          <Text style={paywallStyles.sectionLabel}>Have a promo code?</Text>
          <View style={[styles.input, promoError ? { borderColor: PAYWALL_COLORS.error } : null]}>
            <TextInput
              value={code}
              onChangeText={value => { setCode(value); if (promoError) setPromoError(null); }}
              placeholder="Enter promo code"
              placeholderTextColor="#8A93AE"
              autoCapitalize="characters"
              autoCorrect={false}
              autoComplete="off"
              maxLength={64}
              editable={!inputDisabled}
              returnKeyType="done"
              onSubmitEditing={() => { void applyPromo(); }}
              accessibilityLabel="Promo code"
              style={styles.inputText}
            />
          </View>
          {promoError ? <Text accessibilityLiveRegion="polite" style={styles.promoError}>{promoError}</Text> : null}
          <Pressable
            onPress={() => { void applyPromo(); }}
            disabled={inputDisabled}
            accessibilityRole="button"
            accessibilityState={{ disabled: inputDisabled, busy: validating }}
            style={[styles.applyButton, inputDisabled && !validating && { opacity: 0.55 }]}
          >
            {validating ? <ActivityIndicator color={PAYWALL_COLORS.ink} /> : <Text style={styles.applyText}>Apply</Text>}
          </Pressable>

          <PrimaryButton
            title="Continue to payment"
            onPress={continueToPayment}
            loading={busy === 'purchase'}
            disabled={!catalog || !!busy || validating}
          />
        </>
      )}
      {flow.notice ? <Notice tone={flow.notice.tone} text={flow.notice.text} /> : null}
    </PaywallLayout>
  );
}

const styles = StyleSheet.create({
  cardMessage: { marginTop: 10, lineHeight: 18 },
  loadingRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 14 },
  link: { color: PAYWALL_COLORS.ink, fontSize: 13, fontWeight: '600', textDecorationLine: 'underline', marginTop: 10 },
  input: { height: 50, borderRadius: 14, borderWidth: 1, borderColor: '#EAD7F0', backgroundColor: '#FFFFFF', paddingHorizontal: 14, justifyContent: 'center' },
  inputText: { color: PAYWALL_COLORS.cardText, fontSize: 15, letterSpacing: 0.6 },
  promoError: { color: PAYWALL_COLORS.error, fontSize: 12, marginTop: 7, lineHeight: 17 },
  applyButton: { height: 50, borderRadius: 17, borderWidth: 1.2, borderColor: PAYWALL_COLORS.ink, alignItems: 'center', justifyContent: 'center', marginTop: 12, marginHorizontal: 4 },
  applyText: { color: PAYWALL_COLORS.ink, fontSize: 15, fontWeight: '600' },
});

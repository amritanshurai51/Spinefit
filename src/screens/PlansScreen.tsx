import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Linking, Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { SvgXml } from 'react-native-svg';
import Purchases, { CustomerInfo, PurchasesPackage } from 'react-native-purchases';
import { Text } from '../components/Typography';
import { Screen } from '../components/ui';
import { spineIconXml, spineLikeXml } from '../assets/svgMarkup';
import { legalDocuments } from '../assets/legalDocuments';
import { LegalDocumentModal } from '../components/LegalDocumentModal';
import { auth } from '../api/firebase';
import { SyncReason, syncSubscriptionInBackground } from '../api/billing';
import {
  activeEntitlement,
  canSwitchInPlace,
  configureRevenueCat,
  purchaseForUser,
  restoreForUser,
  usingTestStore,
} from '../services/revenueCat';
import {
  PLANS,
  PlanId,
  billingPeriodLabel,
  checkoutAction,
  currentPlanId,
  packagesByPlan,
  storeName,
} from '../services/subscriptionPlans';
import {
  paymentWarning,
  subscriptionDetails,
  subscriptionStatus,
  subscriptionStatusLine,
} from '../services/subscriptionStatus';

const PLAY_SUBSCRIPTIONS_URL = 'https://play.google.com/store/account/subscriptions';
import { useTheme } from '../theme/ThemeContext';
import { useAuth } from '../store/AuthContext';

export default function PlansScreen({ navigation, route }: any) {
  // Profile → Subscription opens this screen for a signed-in user who is already in the app.
  const openedFromProfile = route?.params?.from === 'profile';
  const [sel, setSel] = useState<PlanId>('annual');
  const [planPackages, setPlanPackages] = useState<Partial<Record<PlanId, PurchasesPackage>>>({});
  const [loading, setLoading] = useState(true);
  const [purchasing, setPurchasing] = useState(false);
  const [billingError, setBillingError] = useState('');
  const [legalDocument, setLegalDocument] = useState<'termsOfService' | 'privacyPolicy' | null>(null);
  const { height } = useWindowDimensions();
  const { theme } = useTheme();
  // The subscription comes from AuthContext, shared with Profile and refreshed on
  // every return to the app (for example from Google Play's subscription page).
  const {
    user: signedInUser,
    customerInfo: customer,
    subscription: status,
    logoutToLogin,
    refreshSubscription,
    refreshProfile,
  } = useAuth();
  const close = () => {
    if (openedFromProfile) navigation.goBack();
    else if (auth.currentUser) void logoutToLogin();
    else navigation.replace('Login');
  };
  const ink = theme.dark ? '#F7F9FF' : '#153675';
  const muted = theme.dark ? '#BEC7E2' : '#596B96';
  const cardText = '#24324C';
  const mutedCardText = '#596B96';
  const radioBorder = '#D8CBE2';
  const warn = theme.dark ? '#FFB4AB' : '#B3261E';
  // Price, currency and billing period always come from the store product RevenueCat returns.
  const selectedPackage = planPackages[sel] ?? null;
  const selectedPeriod = billingPeriodLabel(selectedPackage?.product.subscriptionPeriod);
  const selectedName = PLANS.find(plan => plan.id === sel)!.name;
  const current = customer ? activeEntitlement(customer) : null;
  const currentPlan = currentPlanId(planPackages, current);
  const currentPlanName = PLANS.find(plan => plan.id === currentPlan)?.name;
  // The subscription in any state (also expired or refunded), for the summary.
  const statusPlan = currentPlanId(planPackages, status.entitlement);
  const statusPackage = statusPlan ? planPackages[statusPlan] : undefined;
  const statusPlanName = statusPlan
    ? `${PLANS.find(plan => plan.id === statusPlan)!.name} plan`
    : status.subscription?.displayName ?? 'SpineFit subscription';
  const statusDetails = subscriptionDetails(status, billingPeriodLabel(statusPackage?.product.subscriptionPeriod));
  const warning = paymentWarning(status);
  const action = checkoutAction({
    signedIn: !!signedInUser,
    hasPackage: !!selectedPackage,
    subscribed: !!current,
    isCurrentPlan: currentPlan === sel,
    canSwitchInPlace: current ? canSwitchInPlace(current) : false,
    paymentProblem: status.state === 'billing_issue',
  });
  const endedSubscription = status.state === 'expired' || status.state === 'refunded';
  const ctaLabel = {
    sign_in: 'Sign in to subscribe',
    unavailable: 'Continue to checkout',
    buy: endedSubscription && sel === statusPlan ? 'Subscribe again' : 'Continue to checkout',
    manage: 'Manage or cancel subscription',
    switch: `Switch to ${selectedName}`,
    manage_elsewhere: 'Manage or cancel subscription',
  }[action];

  // A subscriber (or a former one) starts on their own plan.
  useEffect(() => { if (statusPlan) setSel(statusPlan); }, [statusPlan]);

  useEffect(() => {
    let mounted = true;
    const loadOffering = async () => {
      setLoading(true);
      setBillingError('');
      try {
        if (!configureRevenueCat()) {
          setBillingError('Subscriptions are not configured for this platform yet.');
          return;
        }
        // Links RevenueCat to this Firebase UID and reads the subscription, skipping the SDK cache.
        if (auth.currentUser) await refreshSubscription(undefined, { fresh: true });
        const offerings = await Purchases.getOfferings();
        const current = offerings.current;
        if (!current) {
          setBillingError('No active subscription offer is set up in RevenueCat yet.');
          return;
        }
        if (mounted) {
          const available = packagesByPlan(current.availablePackages);
          setPlanPackages(available);
          if (Object.keys(available).length === 0) setBillingError('Add the four subscription packages to the active RevenueCat Offering.');
        }
      } catch (error: any) {
        if (mounted) setBillingError(error?.message ?? 'Could not load subscription plans. Please try again.');
      } finally {
        if (mounted) setLoading(false);
      }
    };
    void loadOffering();
    return () => { mounted = false; };
  }, []);

  // Purchases and restores belong to a Firebase account, so a signed-out visitor
  // (Welcome → Plans) is sent to sign in first.
  const askToSignIn = (action: string) => Alert.alert(
    'Sign in first',
    `Please sign in or create an account to ${action}. Your subscription is linked to your SpineFit account.`,
    [{ text: 'Not now', style: 'cancel' }, { text: 'Sign in', onPress: () => navigation.navigate('Login') }],
  );
  const notLinked = () => Alert.alert(
    'Could not connect your account',
    'We could not link your SpineFit account to the store. Check your connection and try again. You have not been charged.',
  );
  const done = (title: string, message: string) => Alert.alert(title, message, [{
    text: 'OK',
    onPress: () => { if (openedFromProfile) navigation.goBack(); },
  }]);

  // Tells the backend right away (it also hears from RevenueCat's webhook). The
  // deployed backend has no sync route yet, which is ignored.
  const syncWithBackend = (reason: SyncReason) => {
    const uid = auth.currentUser?.uid;
    if (!uid) return;
    void syncSubscriptionInBackground(reason, () => auth.currentUser?.uid === uid, () => { void refreshProfile(); });
  };

  // Purchases, restores and plan changes return the updated customer: show it right away.
  const showCustomer = (info: CustomerInfo) => refreshSubscription(info);

  const manageSubscription = async (info: CustomerInfo | null = customer) => {
    // Also for an inactive entitlement, e.g. a payment problem on account hold.
    const entitlement = subscriptionStatus(info).entitlement;
    const url = info?.managementURL ?? (entitlement?.store === 'PLAY_STORE' ? PLAY_SUBSCRIPTIONS_URL : null);
    if (url) {
      try {
        await Linking.openURL(url);
      } catch {
        Alert.alert('Unable to open', 'Please open your subscriptions in the store app and try again.');
      }
      return;
    }
    if (entitlement?.store === 'TEST_STORE') {
      Alert.alert('Test Store subscription', 'This is a RevenueCat Test Store purchase, so there is no store page to manage it. Changing and cancelling plans use Google Play and can be tested in the Play build.');
    } else {
      Alert.alert('Manage subscription', `Please manage this subscription in ${storeName(entitlement?.store)}.`);
    }
  };

  // Another plan while subscribed, when Google Play can't replace the subscription from here.
  const explainManageElsewhere = (info: CustomerInfo | null = customer) => {
    const entitlement = info ? activeEntitlement(info) : null;
    const message = entitlement?.store === 'TEST_STORE'
      ? 'Your current subscription is a RevenueCat Test Store purchase. Switching plans uses Google Play\'s plan replacement, which the Test Store does not support, so test plan changes in the Play build.'
      : `Your current subscription was bought in ${storeName(entitlement?.store)}. Please change your plan there.`;
    Alert.alert('Change plan', message, [
      { text: 'Close', style: 'cancel' },
      // Android dialog buttons are short and upper-case: keep the label brief.
      { text: 'Manage or cancel', onPress: () => { void manageSubscription(info); } },
    ]);
  };

  const confirmSwitch = () => {
    if (!selectedPackage) return;
    const price = `${selectedPackage.product.priceString} ${selectedPeriod ?? ''}`.trim();
    Alert.alert(
      `Switch to ${selectedName}?`,
      `Google Play replaces your ${currentPlanName ?? 'current'} plan right away. The unused part of your current plan is credited as extra time on the ${selectedName} plan, and ${price} is charged when that time runs out.`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Switch plan', onPress: () => { void runPurchase(true); } },
      ],
    );
  };

  const runPurchase = async (confirmedSwitch: boolean) => {
    if (!selectedPackage || purchasing) return;
    const user = auth.currentUser;
    if (!user) return askToSignIn('subscribe');
    setPurchasing(true);
    try {
      const outcome = await purchaseForUser(user.uid, selectedPackage, { confirmedSwitch });
      switch (outcome.status) {
        case 'success':
          await showCustomer(outcome.customerInfo);
          syncWithBackend('purchase');
          done(
            confirmedSwitch ? 'Plan changed' : 'Subscription active',
            confirmedSwitch ? `You are now on the ${selectedName} plan.` : 'Thank you. Your SpineFit subscription is now active.',
          );
          break;
        case 'not_entitled':
          await showCustomer(outcome.customerInfo);
          Alert.alert('Payment received', 'Your payment went through, but the subscription is not active yet. Tap Restore purchase in a few minutes, or contact support if it stays inactive.');
          break;
        case 'pending':
          Alert.alert('Payment pending', 'Your subscription will start as soon as Google Play confirms the payment.');
          break;
        case 'already_subscribed':
          await showCustomer(outcome.customerInfo);
          Alert.alert('Already subscribed', `You already have the ${selectedName} plan.`);
          break;
        case 'switch_required':
          // The subscription changed since this screen loaded: ask before replacing it.
          await showCustomer(outcome.customerInfo);
          confirmSwitch();
          break;
        case 'manage_elsewhere':
          await showCustomer(outcome.customerInfo);
          explainManageElsewhere(outcome.customerInfo);
          break;
        case 'not_linked':
          notLinked();
          break;
        case 'failed':
          Alert.alert('Purchase failed', outcome.message);
          break;
        case 'cancelled':
          break;
      }
    } catch (error) {
      // The purchase service reports failures as outcomes; this only catches the unexpected.
      console.warn('The purchase flow failed unexpectedly:', error);
      Alert.alert('Something went wrong', 'Please check your subscription in Profile before trying again.');
    } finally {
      setPurchasing(false);
    }
  };

  const onCheckout = () => {
    switch (action) {
      case 'sign_in': return askToSignIn('subscribe');
      case 'buy': return void runPurchase(false);
      case 'switch': return confirmSwitch();
      case 'manage': return void manageSubscription();
      case 'manage_elsewhere': return explainManageElsewhere();
      case 'unavailable': return;
    }
  };

  const restorePurchases = async () => {
    if (purchasing) return;
    const user = auth.currentUser;
    if (!user) return askToSignIn('restore a purchase');
    setPurchasing(true);
    try {
      const outcome = await restoreForUser(user.uid);
      switch (outcome.status) {
        case 'restored':
          await showCustomer(outcome.customerInfo);
          syncWithBackend('restore');
          done('Purchase restored', 'Your SpineFit subscription is active.');
          break;
        case 'nothing_to_restore':
          await showCustomer(outcome.customerInfo);
          Alert.alert('No subscription found', 'There is no active subscription to restore for this store account.');
          break;
        case 'not_linked':
          notLinked();
          break;
        case 'failed':
          Alert.alert('Restore failed', outcome.message);
          break;
      }
    } catch (error) {
      console.warn('Restoring purchases failed unexpectedly:', error);
      Alert.alert('Restore failed', 'Could not restore purchases. Please try again.');
    } finally {
      setPurchasing(false);
    }
  };

  return (
    <Screen edges={['top', 'bottom']}>
      <SvgXml xml={spineLikeXml} width={250} height={394} style={[styles.spineArt, { top: 45, right: -5, opacity: theme.dark ? 0.34 : 1 }]} />
      <ScrollView contentContainerStyle={[styles.scrollContent, { minHeight: Math.max(580, height - 40) }]} showsVerticalScrollIndicator={false}>
        <View style={styles.header}>
          <SvgXml xml={spineIconXml} width={83} height={58} />
          <Pressable onPress={close} hitSlop={12} style={[styles.closeButton, { backgroundColor: theme.dark ? '#FFFFFF18' : '#FFFFFF88' }]}>
            <Ionicons name="close" size={17} color={ink} />
          </Pressable>
        </View>

        <Text style={[styles.title, { color: ink }]}>Care for your{ '\n' }spine, every day.</Text>
        <View style={[styles.trialNotice, { backgroundColor: theme.dark ? '#FFFFFF18' : '#FFFFFFB8', borderColor: theme.dark ? '#FFFFFF30' : '#E9D9EF' }]}>
          <Ionicons name={warning ? 'alert-circle-outline' : 'card-outline'} size={18} color={warning ? warn : ink} />
          {status.state === 'none' ? (
            <Text style={[styles.trialText, { color: ink }]}>Choose a plan. Payment is handled by Google Play and you can cancel anytime.</Text>
          ) : (
            // The account's subscription, from RevenueCat: plan, status and dates.
            <View style={styles.noticeBody}>
              <Text style={[styles.trialText, { color: ink }]}>{statusPlanName}</Text>
              <Text style={[styles.trialText, { color: warning ? warn : ink }]}>{subscriptionStatusLine(status)}</Text>
              {!!warning && <Text style={[styles.noticeDetail, { color: warn }]}>{warning}</Text>}
              {statusDetails.map(line => <Text key={line} style={[styles.noticeDetail, { color: muted }]}>{line}</Text>)}
            </View>
          )}
        </View>
        <View style={{ height: Math.min(90, Math.max(54, height * 0.08)) }} />

        <View style={styles.plans}>
          {PLANS.map(plan => {
            const isSelected = sel === plan.id;
            const product = planPackages[plan.id]?.product;
            const period = billingPeriodLabel(product?.subscriptionPeriod);
            return (
              <Pressable key={plan.id} onPress={() => setSel(plan.id)} style={[styles.planCard, styles.selectedPlanCard, isSelected && styles.activePlanShadow, { backgroundColor: '#FFFFFF', borderColor: isSelected ? '#E4B9EE' : '#EAE5ED' }]}>
                {isSelected && <LinearGradient pointerEvents="none" colors={['#FFFFFF', '#F3DDF7']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.activePlanGradient} />}
                <View style={[styles.radio, { borderColor: radioBorder, backgroundColor: isSelected ? '#F2D8F4' : 'transparent' }]}>
                  {isSelected && <Ionicons name="checkmark" size={15} color="#153675" />}
                </View>
                <View style={styles.planDetails}>
                  <Text style={[styles.planName, { color: cardText }]}>{plan.name}</Text>
                  <Text style={[styles.planHint, { color: mutedCardText }]}>
                    {product
                      ? currentPlan === plan.id
                        // Today's price for new subscriptions, not necessarily the subscriber's renewal price.
                        ? `Your plan · list price in ${product.currencyCode}`
                        : `Billed ${period ?? 'per period'} · ${product.currencyCode}`
                      : loading ? ' ' : 'Not available right now'}
                  </Text>
                </View>
                <View style={styles.priceBlock}>
                  <Text style={[styles.planPrice, { color: cardText }]}>{loading ? '...' : product ? product.priceString : '—'}</Text>
                  <Text style={[styles.pricePeriod, { color: mutedCardText }]}>{period ?? ''}</Text>
                </View>
              </Pressable>
            );
          })}
        </View>
        {!!billingError && <Text style={[styles.billingMessage, { color: muted }]}>{billingError}</Text>}
        <Pressable onPress={onCheckout} disabled={action === 'unavailable' || loading || purchasing} style={[styles.ctaWrap, { opacity: action !== 'unavailable' && !loading && !purchasing ? 1 : 0.55 }]}>
          <LinearGradient colors={theme.dark ? ['#173E84', '#123775'] : ['#173C7A', '#123675']} style={styles.cta}>
            {purchasing ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.ctaText}>{ctaLabel}</Text>}
          </LinearGradient>
        </Pressable>
        <Text style={styles.renewal}>{action === 'manage' && status.state !== 'none'
          ? status.state === 'billing_issue'
            ? `Tap Manage or cancel subscription to update your payment method in ${storeName(status.store)}.`
            : status.store === 'TEST_STORE'
              ? 'RevenueCat Test Store purchase. No real payment is taken.'
              : `Your renewal price and payment details are in ${storeName(status.store)}, where you can also cancel.`
          : selectedPackage
          ? usingTestStore()
            ? `RevenueCat Test Store: ${selectedPackage.product.priceString} ${selectedPeriod ?? ''}. No real payment is taken.`
            : `${selectedPackage.product.priceString} ${selectedPeriod ?? ''} through Google Play. Renews automatically until cancelled.`
          : loading ? ' ' : 'This plan is not available right now.'}</Text>

        <View style={styles.footerSpacer} />
        <View style={styles.footerLinks}>
          <Pressable onPress={restorePurchases}><Text style={styles.footerLink}>Restore purchase</Text></Pressable>
          <Pressable onPress={() => setLegalDocument('termsOfService')}><Text style={styles.footerLink}>Terms</Text></Pressable>
          <Pressable onPress={() => setLegalDocument('privacyPolicy')}><Text style={styles.footerLink}>Privacy</Text></Pressable>
        </View>
      </ScrollView>
      {legalDocument && <LegalDocumentModal visible title={legalDocument === 'termsOfService' ? 'Terms of Service' : 'Privacy Policy'} html={legalDocuments[legalDocument]} onClose={() => setLegalDocument(null)} />}
    </Screen>
  );
}

const styles = StyleSheet.create({
  scrollContent: { flexGrow: 1, paddingHorizontal: 14, paddingTop: 3, paddingBottom: 13 },
  spineArt: { position: 'absolute' },
  header: { height: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  closeButton: { width: 27, height: 27, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 32, lineHeight: 31, fontWeight: '700', letterSpacing: -0.65, marginTop: 30 },
  trialNotice: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderRadius: 14, paddingHorizontal: 13, paddingVertical: 11, marginTop: 18 },
  trialText: { flex: 1, fontSize: 12, lineHeight: 17, fontWeight: '600' },
  noticeBody: { flex: 1, gap: 1 },
  noticeDetail: { fontSize: 11, lineHeight: 16 },
  plans: { gap: 11 },
  planCard: { minHeight: 76, borderRadius: 19, borderWidth: 1, paddingHorizontal: 15, flexDirection: 'row', alignItems: 'center', gap: 13, shadowColor: '#0B2F7A', shadowOpacity: 0.06, shadowRadius: 5, shadowOffset: { width: 0, height: 2 }, elevation: 2, overflow: 'hidden' },
  selectedPlanCard: { minHeight: 86 },
  activePlanShadow: { shadowColor: '#4C1D95', shadowOpacity: 0.38, shadowRadius: 18, shadowOffset: { width: 0, height: 14 }, elevation: 8 },
  activePlanGradient: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, borderRadius: 18 },
  radio: { width: 22, height: 22, borderRadius: 12, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  planDetails: { flex: 1 },
  planName: { fontSize: 17, fontWeight: '700' },
  planHint: { fontSize: 11, marginTop: 4 },
  priceBlock: { minWidth: 80, alignItems: 'flex-end', paddingTop: 5 },
  planPrice: { fontSize: 19, fontWeight: '800' },
  pricePeriod: { fontSize: 10, marginTop: 3 },
  ctaWrap: { marginHorizontal: 4, marginTop: 28, shadowColor: '#273B7C', shadowOpacity: 0.16, shadowRadius: 10, elevation: 4 },
  cta: { height: 58, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  ctaText: { color: '#FFFFFF', fontWeight: '700', fontSize: 15 },
  renewal: { color: '#282328', fontSize: 10, textAlign: 'center', marginTop: 22 },
  billingMessage: { textAlign: 'center', fontSize: 12, lineHeight: 18, marginTop: 16, marginHorizontal: 8 },
  footerSpacer: { flex: 1, minHeight: 38 },
  footerLinks: { flexDirection: 'row', justifyContent: 'center', gap: 19, paddingBottom: 4 },
  footerLink: { color: '#282328', fontSize: 10, textDecorationLine: 'underline' },
});

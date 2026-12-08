import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { SvgXml } from 'react-native-svg';
import Purchases, { PurchasesPackage } from 'react-native-purchases';
import { Text } from '../components/Typography';
import { Screen } from '../components/ui';
import { spineIconXml, spineLikeXml } from '../assets/svgMarkup';
import { legalDocuments } from '../assets/legalDocuments';
import { LegalDocumentModal } from '../components/LegalDocumentModal';
import { auth } from '../api/firebase';
import { configureRevenueCat, linkRevenueCatUser, purchaseForUser, restoreForUser, usingTestStore } from '../services/revenueCat';
import { PLANS, PlanId, billingPeriodLabel, packagesByPlan } from '../services/subscriptionPlans';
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
  const { user: signedInUser, logoutToLogin, refreshSubscription } = useAuth();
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
  // Price, currency and billing period always come from the store product RevenueCat returns.
  const selectedPackage = planPackages[sel] ?? null;
  const selectedPeriod = billingPeriodLabel(selectedPackage?.product.subscriptionPeriod);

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
        if (auth.currentUser) await linkRevenueCatUser(auth.currentUser.uid);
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

  const buySelectedPlan = async () => {
    if (!selectedPackage || purchasing) return;
    const user = auth.currentUser;
    if (!user) return askToSignIn('subscribe');
    setPurchasing(true);
    try {
      const outcome = await purchaseForUser(user.uid, selectedPackage);
      switch (outcome.status) {
        case 'success':
          await refreshSubscription(outcome.customerInfo);
          done('Subscription active', 'Thank you. Your SpineFit subscription is now active.');
          break;
        case 'not_entitled':
          Alert.alert('Payment received', 'Your payment went through, but the subscription is not active yet. Tap Restore purchase in a few minutes, or contact support if it stays inactive.');
          break;
        case 'pending':
          Alert.alert('Payment pending', 'Your subscription will start as soon as Google Play confirms the payment.');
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
    } finally {
      setPurchasing(false);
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
          await refreshSubscription(outcome.customerInfo);
          done('Purchase restored', 'Your SpineFit subscription is active.');
          break;
        case 'nothing_to_restore':
          await refreshSubscription(outcome.customerInfo);
          Alert.alert('No subscription found', 'There is no active subscription to restore for this store account.');
          break;
        case 'not_linked':
          notLinked();
          break;
        case 'failed':
          Alert.alert('Restore failed', outcome.message);
          break;
      }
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
          <Ionicons name="card-outline" size={18} color={ink} />
          <Text style={[styles.trialText, { color: ink }]}>Choose a plan. Payment is handled by Google Play and you can cancel anytime.</Text>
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
                    {product ? `Billed ${period ?? 'per period'} · ${product.currencyCode}` : loading ? ' ' : 'Not available right now'}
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
        <Pressable onPress={buySelectedPlan} disabled={!selectedPackage || loading || purchasing} style={[styles.ctaWrap, { opacity: selectedPackage && !loading && !purchasing ? 1 : 0.55 }]}>
          <LinearGradient colors={theme.dark ? ['#173E84', '#123775'] : ['#173C7A', '#123675']} style={styles.cta}>
            {purchasing ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.ctaText}>{signedInUser ? 'Continue to checkout' : 'Sign in to subscribe'}</Text>}
          </LinearGradient>
        </Pressable>
        <Text style={styles.renewal}>{selectedPackage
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

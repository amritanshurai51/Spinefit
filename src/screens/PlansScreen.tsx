import React, { useEffect, useMemo, useState } from 'react';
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
import { configureRevenueCat, identifyRevenueCatUser } from '../services/revenueCat';
import { useTheme } from '../theme/ThemeContext';
import { useAuth } from '../store/AuthContext';

export default function PlansScreen({ navigation }: any) {
  const [sel, setSel] = useState<'yearly' | 'monthly'>('yearly');
  const [yearlyPackage, setYearlyPackage] = useState<PurchasesPackage | null>(null);
  const [monthlyPackage, setMonthlyPackage] = useState<PurchasesPackage | null>(null);
  const [loading, setLoading] = useState(true);
  const [purchasing, setPurchasing] = useState(false);
  const [billingError, setBillingError] = useState('');
  const [legalDocument, setLegalDocument] = useState<'termsOfService' | 'privacyPolicy' | null>(null);
  const { height } = useWindowDimensions();
  const { theme } = useTheme();
  const { logoutToLogin, refreshSubscription } = useAuth();
  const close = () => {
    if (auth.currentUser) void logoutToLogin();
    else navigation.replace('Login');
  };
  const ink = theme.dark ? '#F7F9FF' : '#153675';
  const muted = theme.dark ? '#BEC7E2' : '#596B96';
  const cardText = '#24324C';
  const mutedCardText = '#596B96';
  const radioBorder = '#D8CBE2';
  const selectedPackage = sel === 'yearly' ? yearlyPackage : monthlyPackage;

  const savingsPercent = useMemo(() => {
    if (!yearlyPackage || !monthlyPackage || monthlyPackage.product.price <= 0) return null;
    const savings = Math.round((1 - yearlyPackage.product.price / (monthlyPackage.product.price * 12)) * 100);
    return savings > 0 ? savings : null;
  }, [yearlyPackage, monthlyPackage]);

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
        if (auth.currentUser) await identifyRevenueCatUser(auth.currentUser.uid);
        const offerings = await Purchases.getOfferings();
        const current = offerings.current;
        if (!current) {
          setBillingError('No active subscription offer is set up in RevenueCat yet.');
          return;
        }
        const annual = current.annual ?? current.availablePackages.find(item => item.packageType === Purchases.PACKAGE_TYPE.ANNUAL) ?? null;
        const monthly = current.monthly ?? current.availablePackages.find(item => item.packageType === Purchases.PACKAGE_TYPE.MONTHLY) ?? null;
        if (mounted) {
          setYearlyPackage(annual);
          setMonthlyPackage(monthly);
          if (!annual && monthly) setSel('monthly');
          if (!annual && !monthly) setBillingError('Add monthly and annual packages to the active RevenueCat Offering.');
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

  const buySelectedPlan = async () => {
    if (!selectedPackage || purchasing) return;
    setPurchasing(true);
    try {
      const { customerInfo } = await Purchases.purchasePackage(selectedPackage);
      if (Object.keys(customerInfo.entitlements.active).length === 0) {
        Alert.alert('Purchase completed', 'The purchase completed, but no active entitlement is configured in RevenueCat. Please contact support.');
        return;
      }
      if (auth.currentUser) {
        const active = await refreshSubscription();
        if (!active) Alert.alert('Subscription not active', 'Please complete a valid subscription to continue.');
      } else {
        navigation.replace('Signup');
      }
    } catch (error: any) {
      if (!error?.userCancelled) Alert.alert('Purchase failed', error?.message ?? 'Please try again.');
    } finally {
      setPurchasing(false);
    }
  };

  const restorePurchases = async () => {
    try {
      const customerInfo = await Purchases.restorePurchases();
      if (Object.keys(customerInfo.entitlements.active).length > 0) {
        if (auth.currentUser) await refreshSubscription();
        else navigation.replace('Signup');
      } else Alert.alert('No subscription found', 'There is no active subscription to restore for this store account.');
    } catch (error: any) {
      Alert.alert('Restore failed', error?.message ?? 'Could not restore purchases. Please try again.');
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
        <View style={{ height: Math.min(150, Math.max(112, height * 0.19)) }} />

        <View style={styles.plans}>
          <Pressable disabled={!yearlyPackage} onPress={() => setSel('yearly')} style={[styles.planCard, styles.selectedPlanCard, sel === 'yearly' && styles.activePlanShadow, { backgroundColor: '#FFFFFF', borderColor: sel === 'yearly' ? '#E4B9EE' : '#EAE5ED', opacity: yearlyPackage ? 1 : 0.65 }]}>
            {sel === 'yearly' && <LinearGradient pointerEvents="none" colors={['#FFFFFF', '#F3DDF7']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.activePlanGradient} />}
            <View style={[styles.radio, { borderColor: radioBorder, backgroundColor: sel === 'yearly' ? '#F2D8F4' : 'transparent' }]}>
              {sel === 'yearly' && <Ionicons name="checkmark" size={15} color="#153675" />}
            </View>
            <View style={styles.planDetails}>
              <Text style={[styles.planName, { color: cardText }]}>Yearly</Text>
              <Text style={[styles.planHint, { color: mutedCardText }]}>{yearlyPackage?.product.pricePerMonthString ? `About ${yearlyPackage.product.pricePerMonthString} per month` : 'Billed once per year'}</Text>
            </View>
            <View style={styles.priceBlock}>
              {sel === 'yearly' && savingsPercent !== null && <View style={styles.savingBadge}><Text style={styles.savingText}>Save {savingsPercent}%</Text></View>}
              <Text style={[styles.planPrice, { color: cardText }]}>{loading ? '…' : yearlyPackage?.product.priceString ?? '—'}</Text>
              <Text style={[styles.pricePeriod, { color: mutedCardText }]}>per year</Text>
            </View>
          </Pressable>

          <Pressable disabled={!monthlyPackage} onPress={() => setSel('monthly')} style={[styles.planCard, styles.selectedPlanCard, sel === 'monthly' && styles.activePlanShadow, { backgroundColor: '#FFFFFF', borderColor: sel === 'monthly' ? '#E4B9EE' : '#EAE5ED', opacity: monthlyPackage ? 1 : 0.65 }]}>
            {sel === 'monthly' && <LinearGradient pointerEvents="none" colors={['#FFFFFF', '#F3DDF7']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.activePlanGradient} />}
            <View style={[styles.radio, { borderColor: radioBorder, backgroundColor: sel === 'monthly' ? '#F2D8F4' : 'transparent' }]}>
              {sel === 'monthly' && <Ionicons name="checkmark" size={15} color="#153675" />}
            </View>
            <View style={styles.planDetails}>
              <Text style={[styles.planName, { color: cardText }]}>Monthly</Text>
              <Text style={[styles.planHint, { color: mutedCardText }]}>Renews monthly</Text>
            </View>
            <View style={styles.priceBlock}>
              <Text style={[styles.planPrice, { color: cardText }]}>{loading ? '…' : monthlyPackage?.product.priceString ?? '—'}</Text>
              <Text style={[styles.pricePeriod, { color: mutedCardText }]}>per month</Text>
            </View>
          </Pressable>
        </View>

        {!!billingError && <Text style={[styles.billingMessage, { color: muted }]}>{billingError}</Text>}
        <Pressable onPress={buySelectedPlan} disabled={!selectedPackage || loading || purchasing} style={[styles.ctaWrap, { opacity: selectedPackage && !loading && !purchasing ? 1 : 0.55 }]}>
          <LinearGradient colors={theme.dark ? ['#173E84', '#123775'] : ['#173C7A', '#123675']} style={styles.cta}>
            {purchasing ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.ctaText}>Continue to checkout</Text>}
          </LinearGradient>
        </Pressable>
        <Text style={styles.renewal}>{selectedPackage ? `Billed ${selectedPackage.product.priceString} ${sel === 'yearly' ? 'per year' : 'per month'} through Google Play.` : 'Subscription details appear here when plans are configured.'}</Text>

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
  plans: { gap: 14 },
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
  savingBadge: { position: 'absolute', right: 0, top: -28, backgroundColor: '#F1C9F2', borderRadius: 9, paddingHorizontal: 7, paddingVertical: 3 },
  savingText: { color: '#342246', fontSize: 9, fontWeight: '700' },
  ctaWrap: { marginHorizontal: 4, marginTop: 28, shadowColor: '#273B7C', shadowOpacity: 0.16, shadowRadius: 10, elevation: 4 },
  cta: { height: 58, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  ctaText: { color: '#FFFFFF', fontWeight: '700', fontSize: 15 },
  renewal: { color: '#282328', fontSize: 10, textAlign: 'center', marginTop: 22 },
  billingMessage: { textAlign: 'center', fontSize: 12, lineHeight: 18, marginTop: 16, marginHorizontal: 8 },
  footerSpacer: { flex: 1, minHeight: 38 },
  footerLinks: { flexDirection: 'row', justifyContent: 'center', gap: 19, paddingBottom: 4 },
  footerLink: { color: '#282328', fontSize: 10, textDecorationLine: 'underline' },
});

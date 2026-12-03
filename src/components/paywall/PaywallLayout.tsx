import React from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { SvgXml } from 'react-native-svg';
import { Text } from '../Typography';
import { Screen } from '../ui';
import { LegalDocumentModal } from '../LegalDocumentModal';
import { legalDocuments } from '../../assets/legalDocuments';
import { spineIconXml, spineLikeXml } from '../../assets/svgMarkup';
import { useTheme } from '../../theme/ThemeContext';

export const PAYWALL_COLORS = {
  ink: '#153675',
  cardText: '#24324C',
  mutedCardText: '#596B96',
  cardBorder: '#E4B9EE',
  success: '#2E7D4F',
  successBg: '#DDF3E4',
  error: '#C53E59',
} as const;

type Props = {
  children: React.ReactNode;
  onClose: () => void;
  onRestore: () => void;
  restoring: boolean;
  disabled: boolean;
};

/** Shared shell for the standard and discounted subscription screens. */
export function PaywallLayout({ children, onClose, onRestore, restoring, disabled }: Props) {
  const { height } = useWindowDimensions();
  const { theme } = useTheme();
  const [legal, setLegal] = React.useState<'termsOfService' | 'privacyPolicy' | null>(null);
  const ink = theme.dark ? '#F7F9FF' : PAYWALL_COLORS.ink;
  const footerInk = theme.dark ? '#DDE3F5' : '#282328';

  return (
    <Screen edges={['top', 'bottom']}>
      <SvgXml xml={spineLikeXml} width={250} height={394} style={[styles.spineArt, { opacity: theme.dark ? 0.34 : 1 }]} />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView
          contentContainerStyle={[styles.scrollContent, { minHeight: Math.max(580, height - 40) }]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.header}>
            <SvgXml xml={spineIconXml} width={83} height={58} accessibilityLabel="FineUrSpine Fitness" />
            <Pressable
              onPress={onClose}
              hitSlop={12}
              accessibilityRole="button"
              accessibilityLabel="Close"
              style={[styles.closeButton, { backgroundColor: theme.dark ? '#FFFFFF18' : '#FFFFFF88' }]}
            >
              <Ionicons name="close" size={17} color={ink} />
            </Pressable>
          </View>

          <Text accessibilityRole="header" style={[styles.title, { color: ink }]}>Care for your{'\n'}spine, every day.</Text>
          <View style={{ height: Math.min(110, Math.max(56, height * 0.1)) }} />

          {children}

          <View style={styles.footerSpacer} />
          <View style={styles.footerLinks}>
            <Pressable onPress={onRestore} disabled={disabled} accessibilityRole="button" style={styles.footerItem}>
              {restoring ? <ActivityIndicator size="small" color={footerInk} /> : null}
              <Text style={[styles.footerLink, { color: footerInk }]}>Restore purchase</Text>
            </Pressable>
            <Pressable onPress={() => setLegal('termsOfService')} accessibilityRole="link">
              <Text style={[styles.footerLink, { color: footerInk }]}>Terms</Text>
            </Pressable>
            <Pressable onPress={() => setLegal('privacyPolicy')} accessibilityRole="link">
              <Text style={[styles.footerLink, { color: footerInk }]}>Privacy</Text>
            </Pressable>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
      {legal && (
        <LegalDocumentModal
          visible
          title={legal === 'termsOfService' ? 'Terms of Service' : 'Privacy Policy'}
          html={legalDocuments[legal]}
          onClose={() => setLegal(null)}
        />
      )}
    </Screen>
  );
}

/** The highlighted plan card from the original design (white → pink gradient). */
export function PlanCard({ children }: { children: React.ReactNode }) {
  return (
    <View style={[paywallStyles.planCard, paywallStyles.planShadow]}>
      <LinearGradient pointerEvents="none" colors={['#FFFFFF', '#F3DDF7']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={paywallStyles.planGradient} />
      {children}
    </View>
  );
}

/** Dark blue primary button from the original design. */
export function PrimaryButton({ title, onPress, loading, disabled }: { title: string; onPress: () => void; loading?: boolean; disabled?: boolean }) {
  const { theme } = useTheme();
  const inactive = disabled || loading;
  return (
    <Pressable
      onPress={onPress}
      disabled={inactive}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!inactive, busy: !!loading }}
      style={[paywallStyles.ctaWrap, disabled && !loading && { opacity: 0.55 }]}
    >
      <LinearGradient colors={theme.dark ? ['#173E84', '#123775'] : ['#173C7A', '#123675']} style={paywallStyles.cta}>
        {loading ? <ActivityIndicator color="#FFFFFF" /> : <Text style={paywallStyles.ctaText}>{title}</Text>}
      </LinearGradient>
    </Pressable>
  );
}

export function Notice({ tone, text }: { tone: 'info' | 'error'; text: string }) {
  return (
    <Text accessibilityLiveRegion="polite" style={[paywallStyles.notice, { color: tone === 'error' ? PAYWALL_COLORS.error : PAYWALL_COLORS.mutedCardText }]}>
      {text}
    </Text>
  );
}

const styles = StyleSheet.create({
  scrollContent: { flexGrow: 1, paddingHorizontal: 14, paddingTop: 3, paddingBottom: 13 },
  spineArt: { position: 'absolute', top: 45, right: -5 },
  header: { height: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  closeButton: { width: 27, height: 27, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 32, lineHeight: 31, fontWeight: '700', letterSpacing: -0.65, marginTop: 30 },
  footerSpacer: { flex: 1, minHeight: 28 },
  footerLinks: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 19, paddingBottom: 4 },
  footerItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  footerLink: { fontSize: 11, textDecorationLine: 'underline' },
});

export const paywallStyles = StyleSheet.create({
  planCard: { borderRadius: 19, borderWidth: 1, borderColor: PAYWALL_COLORS.cardBorder, backgroundColor: '#FFFFFF', paddingHorizontal: 18, paddingVertical: 17 },
  planShadow: { shadowColor: '#4C1D95', shadowOpacity: 0.22, shadowRadius: 16, shadowOffset: { width: 0, height: 10 }, elevation: 6 },
  planGradient: { ...StyleSheet.absoluteFill, borderRadius: 18 },
  planRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  planName: { color: PAYWALL_COLORS.cardText, fontSize: 17, fontWeight: '700' },
  planPrice: { color: PAYWALL_COLORS.ink, fontSize: 30, fontWeight: '800', marginTop: 10, letterSpacing: -0.4 },
  planHint: { color: PAYWALL_COLORS.mutedCardText, fontSize: 12, marginTop: 4 },
  strike: { color: PAYWALL_COLORS.mutedCardText, fontSize: 15, marginTop: 10, textDecorationLine: 'line-through' },
  badge: { backgroundColor: PAYWALL_COLORS.successBg, borderRadius: 9, paddingHorizontal: 9, paddingVertical: 4 },
  badgeText: { color: PAYWALL_COLORS.success, fontSize: 11, fontWeight: '700', letterSpacing: 0.3 },
  sectionLabel: { color: PAYWALL_COLORS.ink, fontSize: 14, fontWeight: '600', marginTop: 22, marginBottom: 9 },
  ctaWrap: { marginHorizontal: 4, marginTop: 18, shadowColor: '#273B7C', shadowOpacity: 0.16, shadowRadius: 10, elevation: 4 },
  cta: { height: 58, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  ctaText: { color: '#FFFFFF', fontWeight: '700', fontSize: 15 },
  notice: { fontSize: 12, textAlign: 'center', marginTop: 12, lineHeight: 17 },
});

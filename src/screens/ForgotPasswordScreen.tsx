import React, { useState } from 'react';
import { Pressable, View } from 'react-native';
import { showAppAlert } from '../components/AppAlert';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '../components/Typography';
import { Button, Input, Logo, Screen } from '../components/ui';
import { useAuth } from '../store/AuthContext';
import { friendlyAuthError } from '../api/firebase';

export default function ForgotPasswordScreen({ navigation }: any) {
  const { resetPassword } = useAuth();
  const [email, setEmail] = useState(''); const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (!email) return showAppAlert('Enter your registered email');
    setBusy(true);
    try { await resetPassword(email.trim()); showAppAlert('Check your inbox', 'We sent you a reset link.', [{ text: 'OK', onPress: () => navigation.goBack() }]); }
    catch (e: any) { showAppAlert('Could not send link', friendlyAuthError(e)); }
    finally { setBusy(false); }
  };
  return (
    <Screen edges={['top', 'bottom']}>
      <View style={{ flex: 1, paddingHorizontal: 16, paddingTop: 7, paddingBottom: 15 }}>
        <View style={{ height: 42, justifyContent: 'center' }}>
          <Pressable onPress={() => navigation.goBack()} hitSlop={10} style={{ width: 32, height: 32, borderRadius: 16, borderWidth: 1, borderColor: '#000', alignItems: 'center', justifyContent: 'center' }}><Ionicons name="chevron-back" size={16} color="#000" /></Pressable>
          <View style={{ position: 'absolute', alignSelf: 'center' }}><Logo size={40} /></View>
        </View>
        <View style={{ alignItems: 'center', marginTop: 22 }}>
          <View style={{ width: 66, height: 66, borderRadius: 22, backgroundColor: 'rgba(255,255,255,0.35)', borderColor: 'rgba(255,255,255,0.85)', borderWidth: 1, alignItems: 'center', justifyContent: 'center', marginBottom: 18 }}><Ionicons name="lock-closed-outline" size={25} color="#103477" /></View>
          <Text style={{ color: '#090A12', fontSize: 23, fontWeight: '700', textAlign: 'center' }}>Reset Password</Text>
          <Text style={{ color: '#17141C', fontSize: 12, textAlign: 'center', lineHeight: 19, marginTop: 5, marginBottom: 18, paddingHorizontal: 12 }}>Create a new password and get back to your wellness journey.</Text>
        </View>
        <Text style={{ color: '#103477', fontSize: 12, fontWeight: '600', marginBottom: 7 }}>Email</Text>
        <Input icon="mail-outline" placeholder="Email address" keyboardType="email-address" value={email} onChangeText={setEmail} containerStyle={fieldStyle} />
        <Button title="Send Reset Link" onPress={submit} loading={busy} style={{ height: 50, borderRadius: 16, backgroundColor: '#103F8E', marginTop: 13 }} />
        <Text style={{ textAlign: 'center', marginTop: 'auto', paddingTop: 30, fontSize: 12, color: '#47434D' }}>Remember your password? <Text onPress={() => navigation.goBack()} style={{ color: '#103477', fontWeight: '700' }}>Sign In</Text></Text>
      </View>
    </Screen>
  );
}

const fieldStyle = { height: 50, borderRadius: 15, borderColor: 'rgba(255,255,255,0.98)', backgroundColor: '#FFFFFF', marginBottom: 14, shadowColor: '#4C1D95', shadowOpacity: 0.38, shadowRadius: 13, shadowOffset: { width: 0, height: 9 }, elevation: 7 } as const;

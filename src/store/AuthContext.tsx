import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signOut,
  User,
} from 'firebase/auth';
import { auth } from '../api/firebase';
import { Api, Profile } from '../api/endpoints';
import { CustomerInfo } from 'react-native-purchases';
import { hasActiveRevenueCatEntitlement, identifyRevenueCatUser } from '../services/revenueCat';

const Ctx = createContext<any>(null);

export const AuthProvider = ({ children }: { children: React.ReactNode }) => {
  const [loading, setLoading] = useState(true);
  const [fbUser, setFbUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [hasSubscription, setHasSubscription] = useState(false);
  const [developmentPaywallBypass, setDevelopmentPaywallBypass] = useState(false);
  const [forceLogin, setForceLogin] = useState(false);
  const registering = useRef(false);
  const googleLoginInProgress = useRef(false);

  useEffect(() => onAuthStateChanged(auth, async user => {
    setFbUser(user);
    if (!user) {
      setProfile(null);
      setHasSubscription(false);
      setLoading(false);
      return;
    }
    setLoading(true);
    await identifyRevenueCatUser(user.uid);
    setHasSubscription(await hasActiveRevenueCatEntitlement());
    // Google sign-in validates /auth/me in googleAuth before releasing the
    // navigator from its loading state.
    if (googleLoginInProgress.current) return;
    if (!registering.current) {
      try { setProfile(await Api.me()); }
      catch { setProfile(null); }
    }
    setLoading(false);
  }), []);

  const login = async (email: string, password: string) => {
    setForceLogin(false);
    await signInWithEmailAndPassword(auth, email, password);
  };

  const loginWithGoogle = async () => {
    setForceLogin(false);
    googleLoginInProgress.current = true;
    setLoading(true);
    try {
      // Load the native Google module only on demand. This lets the rest of
      // the app start in Expo Go, which does not include RNGoogleSignin.
      const { signInWithGoogle } = await import('../services/googleAuth');
      const verifiedProfile = await signInWithGoogle();
      if (verifiedProfile) setProfile(verifiedProfile);
      return Boolean(verifiedProfile);
    } finally {
      googleLoginInProgress.current = false;
      setLoading(false);
    }
  };

   const register = async (name: string, email: string, password: string) => {
    registering.current = true;
    try {
      await createUserWithEmailAndPassword(auth, email, password);
      if (auth.currentUser) await identifyRevenueCatUser(auth.currentUser.uid);
      const me = await Api.me();
      setProfile(name?.trim() ? await Api.setName(name.trim()) : me);
    } finally {
      registering.current = false;
    }
  };

  const resetPassword = (email: string) => sendPasswordResetEmail(auth, email);
  const logout = () => {
    setDevelopmentPaywallBypass(false);
    return signOut(auth);
  };
  const logoutToLogin = async () => {
    setForceLogin(true);
    setDevelopmentPaywallBypass(false);
    await signOut(auth);
  };
  const updateName = async (name: string) => setProfile(await Api.setName(name));

  const refreshSubscription = async (customerInfo?: CustomerInfo) => {
    const active = customerInfo
      ? Object.keys(customerInfo.entitlements.active).length > 0
      : await hasActiveRevenueCatEntitlement();
    setHasSubscription(active);
    return active;
  };

  const skipSubscriptionForDevelopment = () => {
    if (__DEV__) setDevelopmentPaywallBypass(true);
  };

  const deleteAccount = async () => {
    const user = auth.currentUser;
    if (!user) throw new Error('Please sign in again.');
    await user.getIdToken(true);
    try {
      await Api.deleteMe();
    } catch (error: any) {
      if (error?.code !== 'account_not_found') throw error;
    }
    await signOut(auth);
  };

  return (
    <Ctx.Provider value={{
      loading,
      token: fbUser ? fbUser.uid : null,
      hasSubscription: hasSubscription || (__DEV__ && developmentPaywallBypass),
      forceLogin,
      user: fbUser,
      profile,
      login,
      loginWithGoogle,
      register,
      resetPassword,
      logout,
      logoutToLogin,
      refreshSubscription,
      skipSubscriptionForDevelopment,
      updateName,
      deleteAccount,
    }}>
      {children}
    </Ctx.Provider>
  );
};

export const useAuth = () => useContext(Ctx);

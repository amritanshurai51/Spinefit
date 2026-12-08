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
import { CustomerInfo, PurchasesEntitlementInfo } from 'react-native-purchases';
import {
  activeEntitlement,
  customerInfoForUser,
  linkRevenueCatUser,
  resetRevenueCatUser,
} from '../services/revenueCat';

const Ctx = createContext<any>(null);

export const AuthProvider = ({ children }: { children: React.ReactNode }) => {
  const [loading, setLoading] = useState(true);
  const [fbUser, setFbUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [hasSubscription, setHasSubscription] = useState(false);
  // The active fineurspine_fitness entitlement (plan, renewal, store), or null.
  const [subscription, setSubscription] = useState<PurchasesEntitlementInfo | null>(null);
  const [forceLogin, setForceLogin] = useState(false);
  const registering = useRef(false);
  const googleLoginInProgress = useRef(false);

  const applyCustomerInfo = (customerInfo: CustomerInfo | null) => {
    const entitlement = customerInfo ? activeEntitlement(customerInfo) : null;
    setSubscription(entitlement);
    setHasSubscription(entitlement !== null);
    return entitlement !== null;
  };

  useEffect(() => onAuthStateChanged(auth, async user => {
    setFbUser(user);
    if (!user) {
      setProfile(null);
      setHasSubscription(false);
      setSubscription(null);
      setLoading(false);
      // Every sign-out path (and a launch with no user) detaches RevenueCat from
      // the previous account, so nothing can be bought or restored onto it.
      void resetRevenueCatUser();
      return;
    }
    setLoading(true);
    // Links RevenueCat to this Firebase UID first; no subscription if the link fails.
    applyCustomerInfo(await customerInfoForUser(user.uid));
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
      if (auth.currentUser) await linkRevenueCatUser(auth.currentUser.uid);
      const me = await Api.me();
      setProfile(name?.trim() ? await Api.setName(name.trim()) : me);
    } finally {
      registering.current = false;
    }
  };

  const resetPassword = (email: string) => sendPasswordResetEmail(auth, email);
  const logout = () => signOut(auth);
  const logoutToLogin = async () => {
    setForceLogin(true);
    await signOut(auth);
  };
  const updateName = async (name: string) => setProfile(await Api.setName(name));
  // Re-reads /auth/me, e.g. after a subscription sync. Keeps the old profile on errors.
  const refreshProfile = async () => {
    try { setProfile(await Api.me()); } catch {}
  };

  const refreshSubscription = async (customerInfo?: CustomerInfo) => {
    const user = auth.currentUser;
    if (customerInfo) return applyCustomerInfo(customerInfo);
    return applyCustomerInfo(user ? await customerInfoForUser(user.uid) : null);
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
    // Log RevenueCat out before signing out, so the SDK cannot recreate the
    // deleted account's customer.
    await resetRevenueCatUser();
    await signOut(auth);
  };

  return (
    <Ctx.Provider value={{
      loading,
      token: fbUser ? fbUser.uid : null,
      hasSubscription,
      subscription,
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
      refreshProfile,
      updateName,
      deleteAccount,
    }}>
      {children}
    </Ctx.Provider>
  );
};

export const useAuth = () => useContext(Ctx);

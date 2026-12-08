import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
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
import {
  customerInfoForUser,
  hasEntitlement,
  linkRevenueCatUser,
  resetRevenueCatUser,
} from '../services/revenueCat';
import { onReturnToForeground } from '../services/foregroundRefresh';
import { subscriptionStatus } from '../services/subscriptionStatus';

const Ctx = createContext<any>(null);

export const AuthProvider = ({ children }: { children: React.ReactNode }) => {
  const [loading, setLoading] = useState(true);
  const [fbUser, setFbUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  // The signed-in account's RevenueCat customer. Profile and the plans screen
  // both read the subscription from here, so they always agree.
  const [customerInfo, setCustomerInfo] = useState<CustomerInfo | null>(null);
  const [forceLogin, setForceLogin] = useState(false);
  const registering = useRef(false);
  const googleLoginInProgress = useRef(false);

  // Applies customer data read for `uid`, unless that account has signed out meanwhile.
  const applyCustomerInfo = (uid: string, info: CustomerInfo | null) => {
    if (auth.currentUser?.uid !== uid) return false;
    setCustomerInfo(info);
    return info ? hasEntitlement(info) : false;
  };

  useEffect(() => onAuthStateChanged(auth, async user => {
    setFbUser(user);
    if (!user) {
      setProfile(null);
      setCustomerInfo(null);
      setLoading(false);
      // Every sign-out path (and a launch with no user) detaches RevenueCat from
      // the previous account, so nothing can be bought or restored onto it.
      resetRevenueCatUser().catch(error => console.warn('Could not reset RevenueCat after sign-out:', error));
      return;
    }
    setLoading(true);
    // Links RevenueCat to this Firebase UID first; no subscription if the link fails.
    try {
      applyCustomerInfo(user.uid, await customerInfoForUser(user.uid));
    } catch (error) {
      console.warn('Could not read the subscription at sign-in:', error);
      applyCustomerInfo(user.uid, null);
    }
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

  /**
   * Updates the subscription. Pass the CustomerInfo a purchase, restore or plan
   * change returned, or nothing to read it from RevenueCat (`fresh` skips the
   * SDK cache). A failed read keeps the last known state.
   */
  const refreshSubscription = async (info?: CustomerInfo, options: { fresh?: boolean } = {}) => {
    const user = auth.currentUser;
    if (!user) return false;
    if (info) return applyCustomerInfo(user.uid, info);
    const latest = await customerInfoForUser(user.uid, options);
    if (!latest) return false;
    return applyCustomerInfo(user.uid, latest);
  };

  // Back from Google Play's (or Apple's) subscription page, or any return to the
  // app: re-read the subscription, since it may have been cancelled, renewed,
  // changed or refunded meanwhile.
  useEffect(() => {
    const listener = onReturnToForeground(() => {
      if (!auth.currentUser) return;
      refreshSubscription(undefined, { fresh: true })
        .catch(error => console.warn('Could not refresh the subscription:', error));
    }, AppState.currentState);
    const subscription = AppState.addEventListener('change', listener);
    return () => subscription.remove();
  }, []);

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
      hasSubscription: customerInfo ? hasEntitlement(customerInfo) : false,
      customerInfo,
      subscription: subscriptionStatus(customerInfo),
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

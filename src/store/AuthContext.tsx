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
import {
  hasActiveRevenueCatEntitlement,
  hasEntitlement,
  linkRevenueCatUser,
  resetRevenueCatUser,
} from '../services/revenueCat';

const Ctx = createContext<any>(null);

export const AuthProvider = ({ children }: { children: React.ReactNode }) => {
  const [loading, setLoading] = useState(true);
  const [fbUser, setFbUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [hasSubscription, setHasSubscription] = useState(false);
  const [forceLogin, setForceLogin] = useState(false);
  const registering = useRef(false);
  const googleLoginInProgress = useRef(false);

  useEffect(() => onAuthStateChanged(auth, async user => {
    setFbUser(user);
    if (!user) {
      setProfile(null);
      setHasSubscription(false);
      setLoading(false);
      // Every sign-out path (and a launch with no user) detaches RevenueCat from
      // the previous account, so nothing can be bought or restored onto it.
      void resetRevenueCatUser();
      return;
    }
    setLoading(true);
    // Links RevenueCat to this Firebase UID first; false if the link fails.
    setHasSubscription(await hasActiveRevenueCatEntitlement(user.uid));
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

  const refreshSubscription = async (customerInfo?: CustomerInfo) => {
    const user = auth.currentUser;
    const active = customerInfo
      ? hasEntitlement(customerInfo)
      : user ? await hasActiveRevenueCatEntitlement(user.uid) : false;
    setHasSubscription(active);
    return active;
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
      updateName,
      deleteAccount,
    }}>
      {children}
    </Ctx.Provider>
  );
};

export const useAuth = () => useContext(Ctx);

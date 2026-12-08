export const BASE_URL = 'https://spinefit-production-3e5d7a3e.up.railway.app';
export const PRIVACY_POLICY_URL = 'https://sites.google.com/view/fineurspine-privacy-policy/home';

// Subscription enforcement stays off during testing: signed-in users reach the
// app without an active RevenueCat entitlement. Set to true only when paid
// access is rolled out (the backend's ACCESS_ENFORCEMENT decides content access).
export const ENFORCE_SUBSCRIPTION = false;

// RevenueCat public SDK keys are safe to include in the client app.
// Never use the Test Store key in a release build.
export const REVENUECAT_TEST_STORE_KEY = 'test_kLhpFKTniMvhjLIuOlpzPJmPGKh';
// The RevenueCat entitlement every subscription plan unlocks.
export const REVENUECAT_ENTITLEMENT_ID = 'fineurspine_fitness';
export const REVENUECAT_GOOGLE_PLAY_KEY = 'goog_jtdtrVgMPjVmZoEUYUlBVgPgLpo';

export const firebaseConfig = {
  apiKey: 'AIzaSyBj8C8JZIseHsLbplZZdDOeTkUzutGr0Ag',
  authDomain: 'fitnessapp-969b6.firebaseapp.com',
  projectId: 'fitnessapp-969b6',
  storageBucket: 'fitnessapp-969b6.firebasestorage.app',
  messagingSenderId: '545153519902',
  appId: '1:545153519902:web:dacecefbebe88e30ff390f',
  measurementId: 'G-GTH9B4LX7Y',
};

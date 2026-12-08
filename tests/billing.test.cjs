// Billing logic tests: run with `npm run test:billing` (Node 24).
//
// They load the app's real TypeScript modules (transpiled on the fly with the
// project's TypeScript) against a fake RevenueCat SDK and a fake API client.
// The fake SDK uses RevenueCat's own error codes and replacement modes, and the
// exact error objects the Test Store returns in Expo Go for a failed or
// cancelled purchase. Nothing here calls RevenueCat, Firebase or the backend.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const ts = require('typescript');
const { PURCHASES_ERROR_CODE, STORE_REPLACEMENT_MODE } = require('@revenuecat/purchases-typescript-internal');

for (const ext of ['.ts', '.tsx']) {
  require.extensions[ext] = (module, filename) => {
    const { outputText } = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
      fileName: filename,
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true, jsx: ts.JsxEmit.React },
    });
    module._compile(outputText, filename);
  };
}

// ---- Fakes -----------------------------------------------------------------

const ENTITLEMENT = 'fineurspine_fitness';
const sdk = {
  appUserID: '$RCAnonymousID:launch',
  customers: {},          // RevenueCat's server side: appUserID → { entitlement, subscriptions, managementURL }
  cache: {},              // the SDK's cached CustomerInfo per appUserID, like the real SDK
  log: [],                // calls in order, with the App User ID at the time
  logInError: null,
  logInSwitchesTo: null,  // simulate an SDK that ends up on another ID
  customerInfoError: null,
  purchase: null,         // (pkg, changeInfo) → Promise<entitlement | null>, or throws
  escapedRejections: [],  // rejections the SDK starts without awaiting: unhandled in the app
  reset() {
    Object.assign(this, { appUserID: '$RCAnonymousID:launch', customers: {}, cache: {}, log: [], logInError: null, logInSwitchesTo: null, customerInfoError: null, purchase: null, escapedRejections: [] });
  },
};
// CustomerInfo as RevenueCat shapes it: entitlements.all keeps past entitlements,
// entitlements.active only the current ones.
const buildCustomerInfo = ({ entitlement: ent = null, subscriptions = {}, managementURL = null } = {}) => ({
  entitlements: {
    all: ent ? { [ent.identifier]: ent } : {},
    active: ent && ent.isActive ? { [ent.identifier]: ent } : {},
  },
  subscriptionsByProductIdentifier: subscriptions,
  managementURL,
});
const customerInfo = id => buildCustomerInfo(sdk.customers[id] ?? {});
const entitlement = (productIdentifier, productPlanIdentifier, store, identifier = ENTITLEMENT, extra = {}) => ({
  identifier, productIdentifier, productPlanIdentifier, store, isActive: true, willRenew: true,
  originalPurchaseDate: '2026-12-08T10:00:00Z', latestPurchaseDate: '2026-12-12T00:00:00Z',
  expirationDate: '2027-01-12T00:00:00Z', isSandbox: true,
  unsubscribeDetectedAt: null, billingIssueDetectedAt: null, periodType: 'NORMAL',
  ...extra,
});
const subscriptionRecord = (productIdentifier, productPlanIdentifier, extra = {}) => ({
  productIdentifier, productPlanIdentifier, purchaseDate: '2026-12-12T00:00:00Z',
  originalPurchaseDate: '2026-12-08T10:00:00Z', expiresDate: '2027-01-12T00:00:00Z',
  store: 'PLAY_STORE', isSandbox: true, isActive: true, willRenew: true,
  unsubscribeDetectedAt: null, billingIssuesDetectedAt: null, gracePeriodExpiresDate: null,
  refundedAt: null, managementURL: 'https://play.google.com/store/account/subscriptions',
  ...extra,
});

class FakePurchases {
  static PURCHASES_ERROR_CODE = PURCHASES_ERROR_CODE;
  static STORE_REPLACEMENT_MODE = STORE_REPLACEMENT_MODE;
  static configure() { sdk.log.push(['configure']); }
  static async isConfigured() { return true; }
  static async getAppUserID() { return sdk.appUserID; }
  static async isAnonymous() { return sdk.appUserID.startsWith('$RCAnonymousID:'); }
  static async logIn(id) {
    sdk.log.push(['logIn', id]);
    if (sdk.logInError) throw sdk.logInError;
    sdk.appUserID = sdk.logInSwitchesTo ?? id;
    sdk.cache[sdk.appUserID] = customerInfo(sdk.appUserID);
    return { customerInfo: sdk.cache[sdk.appUserID], created: false };
  }
  static async logOut() {
    sdk.log.push(['logOut', sdk.appUserID]);
    if (sdk.appUserID.startsWith('$RCAnonymousID:')) throw { code: PURCHASES_ERROR_CODE.LOG_OUT_ANONYMOUS_USER_ERROR };
    sdk.appUserID = `$RCAnonymousID:${sdk.log.length}`;
    return customerInfo(sdk.appUserID);
  }
  static async getCustomerInfo() {
    if (sdk.customerInfoError) throw sdk.customerInfoError;
    // Preview API Mode (purchases-js) has no CustomerInfo cache: every read asks RevenueCat.
    if (previewMode()) return customerInfo(sdk.appUserID);
    // Native SDK: served from the cache when present, for a few minutes.
    sdk.cache[sdk.appUserID] ??= customerInfo(sdk.appUserID);
    return sdk.cache[sdk.appUserID];
  }
  static async invalidateCustomerInfoCache() {
    sdk.log.push(['invalidateCustomerInfoCache', sdk.appUserID]);
    if (previewMode()) {
      // react-native-purchases 10.16, purchases.js: `RNPurchases.invalidateCustomerInfoCache();`
      // without await. In Preview API Mode that is the browser module's async method, which
      // throws methodNotSupportedOnWeb. The caller's promise resolves; the rejection escapes.
      (async () => { throw new Error('invalidateCustomerInfoCache is not supported on web platform.'); })()
        .catch(error => sdk.escapedRejections.push(error));
      return;
    }
    delete sdk.cache[sdk.appUserID];
  }
  static async purchasePackage(pkg, upgradeInfo, changeInfo) {
    const buyer = sdk.appUserID;
    sdk.log.push(['purchasePackage', buyer, pkg.product.identifier, changeInfo ?? null]);
    const granted = await sdk.purchase(pkg, changeInfo);
    sdk.customers[buyer] = { ...(sdk.customers[buyer] ?? {}), entitlement: granted };
    sdk.cache[buyer] = customerInfo(buyer);
    return { productIdentifier: pkg.product.identifier, customerInfo: sdk.cache[buyer] };
  }
  static async restorePurchases() {
    sdk.log.push(['restorePurchases', sdk.appUserID]);
    sdk.cache[sdk.appUserID] = customerInfo(sdk.appUserID);
    return sdk.cache[sdk.appUserID];
  }
}

const platform = { OS: 'android' };
// A native build has NativeModules.RNPurchases; Expo Go does not (Preview API Mode).
const nativeModules = { RNPurchases: {} };
const previewMode = () => platform.OS === 'web' || !nativeModules.RNPurchases;
const apiCalls = [];
let apiResponder = async () => ({});
class FakeApiError extends Error {
  constructor(status, body) {
    super(body?.detail ?? 'Something went wrong');
    this.status = status;
    this.code = body?.code ?? 'unknown';
    this.detail = body?.detail ?? 'Something went wrong';
  }
}
const fakes = {
  'react-native': { Platform: platform, NativeModules: nativeModules },
  'react-native-purchases': { __esModule: true, default: FakePurchases },
  './client': { api: async (...args) => { apiCalls.push(args); return apiResponder(...args); }, ApiError: FakeApiError },
};
const load = Module._load;
Module._load = function (request, ...rest) {
  return Object.prototype.hasOwnProperty.call(fakes, request) ? fakes[request] : load.call(this, request, ...rest);
};

// The service logs expected failures (offline link, unreadable customer) with console.warn.
const warnings = [];
console.warn = (...args) => { warnings.push(args); };

globalThis.__DEV__ = false;
const plans = require('../src/services/subscriptionPlans.ts');
const lifecycle = require('../src/services/subscriptionStatus.ts');
const foreground = require('../src/services/foregroundRefresh.ts');
const rc = require('../src/services/revenueCat.ts');
const billing = require('../src/api/billing.ts');

// The current offering, as RevenueCat returns it for each store (checked 2026-12-08).
const pkg = (packageType, identifier, subscriptionPeriod, priceString, currencyCode) => ({
  identifier: `$rc_${packageType.toLowerCase()}`, packageType,
  product: { identifier, subscriptionPeriod, priceString, currencyCode, price: 0 },
});
const play = {
  monthly: pkg('MONTHLY', 'fineurspine_premium:monthly', 'P1M', '₹799.00', 'INR'),
  quarterly: pkg('THREE_MONTH', 'fineurspine_premium:quarterly', 'P3M', '₹1,999.00', 'INR'),
  halfYearly: pkg('SIX_MONTH', 'fineurspine_premium:half-yearly', 'P6M', '₹3,499.00', 'INR'),
  annual: pkg('ANNUAL', 'fineurspine_premium:annual', 'P1Y', '₹5,999.00', 'INR'),
};
const testStore = {
  monthly: pkg('MONTHLY', 'monthly_subscription_1', 'P1M', '$4.29', 'USD'),
  annual: pkg('ANNUAL', 'annual_subscription_1', 'P1Y', '$29.99', 'USD'),
};
const grants = ent => async () => ent;
const rejectsWith = error => async () => { throw error; };

test.beforeEach(() => {
  sdk.reset();
  apiCalls.length = 0;
  globalThis.__DEV__ = false;
  platform.OS = 'android';
  nativeModules.RNPurchases = {};
});

// ---- Plans and prices --------------------------------------------------------

test('billing periods come from the store period', () => {
  assert.equal(plans.billingPeriodLabel('P1M'), 'per month');
  assert.equal(plans.billingPeriodLabel('P3M'), 'every 3 months');
  assert.equal(plans.billingPeriodLabel('P6M'), 'every 6 months');
  assert.equal(plans.billingPeriodLabel('P1Y'), 'per year');
  assert.equal(plans.billingPeriodLabel('P12M'), 'per year');
  assert.equal(plans.billingPeriodLabel(null), null);
  assert.equal(plans.billingPeriodLabel('weird'), null);
});

test('all four packages map to the four plans, in both stores', () => {
  const mapped = plans.packagesByPlan(Object.values(play).reverse());
  assert.deepEqual(Object.keys(mapped).sort(), ['annual', 'halfYearly', 'monthly', 'quarterly']);
  assert.equal(mapped.halfYearly.product.identifier, 'fineurspine_premium:half-yearly');
  const test = plans.packagesByPlan(Object.values(testStore));
  assert.equal(test.annual.product.priceString, '$29.99');
});

test('the source has no hardcoded INR prices or exact-price checks', () => {
  const screen = fs.readFileSync(require.resolve('../src/screens/PlansScreen.tsx'), 'utf8');
  for (const banned of ['₹', 'amountPaise', "currencyCode === 'INR'"]) assert.ok(!screen.includes(banned), banned);
  const endpoints = fs.readFileSync(require.resolve('../src/api/endpoints.ts'), 'utf8');
  assert.ok(!endpoints.includes('₹'), 'no prototype price list');
});

test('an active entitlement is matched to its plan in both stores', () => {
  const mapped = plans.packagesByPlan(Object.values(play));
  assert.equal(plans.currentPlanId(mapped, entitlement('fineurspine_premium', 'quarterly', 'PLAY_STORE')), 'quarterly');
  assert.equal(plans.currentPlanId(mapped, entitlement('fineurspine_premium:annual', null, 'PLAY_STORE')), 'annual');
  assert.equal(plans.currentPlanId(plans.packagesByPlan(Object.values(testStore)), entitlement('annual_subscription_1', null, 'TEST_STORE')), 'annual');
  assert.equal(plans.currentPlanId(mapped, null), null);
});

test('checkout button never starts a second subscription', () => {
  const base = { signedIn: true, hasPackage: true, subscribed: false, isCurrentPlan: false, canSwitchInPlace: false };
  assert.equal(plans.checkoutAction({ ...base, signedIn: false }), 'sign_in');
  assert.equal(plans.checkoutAction(base), 'buy');
  assert.equal(plans.checkoutAction({ ...base, hasPackage: false }), 'unavailable');
  assert.equal(plans.checkoutAction({ ...base, subscribed: true, isCurrentPlan: true }), 'manage');
  assert.equal(plans.checkoutAction({ ...base, subscribed: true, canSwitchInPlace: true }), 'switch');
  assert.equal(plans.checkoutAction({ ...base, subscribed: true }), 'manage_elsewhere');
});

// ---- Identity ----------------------------------------------------------------

test('linking logs in with the Firebase UID and confirms it', async () => {
  assert.equal(await rc.linkRevenueCatUser('uid-A'), true);
  assert.equal(sdk.appUserID, 'uid-A');
  assert.deepEqual(sdk.log.filter(([name]) => name === 'logIn'), [['logIn', 'uid-A']]);
});

test('a failed or wrong link blocks purchases and restores', async () => {
  sdk.logInError = new Error('offline');
  sdk.purchase = grants(entitlement('fineurspine_premium', 'monthly', 'PLAY_STORE'));
  assert.deepEqual(await rc.purchaseForUser('uid-A', play.monthly), { status: 'not_linked' });
  assert.deepEqual(await rc.restoreForUser('uid-A'), { status: 'not_linked' });
  sdk.logInError = null;
  sdk.logInSwitchesTo = 'uid-OTHER';
  assert.deepEqual(await rc.purchaseForUser('uid-A', play.monthly), { status: 'not_linked' });
  assert.ok(!sdk.log.some(([name]) => name === 'purchasePackage' || name === 'restorePurchases'));
});

test('sign-out logs RevenueCat out; an anonymous SDK is left alone', async () => {
  await rc.linkRevenueCatUser('uid-A');
  await rc.resetRevenueCatUser();
  assert.ok(sdk.appUserID.startsWith('$RCAnonymousID:'));
  const before = sdk.log.length;
  await rc.resetRevenueCatUser();
  assert.equal(sdk.log.length, before, 'no logOut call for an anonymous user');
});

test('account switching: A signs out during a purchase, B buys; nothing lands on the wrong account', async () => {
  let finishPurchaseA;
  sdk.purchase = () => new Promise(resolve => { finishPurchaseA = resolve; });
  const purchaseA = rc.purchaseForUser('uid-A', play.monthly);
  await new Promise(resolve => setImmediate(resolve));
  // A signs out while Google Play's dialog is still open.
  const signOut = rc.resetRevenueCatUser();
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(!sdk.log.some(([name]) => name === 'logOut'), 'logOut waits for the purchase in progress');
  finishPurchaseA(entitlement('fineurspine_premium', 'monthly', 'PLAY_STORE'));
  assert.equal((await purchaseA).status, 'success');
  await signOut;
  sdk.purchase = grants(entitlement('fineurspine_premium', 'annual', 'PLAY_STORE'));
  assert.equal((await rc.purchaseForUser('uid-B', play.annual)).status, 'success');
  const purchases = sdk.log.filter(([name]) => name === 'purchasePackage').map(([, buyer, product]) => [buyer, product]);
  assert.deepEqual(purchases, [['uid-A', 'fineurspine_premium:monthly'], ['uid-B', 'fineurspine_premium:annual']]);
  assert.equal(sdk.customers['uid-B'].entitlement.productPlanIdentifier, 'annual');
  assert.equal(sdk.customers['uid-A'].entitlement.productPlanIdentifier, 'monthly');
  const order = sdk.log.map(([name]) => name).filter(name => ['logIn', 'logOut', 'purchasePackage'].includes(name));
  assert.deepEqual(order, ['logIn', 'purchasePackage', 'logOut', 'logIn', 'purchasePackage']);
});

// ---- Purchases (outcomes as the Test Store and Google Play report them) ------

test('successful purchase unlocks fineurspine_fitness', async () => {
  globalThis.__DEV__ = true;
  sdk.purchase = grants(entitlement('monthly_subscription_1', null, 'TEST_STORE'));
  const outcome = await rc.purchaseForUser('uid-A', testStore.monthly);
  assert.equal(outcome.status, 'success');
  assert.equal(rc.activeEntitlement(outcome.customerInfo).productIdentifier, 'monthly_subscription_1');
  assert.deepEqual(sdk.log.find(([name]) => name === 'purchasePackage'), ['purchasePackage', 'uid-A', 'monthly_subscription_1', null]);
});

test('a purchase that unlocks only another entitlement is not treated as active', async () => {
  sdk.purchase = grants(entitlement('monthly', null, 'TEST_STORE', 'some_other_entitlement'));
  assert.equal((await rc.purchaseForUser('uid-A', testStore.monthly)).status, 'not_entitled');
});

test('Test Store "failed purchase" is reported as a failure with its message', async () => {
  sdk.purchase = rejectsWith({ code: PURCHASES_ERROR_CODE.PRODUCT_NOT_AVAILABLE_FOR_PURCHASE_ERROR, userCancelled: false, message: 'Test purchase failure: no real transaction occurred' });
  assert.deepEqual(await rc.purchaseForUser('uid-A', testStore.monthly), { status: 'failed', message: 'Test purchase failure: no real transaction occurred' });
});

test('Test Store "cancel" is a silent cancellation', async () => {
  sdk.purchase = rejectsWith({ code: PURCHASES_ERROR_CODE.PURCHASE_CANCELLED_ERROR, userCancelled: true, message: 'User cancelled purchase.' });
  assert.deepEqual(await rc.purchaseForUser('uid-A', testStore.monthly), { status: 'cancelled' });
});

test('Google Play pending payment is reported as pending', async () => {
  sdk.purchase = rejectsWith({ code: PURCHASES_ERROR_CODE.PAYMENT_PENDING_ERROR, userCancelled: false, message: 'pending' });
  assert.deepEqual(await rc.purchaseForUser('uid-A', play.monthly), { status: 'pending' });
});

test('restore finds the subscription or reports none, on the linked account', async () => {
  assert.equal((await rc.restoreForUser('uid-A')).status, 'nothing_to_restore');
  sdk.customers['uid-A'] = { entitlement: entitlement('fineurspine_premium', 'annual', 'PLAY_STORE') };
  const outcome = await rc.restoreForUser('uid-A');
  assert.equal(outcome.status, 'restored');
  assert.deepEqual(sdk.log.filter(([name]) => name === 'restorePurchases'), [['restorePurchases', 'uid-A'], ['restorePurchases', 'uid-A']]);
});

// ---- Existing subscriptions ---------------------------------------------------

test('the same plan again never opens the store', async () => {
  sdk.customers['uid-A'] = { entitlement: entitlement('fineurspine_premium', 'monthly', 'PLAY_STORE') };
  sdk.purchase = grants(null);
  assert.equal((await rc.purchaseForUser('uid-A', play.monthly)).status, 'already_subscribed');
  assert.ok(!sdk.log.some(([name]) => name === 'purchasePackage'));
});

test('Google Play: another base plan needs confirmation, then replaces in place', async () => {
  sdk.customers['uid-A'] = { entitlement: entitlement('fineurspine_premium', 'monthly', 'PLAY_STORE') };
  sdk.purchase = grants(entitlement('fineurspine_premium', 'annual', 'PLAY_STORE'));
  assert.equal((await rc.purchaseForUser('uid-A', play.annual)).status, 'switch_required');
  assert.ok(!sdk.log.some(([name]) => name === 'purchasePackage'));
  const outcome = await rc.purchaseForUser('uid-A', play.annual, { confirmedSwitch: true });
  assert.equal(outcome.status, 'success');
  const [, buyer, product, changeInfo] = sdk.log.find(([name]) => name === 'purchasePackage');
  assert.equal(buyer, 'uid-A');
  assert.equal(product, 'fineurspine_premium:annual');
  assert.deepEqual(changeInfo, { oldProductIdentifier: 'fineurspine_premium', replacementMode: STORE_REPLACEMENT_MODE.WITH_TIME_PRORATION });
});

test('Test Store (Expo Go) subscription: another plan is never bought on top', async () => {
  globalThis.__DEV__ = true;
  sdk.customers['uid-A'] = { entitlement: entitlement('monthly_subscription_1', null, 'TEST_STORE') };
  sdk.purchase = grants(entitlement('annual_subscription_1', null, 'TEST_STORE'));
  assert.equal((await rc.purchaseForUser('uid-A', testStore.annual, { confirmedSwitch: true })).status, 'manage_elsewhere');
  assert.ok(!sdk.log.some(([name]) => name === 'purchasePackage'));
});

test('an App Store subscription is managed there, even on a Play build', async () => {
  sdk.customers['uid-A'] = { entitlement: entitlement('com.fineurspinefitness.monthly', null, 'APP_STORE') };
  sdk.purchase = grants(null);
  assert.equal((await rc.purchaseForUser('uid-A', play.annual, { confirmedSwitch: true })).status, 'manage_elsewhere');
});

test('if the current subscription cannot be read, nothing is bought', async () => {
  sdk.customerInfoError = new Error('offline');
  sdk.purchase = grants(entitlement('fineurspine_premium', 'monthly', 'PLAY_STORE'));
  assert.equal((await rc.purchaseForUser('uid-A', play.monthly)).status, 'failed');
  assert.ok(!sdk.log.some(([name]) => name === 'purchasePackage'));
});

// ---- Backend sync ----------------------------------------------------------------

test('sync posts the reason and tolerates the deployed backend (404 Not Found)', async () => {
  apiResponder = async () => { throw new FakeApiError(404, { detail: 'Not Found' }); };
  assert.deepEqual(await billing.syncSubscription('purchase'), { status: 'unsupported' });
  assert.deepEqual(apiCalls[0], ['POST', '/subscriptions/sync', { reason: 'purchase' }]);
});

test('sync maps the new backend\'s errors', async () => {
  apiResponder = async () => { throw new FakeApiError(503, { code: 'billing_not_configured' }); };
  assert.equal((await billing.syncSubscription('restore')).status, 'not_configured');
  apiResponder = async () => { throw new FakeApiError(404, { code: 'profile_missing' }); };
  assert.equal((await billing.syncSubscription('restore')).status, 'failed');
  apiResponder = async () => { throw new FakeApiError(429, { code: 'rate_limited' }); };
  assert.equal((await billing.syncSubscription('restore')).status, 'retry_later');
});

test('background sync retries once, and only for the same account', async () => {
  let calls = 0;
  apiResponder = async () => {
    calls += 1;
    if (calls === 1) throw new FakeApiError(502, { code: 'billing_unavailable' });
    return { entitlement_id: ENTITLEMENT, active: true };
  };
  let synced = null;
  const outcome = await billing.syncSubscriptionInBackground('purchase', () => true, result => { synced = result; }, 0);
  assert.equal(outcome.status, 'synced');
  assert.equal(synced.entitlement_id, ENTITLEMENT);
  calls = 0;
  const switched = await billing.syncSubscriptionInBackground('purchase', () => false, () => assert.fail('must not run'), 0);
  assert.equal(switched.status, 'retry_later');
  assert.equal(calls, 1);
});

// ---- Subscription lifecycle (derived from CustomerInfo; simulated data) -------

const NOW = Date.parse('2026-12-29T00:00:00Z'); // 14 days before 2027-01-12
const DAY = 86_400_000;
const playMonthly = extra => entitlement('fineurspine_premium', 'monthly', 'PLAY_STORE', ENTITLEMENT, extra);

test('never subscribed: none', () => {
  const status = lifecycle.subscriptionStatus(buildCustomerInfo());
  assert.equal(status.state, 'none');
  assert.equal(status.entitled, false);
  assert.equal(lifecycle.subscriptionStatus(null).state, 'none');
});

test('active and renewing: next renewal date, start date, days left', () => {
  const status = lifecycle.subscriptionStatus(buildCustomerInfo({ entitlement: playMonthly() }), NOW);
  assert.equal(status.state, 'active');
  assert.equal(status.entitled, true);
  assert.equal(status.renewsAt, '2027-01-12T00:00:00Z');
  assert.equal(status.startedAt, '2026-12-08T10:00:00Z');
  assert.equal(status.willRenew, true);
  assert.equal(status.msRemaining, 14 * DAY);
});

test('auto-renewal cancelled: still entitled until the period ends, not expired', () => {
  const ent = playMonthly({ willRenew: false, unsubscribeDetectedAt: '2026-12-20T00:00:00Z' });
  const status = lifecycle.subscriptionStatus(buildCustomerInfo({ entitlement: ent }), NOW);
  assert.equal(status.state, 'cancelled');
  assert.equal(status.entitled, true);
  assert.equal(status.accessUntil, '2027-01-12T00:00:00Z');
  assert.equal(status.renewsAt, null);
});

test('expired: uses entitlements.all to tell it apart from never subscribed', () => {
  const ent = playMonthly({ isActive: false, willRenew: false, expirationDate: '2026-12-20T00:00:00Z', unsubscribeDetectedAt: '2026-12-10T00:00:00Z' });
  const status = lifecycle.subscriptionStatus(buildCustomerInfo({ entitlement: ent }), NOW);
  assert.equal(status.state, 'expired');
  assert.equal(status.entitled, false);
  assert.equal(status.endedAt, '2026-12-20T00:00:00Z');
});

test('billing problem in a grace period: still entitled, access until the grace end', () => {
  const ent = playMonthly({ billingIssueDetectedAt: '2027-01-12T00:05:00Z' });
  const subs = { 'fineurspine_premium': subscriptionRecord('fineurspine_premium', 'monthly', { billingIssuesDetectedAt: '2027-01-12T00:05:00Z', gracePeriodExpiresDate: '2027-01-19T00:00:00Z' }) };
  const status = lifecycle.subscriptionStatus(buildCustomerInfo({ entitlement: ent, subscriptions: subs }), Date.parse('2027-01-13T00:00:00Z'));
  assert.equal(status.state, 'billing_issue');
  assert.equal(status.entitled, true);
  assert.equal(status.accessUntil, '2027-01-19T00:00:00Z');
  assert.equal(status.msRemaining, 6 * DAY);
});

test('billing problem on account hold: not entitled, but not "expired" while the store retries', () => {
  const ent = playMonthly({ isActive: false, expirationDate: '2027-01-12T00:00:00Z', billingIssueDetectedAt: '2027-01-12T00:05:00Z' });
  const status = lifecycle.subscriptionStatus(buildCustomerInfo({ entitlement: ent }), Date.parse('2027-01-25T00:00:00Z'));
  assert.equal(status.state, 'billing_issue');
  assert.equal(status.entitled, false);
});

test('a billing problem that ended in cancellation is expired', () => {
  const ent = playMonthly({ isActive: false, willRenew: false, unsubscribeDetectedAt: '2027-02-12T00:00:00Z', billingIssueDetectedAt: '2027-01-12T00:05:00Z' });
  assert.equal(lifecycle.subscriptionStatus(buildCustomerInfo({ entitlement: ent }), NOW).state, 'expired');
});

test('refunded only when RevenueCat reports refundedAt; a revoked entitlement without it is expired', () => {
  const ended = playMonthly({ isActive: false, willRenew: false, expirationDate: '2026-12-15T00:00:00Z' });
  const refundedSubs = { 'fineurspine_premium:monthly': subscriptionRecord('fineurspine_premium:monthly', 'monthly', { isActive: false, refundedAt: '2026-12-15T00:00:00Z' }) };
  const refunded = lifecycle.subscriptionStatus(buildCustomerInfo({ entitlement: ended, subscriptions: refundedSubs }), NOW);
  assert.equal(refunded.state, 'refunded');
  assert.equal(refunded.refundedAt, '2026-12-15T00:00:00Z');
  const revoked = lifecycle.subscriptionStatus(buildCustomerInfo({ entitlement: ended, subscriptions: { 'fineurspine_premium': subscriptionRecord('fineurspine_premium', 'monthly', { isActive: false }) } }), NOW);
  assert.equal(revoked.state, 'expired');
});

test('a refund on another base plan is not attributed to this one', () => {
  const ended = playMonthly({ isActive: false, willRenew: false, expirationDate: '2026-12-15T00:00:00Z' });
  const otherPlan = { 'fineurspine_premium:annual': subscriptionRecord('fineurspine_premium:annual', 'annual', { refundedAt: '2026-11-01T00:00:00Z' }) };
  assert.equal(lifecycle.subscriptionStatus(buildCustomerInfo({ entitlement: ended, subscriptions: otherPlan }), NOW).state, 'expired');
});

test('access granted in RevenueCat (promotional) is active, never "cancelled"', () => {
  const grant = entitlement('rc_promo_fineurspine_fitness_monthly', null, 'PROMOTIONAL', ENTITLEMENT, { willRenew: false });
  const status = lifecycle.subscriptionStatus(buildCustomerInfo({ entitlement: grant }), NOW);
  assert.equal(status.state, 'active');
  assert.equal(status.renewsAt, null);
  assert.equal(status.accessUntil, '2027-01-12T00:00:00Z');
});

test('another entitlement never counts as a SpineFit subscription', () => {
  const other = entitlement('monthly', null, 'TEST_STORE', 'some_other_entitlement');
  assert.equal(lifecycle.subscriptionStatus(buildCustomerInfo({ entitlement: other }), NOW).state, 'none');
});

test('Test Store subscription: one product ID, management URL may be missing', () => {
  const ent = entitlement('quarterly_subscription_1', null, 'TEST_STORE');
  const status = lifecycle.subscriptionStatus(buildCustomerInfo({ entitlement: ent }), NOW);
  assert.equal(status.state, 'active');
  assert.equal(status.store, 'TEST_STORE');
  assert.equal(status.managementURL, null);
});

// ---- Refresh behaviour (fake SDK with a cache like RevenueCat's) ---------------

test('back from Google Play: a fresh read sees the cancellation, the cached one does not', async () => {
  sdk.customers['uid-A'] = { entitlement: playMonthly() };
  const before = await rc.customerInfoForUser('uid-A');
  assert.equal(lifecycle.subscriptionStatus(before, NOW).state, 'active');
  // The user turns off auto-renewal in Google Play; RevenueCat's server knows, the SDK cache does not.
  sdk.customers['uid-A'] = { entitlement: playMonthly({ willRenew: false, unsubscribeDetectedAt: '2026-12-29T00:00:00Z' }) };
  assert.equal(lifecycle.subscriptionStatus(await rc.customerInfoForUser('uid-A'), NOW).state, 'active', 'cached read is stale');
  const fresh = await rc.customerInfoForUser('uid-A', { fresh: true });
  assert.equal(lifecycle.subscriptionStatus(fresh, NOW).state, 'cancelled');
  assert.ok(sdk.log.some(([name, id]) => name === 'invalidateCustomerInfoCache' && id === 'uid-A'));
});

test('expiry and resubscription are picked up on refresh', async () => {
  sdk.customers['uid-A'] = { entitlement: playMonthly() };
  await rc.customerInfoForUser('uid-A');
  sdk.customers['uid-A'] = { entitlement: playMonthly({ isActive: false, willRenew: false, expirationDate: '2026-12-28T00:00:00Z' }) };
  const expired = lifecycle.subscriptionStatus(await rc.customerInfoForUser('uid-A', { fresh: true }), NOW);
  assert.equal(expired.state, 'expired');
  sdk.purchase = grants(playMonthly({ originalPurchaseDate: '2026-12-29T00:00:00Z' }));
  const outcome = await rc.purchaseForUser('uid-A', play.monthly);
  assert.equal(outcome.status, 'success', 'an expired subscriber can subscribe again');
  assert.equal(lifecycle.subscriptionStatus(outcome.customerInfo, NOW).state, 'active');
});

test('purchases check RevenueCat, not a stale cache, before opening the store', async () => {
  await rc.customerInfoForUser('uid-A');            // cached: no subscription
  sdk.customers['uid-A'] = { entitlement: playMonthly() }; // bought meanwhile on another device
  sdk.purchase = grants(playMonthly());
  assert.equal((await rc.purchaseForUser('uid-A', play.monthly)).status, 'already_subscribed');
  assert.ok(!sdk.log.some(([name]) => name === 'purchasePackage'));
});

test('a failed refresh does not clear the subscription it cannot read', async () => {
  sdk.customers['uid-A'] = { entitlement: playMonthly() };
  await rc.customerInfoForUser('uid-A');
  sdk.customerInfoError = new Error('offline');
  assert.equal(await rc.customerInfoForUser('uid-A', { fresh: true }), null, 'the caller keeps its last known state');
});

test('return to foreground triggers one refresh; other AppState changes do not', () => {
  let calls = 0;
  let clock = 0;
  const listener = foreground.onReturnToForeground(() => { calls += 1; }, 'active', 5_000, () => clock);
  listener('active');                      // already active
  assert.equal(calls, 0);
  listener('background'); clock = 10_000; listener('active');   // back from Google Play
  assert.equal(calls, 1);
  listener('inactive'); clock = 11_000; listener('active');     // within 5 s: ignored
  assert.equal(calls, 1);
  listener('background'); clock = 20_000; listener('active');
  assert.equal(calls, 2);
  const unknownStart = foreground.onReturnToForeground(() => { calls += 1; }, null, 0, () => clock);
  unknownStart('active');
  assert.equal(calls, 2, 'the first state seen is not a return');
});

// ---- Wording shown on Profile and the plans screen -----------------------------

const say = iso => plans.formatBillingDate(iso); // device-locale date, as in the app
const statusOf = (ent, subs, now = NOW) => lifecycle.subscriptionStatus(buildCustomerInfo({ entitlement: ent, subscriptions: subs }), now);

test('status lines for every state', () => {
  assert.equal(lifecycle.subscriptionStatusLine(statusOf(playMonthly())), `Active · Renews on ${say('2027-01-12T00:00:00Z')}`);
  assert.equal(lifecycle.subscriptionStatusLine(statusOf(playMonthly({ willRenew: false }))), `Auto-renewal cancelled — Access until ${say('2027-01-12T00:00:00Z')}`);
  assert.equal(lifecycle.subscriptionStatusLine(statusOf(playMonthly({ isActive: false, willRenew: false, expirationDate: '2026-12-20T00:00:00Z' }))), `Expired on ${say('2026-12-20T00:00:00Z')}`);
  const refundedSubs = { 'fineurspine_premium': subscriptionRecord('fineurspine_premium', 'monthly', { refundedAt: '2026-12-15T00:00:00Z' }) };
  assert.equal(lifecycle.subscriptionStatusLine(statusOf(playMonthly({ isActive: false, willRenew: false }), refundedSubs)), `Refunded on ${say('2026-12-15T00:00:00Z')}`);
  assert.equal(lifecycle.subscriptionStatusLine(statusOf(playMonthly({ billingIssueDetectedAt: '2026-12-28T00:00:00Z' }))), `Payment problem — Access until ${say('2027-01-12T00:00:00Z')}`);
  assert.equal(lifecycle.subscriptionStatusLine(statusOf(playMonthly({ isActive: false, billingIssueDetectedAt: '2026-12-28T00:00:00Z' }))), 'Payment problem — Access paused');
  assert.equal(lifecycle.subscriptionStatusLine(lifecycle.subscriptionStatus(null)), 'No subscription');
});

test('details: frequency, start, time left, automatic renewal; no price', () => {
  const details = lifecycle.subscriptionDetails(statusOf(playMonthly()), 'per month');
  assert.deepEqual(details, ['Billed per month', `Started ${say('2026-12-08T10:00:00Z')}`, '14 days of access left', 'Automatic renewal: On', 'Test purchase']);
  assert.ok(!details.some(line => /[₹$]|\d+\.\d\d/.test(line)), 'no price is presented as the renewal price');
  assert.ok(lifecycle.subscriptionDetails(statusOf(playMonthly({ willRenew: false })), null).includes('Automatic renewal: Off'));
  const expired = lifecycle.subscriptionDetails(statusOf(playMonthly({ isActive: false, willRenew: false, expirationDate: '2026-12-20T00:00:00Z' })), 'per month');
  assert.ok(expired.includes('Choose a plan below to subscribe again.'));
  assert.ok(!expired.some(line => line.includes('left') || line.startsWith('Automatic renewal')));
  const testStore = lifecycle.subscriptionDetails(statusOf(entitlement('monthly_subscription_1', null, 'TEST_STORE')), 'per month');
  assert.equal(testStore.at(-1), 'RevenueCat Test Store purchase. No real payment was taken.');
});

test('time left: days, under a day, none once ended', () => {
  assert.equal(lifecycle.remainingAccessLabel(14 * DAY + 5), '14 days of access left');
  assert.equal(lifecycle.remainingAccessLabel(DAY), '1 day of access left');
  assert.equal(lifecycle.remainingAccessLabel(5 * 60_000), 'Less than a day of access left');
  assert.equal(lifecycle.remainingAccessLabel(0), null);
  assert.equal(lifecycle.remainingAccessLabel(null), null);
});

test('payment warning only for billing problems, and it names the store', () => {
  assert.equal(lifecycle.paymentWarning(statusOf(playMonthly())), null);
  assert.match(lifecycle.paymentWarning(statusOf(playMonthly({ billingIssueDetectedAt: '2026-12-28T00:00:00Z' }))), /^Google Play could not take your renewal payment/);
  assert.match(lifecycle.paymentWarning(statusOf(playMonthly({ isActive: false, billingIssueDetectedAt: '2026-12-28T00:00:00Z' }))), /access is paused/);
});

test('Profile row matches the plans screen wording', () => {
  for (const ent of [playMonthly(), playMonthly({ willRenew: false })]) {
    const status = statusOf(ent);
    assert.equal(lifecycle.profileSubscriptionSubtitle(status), lifecycle.subscriptionStatusLine(status));
  }
  const expired = statusOf(playMonthly({ isActive: false, willRenew: false, expirationDate: '2026-12-20T00:00:00Z' }));
  assert.equal(lifecycle.profileSubscriptionSubtitle(expired), `Expired on ${say('2026-12-20T00:00:00Z')} · Subscribe again`);
  assert.equal(lifecycle.profileSubscriptionSubtitle(lifecycle.subscriptionStatus(null)), 'View the plans and subscribe');
});

test('a payment problem always leads to Manage subscription, never a new purchase', () => {
  const base = { signedIn: true, hasPackage: true, subscribed: true, isCurrentPlan: false, canSwitchInPlace: true, paymentProblem: true };
  assert.equal(plans.checkoutAction(base), 'manage');
  assert.equal(plans.checkoutAction({ ...base, subscribed: false }), 'manage', 'account hold: not entitled, still manage');
  assert.equal(plans.checkoutAction({ ...base, signedIn: false }), 'sign_in');
});

test('the management button says it also cancels, for own-plan and store-managed cases', () => {
  const screen = fs.readFileSync(require.resolve('../src/screens/PlansScreen.tsx'), 'utf8');
  assert.match(screen, /manage: 'Manage or cancel subscription'/);
  assert.match(screen, /manage_elsewhere: 'Manage or cancel subscription'/);
  assert.ok(!/'Manage subscription'[,\]]/.test(screen.replace("Alert.alert('Manage subscription'", '')), 'no button keeps the old label');
});

// ---- Expo Go (RevenueCat Preview API Mode) vs native builds -------------------

const tick = () => new Promise(resolve => setImmediate(resolve));
const expoGo = () => { delete nativeModules.RNPurchases; globalThis.__DEV__ = true; };

test('reproduces the Expo Go error: the caller sees success, the rejection escapes', async () => {
  expoGo();
  await assert.doesNotReject(FakePurchases.invalidateCustomerInfoCache(), 'a try/catch around it catches nothing');
  await tick();
  assert.equal(sdk.escapedRejections.length, 1);
  assert.equal(sdk.escapedRejections[0].message, 'invalidateCustomerInfoCache is not supported on web platform.');
});

test('Expo Go: fresh reads skip the unsupported call and leak no rejection', async () => {
  expoGo();
  sdk.customers['uid-A'] = { entitlement: entitlement('quarterly_subscription_1', null, 'TEST_STORE') };
  const first = await rc.customerInfoForUser('uid-A', { fresh: true });
  assert.equal(lifecycle.subscriptionStatus(first, NOW).state, 'active');
  // Expires on RevenueCat's side; Preview API Mode has no cache, so the next read sees it.
  sdk.customers['uid-A'] = { entitlement: entitlement('quarterly_subscription_1', null, 'TEST_STORE', ENTITLEMENT, { isActive: false, willRenew: false, expirationDate: '2026-12-28T00:00:00Z' }) };
  const second = await rc.customerInfoForUser('uid-A', { fresh: true });
  assert.equal(lifecycle.subscriptionStatus(second, NOW).state, 'expired');
  await tick();
  assert.ok(!sdk.log.some(([name]) => name === 'invalidateCustomerInfoCache'));
  assert.deepEqual(sdk.escapedRejections, []);
});

test('Expo Go: the check before a purchase also skips it', async () => {
  expoGo();
  sdk.purchase = grants(entitlement('monthly_subscription_1', null, 'TEST_STORE'));
  assert.equal((await rc.purchaseForUser('uid-A', testStore.monthly)).status, 'success');
  await tick();
  assert.ok(!sdk.log.some(([name]) => name === 'invalidateCustomerInfoCache'));
  assert.deepEqual(sdk.escapedRejections, []);
});

test('native builds still clear the cache before fresh reads and purchases', async () => {
  sdk.customers['uid-A'] = { entitlement: playMonthly() };
  await rc.customerInfoForUser('uid-A', { fresh: true });
  sdk.purchase = grants(playMonthly());
  await rc.purchaseForUser('uid-A', play.annual);
  const clears = sdk.log.filter(([name]) => name === 'invalidateCustomerInfoCache');
  assert.equal(clears.length, 2);
  assert.deepEqual(sdk.escapedRejections, []);
});

test('mode detection: Expo Go is Preview API Mode and always the Test Store; native release is Google Play', () => {
  globalThis.__DEV__ = false;
  assert.equal(rc.usingPreviewApiMode(), false);
  assert.equal(rc.usingTestStore(), false, 'native release build → Google Play');
  globalThis.__DEV__ = true;
  assert.equal(rc.usingTestStore(), true, 'native development build → Test Store, but still native');
  assert.equal(rc.usingPreviewApiMode(), false);
  delete nativeModules.RNPurchases;
  globalThis.__DEV__ = false;
  assert.equal(rc.usingPreviewApiMode(), true);
  assert.equal(rc.usingTestStore(), true, 'Preview API Mode only works with the Test Store key');
  assert.equal(rc.canSwitchInPlace(playMonthly()), false, 'no Google Play replacement in Preview API Mode');
});

test('subscription operations resolve, never reject, when the SDK fails unexpectedly', async () => {
  const original = FakePurchases.getAppUserID;
  FakePurchases.getAppUserID = async () => { throw new Error('bridge failure'); };
  try {
    assert.equal(await rc.customerInfoForUser('uid-A', { fresh: true }), null);
    assert.deepEqual(await rc.purchaseForUser('uid-A', play.monthly), { status: 'not_linked' });
    assert.deepEqual(await rc.restoreForUser('uid-A'), { status: 'not_linked' });
    await assert.doesNotReject(rc.resetRevenueCatUser());
  } finally {
    FakePurchases.getAppUserID = original;
  }
});

test('background subscription work is never fire-and-forget without error handling', () => {
  for (const file of ['../src/store/AuthContext.tsx', '../src/screens/PlansScreen.tsx']) {
    const source = fs.readFileSync(require.resolve(file), 'utf8');
    for (const call of ['refreshSubscription', 'resetRevenueCatUser', 'customerInfoForUser']) {
      assert.ok(!new RegExp(`void ${call}\\(`).test(source), `${file}: void ${call}() has no .catch`);
    }
  }
  const plans = fs.readFileSync(require.resolve('../src/screens/PlansScreen.tsx'), 'utf8');
  for (const handler of ['runPurchase', 'restorePurchases']) {
    const body = plans.slice(plans.indexOf(`const ${handler} = async`), plans.indexOf('};', plans.indexOf(`const ${handler} = async`) + 1500));
    assert.match(body, /catch \(error\)/, `${handler} catches unexpected failures`);
  }
});

test('dialog buttons on the plans screen are short enough for Android dialogs', () => {
  const screen = fs.readFileSync(require.resolve('../src/screens/PlansScreen.tsx'), 'utf8');
  const labels = [...screen.matchAll(/\{ text: '([^']+)'/g)].map(match => match[1]);
  assert.ok(labels.includes('Manage or cancel'), 'the Change plan dialog offers Manage or cancel');
  for (const label of labels) assert.ok(label.length <= 18, `dialog button "${label}" is too long for an Android dialog`);
});


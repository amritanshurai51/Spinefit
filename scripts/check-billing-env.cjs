#!/usr/bin/env node
/**
 * Fails a build whose environment could ship RevenueCat Test Store or secret
 * keys to a store release.
 *
 * Runs automatically on EAS as the `eas-build-pre-install` hook (EAS sets
 * EAS_BUILD_PROFILE). Run locally with `npm run billing:check -- <profile>`.
 * It reads only RevenueCat variable names/prefixes and never prints values.
 */
const profile = process.argv[2] || process.env.EAS_BUILD_PROFILE || '';
const env = process.env;
const problems = [];

const revenueCatVars = Object.keys(env).filter(name => name.startsWith('EXPO_PUBLIC_REVENUECAT_'));
for (const name of revenueCatVars) {
  const value = (env[name] || '').trim();
  if (/^(sk_|rcsk_)/i.test(value)) problems.push(`${name} holds a RevenueCat secret key. Secret keys belong only on the backend.`);
}

const checks = [
  ['EXPO_PUBLIC_REVENUECAT_IOS_API_KEY', 'appl_'],
  ['EXPO_PUBLIC_REVENUECAT_ANDROID_API_KEY', 'goog_'],
  ['EXPO_PUBLIC_REVENUECAT_TEST_STORE_API_KEY', 'test_'],
];
for (const [name, prefix] of checks) {
  const value = (env[name] || '').trim();
  if (value && !value.startsWith(prefix)) problems.push(`${name} must be a public ${prefix}… key.`);
}

if (profile && profile !== 'development') {
  if ((env.EXPO_PUBLIC_REVENUECAT_TEST_STORE_API_KEY || '').trim()) {
    problems.push(`EXPO_PUBLIC_REVENUECAT_TEST_STORE_API_KEY is set for the "${profile}" build. Set it only in the EAS "development" environment.`);
  }
  if (env.EXPO_PUBLIC_REVENUECAT_USE_TEST_STORE === 'true') {
    problems.push(`EXPO_PUBLIC_REVENUECAT_USE_TEST_STORE=true is set for the "${profile}" build.`);
  }
}

if (problems.length) {
  console.error(`Billing environment check failed${profile ? ` for profile "${profile}"` : ''}:\n- ${problems.join('\n- ')}`);
  process.exit(1);
}
console.log(`Billing environment check passed${profile ? ` for profile "${profile}"` : ''}.`);

import type { AppStateStatus } from 'react-native';

/**
 * An AppState listener that calls `onReturn` when the app comes back to the
 * foreground, for example from Google Play's or Apple's subscription page.
 * Repeated "active" events, and returns within `minIntervalMs` of the last
 * call, are ignored.
 */
export function onReturnToForeground(
  onReturn: () => void,
  initialState: AppStateStatus | null = 'active',
  minIntervalMs = 5_000,
  clock: () => number = Date.now,
) {
  let previous = initialState;
  let lastCall = -Infinity;
  return (next: AppStateStatus) => {
    const returned = next === 'active' && previous !== null && previous !== 'active';
    previous = next;
    if (!returned) return;
    const now = clock();
    if (now - lastCall < minIntervalMs) return;
    lastCall = now;
    onReturn();
  };
}

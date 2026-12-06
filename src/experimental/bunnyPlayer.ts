/**
 * EXPERIMENT (branch experiment/bunny-stream-player): Bunny's native player
 * (@bunny.net/stream-react-native) for ONLINE streaming only.
 *
 * Off unless the build sets EXPO_PUBLIC_EXPERIMENTAL_BUNNY_PLAYER=true.
 * expo-video stays the default player and the fallback, and remains the only
 * player for local MP4 files (offline downloads): the Bunny player plays a
 * Bunny video GUID, not a file URI.
 */

export const EXPERIMENTAL_BUNNY_PLAYER =
  process.env.EXPO_PUBLIC_EXPERIMENTAL_BUNNY_PLAYER === 'true';

export type BunnySource = {
  type: 'vod';
  libraryId: number;
  videoId: string;
  token?: string;
  expires?: number;
};

/**
 * The backend's GET /videos/{id} already returns a signed embed URL:
 *   https://iframe.mediadelivery.net/embed/{libraryId}/{videoId}?token=...&expires=...
 * Its token is Bunny's "embed view token" (sha256(token key + video id + expires)),
 * which is what the native player's source.token expects. No backend change and
 * no Bunny API key in the app.
 */
export function bunnySourceFromEmbedUrl(embedUrl: string | undefined | null): BunnySource | null {
  if (!embedUrl) return null;
  const match = /^https:\/\/iframe\.mediadelivery\.net\/embed\/(\d+)\/([0-9a-f-]{36})(?:\?(.*))?$/i.exec(embedUrl);
  if (!match) return null;
  const libraryId = Number(match[1]);
  if (!Number.isSafeInteger(libraryId) || libraryId <= 0) return null;
  const params = new URLSearchParams(match[3] ?? '');
  const token = params.get('token') ?? undefined;
  const expiresText = params.get('expires');
  const expires = expiresText && /^\d+$/.test(expiresText) ? Number(expiresText) : undefined;
  return { type: 'vod', libraryId, videoId: match[2], token, expires };
}

type BunnyModule = typeof import('@bunny.net/stream-react-native');
let loaded: BunnyModule | null | undefined;
let initializedLibrary: number | undefined;

/**
 * Loads the native module lazily so builds without it (Expo Go, older binaries)
 * never crash at import time. Returns null when unavailable.
 */
export function loadBunnyPlayer(libraryId: number): BunnyModule | null {
  if (loaded === undefined) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      loaded = require('@bunny.net/stream-react-native') as BunnyModule;
    } catch (error) {
      if (__DEV__) console.warn('[bunny-player] native module unavailable', error);
      loaded = null;
    }
  }
  if (loaded && initializedLibrary !== libraryId) {
    try {
      // Empty access key: playback only. Never ship a Bunny API key in the app.
      loaded.initialize('', libraryId);
      initializedLibrary = libraryId;
    } catch (error) {
      if (__DEV__) console.warn('[bunny-player] initialize failed', error);
      return null;
    }
  }
  return loaded ?? null;
}

export type ViewMilestone = 'started' | 'half' | 'completed';

/**
 * Progress → the backend's video-view milestones (POST /videos/{id}/views on
 * the dashboard backend). Returns the milestones newly reached at this
 * progress (0..1). "completed" at 90%, as API.md defines it, so closing the
 * last seconds still counts.
 */
export function milestonesReached(progress: number, already: Set<ViewMilestone>): ViewMilestone[] {
  const reached: ViewMilestone[] = [];
  const check = (name: ViewMilestone, threshold: number) => {
    if (progress >= threshold && !already.has(name)) {
      already.add(name);
      reached.push(name);
    }
  };
  check('started', 0);
  check('half', 0.5);
  check('completed', 0.9);
  return reached;
}

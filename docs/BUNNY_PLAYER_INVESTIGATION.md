# Investigation: Bunny's React Native player vs expo-video

Branch `experiment/bunny-stream-player`, from `closed-test-review-stage`
(`c292537f`), 2026-12-06. **Experimental only:** expo-video is unchanged and
remains the default. The Bunny player is used only in builds made with
`EXPO_PUBLIC_EXPERIMENTAL_BUNNY_PLAYER=true`, only for online streaming, and
falls back to expo-video on any error. No build was made and nothing was
uploaded; device playback is **not yet verified**.

## Update 2026-12-06: the caption cause is found, and it isn't the player

A read-only probe of the live library (run inside the backend container,
GET requests only; details in the backend's
`docs/VERIFICATION_2026-12-06.md` §6):

- **None of the 5 videos in the Bunny library has a caption track**
  (`captions: []`; 3–7 second clips, never transcribed).
- The signed HLS master playlist has no `SUBTITLES` entries; token
  authentication works for the master, the relative variant playlists and the
  segments (unsigned → 403, signed → 200).
- So expo-video has nothing to show, and the Bunny SDK would have nothing
  either. **Don't build this branch for captions** until a real video has a
  caption track and the master playlist has been re-checked.
- The library's caption-in-playlist option could not be read (needs the
  Bunny account API key). It only matters once a caption exists.

The `completed` milestone now fires at 90%, matching the backend contract.

## Summary

- **Compatible on paper and in config**: SDK 1.1.2 (official, MIT, BunnyWay)
  installs on Expo SDK 58 / React Native 0.88.1; TypeScript passes; `expo
  prebuild` produces a valid Android project with the required Kotlin and
  desugaring settings. It needs a native (development/release) build; Expo Go
  is not supported.
- **Does it fix captions? Unproven.** The SDK has no caption-selection API:
  captions and controls follow the Bunny library's player settings. Whether it
  shows our tracks (and prefers a hand-made `en` over `en-auto`) can only be
  seen on a device.
- **It cannot replace expo-video entirely**: it plays a Bunny video GUID, not
  a file, so offline/local MP4 playback must stay on expo-video.
- **Recommendation:** first check the cheaper fix for expo-video (Bunny's
  "captions in playlist" setting, below). Only if that fails, make a
  development build of this branch (needs your approval) and run the test plan.

## Compatibility

| Requirement (SDK 1.1.2) | This app | Result |
|---|---|---|
| peer `expo >= 52`, `react-native >= 0.71`, `react >= 18` | Expo 58.0.26, RN 0.88.1, React 19.3.0 | OK |
| New Architecture (TurboModules/Fabric) | RN 0.88 runs only the New Architecture | OK |
| Native build (no Expo Go) | `expo-dev-client` already used; EAS builds | OK, but needs a new build |
| Android minSdk 26 | app sets 26 (`expo-build-properties`) | OK |
| Android compileSdk >= 36 | RN 0.88 default 37 | OK |
| Kotlin Gradle plugin >= 2.2.20 | RN 0.88 default 2.2.0 | The config plugin sets `android.kotlinVersion=2.2.20` (seen in the prebuild output). **A real Gradle build is still unverified** (no local Android SDK/JDK). |
| Core library desugaring | not used before | Added by the plugin (`desugar_jdk_libs 2.1.5`, seen in prebuild) |
| JDK 17 | EAS images | OK on EAS; not checked locally |
| iOS 15+ | React Native 0.88 minimum is 15.1 | OK |
| Native SDKs | Android `net.bunny:*` 4.2.2 (Media3 1.10.1, IMA), iOS 1.0.5 | Adds size (unmeasured) |

## Side effects handled on this branch (`app.json`)

- The plugin **always adds Android `CAMERA` and `RECORD_AUDIO`** (used by its
  live broadcaster, which the app doesn't use). They are removed again with
  `android.blockedPermissions`; the generated manifest shows
  `tools:node="remove"` for both. Without this, Play's permission declaration
  and Data safety answers would change.
- iOS: `cameraPermission: false`, `microphonePermission: false`,
  `enableBackgroundAudio: false` (no `UIBackgroundModes: audio`), and
  `enablePictureInPicture: false` (no MainActivity changes). Verified in the
  introspected config.
- The Android library still bundles the broadcaster/recording code, so the
  APK/AAB grows. Measure it in the test build.

## How the experiment plays a video

- `GET /videos/{id}` already returns `embed_url` =
  `https://iframe.mediadelivery.net/embed/{libraryId}/{videoId}?token=…&expires=…`
  when the backend has `BUNNY_TOKEN_KEY`. That token is Bunny's "embed view
  token", which is what the SDK's `source.token` expects; the library id comes
  from the same URL. **No backend change and no Bunny API key in the app**:
  `initialize('', libraryId)` is playback-only (checked in the SDK source,
  `src/config/initialize.ts`; its `llms.txt` wrongly says the key is required).
- The SDK's issue #80 ("CDN token authentication: native players can't play")
  was closed on 2026-11-05. Our library signs CDN URLs, so playback with token
  authentication is the first thing to confirm on a device.
- Only one Bunny VOD player may be mounted at a time (native singleton); the
  session screen shows one, and `key={video_id}` remounts it per video.

Files: `src/experimental/bunnyPlayer.ts` (flag, embed-URL parsing, lazy native
load so builds without the module can't crash, milestone helper),
`src/experimental/BunnyOnlinePlayer.tsx` (player with expo-video fallback),
and a small switch in `src/screens/SessionDetailScreen.tsx` (11 lines added).

## The investigation checklist

| Topic | Finding |
|---|---|
| Signed playback tokens | Supported via `source.token`/`expires` (embed token). Backend already provides it. Device check needed (issue #80). |
| Caption selection | **No API.** No caption prop, no track list, no default-language option in the player types; the SDK docs say captions and controls are configured in the Bunny dashboard. The app's current rule (hand-made `en` over `en-auto`) cannot be enforced from the app. |
| Playback controls | `controls` on/off only (appearance from Bunny's player settings). Imperative `play`, `pause`, `seekTo`, `skipForward/Backward`, `setVolume`, `setPlaybackRate`, `mute`. Fullscreen: not documented. PiP: Android only (disabled here). |
| Progress events | `onProgress {positionMs, durationMs, progress}`, `onPlay/onPause/onEnd`, `onBuffering`, `onError {code, category, httpStatus}`. Mapped to the backend's view milestones (started, half, completed at 90%) in `milestonesReached`; not sent anywhere yet because the closed-test backend has no `POST /videos/{id}/views`. |
| Existing session logic | None to preserve: no branch of the app reports progress or calls `/session-days` yet. The milestone callback is the integration point. |
| Offline downloads / local MP4 | **Not supported by the SDK** (source is a video GUID). expo-video stays for local files. The app has no offline playback yet (download buttons hidden); when added, it should play the backend's prepared MP4s (captions embedded as a text track) with expo-video. |
| Android/iOS configuration | See the tables above; Android Kotlin pin and desugaring are automatic, permissions removed. |

## Why captions may be missing in expo-video today

`SessionDetailScreen` plays `hls_url` with expo-video and offers the CC button
only when the HLS stream exposes subtitle tracks
(`availableSubtitleTracks`). Bunny lists caption tracks in the HLS playlist
only when the library's **"captions in playlist"** option
(`EnableCaptionsInPlaylist`) is on, as noted in the backend's `Bunny.py`. If
it's off, expo-video sees no tracks, whatever the player. Checking that
setting in the Bunny library (and re-testing the current build) costs no app
release. If the tracks then appear, the Bunny SDK isn't needed for captions.
Not verified here: no Bunny dashboard access was used.

## Device test plan (after approval for a development build)

Build: an EAS development build of this branch with
`EXPO_PUBLIC_EXPERIMENTAL_BUNNY_PLAYER=true` (Android first; iOS needs the
same), or `npx expo run:android` on a machine with JDK 17 and the Android SDK.

1. Token-secured video plays (no `unavailable` error); expired token → falls back.
2. Video with only `en-auto` captions: are they offered/shown? Video with `en`
   and `en-auto`: which one is shown?
3. Controls: play/pause, seek, fullscreen, rotation, background/foreground.
4. `onProgress` milestones fire once each (dev log).
5. Error → expo-video fallback renders and plays.
6. Same tests with the flag off: identical to today's build.
7. Release AAB size with and without the SDK; merged manifest has no
   CAMERA/RECORD_AUDIO.

Removing the experiment: delete the branch, or revert its single commit; no
other branch depends on it.

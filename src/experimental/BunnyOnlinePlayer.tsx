import React, { useMemo, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { BunnySource, loadBunnyPlayer, milestonesReached, ViewMilestone } from './bunnyPlayer';

type Props = {
  source: BunnySource;
  /** Rendered instead when the native player is missing or reports an error. */
  fallback: React.ReactNode;
  /** Called once per milestone (started, half, completed). */
  onMilestone?: (milestone: ViewMilestone) => void;
};

/**
 * EXPERIMENT: Bunny's native player for online streaming, with expo-video as
 * the fallback. Captions and the control bar come from the Bunny library's
 * player settings (Bunny dashboard), not from props: the SDK exposes no
 * caption-selection API.
 */
export default function BunnyOnlinePlayer({ source, fallback, onMilestone }: Props) {
  const bunny = useMemo(() => loadBunnyPlayer(source.libraryId), [source.libraryId]);
  const [failed, setFailed] = useState<string | null>(null);
  const reached = useRef(new Set<ViewMilestone>());

  if (!bunny || failed) {
    return (
      <View>
        {__DEV__ && failed ? (
          <Text style={{ color: '#B00020', fontSize: 11, paddingHorizontal: 12 }}>
            Bunny player failed ({failed}); showing expo-video.
          </Text>
        ) : null}
        {fallback}
      </View>
    );
  }

  const { BunnyStreamPlayer } = bunny;
  return (
    <BunnyStreamPlayer
      source={source}
      autoPlay
      controls
      style={{ width: '100%', aspectRatio: 16 / 9, backgroundColor: '#000' }}
      onProgress={event => {
        for (const milestone of milestonesReached(event.nativeEvent.progress, reached.current)) {
          if (__DEV__) console.log('[bunny-player] milestone', milestone);
          onMilestone?.(milestone);
        }
      }}
      onEnd={() => {
        for (const milestone of milestonesReached(1, reached.current)) onMilestone?.(milestone);
      }}
      onError={event => {
        const { code, category, httpStatus } = event.nativeEvent;
        if (__DEV__) console.warn('[bunny-player] error', event.nativeEvent);
        setFailed([code, category, httpStatus].filter(Boolean).join(' / ') || 'error');
      }}
    />
  );
}

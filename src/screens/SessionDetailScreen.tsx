import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, View } from 'react-native';
import { useEvent } from 'expo';
import { Text } from '../components/Typography';
import { Ionicons } from '@expo/vector-icons';
import { useVideoPlayer, VideoView } from 'expo-video';
import { Screen } from '../components/ui';
import { Api, PlayInfo } from '../api/endpoints';
import { useContent } from '../store/ContentContext';
import { useTheme } from '../theme/ThemeContext';
import { useFavourites } from '../store/FavouritesContext';
import BunnyOnlinePlayer from '../experimental/BunnyOnlinePlayer';
import { bunnySourceFromEmbedUrl, EXPERIMENTAL_BUNNY_PLAYER } from '../experimental/bunnyPlayer';

function Player({ uri }: { uri: string }) {
  const { theme } = useTheme();
  const player = useVideoPlayer({ uri, contentType: 'hls' }, instance => { instance.play(); });
  const { availableSubtitleTracks } = useEvent(player, 'availableSubtitleTracksChange', {
    availableSubtitleTracks: player.availableSubtitleTracks,
  });
  const { subtitleTrack } = useEvent(player, 'subtitleTrackChange', {
    subtitleTrack: player.subtitleTrack,
  });
  const track = availableSubtitleTracks.find(item => /^(en|eng)(-|$)/i.test(item.language))
    ?? availableSubtitleTracks[0];

  return <>
    <VideoView player={player} style={{ width: '100%', aspectRatio: 16 / 9, backgroundColor: '#000' }} fullscreenOptions={{ enable: true }} allowsPictureInPicture nativeControls />
    {track && <Pressable onPress={() => { player.subtitleTrack = subtitleTrack ? null : track; }} accessibilityRole="switch" accessibilityState={{ checked: !!subtitleTrack }} accessibilityLabel="Captions" style={{ alignSelf: 'flex-end', marginTop: 8, marginRight: 20, paddingHorizontal: 12, paddingVertical: 7, borderRadius: 12, backgroundColor: '#EEDCF3', flexDirection: 'row', alignItems: 'center' }}>
      <Ionicons name="chatbox-ellipses-outline" size={16} color={theme.text} />
      <Text style={{ color: theme.text, fontSize: 12, fontWeight: '700', marginLeft: 6 }}>{subtitleTrack ? 'CC On' : 'CC Off'}</Text>
    </Pressable>}
  </>;
}

export default function SessionDetailScreen({ route, navigation }: any) {
  const { theme } = useTheme();
  const { isFav, toggle } = useFavourites();
  const { refresh } = useContent();
  const [s, setS] = useState<PlayInfo | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = async () => {
    setErr(null);
    try {
      setS(await Api.video(route.params.id));
    } catch (error: any) {
      if (error?.code === 'video_not_found' || error?.code === 'bunny_video_not_found') {
        setErr('This video is no longer available.');
        refresh();
      } else if (error?.code === 'video_not_ready') {
        setErr('Not available yet, please try later.');
      } else if (error?.code === 'video_service_unavailable') {
        setErr('Video service is not responding. Please retry.');
      } else {
        setErr(error?.detail ?? 'Could not load the video.');
      }
    }
  };

  useEffect(() => { load(); }, []);

  if (err) return (
    <Screen>
      <Pressable onPress={() => navigation.goBack()} style={{ padding: 16 }}><Ionicons name="chevron-back" size={26} color={theme.text} /></Pressable>
      <View style={{ padding: 20, alignItems: 'center' }}>
        <Text style={{ color: theme.text, textAlign: 'center' }}>{err}</Text>
        <Text onPress={load} style={{ color: theme.text, fontWeight: '700', marginTop: 16 }}>Retry</Text>
      </View>
    </Screen>
  );
  if (!s) return <Screen><ActivityIndicator style={{ marginTop: 80 }} color={theme.text} /></Screen>;

  return (
    <Screen>
      <Pressable onPress={() => navigation.goBack()} style={{ padding: 16 }}><Ionicons name="chevron-back" size={26} color={theme.text} /></Pressable>
      {(() => {
        // EXPERIMENT: Bunny's native player only when the build opts in and the
        // backend sent a signed embed URL; expo-video otherwise and as fallback.
        const bunnySource = EXPERIMENTAL_BUNNY_PLAYER ? bunnySourceFromEmbedUrl(s.embed_url) : null;
        const expoVideo = <Player uri={s.hls_url} />;
        return bunnySource
          ? <BunnyOnlinePlayer key={s.video_id} source={bunnySource} fallback={expoVideo} />
          : expoVideo;
      })()}
      <ScrollView contentContainerStyle={{ padding: 20 }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <Text style={{ flex: 1, fontSize: 22, fontWeight: '800', color: theme.text }}>{s.title}</Text>
          <Pressable onPress={() => toggle(s.video_id)} hitSlop={10}>
            <Ionicons name={isFav(s.video_id) ? 'heart' : 'heart-outline'} size={28} color={isFav(s.video_id) ? '#FF5C8A' : theme.text} />
          </Pressable>
        </View>
        <Text style={{ color: theme.subtext, marginTop: 4 }}>
          {s.metadata?.categories?.join(' · ')}
          {/* · {Math.round(s.duration / 60)} min */}
        </Text>
        <Text style={{ color: theme.text, marginTop: 16, lineHeight: 22 }}>{s.description}</Text>
      </ScrollView>
    </Screen>
  );
}

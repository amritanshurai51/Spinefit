import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Image, Modal, Pressable, ScrollView, View } from 'react-native';
import { showAppAlert } from '../components/AppAlert';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Text } from '../components/Typography';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useVideoPlayer, VideoView } from 'expo-video';
import { Screen } from '../components/ui';
import { Api, HomeVideo, PlayInfo } from '../api/endpoints';
import { useContent } from '../store/ContentContext';
import { useTheme } from '../theme/ThemeContext';
import { useFavourites } from '../store/FavouritesContext';
import { promptVideoDownload } from '../components/videoDownloadPrompt';
import { getDownloadedVideo } from '../services/videoDownloads';
import { useAuth } from '../store/AuthContext';
import { recordSessionVideoComplete, recordSessionFeeling, SessionFeeling } from '../store/sessionHistory';

const QUEUE_STORAGE_KEY = 'spinefit_video_queue';

function Player({ uri, contentType = 'hls', onPlaybackEnd }: { uri: string; contentType?: 'hls' | 'progressive'; onPlaybackEnd?: () => void }) {
  const { theme } = useTheme();
  const [subtitleTracks, setSubtitleTracks] = useState<any[]>([]);
  const player = useVideoPlayer({ uri, contentType } as any, instance => { instance.play(); });

  useEffect(() => {
    setSubtitleTracks(player.availableSubtitleTracks ?? []);
    const subscription = player.addListener('sourceLoad', event => {
      setSubtitleTracks(event.availableSubtitleTracks ?? []);
    });
    const tracksSubscription = player.addListener('availableSubtitleTracksChange', event => {
      setSubtitleTracks(event.availableSubtitleTracks ?? []);
    });
    return () => { subscription.remove(); tracksSubscription.remove(); };
  }, [player]);

  useEffect(() => {
    if (!onPlaybackEnd) return;
    const subscription = player.addListener('playToEnd', onPlaybackEnd);
    return () => subscription.remove();
  }, [onPlaybackEnd, player]);

  const chooseCaptions = () => {
    if (!subtitleTracks.length) {
      showAppAlert('Captions unavailable', 'This video file does not contain a caption track. Prepared English captions are embedded when they are available from the video service.');
      return;
    }
    showAppAlert('Captions', 'Choose a subtitle track', [
      { text: 'Off', onPress: () => { player.subtitleTrack = null; } },
      ...subtitleTracks.map(track => ({
        text: track.label || track.language || track.name || 'Captions',
        onPress: () => { player.subtitleTrack = track; },
      })),
      { text: 'Cancel', style: 'cancel' },
    ]);
  };

  return <>
    <VideoView player={player} style={{ width: '100%', aspectRatio: 16 / 9, backgroundColor: '#000' }} fullscreenOptions={{ enable: true }} allowsPictureInPicture nativeControls />
    <Pressable onPress={chooseCaptions} accessibilityRole="button" accessibilityLabel="Choose captions" style={{ alignSelf: 'flex-end', marginTop: 8, marginRight: 20, paddingHorizontal: 12, paddingVertical: 7, borderRadius: 12, backgroundColor: '#EEDCF3', flexDirection: 'row', alignItems: 'center' }}>
      <Ionicons name="chatbox-ellipses-outline" size={16} color={theme.text} />
      <Text style={{ color: theme.text, fontSize: 12, fontWeight: '700', marginLeft: 6 }}>CC</Text>
    </Pressable>
  </>;
}

export default function SessionDetailScreen({ route, navigation }: any) {
  const { theme } = useTheme();
  const { user } = useAuth();
  const { isFav, toggle } = useFavourites();
  const { videos, refresh } = useContent();
  const [s, setS] = useState<PlayInfo | null>(null);
  const [localPlaybackUri, setLocalPlaybackUri] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const sessionVideoIds: string[] = route.params?.sessionVideoIds ?? [];
  const sessionExpectedVideoIds: string[] = route.params?.sessionExpectedVideoIds ?? sessionVideoIds;
  const isSessionQueue = sessionVideoIds.length > 0;
  const [sessionIndex, setSessionIndex] = useState(0);
  const [recoverySeconds, setRecoverySeconds] = useState<number | null>(null);
  const [sessionComplete, setSessionComplete] = useState(false);
  const [feedbackVisible, setFeedbackVisible] = useState(false);
  const [sessionFeeling, setSessionFeeling] = useState<SessionFeeling>('good');
  const [descriptionExpanded, setDescriptionExpanded] = useState(false);
  const currentVideoId = isSessionQueue ? sessionVideoIds[sessionIndex] : route.params.id;
  const nextVideo = isSessionQueue
    ? videos.find((video: any) => video.video_id === sessionVideoIds[sessionIndex + 1])
    : undefined;

  const load = async (videoId: string) => {
    setErr(null);
    setS(null);
    setLocalPlaybackUri(null);
    try {
      const downloaded = await getDownloadedVideo(videoId);
      if (downloaded) {
        setS({ ...downloaded.video, hls_url: downloaded.fileUri } as PlayInfo);
        setLocalPlaybackUri(downloaded.fileUri);
        return;
      }
      setS(await Api.video(videoId));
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

  useEffect(() => { void load(currentVideoId); }, [currentVideoId]);

  useEffect(() => {
    if (recoverySeconds === null) return;
    const timer = setTimeout(() => {
      if (recoverySeconds <= 1) {
        setSessionIndex(index => index + 1);
        setRecoverySeconds(null);
      } else {
        setRecoverySeconds(recoverySeconds - 1);
      }
    }, 1000);
    return () => clearTimeout(timer);
  }, [recoverySeconds]);

  const handlePlaybackEnd = useCallback(async () => {
    if (!isSessionQueue) return;
    let dayComplete = false;
    try {
      dayComplete = await recordSessionVideoComplete(user?.uid ?? 'guest', currentVideoId, sessionExpectedVideoIds);
    } catch (error) {
      console.warn('Could not save session progress:', error);
    }
    if (sessionIndex < sessionVideoIds.length - 1) setRecoverySeconds(10);
    else {
      setSessionComplete(true);
      if (dayComplete) setFeedbackVisible(true);
    }
  }, [currentVideoId, isSessionQueue, sessionExpectedVideoIds, sessionIndex, sessionVideoIds.length, user?.uid]);

  const saveSessionFeeling = async () => {
    try {
      await recordSessionFeeling(user?.uid ?? 'guest', sessionFeeling);
    } catch (error) {
      console.warn('Could not save session feedback:', error);
    } finally {
      setFeedbackVisible(false);
    }
  };

  const skipRecovery = () => {
    setRecoverySeconds(null);
    setSessionIndex(index => index + 1);
  };

  const addToQueue = async (video: HomeVideo) => {
    try {
      const saved = await AsyncStorage.getItem(QUEUE_STORAGE_KEY);
      const queue: HomeVideo[] = saved ? JSON.parse(saved) : [];
      if (!queue.some(item => item.video_id === video.video_id)) {
        await AsyncStorage.setItem(QUEUE_STORAGE_KEY, JSON.stringify([...queue, video]));
      }
      showAppAlert('Added to queue', `${video.title} is in your video queue.`);
    } catch {
      showAppAlert('Could not add to queue', 'Please try again.');
    }
  };

  const openUpNext = (videoId: string) => {
    if (isSessionQueue) {
      const queue = sessionVideoIds.slice(sessionIndex + 1);
      const selectedIndex = queue.indexOf(videoId);
      if (selectedIndex >= 0) {
        const selectedQueue = queue.slice(selectedIndex);
        navigation.push('SessionDetail', { id: videoId, sessionVideoIds: selectedQueue });
        return;
      }
    }
    navigation.push('SessionDetail', { id: videoId });
  };

  const upNextVideos: HomeVideo[] = isSessionQueue
    ? sessionVideoIds.slice(sessionIndex + 1).map((id: string) => videos.find((video: HomeVideo) => video.video_id === id)).filter((video): video is HomeVideo => Boolean(video))
    : videos.filter((video: HomeVideo) => video.video_id !== s?.video_id).slice(0, 2);

  if (err) return (
    <Screen>
      <Pressable onPress={() => navigation.goBack()} style={{ padding: 16 }}><Ionicons name="chevron-back" size={26} color={theme.text} /></Pressable>
      <View style={{ padding: 20, alignItems: 'center' }}>
        <Text style={{ color: theme.text, textAlign: 'center' }}>{err}</Text>
        <Text onPress={() => void load(currentVideoId)} style={{ color: theme.text, fontWeight: '700', marginTop: 16 }}>Retry</Text>
      </View>
    </Screen>
  );
  if (!s) return <Screen><ActivityIndicator style={{ marginTop: 80 }} color={theme.text} /></Screen>;

  return (
    <Screen>
      <View style={{ height: 46, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Pressable onPress={() => navigation.goBack()} hitSlop={8}><Ionicons name="chevron-back" size={25} color={theme.text} /></Pressable>
        <Text style={{ color: theme.text, fontSize: 14, fontWeight: '700' }}>Video session</Text>
        <View style={{ width: 25 }} />
      </View>
      <Player key={`${s.video_id}-${localPlaybackUri ? 'offline' : 'stream'}`} uri={localPlaybackUri ?? s.hls_url} contentType={localPlaybackUri ? 'progressive' : 'hls'} onPlaybackEnd={isSessionQueue ? handlePlaybackEnd : undefined} />
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 14, paddingBottom: 28 }}>
        {recoverySeconds !== null && nextVideo ? (
          <View style={{ borderRadius: 22, padding: 16, marginBottom: 16, backgroundColor: theme.dark ? '#222B63' : '#F2E6F5' }}>
            <Text style={{ color: theme.text, fontSize: 11, fontWeight: '800', letterSpacing: 0.8 }}>RECOVERY BREAK Â· NEXT VIDEO</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 14 }}>
              <View style={{ width: 78, height: 78, borderRadius: 39, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.dark ? '#293B83' : '#FFFFFF', borderWidth: 2, borderColor: theme.dark ? '#A6B7FF' : '#D99BDF' }}>
                <Text style={{ color: theme.text, fontSize: 32, lineHeight: 36, fontWeight: '800', fontVariant: ['tabular-nums'] }}>{recoverySeconds}</Text>
                <Text style={{ color: theme.subtext, fontSize: 10, fontWeight: '700', letterSpacing: 0.7 }}>SECONDS</Text>
              </View>
              <View style={{ flex: 1, marginLeft: 14 }}>
                <Text style={{ color: theme.subtext, fontSize: 12 }}>Coming up next</Text>
                <Text numberOfLines={2} style={{ color: theme.text, fontSize: 16, lineHeight: 21, fontWeight: '700', marginTop: 4 }}>{nextVideo.title}</Text>
              </View>
            </View>
            <Pressable onPress={skipRecovery} style={{ minHeight: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 13, marginTop: 14, backgroundColor: theme.dark ? '#293B83' : '#202F78' }}>
              <Text style={{ color: '#FFFFFF', fontSize: 13, fontWeight: '700' }}>Play next now</Text>
            </Pressable>
          </View>
        ) : null}
        {sessionComplete ? <Text style={{ color: theme.text, fontSize: 17, fontWeight: '800', marginBottom: 14 }}>Session complete. Great work!</Text> : null}
        <Text style={{ color: theme.text, fontSize: 23, lineHeight: 30, fontWeight: '800' }}>{s.title}</Text>
        <View style={{ flexDirection: 'row', gap: 8, marginTop: 12, marginBottom: 16 }}>
          <Pressable onPress={() => { void toggle(s.video_id); }} style={{ flex: 1, minHeight: 42, borderRadius: 15, backgroundColor: theme.dark ? '#FFFFFF12' : '#FFFFFFB8', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
            <Ionicons name={isFav(s.video_id) ? 'heart' : 'heart-outline'} size={15} color={isFav(s.video_id) ? '#D35BCF' : theme.text} />
            <Text style={{ color: theme.text, fontSize: 11, fontWeight: '700' }}>{isFav(s.video_id) ? 'Saved' : 'Favorite'}</Text>
          </Pressable>
          <Pressable onPress={() => { void addToQueue(s); }} style={{ flex: 1, minHeight: 42, borderRadius: 15, backgroundColor: theme.dark ? '#FFFFFF12' : '#FFFFFFB8', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
            <Ionicons name="list-outline" size={15} color={theme.text} />
            <Text style={{ color: theme.text, fontSize: 11, fontWeight: '700' }}>Add to queue</Text>
          </Pressable>
          <Pressable onPress={() => { void promptVideoDownload(s); }} style={{ flex: 1, minHeight: 42, borderRadius: 15, backgroundColor: theme.dark ? '#FFFFFF12' : '#FFFFFFB8', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
            <Ionicons name="download-outline" size={15} color={theme.text} />
            <Text style={{ color: theme.text, fontSize: 11, fontWeight: '700' }}>Download</Text>
          </Pressable>
        </View>
        <LinearGradient colors={theme.dark ? ['#243A83', '#1E2D68'] : ['#183874', '#2765C9']} style={{ borderRadius: 18, padding: 15, marginBottom: 20 }}>
          <Text style={{ color: '#FFFFFF', fontSize: 11, fontWeight: '800', letterSpacing: 0.7 }}>ABOUT THIS SESSION</Text>
          <Text numberOfLines={descriptionExpanded ? undefined : 3} style={{ color: '#FFFFFFE8', fontSize: 12, lineHeight: 17, marginTop: 6 }}>{s.description || 'Follow the guided movement at a comfortable pace.'}</Text>
          {!!s.description && s.description.length > 110 ? <Pressable onPress={() => setDescriptionExpanded(value => !value)} style={{ alignSelf: 'flex-start', borderRadius: 12, paddingHorizontal: 11, paddingVertical: 6, marginTop: 9, backgroundColor: '#102D6C' }}><Text style={{ color: '#FFFFFF', fontSize: 10, fontWeight: '700' }}>{descriptionExpanded ? 'Read less' : 'Read more'}</Text></Pressable> : null}
        </LinearGradient>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
          <Text style={{ color: theme.text, fontSize: 18, fontWeight: '800' }}>Up Next</Text>
          <Text style={{ color: theme.subtext, fontSize: 11 }}>{upNextVideos.length} videos</Text>
        </View>
        {upNextVideos.length ? upNextVideos.map(video => (
          <Pressable key={video.video_id} onPress={() => openUpNext(video.video_id)} style={{ minHeight: 86, borderRadius: 17, padding: 9, marginBottom: 9, backgroundColor: theme.dark ? '#222B63' : '#FFFFFFB8', flexDirection: 'row', alignItems: 'center' }}>
            {video.thumbnail_url ? <Image source={{ uri: video.thumbnail_url }} style={{ width: 92, height: 68, borderRadius: 11, backgroundColor: theme.dark ? '#293B83' : '#DED8E9' }} resizeMode="cover" /> : <View style={{ width: 92, height: 68, borderRadius: 11, backgroundColor: theme.dark ? '#293B83' : '#DED8E9', alignItems: 'center', justifyContent: 'center' }}><Ionicons name="play-circle" size={26} color={theme.text} /></View>}
            <View style={{ flex: 1, marginLeft: 11 }}>
              <Text numberOfLines={2} style={{ color: theme.text, fontSize: 13, lineHeight: 18, fontWeight: '700' }}>{video.title}</Text>
              <Text numberOfLines={1} style={{ color: theme.subtext, fontSize: 10, marginTop: 4 }}>{video.metadata?.categories?.join(' Â· ') || 'Guided movement'} Â· {Math.max(1, Math.round(video.duration / 60))} min</Text>
            </View>
            <Ionicons name="play" size={16} color={theme.primary} style={{ marginHorizontal: 7 }} />
          </Pressable>
        )) : <Text style={{ color: theme.subtext, fontSize: 12, paddingVertical: 8 }}>{sessionComplete ? 'You have completed todayâ€™s session.' : 'No more videos are queued for this session.'}</Text>}
      </ScrollView>
      <Modal visible={feedbackVisible} transparent animationType="slide" onRequestClose={() => setFeedbackVisible(false)}>
        <View style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: '#090D20A8' }}>
          <View style={{ borderTopLeftRadius: 28, borderTopRightRadius: 28, paddingHorizontal: 22, paddingTop: 14, paddingBottom: 28, backgroundColor: theme.dark ? '#141C4D' : '#FFF9FF' }}>
            <View style={{ width: 42, height: 5, borderRadius: 3, alignSelf: 'center', backgroundColor: theme.dark ? '#FFFFFF35' : '#D8CFE1', marginBottom: 20 }} />
            <Text style={{ color: theme.text, fontSize: 21, fontWeight: '800' }}>How did your session feel?</Text>
            <Text style={{ color: theme.subtext, fontSize: 13, marginTop: 6, marginBottom: 17 }}>How was your energy during today’s workout?</Text>
            {([
              ['energized', 'Energized', 'I feel stronger and more energized'],
              ['good', 'Just right', 'The session felt comfortable'],
              ['tired', 'A little tired', 'It was more challenging today'],
              ['low', 'Low energy or weak', 'I felt low on energy or weak'],
            ] as [SessionFeeling, string, string][]).map(([value, title, detail]) => {
              const active = sessionFeeling === value;
              return <Pressable key={value} onPress={() => setSessionFeeling(value)} style={{ minHeight: 57, paddingHorizontal: 13, marginBottom: 8, borderRadius: 15, borderWidth: active ? 1.5 : 1, borderColor: active ? theme.primary : theme.dark ? '#FFFFFF20' : '#E6DDEC', backgroundColor: active ? (theme.dark ? '#253775' : '#F4E9F7') : (theme.dark ? '#FFFFFF08' : '#FFFFFF'), flexDirection: 'row', alignItems: 'center' }}>
                <View style={{ width: 20, height: 20, borderRadius: 10, borderWidth: active ? 0 : 1, borderColor: theme.subtext, backgroundColor: active ? theme.primary : 'transparent', alignItems: 'center', justifyContent: 'center', marginRight: 11 }}>
                  {active ? <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: '#FFFFFF' }} /> : null}
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: theme.text, fontSize: 13, fontWeight: '700' }}>{title}</Text>
                  <Text style={{ color: theme.subtext, fontSize: 11, marginTop: 2 }}>{detail}</Text>
                </View>
              </Pressable>;
            })}
            <Pressable onPress={() => { void saveSessionFeeling(); }} style={{ minHeight: 50, marginTop: 6, borderRadius: 16, backgroundColor: theme.primary, alignItems: 'center', justifyContent: 'center' }}>
              <Text style={{ color: '#FFFFFF', fontSize: 14, fontWeight: '800' }}>Save feedback</Text>
            </Pressable>
            <Pressable onPress={() => setFeedbackVisible(false)} style={{ paddingVertical: 12, alignItems: 'center' }}>
              <Text style={{ color: theme.subtext, fontSize: 12, fontWeight: '600' }}>Skip</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </Screen>
  );
}

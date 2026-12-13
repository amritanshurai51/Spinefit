import React from 'react';
import { Pressable } from 'react-native';
import { showAppAlert } from './AppAlert';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ionicons } from '@expo/vector-icons';
import { HomeVideo } from '../api/endpoints';
import { useTheme } from '../theme/ThemeContext';
import { promptVideoDownload } from './videoDownloadPrompt';

const QUEUE_STORAGE_KEY = 'spinefit_video_queue';

export default function VideoOverflowMenu({ video }: { video: HomeVideo }) {
  const { theme } = useTheme();

  const addToQueue = async () => {
    try {
      const savedQueue = await AsyncStorage.getItem(QUEUE_STORAGE_KEY);
      const queue: HomeVideo[] = savedQueue ? JSON.parse(savedQueue) : [];
      if (!queue.some(item => item.video_id === video.video_id)) {
        await AsyncStorage.setItem(QUEUE_STORAGE_KEY, JSON.stringify([...queue, video]));
      }
      showAppAlert('Added to queue', `${video.title} is in your video queue.`);
    } catch {
      showAppAlert('Could not add to queue', 'Please try again.');
    }
  };

  const showActions = () => showAppAlert(video.title, 'Choose an action', [
    { text: 'Add to queue', onPress: () => { void addToQueue(); } },
    {
      text: 'Download',
      onPress: () => { void promptVideoDownload(video); },
    },
    { text: 'Cancel', style: 'cancel' },
  ]);

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`More options for ${video.title}`}
      hitSlop={8}
      onPress={event => {
        event.stopPropagation();
        showActions();
      }}
      style={{ width: 30, height: 28, alignItems: 'center', justifyContent: 'center' }}
    >
      <Ionicons name="ellipsis-vertical" size={18} color={theme.subtext} />
    </Pressable>
  );
}

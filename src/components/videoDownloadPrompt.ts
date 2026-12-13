import { showAppAlert } from './AppAlert';
import type { HomeVideo } from '../api/endpoints';
import { formatFileSize, getDownloadedVideo, getVideoDownloadOptions, saveVideoDownload } from '../services/videoDownloads';

export async function promptVideoDownload(video: HomeVideo, onSaved?: () => void) {
  const chooseQuality = async () => {
    try {
      showAppAlert('Preparing download', 'Getting secure MP4 download links...');
      const options = await getVideoDownloadOptions(video.video_id);
      if (!options.length) {
        showAppAlert('Download not ready', 'The server did not return a signed MP4 URL for this video. Please try again later.');
        return;
      }
      showAppAlert('Choose video quality', 'The video will be stored privately on this device for your account.', [
        ...options.map(option => ({
          text: `${option.quality}${formatFileSize(option.sizeBytes) ? ` - ${formatFileSize(option.sizeBytes)}` : ''}${option.captions ? ' - captions' : ''}`,
          onPress: () => {
            void saveVideoDownload(video, option).then(() => {
              onSaved?.();
              showAppAlert('Download complete', `${video.title} is saved for offline playback.`);
            }).catch(error => {
              showAppAlert('Download failed', error?.message ?? 'Could not save this video. Check your connection and available storage, then try again.');
            });
          },
        })),
        { text: 'Cancel', style: 'cancel' as const },
      ]);
    } catch (error: any) {
      showAppAlert('Download failed', error?.detail ?? error?.message ?? 'Could not get a download link. Please try again.');
    }
  };

  try {
    const existing = await getDownloadedVideo(video.video_id);
    if (existing) {
      showAppAlert('Already downloaded', `${video.title} is available offline.`, [
        { text: 'Download again', onPress: () => { void chooseQuality(); } },
        { text: 'OK', style: 'cancel' },
      ]);
      return;
    }
  } catch {
    // Continue to the server request if checking the local index fails.
  }
  await chooseQuality();
}

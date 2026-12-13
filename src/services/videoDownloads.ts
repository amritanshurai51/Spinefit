import AsyncStorage from '@react-native-async-storage/async-storage';
import { Directory, File, Paths } from 'expo-file-system';
import { auth } from '../api/firebase';
import { Api } from '../api/endpoints';
import type { HomeVideo, VideoDownloadResponse } from '../api/endpoints';

export type VideoDownloadOption = {
  quality: string;
  url: string;
  sizeBytes?: number;
  captions?: unknown;
  expiresAt?: string;
};

export type SavedVideo = {
  video: HomeVideo;
  fileUri: string;
  quality: string;
  sizeBytes?: number;
  captions?: unknown;
  downloadedAt: string;
};

const downloadIndexKey = (uid: string) => `spinefit_video_downloads_${uid}`;
const filesDirectory = (uid: string) => new Directory(Paths.document, 'video-downloads', uid);

function numberOrUndefined(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) return Number(value);
  return undefined;
}

function entriesFromResponse(response: VideoDownloadResponse | undefined): VideoDownloadOption[] {
  if (!response || typeof response !== 'object') return [];
  const envelope = response as Record<string, any>;
  const raw = (envelope.data ?? envelope.result ?? envelope) as Record<string, any>;
  const candidates = raw.downloads ?? raw.download_options ?? raw.available_downloads ?? raw.qualities ?? raw.available_qualities ?? raw.variants ?? raw.download_urls ?? raw.signed_urls ?? raw.urls;
  const urlMap = raw.download_urls ?? raw.signed_urls ?? raw.urls;
  const items: any[] = Array.isArray(candidates)
    ? candidates.map(item => {
      if (typeof item !== 'string') return item;
      const match = urlMap?.[item];
      return typeof match === 'string' ? { quality: item, url: match } : match && typeof match === 'object' ? { quality: item, ...match } : item;
    })
    : candidates && typeof candidates === 'object'
      ? Object.entries(candidates).map(([quality, value]) => typeof value === 'string' ? { quality, url: value } : { quality, ...value })
      : [];

  const options = items.map((item, index): VideoDownloadOption | null => {
    if (typeof item === 'string') return /^https?:\/\//i.test(item) ? { quality: `Quality ${index + 1}`, url: item } : null;
    if (!item || typeof item !== 'object') return null;
    const url = item.download_url ?? item.downloadUrl ?? item.signed_url ?? item.signedUrl ?? item.mp4_url ?? item.mp4Url ?? item.url ?? item.href;
    if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) return null;
    return {
      quality: String(item.quality ?? item.resolution ?? item.label ?? item.name ?? `Quality ${index + 1}`),
      url,
      sizeBytes: numberOrUndefined(item.file_size_bytes ?? item.fileSizeBytes ?? item.size_bytes ?? item.file_size ?? item.fileSize ?? item.size),
      captions: item.captions ?? item.caption_metadata ?? raw.captions ?? raw.caption_metadata,
      expiresAt: item.expires_at ?? raw.expires_at,
    };
  }).filter((item): item is VideoDownloadOption => Boolean(item));

  if (options.length) return options;
  const url = raw.download_url ?? raw.downloadUrl ?? raw.signed_url ?? raw.signedUrl ?? raw.mp4_url ?? raw.mp4Url ?? raw.url;
  if (typeof url === 'string' && /^https?:\/\//i.test(url)) {
    return [{
      quality: String(raw.quality ?? raw.resolution ?? 'MP4'),
      url,
      sizeBytes: numberOrUndefined(raw.file_size_bytes ?? raw.fileSizeBytes ?? raw.size_bytes ?? raw.file_size ?? raw.fileSize ?? raw.size),
      captions: raw.captions ?? raw.caption_metadata,
      expiresAt: raw.expires_at,
    }];
  }
  return [];
}

export async function getVideoDownloadOptions(videoId: string): Promise<VideoDownloadOption[]> {
  const response = await Api.downloadVideo(videoId);
  // Status may carry additional prepared-file metadata. A status error should not
  // discard signed URLs already returned by the download endpoint.
  const status = await Api.videoDownloadStatus(videoId).catch(() => undefined);
  const options = entriesFromResponse(response);
  if (options.length) return options;
  return entriesFromResponse(status);
}

async function readIndex(uid: string): Promise<SavedVideo[]> {
  try {
    const value = await AsyncStorage.getItem(downloadIndexKey(uid));
    const records: SavedVideo[] = value ? JSON.parse(value) : [];
    const valid: SavedVideo[] = [];
    for (const record of records) {
      if (record?.fileUri && new File(record.fileUri).exists) valid.push(record);
    }
    return valid;
  } catch {
    return [];
  }
}

export async function listDownloadedVideos(): Promise<SavedVideo[]> {
  const uid = auth.currentUser?.uid;
  return uid ? readIndex(uid) : [];
}

export async function getDownloadedVideo(videoId: string): Promise<SavedVideo | null> {
  const uid = auth.currentUser?.uid;
  if (!uid) return null;
  const record = (await readIndex(uid)).find(item => item.video.video_id === videoId);
  return record ?? null;
}

export async function saveVideoDownload(video: HomeVideo, option: VideoDownloadOption): Promise<SavedVideo> {
  const user = auth.currentUser;
  if (!user) throw new Error('Please sign in to download videos.');

  const directory = filesDirectory(user.uid);
  if (!directory.exists) directory.create({ intermediates: true, idempotent: true });
  const safeId = video.video_id.replace(/[^a-zA-Z0-9_-]/g, '_');
  const safeQuality = option.quality.replace(/[^a-zA-Z0-9_-]/g, '_');
  const target = new File(directory, `${safeId}-${safeQuality}.mp4`);
  const file = await File.downloadFileAsync(option.url, target, { idempotent: true });

  const saved: SavedVideo = {
    video,
    fileUri: file.uri,
    quality: option.quality,
    sizeBytes: option.sizeBytes ?? file.size ?? undefined,
    captions: option.captions,
    downloadedAt: new Date().toISOString(),
  };
  const index = await readIndex(user.uid);
  const next = [...index.filter(item => item.video.video_id !== video.video_id), saved];
  await AsyncStorage.setItem(downloadIndexKey(user.uid), JSON.stringify(next));
  return saved;
}

export async function removeVideoDownload(videoId: string): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  const index = await readIndex(uid);
  const removed = index.find(item => item.video.video_id === videoId);
  if (removed) new File(removed.fileUri).delete();
  await AsyncStorage.setItem(downloadIndexKey(uid), JSON.stringify(index.filter(item => item.video.video_id !== videoId)));
}

export function formatFileSize(sizeBytes?: number) {
  if (sizeBytes === undefined || sizeBytes < 0) return '';
  if (sizeBytes < 1024 * 1024) return `${Math.max(1, Math.round(sizeBytes / 1024))} KB`;
  return `${(sizeBytes / (1024 * 1024)).toFixed(1)} MB`;
}

import AsyncStorage from '@react-native-async-storage/async-storage';

export type SessionFeeling = 'energized' | 'relaxed' | 'tired';
export type SessionDayRecord = { completedAt?: string; feeling?: SessionFeeling; videoIds?: string[]; expectedVideoIds?: string[] };
export type SessionHistory = Record<string, SessionDayRecord>;

const historyKey = (uid: string) => `daily-session-history:${uid}`;

export const sessionDateKey = (date = new Date()) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

export async function getSessionHistory(uid: string): Promise<SessionHistory> {
  try {
    const raw = await AsyncStorage.getItem(historyKey(uid));
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as SessionHistory : {};
  } catch {
    return {};
  }
}

export async function setSessionExpectedVideos(uid: string, expectedVideoIds: string[], date = new Date()) {
  const history = await getSessionHistory(uid);
  const key = sessionDateKey(date);
  const previous = history[key] ?? {};
  const expected = Array.from(new Set(expectedVideoIds));
  const complete = expected.length > 0 && expected.every(id => (previous.videoIds ?? []).includes(id));
  const next: SessionDayRecord = { ...previous, expectedVideoIds: expected };
  if (complete) next.completedAt = previous.completedAt ?? new Date().toISOString();
  else delete next.completedAt;
  history[key] = next;
  await AsyncStorage.setItem(historyKey(uid), JSON.stringify(history));
}

export async function recordSessionVideoComplete(uid: string, videoId: string, expectedVideoIds: string[], date = new Date()) {
  const history = await getSessionHistory(uid);
  const key = sessionDateKey(date);
  const previous = history[key] ?? {};
  const videoIds = Array.from(new Set([...(previous.videoIds ?? []), videoId]));
  const expected = Array.from(new Set(expectedVideoIds));
  const complete = expected.length > 0 && expected.every(id => videoIds.includes(id));
  const record: SessionDayRecord = {
    ...previous,
    videoIds,
    expectedVideoIds: expected,
  };
  if (complete) record.completedAt = previous.completedAt ?? new Date().toISOString();
  else delete record.completedAt;
  history[key] = record;
  await AsyncStorage.setItem(historyKey(uid), JSON.stringify(history));
  return complete;
}

export async function recordSessionFeeling(uid: string, feeling: SessionFeeling, date = new Date()) {
  const history = await getSessionHistory(uid);
  const key = sessionDateKey(date);
  history[key] = { ...history[key], completedAt: history[key]?.completedAt ?? new Date().toISOString(), feeling };
  await AsyncStorage.setItem(historyKey(uid), JSON.stringify(history));
}

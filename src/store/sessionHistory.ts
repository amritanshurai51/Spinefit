import AsyncStorage from '@react-native-async-storage/async-storage';

export type SessionFeeling = 'energized' | 'good' | 'tired' | 'low';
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

export async function recordSessionVideoComplete(uid: string, videoId: string, expectedVideoIds: string[], date = new Date()) {
  const history = await getSessionHistory(uid);
  const key = sessionDateKey(date);
  const previous = history[key] ?? {};
  const videoIds = Array.from(new Set([...(previous.videoIds ?? []), videoId]));
  const expected = Array.from(new Set(expectedVideoIds));
  const complete = expected.length > 0 && expected.every(id => videoIds.includes(id));
  history[key] = {
    ...previous,
    videoIds,
    expectedVideoIds: expected,
    ...(complete ? { completedAt: previous.completedAt ?? new Date().toISOString() } : {}),
  };
  await AsyncStorage.setItem(historyKey(uid), JSON.stringify(history));
  return complete;
}

export async function recordSessionFeeling(uid: string, feeling: SessionFeeling, date = new Date()) {
  const history = await getSessionHistory(uid);
  const key = sessionDateKey(date);
  history[key] = { ...history[key], completedAt: history[key]?.completedAt ?? new Date().toISOString(), feeling };
  await AsyncStorage.setItem(historyKey(uid), JSON.stringify(history));
}

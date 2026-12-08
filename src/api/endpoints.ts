import { api } from './client';

// Access and trial fields come from the backend on work/dashboard-backend
// (FRONTEND_AUTH_BILLING.md, section 3). The deployed backend does not send
// them yet, so they are optional. The trial is managed by the backend only.
export type Access = {
  enforced: boolean;
  has_access: boolean;
  entitled: boolean;
  source: 'admin' | 'subscription' | 'trial' | null;
  subscription_access_until: string | null;
  subscription_environment: 'production' | 'sandbox' | null;
  checked_at: string;
  offline_access_until: string | null;
};
export type Profile = {
  uid: string;
  name: string | null;
  email: string | null;
  is_admin: boolean;
  email_verified?: boolean;
  trial_eligible?: boolean;
  trial_started_at?: string | null;
  trial_ends_at?: string | null;
  trial_active?: boolean;
  trial_days_remaining?: number;
  access?: Access;
};
export type HomeVideo = {
  video_id: string;
  title: string;
  description: string;
  released_at: string;
  metadata?: { categories?: string[]; age_rating?: string };
  is_favourite: boolean;
  duration: number;
  thumbnail_url: string | null;
  thumbnail_blurhash?: string | null;
  resolutions?: string[];
};
export type Category = { name: string; videos: HomeVideo[] };
export type HomeFeed = { categories: Category[]; thumbnails_expire_at: number };
export type PlayInfo = HomeVideo & { hls_url: string; embed_url?: string; expires_at: number };

export type WaterDay = { day: string; water_ml: number };
export type WaterHistory = { from: string; to: string; days: WaterDay[] };
export type WellnessTipFile = {
  tip_id: string;
  title: string;
  file_name: string;
  file_size: number;
  page_count: number;
  thumbnail_url: string;
  pdf_url: string;
  created_at: string;
};
export type WellnessTipsResponse = { tips: WellnessTipFile[]; links_expire_at: number };
export type StepsDay = { day: string; steps: number };
export type StepsHistory = { first_day: string | null; from: string | null; to: string | null; days: StepsDay[] };

/** YYYY-MM-DD in the phone's local timezone (the water API requires local dates). */
export function localDateString(date = new Date()) {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export const Api = {
  me: () => api<Profile>('GET', '/auth/me'),
  setName: (name: string) => api<Profile>('PATCH', '/auth/me', { name }),
  deleteMe: () => api('DELETE', '/auth/me'),
  home: () => api<HomeFeed>('GET', '/videos/home'),
  video: (id: string) => api<PlayInfo>('GET', `/videos/${id}`),
  wellnessTips: () => api<WellnessTipsResponse>('GET', '/wellness-tips'),
  steps: (today = localDateString(), day?: string) => api<StepsDay>('GET', `/steps?today=${today}${day ? `&day=${day}` : ''}`),
  stepsHistory: (today = localDateString(), from?: string, to?: string) => {
    const range = `${from ? `&from=${from}` : ''}${to ? `&to=${to}` : ''}`;
    return api<StepsHistory>('GET', `/steps/history?today=${today}${range}`);
  },
  saveSteps: (day: string, steps: number, today = localDateString()) =>
    api<StepsDay & { message?: string }>('POST', `/steps?today=${today}`, { day, steps }),
  favourites: () => api<string[]>('GET', '/favourites'),
  addFav: (video_id: string) => api('POST', '/favourites', { video_id }),
  removeFav: (id: string) => api('DELETE', `/favourites/${id}`),
  waterHistory: (today = localDateString()) => api<WaterHistory>('GET', `/water-intake?today=${today}`),
  saveWater: (day: string, water_ml: number, today = localDateString()) =>
    api<WaterDay & { message: string }>('POST', `/water-intake?today=${today}`, { day, water_ml }),
};

// Plans remain local app data until their backend endpoint is available.
export type Tip = { id: string; title: string; summary: string; image: string; readMin: number; tag: string; ago: string };
export type Plan = { id: string; name: string; price: string; period: string; features: string[] };

const TIPS: Tip[] = [1, 2].map(i => ({
  id: String(i),
  title: 'Why Your Desk Job is Hurting Your Spine ?',
  tag: 'Posture',
  readMin: 4,
  ago: '3d ago',
  summary: 'Small daily habits at your workstation compound over years. Here is what our Specialists want you to change first.',
  image: `https://picsum.photos/seed/tip${i}/600/360`,
}));

const PLANS: Plan[] = [
  { id: 'free', name: 'Free', price: '₹0', period: 'forever', features: ['Limited sessions', 'Wellness tips'] },
  { id: 'monthly', name: 'Pro Monthly', price: '₹299', period: '/month', features: ['All sessions', 'Tracker & reminders', 'Favourites sync'] },
  { id: 'yearly', name: 'Pro Yearly', price: '₹1,999', period: '/year', features: ['Everything in Pro', 'Save 45%', 'Priority specialist tips'] },
];

export const ContentApi = {
  tips: async () => TIPS,
  plans: async () => PLANS,
};

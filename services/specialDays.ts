/**
 * specialDays.ts — API client for the Special Day auto-wish system
 * (2026-12-16). Bangladesh important days: Home banner all day
 * (Asia/Dhaka), one all-member notification and one FriendsBD official
 * shout per occurrence, sent by the server runner. This client only
 * reads today's banner payload and (admin) the settings list — it never
 * computes dates or sends wishes itself; the server decides what today
 * is in Asia/Dhaka.
 */
import { sfFetch } from './siteFeatures';

export interface SpecialDayBanner {
  id: string;
  name: string;
  category: string;
  mourning: boolean;
  kicker: string;
  title: string;
  bn: string;
  message: string;
  date: string; // Asia/Dhaka YYYY-MM-DD
  occurrenceStart: string;
  occurrenceEnd: string;
}

export interface SpecialDayChannels {
  banner: boolean;
  notification: boolean;
  shout: boolean;
}

export interface SpecialDaySetting {
  id: string;
  name: string;
  category: string;
  mourning: boolean;
  approx: boolean;
  note: string;
  enabled: boolean;
  kicker: string;
  title: string;
  bn: string;
  message: string;
  channels: SpecialDayChannels;
  customized: boolean;
  month?: number;
  day?: number;
  start?: string;
  end?: string;
  today: boolean;
  occurrence: { start: string; end: string } | null;
  nextOccurrence: { start: string; end: string; active: boolean } | null;
  needsDateUpdate: boolean;
  sendStatus: { notification: string | null; shout: string | null } | null;
}

export interface SpecialDayPatch {
  enabled?: boolean;
  kicker?: string;
  title?: string;
  bn?: string;
  message?: string;
  channels?: Partial<SpecialDayChannels>;
  start?: string;
  end?: string;
  reset?: boolean;
}

export const specialDaysApi = {
  today: () => sfFetch<{ date: string; days: SpecialDayBanner[] }>('/special-days/today', { method: 'GET' }),
  list: () => sfFetch<{ date: string; days: SpecialDaySetting[] }>('/special-days', { method: 'GET' }),
  update: (id: string, patch: SpecialDayPatch) =>
    sfFetch<{ success: boolean; day: SpecialDaySetting }>(`/special-days/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  runNow: () => sfFetch<any>('/special-days/run', { method: 'POST', body: JSON.stringify({}) }),
};

/** Asia/Dhaka YYYY-MM-DD for an instant (same rule as the server). */
export const dhakaDateString = (now: number = Date.now()): string =>
  new Date(now).toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });

/**
 * Pure banner visibility rule (harness-tested): a banner shows only when
 * the server says the day is active TODAY in Dhaka and the member has
 * not dismissed this occurrence. Anything else renders nothing, so the
 * Home layout collapses with no empty gap.
 */
export function visibleSpecialDayBanners(
  days: SpecialDayBanner[] | null | undefined,
  todayDhaka: string,
  dismissedKeys: ReadonlySet<string>,
): SpecialDayBanner[] {
  if (!Array.isArray(days)) return [];
  return days.filter(
    (d) => d && d.date === todayDhaka && !dismissedKeys.has(`${d.date}:${d.id}`),
  );
}

export const specialDayDismissKey = (date: string, id: string): string =>
  `special_day_dismissed_${date}_${id}`;

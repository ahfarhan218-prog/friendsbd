/**
 * pushService.ts — Web Push (browser push notifications) client.
 *
 * Re-enabled 2026-12-10 (browser-push build). The previous implementation
 * hardcoded a fabricated VAPID public key — that key is gone for good.
 * The public key is now fetched from the server at runtime
 * (GET /api/push/vapid-public-key); the private key never leaves the
 * server. Never hardcode a VAPID key here.
 *
 * Server contract (server/routes/push.js):
 *   GET    /api/push/vapid-public-key  → { publicKey }
 *   POST   /api/push/subscribe         { endpoint, keys: { p256dh, auth }, userAgent }
 *   POST/DELETE /api/push/unsubscribe  { endpoint? }
 *   POST   /api/push/test              → { success, sent, failed }
 *   GET    /api/push/prefs             → { master, types, quietHours }
 *   PATCH  /api/push/prefs             { master?, types?, quietHours? }
 *   GET    /api/push/subscriptions     → { subscriptions: [{ endpoint, userAgent, createdAt }] }
 *
 * Defaults: every push type defaults TRUE except `friend-online`
 * (opt-in). Quiet hours default: enabled, 00:00–06:00 Dhaka time.
 * Master default true.
 *
 * The exported function names/signatures of registerServiceWorker /
 * unregisterServiceWorker are unchanged so existing callers (App.tsx)
 * keep working.
 */

import { API_BASE, getAuthHeaders } from './mongoService';

export type PushState = 'unsupported' | 'denied' | 'subscribed' | 'unsubscribed';

export interface PushTypeDef {
  key: string;
  label: string;
}

/** All 25 push types, in contract order. Labels are the contract labels. */
export const PUSH_TYPES: PushTypeDef[] = [
  { key: 'shout-reply', label: 'Shout replies' },
  { key: 'shout-reaction', label: 'Shout reactions' },
  { key: 'shout-mention', label: 'Mentions' },
  { key: 'shout-milestone', label: 'Shout milestones' },
  { key: 'inbox-message', label: 'Inbox messages' },
  { key: 'friend-request', label: 'Friend requests' },
  { key: 'new-follower', label: 'New followers' },
  { key: 'friend-online', label: 'Friend online' },
  { key: 'quiz-result', label: 'Quiz results & RP rewards' },
  { key: 'live-quiz', label: 'Live quiz starts' },
  { key: 'coin-drop', label: 'Golden Coin drops' },
  { key: 'duel-challenge', label: 'Duel & challenge invites' },
  { key: 'level-up', label: 'New badges' },
  { key: 'streak-reminder', label: 'Daily streak reminders' },
  { key: 'birthday', label: 'Birthdays' },
  { key: 'daily-digest', label: 'Daily digest' },
  { key: 'weekly-summary', label: 'Weekly summary' },
  { key: 'memory', label: 'Memories (1 year ago)' },
  { key: 'shop-offer', label: 'Shop offers' },
  { key: 'event-countdown', label: 'Event countdowns' },
  { key: 'poll', label: 'New polls' },
  { key: 'deposit', label: 'Deposit approvals' },
  { key: 'mod-alert', label: 'Mod queue alerts' },
  { key: 'maintenance', label: 'Maintenance notices' },
  { key: 'announcement', label: 'Announcements' },
];

/** Per-type defaults: everything on except `friend-online` (opt-in). */
export const PUSH_TYPE_DEFAULTS: Record<string, boolean> = Object.fromEntries(
  PUSH_TYPES.map((t) => [t.key, t.key !== 'friend-online'])
);

export const DEFAULT_QUIET_HOURS = { enabled: true, start: '00:00', end: '06:00' };

export interface PushPrefs {
  master: boolean;
  types: Record<string, boolean>;
  quietHours: { enabled: boolean; start: string; end: string };
}

export function defaultPushPrefs(): PushPrefs {
  return { master: true, types: { ...PUSH_TYPE_DEFAULTS }, quietHours: { ...DEFAULT_QUIET_HOURS } };
}

/** Merge server prefs over the defaults (server may omit keys). */
export function normalizePushPrefs(server: Partial<PushPrefs> | null | undefined): PushPrefs {
  const d = defaultPushPrefs();
  if (!server) return d;
  return {
    master: server.master !== undefined ? !!server.master : d.master,
    types: { ...d.types, ...(server.types || {}) },
    quietHours: { ...d.quietHours, ...(server.quietHours || {}) },
  };
}

export interface PushSubscriptionInfo {
  endpoint: string;
  userAgent: string;
  createdAt: string;
}

export interface PushResult {
  ok: boolean;
  state: PushState;
  error?: string;
}

export interface TestPushResult {
  success: boolean;
  sent: number;
  failed: number;
  error?: string;
}

export function isPushSupported(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) outputArray[i] = rawData.charCodeAt(i);
  return outputArray;
}

function arrayBufferToBase64Url(buffer: ArrayBuffer | null): string {
  if (!buffer) return '';
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) binary += String.fromCharCode(bytes[i]);
  return window.btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function getRegistration(): Promise<ServiceWorkerRegistration | null> {
  if (!('serviceWorker' in navigator)) return null;
  try {
    return (await navigator.serviceWorker.ready) || null;
  } catch {
    return null;
  }
}

/** Fetch the VAPID public key from the server (never hardcoded). */
export async function getVapidPublicKey(): Promise<string> {
  const res = await fetch(`${API_BASE}/push/vapid-public-key`);
  if (!res.ok) throw new Error('Could not load the push key from the server');
  const data = (await res.json()) as { publicKey?: string };
  if (!data.publicKey) throw new Error('Server did not return a push key');
  return data.publicKey;
}

/** Current browser push state. Never throws — unknown errors read as 'unsubscribed'. */
export async function getPushState(): Promise<PushState> {
  if (!isPushSupported()) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  try {
    const reg = await getRegistration();
    const sub = await reg?.pushManager.getSubscription();
    return sub ? 'subscribed' : 'unsubscribed';
  } catch {
    return 'unsubscribed';
  }
}

/**
 * Subscribe this browser for push. Requests notification permission when
 * it has not been decided yet. Never throws — failures come back as
 * { ok: false, state, error } so callers can show a plain message.
 */
export async function subscribePush(): Promise<PushResult> {
  if (!isPushSupported()) return { ok: false, state: 'unsupported', error: 'Push notifications are not supported in this browser.' };
  try {
    if (Notification.permission === 'denied') {
      return { ok: false, state: 'denied', error: 'Notifications are blocked. Allow notifications in your browser settings to turn push on.' };
    }
    if (Notification.permission === 'default') {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') {
        return { ok: false, state: perm === 'denied' ? 'denied' : 'unsubscribed', error: 'Notification permission was not granted.' };
      }
    }
    const reg = await navigator.serviceWorker.register('/sw.js');
    const publicKey = await getVapidPublicKey();
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey),
      });
    }
    const res = await fetch(`${API_BASE}/push/subscribe`, {
      method: 'POST',
      headers: getAuthHeaders(),
      body: JSON.stringify({
        endpoint: sub.endpoint,
        keys: {
          p256dh: arrayBufferToBase64Url(sub.getKey('p256dh')),
          auth: arrayBufferToBase64Url(sub.getKey('auth')),
        },
        userAgent: navigator.userAgent,
      }),
    });
    if (!res.ok) throw new Error('Could not save the push subscription on the server');
    return { ok: true, state: 'subscribed' };
  } catch (e: any) {
    return { ok: false, state: 'unsubscribed', error: e?.message || 'Could not turn push notifications on.' };
  }
}

/**
 * Unsubscribe this browser (browser-side + server-side). Never throws.
 */
export async function unsubscribePush(): Promise<PushResult> {
  if (!isPushSupported()) return { ok: false, state: 'unsupported', error: 'Push notifications are not supported in this browser.' };
  try {
    const reg = await getRegistration();
    const sub = await reg?.pushManager.getSubscription();
    let endpoint: string | undefined;
    if (sub) {
      endpoint = sub.endpoint;
      try { await sub.unsubscribe(); } catch { /* already gone server-side; still clear below */ }
    }
    try {
      await fetch(`${API_BASE}/push/unsubscribe`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify(endpoint ? { endpoint } : {}),
      });
    } catch { /* server cleanup is best-effort; the browser side is already gone */ }
    return { ok: true, state: 'unsubscribed' };
  } catch (e: any) {
    return { ok: false, state: 'unsubscribed', error: e?.message || 'Could not turn push notifications off.' };
  }
}

/** Load the server push prefs (master, per-type, quiet hours). */
export async function getPushPrefs(): Promise<PushPrefs> {
  const res = await fetch(`${API_BASE}/push/prefs`, { headers: getAuthHeaders() });
  if (!res.ok) throw new Error('Could not load push preferences');
  return normalizePushPrefs((await res.json()) as Partial<PushPrefs>);
}

/** Save a partial prefs patch; returns the normalized saved prefs. */
export async function updatePushPrefs(patch: Partial<PushPrefs>): Promise<PushPrefs> {
  const res = await fetch(`${API_BASE}/push/prefs`, {
    method: 'PATCH',
    headers: getAuthHeaders(),
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw new Error('Could not save push preferences');
  return normalizePushPrefs((await res.json()) as Partial<PushPrefs>);
}

/** Devices/browsers currently subscribed for this account. */
export async function listPushSubscriptions(): Promise<PushSubscriptionInfo[]> {
  const res = await fetch(`${API_BASE}/push/subscriptions`, { headers: getAuthHeaders() });
  if (!res.ok) throw new Error('Could not load subscribed devices');
  const data = (await res.json()) as { subscriptions?: PushSubscriptionInfo[] };
  return Array.isArray(data.subscriptions) ? data.subscriptions : [];
}

/** Ask the server to send a test push to this account's subscriptions. */
export async function sendTestPush(): Promise<TestPushResult> {
  try {
    const res = await fetch(`${API_BASE}/push/test`, {
      method: 'POST',
      headers: getAuthHeaders(),
      body: JSON.stringify({}),
    });
    if (!res.ok) return { success: false, sent: 0, failed: 0, error: 'Test push failed on the server' };
    const data = (await res.json()) as { success?: boolean; sent?: number; failed?: number };
    return { success: !!data.success, sent: data.sent ?? 0, failed: data.failed ?? 0 };
  } catch (e: any) {
    return { success: false, sent: 0, failed: 0, error: e?.message || 'Test push failed' };
  }
}

/**
 * Register /sw.js and, if notification permission is already granted and
 * the master pref is on, subscribe for push. Best-effort: never throws,
 * so App.tsx startup can never break on push.
 */
export async function registerServiceWorker(): Promise<void> {
  try {
    if (!isPushSupported()) return;
    await navigator.serviceWorker.register('/sw.js');
    if (Notification.permission !== 'granted') return;
    let master = true;
    try {
      master = (await getPushPrefs()).master;
    } catch {
      master = true; // prefs unreadable — permission was already granted, keep the subscription
    }
    if (!master) return;
    await subscribePush();
  } catch {
    // Push is best-effort; a failure here must never break app startup.
  }
}

export async function unregisterServiceWorker(): Promise<void> {
  try {
    await unsubscribePush();
    const reg = await getRegistration();
    await reg?.unregister();
  } catch {
    // Best-effort cleanup only.
  }
}

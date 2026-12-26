/**
 * siteFeatures.ts — API client for the 47 picked site features.
 *
 * One shared fetch helper (same auth/timeout rules as mongoService.apiFetch)
 * plus a typed function per endpoint in ~/workspace/site-features/API-CONTRACT.md.
 * Calls EXACTLY the contract paths — never invents a different one.
 * Never computes balances or grants anything client-side: every mutation
 * returns the server's response (which carries the new balance) and every
 * error surfaces the server's own message.
 */
import { API_BASE, getAuthHeaders, handleUnauthorized } from './mongoService';
import { API_TIMEOUT_MS } from '../utils/loadTimeout';
import { getDeviceId } from '../utils/deviceId';

export async function sfFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const isGet = !init?.method || init.method === 'GET';
  const controller = new AbortController();
  const timer = isGet && !init?.signal ? setTimeout(() => controller.abort(), API_TIMEOUT_MS) : null;
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      headers: getAuthHeaders(),
      ...init,
      signal: init?.signal ?? controller.signal,
    });
  } catch (err: any) {
    throw new Error(`Network error on ${path}: ${err?.message || 'Failed to fetch'}`);
  } finally {
    if (timer) clearTimeout(timer);
  }
  if (res.status === 401) {
    // Same fail-open rule as mongoService: one endpoint 401 must not
    // destroy a valid session. Only an authoritative /auth/me dead
    // verdict clears the session (live female-profile bounce).
    await handleUnauthorized(path);
    throw new Error('Session expired. Please log in again.');
  }
  const text = await res.text();
  if (!res.ok) {
    let detail = text;
    try { const j = JSON.parse(text); detail = j.error || j.message || text; } catch { /* keep raw */ }
    const err: any = new Error(detail || res.statusText);
    err.status = res.status;
    throw err;
  }
  return (text ? JSON.parse(text) : {}) as T;
}

const get = <T>(path: string) => sfFetch<T>(path, { method: 'GET' });
const post = <T>(path: string, body?: any) =>
  sfFetch<T>(path, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) });
const patch = <T>(path: string, body: any) => sfFetch<T>(path, { method: 'PATCH', body: JSON.stringify(body) });
const del = <T>(path: string, body?: any) =>
  sfFetch<T>(path, { method: 'DELETE', body: body === undefined ? undefined : JSON.stringify(body) });

/** Read the server's error message off a thrown error, for toasts/alerts. */
export const sfErr = (err: any): string => {
  const m = err?.message || 'Something went wrong.';
  return m.length > 220 ? m.slice(0, 220) + '…' : m;
};

/** Current logged-in user from the session cache (never a network call). */
export const sessionUser = (): any | null => {
  try { return JSON.parse(localStorage.getItem('user_session') || 'null'); } catch { return null; }
};

// ── Types ────────────────────────────────────────────────────────────────────

export interface SavedItem { id: string; kind: 'shout' | 'forum' | 'photo'; targetId: string; createdAt?: number; }
export interface Suggestion { userId: string; username: string; name?: string; avatar?: string; reason: string; mutualCount?: number; }
export interface BirthdayUser { userId: string; username: string; name?: string; avatar?: string; day: number; }
export interface Visitor { userId: string; username: string; name?: string; avatar?: string; visitedAt: number; hidden?: boolean; }
export interface BlockEntry { targetUserId: string; kind: 'mute' | 'block'; }
export interface FollowEntry { kind: 'category' | 'hashtag'; value: string; }
export interface MemoryItem { kind: 'shout' | 'photo'; id: string; text?: string; image?: string; createdAt: number; yearsAgo: number; }
export interface Room { id: string; name: string; topic?: string; description?: string; hostId?: string; hostName?: string; memberCount?: number; createdAt?: number; messages?: RoomMessage[]; members?: string[]; memberIds?: string[]; eliteOnly?: boolean; }
export interface RoomMessage { id: string; userId: string; username?: string; userName?: string; avatar?: string; text: string; timestamp: number; }
export interface ScheduledShout { id: string; text: string; publishAt: number; createdAt?: number; status?: 'pending' | 'published' | 'cancelled'; shoutId?: string; publishedAt?: number; }
export interface PhotoTag { userId: string; username: string; name: string; avatar: string; taggedBy?: string; at?: number; }
export interface TaggedPhoto { id: string; image?: string; url?: string; caption?: string; taggedAt?: number; ownerId?: string; ownerName?: string; }
export interface DuelRound { round: number; challengerMove: number; opponentMove: number; winnerId?: string | null; at?: number; }
export interface DuelGameState {
  enabled: boolean; round: number; winsNeeded: number;
  challengerWins: number; opponentWins: number;
  // Pending moves are stripped server-side — only these flags arrive.
  myMoveSubmitted: boolean; opponentMoveSubmitted: boolean;
  rounds: DuelRound[]; startedAt?: number | null; finishedAt?: number | null;
}
export interface Duel { id: string; challengerId: string; challengerName?: string; opponentId: string; opponentName?: string; game: 'ludo' | 'cricket' | 'colorball'; status: 'pending' | 'accepted' | 'declined' | 'completed' | 'disputed' | 'cancelled' | 'expired'; winnerId?: string; createdAt?: number; expiresAt?: number; eliteOnly?: boolean; gameState?: DuelGameState | null; }
export interface ModQueueItem { id: string; kind: 'report' | 'appeal' | 'reward-approval' | 'anon-shout' | 'spam-flag' | 'verification' | 'dispute'; refId: string; summary: string; createdAt: number; status: string; priority?: boolean; }
export interface StaffStat { userId: string; username: string; role: string; actionsThisMonth: number; reportsResolved: number; approvals: number; rejects: number; warns: number; bans: number; }
export interface Digest { weekStart: number; newMembers: number; reportsOpened: number; reportsResolved: number; topPosts: any[]; mostActiveUsers: any[]; totalShouts: number; }
export interface VerificationRequest { id: string; userId: string; username?: string; name?: string; avatar?: string; reason: string; createdAt: number; status?: string; }
export interface ScheduledAnnouncement { id: string; text: string; publishAt: number; kind: 'announcement' | 'shout'; status?: 'pending' | 'published' | 'cancelled'; shoutId?: string; publishedAt?: number; createdAt?: number; }
export interface KeywordAlert { id: string; keyword: string; createdAt?: number; }
export interface ShopItem { id: string; kind: 'frame' | 'badgeColor' | 'nameColor' | 'theme' | 'shoutStyle'; name: string; cost: number; costCurrency: 'points' | 'reputation_points'; apCost?: number; preview?: string; eliteOnly?: boolean; discountedCost?: number; discountedApCost?: number; goldDiscount?: boolean; }
export interface GiftItem { id: string; name: string; emoji: string; costGolden: number; }
export interface ReceivedGift { giftId: string; giftName?: string; emoji?: string; fromUserId: string; fromUsername?: string; at: number; }
export interface SpinPrize { prize: { type: string; label: string; amount?: number; itemId?: string; name?: string }; label?: string; amount?: number; kind?: string; eliteMultiplier?: number; isElite?: boolean; spinsToday?: number; spinsLeft?: number; balances?: { silverPoints: number; points: number; goldenCoins: number }; }
export interface EliteStatus {
  isElite: boolean;
  premiumExpiry: number | null;
  eliteSince: number | null;
  monthlyGift: { month: string; claimed: boolean; gift: { goldenCoins: number; reputation_points: number } };
  anniversary: { anniversaryAt: number | null; claimed: boolean; eligible: boolean; gift: { goldenCoins: number; reputation_points: number; badge: string } };
}
export interface FeaturedMember { user: any; weekStart: number; }
export interface SiteBanner { text: string; enabled: boolean; }

// ── Saved posts ──────────────────────────────────────────────────────────────
export const savedApi = {
  // Only shouts can be saved; the server rejects any other kind.
  save: (kind: 'shout', targetId: string) => post<{ saved: SavedItem }>('/saved', { kind, targetId }),
  unsave: (id: string) => del<{ success: boolean }>(`/saved/${id}`),
  mine: () => get<SavedItem[]>('/saved/mine'),
};

// ── Friend suggestions ───────────────────────────────────────────────────────
export const suggestionsApi = {
  friends: () => get<Suggestion[]>('/suggestions/friends'),
};

// ── Birthday / status / cover / music (users.js) ─────────────────────────────
export const profileApi = {
  updateMe: (body: { dateOfBirth?: number; status?: string; mood?: string; coverPhoto?: string; coverType?: 'image' | 'video' }) =>
    patch<any>('/users/me/profile', body),
  birthdays: () => get<BirthdayUser[]>('/users/birthdays'),
  updateMusic: (track: string, artist: string) => patch<any>('/users/me/music', { track, artist }),
  clearMusic: () => del<any>('/users/me/music'),
  restrict: (userId: string, reason: string, until?: number) =>
    post<any>(`/users/${userId}/restrict`, { reason, until }),
  unrestrict: (userId: string) => post<any>(`/users/${userId}/unrestrict`, {}),
  trialModerator: (userId: string, days = 7) => post<any>(`/users/${userId}/trial-moderator`, { days }),
};

// ── Profile visitors ─────────────────────────────────────────────────────────
export const visitorsApi = {
  record: (userId: string) => post<any>(`/visitors/${userId}/visit`, {}),
  mine: () => get<Visitor[]>('/visitors/me'),
};

// ── Mute / Block ─────────────────────────────────────────────────────────────
export const blocksApi = {
  add: (targetUserId: string, kind: 'mute' | 'block') => post<any>('/blocks', { targetUserId, kind }),
  remove: (targetUserId: string) => del<any>(`/blocks/${targetUserId}`),
  mine: () => get<BlockEntry[]>('/blocks/mine'),
};

// ── Follow topics ────────────────────────────────────────────────────────────
export const followsApi = {
  follow: (kind: 'category' | 'hashtag', value: string) => post<any>('/follows', { kind, value }),
  unfollow: (kind: 'category' | 'hashtag', value: string) => del<any>('/follows', { kind, value }),
  mine: () => get<FollowEntry[]>('/follows/mine'),
};

// ── Memories ─────────────────────────────────────────────────────────────────
export const memoriesApi = {
  mine: () => get<MemoryItem[]>('/memories/mine'),
};

// ── Elite Member Tools (Phase 4: SOCIAL) ──────────────────────────
// Elite leaderboard entry (same competition ranking as the main board)
// and the Hall of Fame (all-time top 3 Elite + anniversary veterans).
export interface EliteLeaderboardEntry { id: string; name?: string; username?: string; avatar?: string; level?: number; points: number; rank: number; badges?: string[]; isPremium?: boolean; premiumExpiry?: number | null; premiumUntil?: number | null; activeCosmetics?: { nameColor?: string; frame?: string } | null; }
export interface EliteHallOfFame { champions: EliteLeaderboardEntry[]; veterans: EliteLeaderboardEntry[]; }
export interface EliteLeaderboard { users: EliteLeaderboardEntry[]; hallOfFame: EliteHallOfFame; }

// ── Group chat rooms ─────────────────────────────────────────────────────────
// Server shapes (Apps partial fix A5): create/join answer
// {success, room}, sendMessage answers {success, message}, messages
// carry senderId/senderName. Unwrap + map here so pages always see a
// Room / RoomMessage with memberCount, hostName, userId, userName.
const mapRoomMessage = (m: any): RoomMessage => ({
  ...m,
  userId: m?.userId || m?.senderId || '',
  userName: m?.userName || m?.senderName || m?.username || 'Member',
  username: m?.username || m?.senderName || '',
});
const mapRoom = (raw: any): Room => {
  const room = raw?.room || raw || {};
  const memberIds: string[] = Array.isArray(room.memberIds) ? room.memberIds
    : Array.isArray(room.members) ? room.members : [];
  return {
    ...room,
    memberIds,
    members: memberIds,
    memberCount: typeof room.memberCount === 'number' ? room.memberCount : memberIds.length,
    hostName: room.hostName || (room.hostId === 'system' ? 'FriendsBD' : 'Unknown'),
    messages: Array.isArray(room.messages) ? room.messages.map(mapRoomMessage) : room.messages,
  };
};
export const roomsApi = {
  create: async (name: string, topic: string, description?: string, eliteOnly?: boolean): Promise<Room> =>
    mapRoom(await post<any>('/rooms', { name, topic, description, eliteOnly: eliteOnly === true })),
  list: async (): Promise<Room[]> => {
    const data: any = await get<any>('/rooms');
    const list = Array.isArray(data) ? data : (data?.rooms || []);
    return list.map(mapRoom);
  },
  get: async (id: string): Promise<Room> => mapRoom(await get<any>(`/rooms/${id}`)),
  join: async (id: string): Promise<Room> => mapRoom(await post<any>(`/rooms/${id}/join`, {})),
  sendMessage: async (id: string, text: string): Promise<RoomMessage> => {
    const data: any = await post<any>(`/rooms/${id}/messages`, { text });
    return mapRoomMessage(data?.message || data);
  },
  remove: (id: string) => del<any>(`/rooms/${id}`),
  // ── Phase 4: the Elite Lounge (find-or-create, Elite-only, behind
  // the 'elite-lounge' early-access flag). The server 403s non-Elite
  // callers and a closed flag — this only ever reads the answer.
  eliteLounge: async (): Promise<Room> => mapRoom(await get<any>('/rooms/elite-lounge')),
};

// ── Post schedule (user shouts) ──────────────────────────────────────────────
export const scheduledShoutsApi = {
  create: (text: string, publishAt: number) => post<ScheduledShout>('/scheduled-shouts', { text, publishAt }),
  mine: () => get<ScheduledShout[]>('/scheduled-shouts/mine'),
  remove: (id: string) => del<any>(`/scheduled-shouts/${id}`),
};

// ── Shout notifications (reactions, replies, mute, prefs, leaderboards) ──
// Client for the shout-notification contract: the server sends REACTION /
// REPLY / MENTION / milestone notifications itself — this client never
// posts notifications for shouts, it only reads reaction data and manages
// mute + per-type preferences.
export interface WhoReactedEntry {
  userId: string;
  name: string;
  username: string;
  avatar: string;
  reaction: string;
  at?: number;
  // Elite Tools (Phase 2): live Elite status, enriched server-side in
  // GET /shouts/:id/reactions — drives the crown badge.
  isPremium?: boolean;
  // Animated name colour id, live-Elite gated server-side ('' if none).
  nameColor?: string;
}

export interface NotifPrefs {
  shoutReaction: boolean;
  shoutReply: boolean;
  shoutMention: boolean;
}

export interface ReactionLeaderEntry {
  userId: string;
  name: string;
  username: string;
  avatar: string;
  reactions: number;
  // Elite Tools (Phase 2): live Elite status, enriched server-side in
  // GET /shouts/leaderboard/reactions — drives the crown badge.
  isPremium?: boolean;
  // Animated name colour id, live-Elite gated server-side ('' if none).
  nameColor?: string;
}

export const shoutNotifApi = {
  /** Who reacted to a shout, newest first. */
  whoReacted: (id: string) => get<WhoReactedEntry[]>(`/shouts/${id}/reactions`),
  /** Toggle a reaction on a reply; returns the server's reactions map. */
  reactToReply: (shoutId: string, replyId: string, reaction: string) =>
    post<{ success: boolean; reactions?: Record<string, any> }>(
      `/shouts/${shoutId}/replies/${replyId}/react`, { reaction }),
  /** Mute / unmute notifications from one shout. */
  mute: (id: string) => post<{ success: boolean }>(`/shouts/${id}/mute`, {}),
  unmute: (id: string) => del<{ success: boolean }>(`/shouts/${id}/mute`),
  mutedMine: () => get<string[]>('/shouts/muted/mine'),
  /** Per-type notification preferences (server-side). */
  getNotifPrefs: () => get<NotifPrefs>('/users/me/notif-prefs'),
  updateNotifPrefs: (body: Partial<NotifPrefs>) =>
    patch<NotifPrefs>('/users/me/notif-prefs', body),
  /** Most-reacted shout of the period — a shout doc, or {shout: null}. */
  topReacted: (period: 'day' | 'week' = 'week') =>
    get<any>(`/shouts/top-reacted?period=${period}`),
  /** Weekly reaction leaderboard (top 10). */
  reactionLeaderboard: (period: 'day' | 'week' = 'week') =>
    get<ReactionLeaderEntry[]>(`/shouts/leaderboard/reactions?period=${period}`),
};

// ── Anonymous shout ──────────────────────────────────────────────────────────
export const shoutsApi = {
  anonymous: (text: string) => post<any>('/shouts/anonymous', { text }),
  // payWith: 'goldenCoins' (50/6h) or 'ap' (100 AP/6h) — server-priced.
  boost: (id: string, hours = 6, payWith?: 'goldenCoins' | 'ap') => post<any>(`/shouts/${id}/boost`, { hours, ...(payWith ? { payWith } : {}) }),
};

// ── Photo tagging ────────────────────────────────────────────────────────────
export const photoTagsApi = {
  tag: (photoId: string, taggedUserId: string) => post<any>(`/photos/${photoId}/tags`, { taggedUserId }),
  untag: (photoId: string, userId: string) => del<any>(`/photos/${photoId}/tags/${userId}`),
  list: (photoId: string) => get<PhotoTag[]>(`/photos/${photoId}/tags`),
  taggedForUser: (userId: string) => get<TaggedPhoto[]>(`/photos/user/${userId}/tagged`),
};

// ── Game duels ───────────────────────────────────────────────────────────────
export const duelsApi = {
  // ── Phase 4: eliteOnly challenges go to the Elite Duel Arena — both
  // duelists must be active Elite (server 403s otherwise) and the
  // winner gets double prizes (+40 RP + 20 golden).
  challenge: (opponentId: string, game: 'ludo' | 'cricket' | 'colorball', eliteOnly?: boolean) => post<Duel>('/duels', { opponentId, game, eliteOnly: eliteOnly === true }),
  accept: (id: string) => post<Duel>(`/duels/${id}/accept`, {}),
  decline: (id: string) => post<Duel>(`/duels/${id}/decline`, {}),
  cancel: (id: string) => post<Duel>(`/duels/${id}/cancel`, {}),
  // Real server game: secret number 1-6, best of 5 (first to 3 rounds).
  move: (id: string, move: number) => post<Duel>(`/duels/${id}/move`, { move }),
  // Legacy self-report — server only accepts this for no-game duels.
  result: (id: string, winnerId: string) => post<Duel>(`/duels/${id}/result`, { winnerId }),
  mine: () => get<Duel[]>('/duels/mine'),
};

// ── Referrals / Achievements (read + server check only) ─────────────────────
export const referralsApi = {
  mine: () => get<{ code: string; invitedCount: number; earnedPoints: number }>('/referrals/mine'),
};
export const achievementsApi = {
  mine: () => get<any>('/achievements/mine'),
  definitions: () => get<any>('/achievements/definitions'),
  check: () => post<any>('/achievements/check', {}),
};

// ── Moderation queue ─────────────────────────────────────────────────────────
export const modQueueApi = {
  list: (kind?: string, status?: string) => {
    const q = new URLSearchParams();
    if (kind) q.set('kind', kind);
    if (status) q.set('status', status);
    const s = q.toString();
    return get<ModQueueItem[]>(`/mod-queue${s ? `?${s}` : ''}`);
  },
  action: (kind: string, refId: string, action: 'approve' | 'reject' | 'delete' | 'warn', note?: string) =>
    post<any>(`/mod-queue/${encodeURIComponent(kind)}/${encodeURIComponent(refId)}/action`, { action, note }),
};

// ── Scheduled announcements ──────────────────────────────────────────────────
export const scheduledApi = {
  create: (text: string, publishAt: number, kind: 'announcement' | 'shout' = 'announcement') =>
    post<ScheduledAnnouncement>('/scheduled', { text, publishAt, kind }),
  list: () => get<ScheduledAnnouncement[]>('/scheduled'),
  remove: (id: string) => del<any>(`/scheduled/${id}`),
};

// ── Mass announcement ────────────────────────────────────────────────────────
export const announcementsApi = {
  mass: (text: string) => post<{ sentCount: number }>('/announcements/mass', { text }),
};

// ── Site banner ──────────────────────────────────────────────────────────────
export const bannerApi = {
  get: () => get<SiteBanner | null>('/site-config/banner'),
  set: (text: string) => post<SiteBanner>('/site-config/banner', { text }),
  remove: () => del<any>('/site-config/banner'),
};

// ── Verification ─────────────────────────────────────────────────────────────
// Verified ticks (2026-12-13): Blue/Gold tick admin + own status.
export const verifiedApi = {
  me: () => get<any>('/verified/me'),
  applications: () => get<any[]>('/verified/admin/applications'),
  approve: (userId: string) => post<any>(`/verified/admin/applications/${encodeURIComponent(userId)}/approve`, {}),
  reject: (userId: string, reason: string) => post<any>(`/verified/admin/applications/${encodeURIComponent(userId)}/reject`, { reason }),
  holders: () => get<any[]>('/verified/admin/holders'),
  remove: (userId: string, reason: string) => post<any>(`/verified/admin/remove/${encodeURIComponent(userId)}`, { reason }),
};

export const verificationApi = {
  apply: (reason: string) => post<any>('/verification/apply', { reason }),
  mine: () => get<any>('/verification/mine'),
  queue: () => get<VerificationRequest[]>('/verification/queue'),
  approve: (id: string) => post<any>(`/verification/${id}/approve`, {}),
  reject: (id: string, note?: string) => post<any>(`/verification/${id}/reject`, { note }),
};

// ── Keyword alerts ───────────────────────────────────────────────────────────
export const keywordAlertsApi = {
  create: (keyword: string) => post<KeywordAlert>('/keyword-alerts', { keyword }),
  list: () => get<KeywordAlert[]>('/keyword-alerts'),
  remove: (id: string) => del<any>(`/keyword-alerts/${id}`),
};

// ── Join approval ────────────────────────────────────────────────────────────
export const joinApprovalApi = {
  set: (enabled: boolean) => post<any>('/site-config/join-approval', { enabled }),
  pending: () => get<any[]>('/auth/pending'),
  approve: (id: string) => post<any>(`/auth/${id}/approve`, {}),
  reject: (id: string) => post<any>(`/auth/${id}/reject`, {}),
};

// ── 2FA (TOTP) ───────────────────────────────────────────────────────────────
export const twoFactorApi = {
  setup: () => post<{ secret: string; otpauthUrl: string; qrData?: string }>('/2fa/setup', {}),
  verify: (code: string) => post<{ backupCodes: string[] }>('/2fa/verify', { code }),
  // Fake-ID detection: the challenge completes the login, so it sends
  // the device id — the server records it in login history exactly like
  // POST /auth/login (server/routes/twoFactor.js).
  challenge: (tempToken: string, code: string) => post<any>('/2fa/challenge', { tempToken, code, deviceId: getDeviceId() }),
  disable: (code: string) => del<any>('/2fa', { code }),
  regenerateBackupCodes: () => post<{ backupCodes: string[] }>('/2fa/backup-codes/regenerate', {}),
};

// ── Staff stats / Weekly digest ──────────────────────────────────────────────
export const staffStatsApi = {
  all: (month?: string) => get<StaffStat[]>(`/staff-stats${month ? `?month=${encodeURIComponent(month)}` : ''}`),
  me: () => get<StaffStat>('/staff-stats/me'),
};
export const digestApi = {
  current: () => get<Digest>('/digest'),
  latest: () => get<Digest>('/digest/latest'),
};

// ── Profile shop / VIP day pass ──────────────────────────────────────────────
export const shopApi = {
  catalog: () => get<ShopItem[]>('/shop/catalog'),
  // payWith 'ap' pays the item's AP price; omitted pays costCurrency.
  buy: (itemId: string, payWith?: 'ap' | 'points' | 'reputation_points') => post<any>('/shop/buy', { itemId, ...(payWith ? { payWith } : {}) }),
  // NOTE: the server returns { cosmetics, activeCosmetics } — the old
  // type said `owned` and every reader got [] (owned styles never
  // showed on Home). Read `cosmetics` (fall back to `owned`).
  mine: () => get<{ cosmetics: string[]; owned?: string[]; activeCosmetics?: Record<string, string> }>('/shop/mine'),
  activate: (itemId: string) => post<any>('/shop/activate', { itemId }),
  vipDayPass: () => post<any>('/shop/vip-day-pass', {}),
};

// ── Elite Member Tools (Phase 2: IDENTITY) ───────────────────────────────
// Profile theme + nickname colour setters. Both are server-enforced
// (Elite-only theme; colour needs ownership or active Elite) — the
// client only sends the id and surfaces the server's answer.
export const eliteApi = {
  setProfileTheme: (theme: string) => patch<{ success: boolean; profileTheme: string }>('/users/me/profile-theme', { theme }),
  setNameColor: (colorId: string) => post<{ success: boolean; activeCosmetics: Record<string, string> }>('/users/me/name-color', { colorId }),
  // ── Phase 3: ECONOMY ───────────────────────────────────────────────
  // Elite economy state (monthly gift + anniversary) — read-only, the
  // server decides everything. The claim calls only ever POST with an
  // empty body; the server grants (or 403s / 409s) atomically.
  status: () => get<EliteStatus>('/elite/status'),
  claimMonthlyGift: () => post<{ success: boolean; gift: { goldenCoins: number; reputation_points: number }; month: string; goldenCoins: number; reputation_points: number }>('/elite/monthly-gift', {}),
  claimAnniversary: () => post<{ success: boolean; gift: { goldenCoins: number; reputation_points: number; badge: string }; goldenCoins: number; reputation_points: number; badges: string[] }>('/elite/anniversary', {}),
  // Upload a short animated-cover video (mp4/webm, max 5 MB) through
  // the same authenticated /api/upload pipeline as photos (magic-byte
  // checked server-side). Returns the stored video URL.
  uploadCoverVideo: async (file: File): Promise<string> => {
    const form = new FormData();
    form.append('image', file);
    const token = localStorage.getItem('auth_token');
    const res = await fetch(`${API_BASE}/upload`, {
      method: 'POST',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      body: form,
    });
    const text = await res.text();
    let body: any = {};
    try { body = text ? JSON.parse(text) : {}; } catch { /* keep raw */ }
    if (!res.ok) throw new Error(body.message || body.error || `Upload failed (${res.status}).`);
    const url = body?.data?.url;
    if (!url) throw new Error('Upload succeeded but returned no URL.');
    return url;
  },
};

// ── Template Shop (2026-12-10) ───────────────────────────────────────────
// Templates page (/templates). The server decides prices,
// ownership and expiry — these calls only send the item/currency/slot
// and surface the server's answer. Preview is pure client state and
// never calls this API (preview grants/deducts nothing).
export const templateApi = {
  get: () => get<import('../utils/templates').TemplateCatalog>('/templates'),
  defaults: () => get<{ defaults: import('../utils/templates').UiTemplates }>('/templates/defaults'),
  purchase: (item: 'home' | 'nav' | 'profileCard' | 'all', currency: 'RP' | 'GC') =>
    post<{ success: boolean; item: string; currency: string; amount: number; purchasedAt: number; expiresAt: number; newBalance: number; balances: { rp: number; gc: number } }>('/templates/purchase', { item, currency }),
  apply: (slot: string, design: string) =>
    post<{ success: boolean; slot: string; design: string; active: import('../utils/templates').UiTemplates }>('/templates/apply', { slot, design }),
  grant: (userId: string, item: 'home' | 'nav' | 'profileCard' | 'all') =>
    post<{ success: boolean; userId: string; item: string; purchasedAt: number; expiresAt: number }>('/templates/grant', { userId, item }),
  setDefaults: (defaults: import('../utils/templates').UiTemplates) =>
    patch<{ success: boolean; defaults: import('../utils/templates').UiTemplates }>('/templates/defaults', { defaults }),
};

// ── Username change ──────────────────────────────────────────────────────────
export const usernameChangeApi = {
  change: (newUsername: string) => post<any>('/username-change', { newUsername }),
};

// ── Gift shop ────────────────────────────────────────────────────────────────
export const giftsApi = {
  catalog: () => get<GiftItem[]>('/gifts/catalog'),
  send: (toUserId: string, giftId: string) => post<any>('/gifts/send', { toUserId, giftId }),
  forUser: (userId: string) => get<ReceivedGift[]>(`/gifts/user/${userId}`),
};

// ── Marketplace boost ────────────────────────────────────────────────────────
export const marketplaceApi = {
  boost: (id: string, hours = 24) => post<any>(`/marketplace/${id}/boost`, { hours }),
};

// ── Tournaments / events ─────────────────────────────────────────────────────
export const eventsApi = {
  enter: (id: string) => post<any>(`/events/${id}/enter`, {}),
  entrants: (id: string) => get<any[]>(`/events/${id}/entrants`),
  ticket: (id: string) => post<any>(`/events/${id}/ticket`, {}),
  myTicket: (id: string) => get<any>(`/events/${id}/tickets/mine`),
};

// ── Quiz lifeline ────────────────────────────────────────────────────────────
export const quizApi = {
  lifeline: (id: string, type: 'fifty' | 'time', questionIndex: number) => post<{ type: string; data: any; removed?: any }>(`/quizzes/${id}/lifeline`, { type, questionIndex }),
};

// ── Elite Member Tools (Phase 4: SOCIAL) ──────────────────────────
// Elite leaderboard + Hall of Fame (GET /api/leaderboard/elite) and
// the Elite smiley pack (GET /api/smileys/elite-pack, Elite-only).
// Both are read-only; the server decides everything.
export const leaderboardApi = {
  elite: () => get<EliteLeaderboard>('/leaderboard/elite'),
};

export interface EliteSmileyPackEntry { code: string; name: string; eliteOnly: boolean; }
export const smileysApi = {
  elitePack: () => get<{ smileys: EliteSmileyPackEntry[] }>('/smileys/elite-pack'),
};

// ── Lucky spin ───────────────────────────────────────────────────────────────
export interface SpinStatus { spinsToday: number; spinsLeft: number; dailyCap: number; resetAt: number; }
export const spinApi = {
  status: () => get<SpinStatus>('/spin/status'),
  spin: () => post<SpinPrize>('/spin', {}),
};

// ── Clan create / upgrade ────────────────────────────────────────────────────
export const clanApi = {
  create: (name: string, tag: string, description?: string) => post<any>('/clan/create', { name, tag, description }),
  upgrade: (id: string) => post<any>(`/clan/${id}/upgrade`, {}),
};

// ── Featured member ──────────────────────────────────────────────────────────
export const featuredApi = {
  current: () => get<FeaturedMember>('/featured/current'),
  set: (userId: string) => post<any>('/featured', { userId }),
};

// ── Shout styles ─────────────────────────────────────────────────────────────
// Server catalog item ids are free-form; map by keyword so any catalog
// entry renders a matching style. Unknown ids fall back to the default.
export const SHOUT_STYLE_CLASS = (styleId?: string | null): string => {
  const s = (styleId || '').toLowerCase();
  if (!s) return '';
  if (s.includes('gold')) return 'shout-style-gold';
  if (s.includes('neon')) return 'shout-style-neon';
  if (s.includes('rainbow')) return 'shout-style-rainbow';
  if (s.includes('ocean') || s.includes('blue')) return 'shout-style-ocean';
  if (s.includes('fire') || s.includes('flame')) return 'shout-style-fire';
  if (s.includes('forest') || s.includes('emerald') || s.includes('green')) return 'shout-style-forest';
  if (s.includes('royal') || s.includes('purple') || s.includes('violet')) return 'shout-style-royal';
  return 'shout-style-accent';
};

export const SHOUT_STYLE_CSS = `
.shout-style-gold { background: linear-gradient(135deg, #fffbeb 0%, #fef3c7 100%); border-color: #f59e0b !important; }
.shout-style-neon { background: #0f172a; border-color: #22d3ee !important; color: #e0f2fe; }
.shout-style-neon .bbcode-render { color: #e0f2fe; }
.shout-style-rainbow { background: linear-gradient(135deg, #fef3c7, #dbeafe, #fce7f3, #dcfce7); border-color: #a78bfa !important; }
.shout-style-ocean { background: linear-gradient(135deg, #eff6ff, #dbeafe); border-color: #2563eb !important; }
.shout-style-fire { background: linear-gradient(135deg, #fff7ed, #fee2e2); border-color: #f97316 !important; }
.shout-style-forest { background: linear-gradient(135deg, #ecfdf5, #d1fae5); border-color: #10b981 !important; }
.shout-style-royal { background: linear-gradient(135deg, #f5f3ff, #ede9fe); border-color: #8b5cf6 !important; }
.shout-style-accent { background: linear-gradient(135deg, #eff6ff, #e0e7ff); border-color: #6366f1 !important; }
`;

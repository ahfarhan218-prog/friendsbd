/**
 * rpService.ts — typed API client for the Forum Quiz RP Reward System.
 *
 * All RP credit happens SERVER-SIDE. Rewards are given MANUALLY by
 * admin/host (user rule 2026-12-13): confirming a grant credits the RP
 * immediately — there is no auto-grant and no approval queue. The reason
 * is auto-generated server-side ("{1st|2nd|3rd} Winner Of {quiz.title}").
 * Forum topic rewards use the same endpoint with forum_thread_id instead
 * of quiz_id (admin/moderator only, winner from the topic's repliers,
 * manual RP, no pool). Both may carry plusses_amount (default 0).
 * This client never writes points/RP itself. Auth via the shared
 * getAuthHeaders() from mongoService (Bearer token from localStorage).
 *
 * Contract (backend worker implements exactly this):
 *  RP presets: 1st→100, 2nd→70, 3rd→50, 4th→30, 5th→20, 6th+→10 RP.
 *  Difficulty multiplier: easy ×1, normal ×1.5, hard ×2. Max grant 200 RP.
 */

import { API_BASE, getAuthHeaders } from './mongoService';

// ── Types ───────────────────────────────────────────────────────────────────

export type RpDifficulty = 'easy' | 'normal' | 'hard';
export type RpCategory = 'general' | 'sports' | 'entertainment' | 'other';
export type RpApprovalStatus = 'Pending' | 'Approved' | 'Rejected' | 'Revoked';

export interface RpApproval {
  id: string;
  target_user_id: string;
  target_username?: string;
  target_avatar?: string;
  requested_by_id?: string;
  requested_by_username?: string;
  quiz_id?: string;
  quiz_title?: string;
  quiz_link?: string;
  forum_thread_id?: string;
  thread_title?: string;
  position: number;
  rp_amount: number;
  reason: string;
  status: RpApprovalStatus;
  note?: string;
  flagged?: boolean;
  flagReason?: string;
  disputed?: boolean;
  disputeReason?: string;
  appealed?: boolean;
  created_at?: number | string;
  actioned_at?: number | string;
  approved_by_username?: string;
  // Legacy fields from the old plusses-based approvals (defensive reads).
  plusses_amount?: number;
  transaction_type?: 'ADD' | 'MINUS';
}

export interface RpRewardRow {
  id: string;
  target_user_id?: string;
  target_username?: string;
  requested_by_username?: string;
  approved_by_username?: string;
  quiz_id?: string;
  quiz_title?: string;
  quiz_link?: string;
  position: number;
  rp_amount: number;
  reason: string;
  status: RpApprovalStatus;
  created_at?: number | string;
  actioned_at?: number | string;
  disputed?: boolean;
  appealed?: boolean;
  /** Certificate privacy (2026-12-22): server sets true ONLY for the
   *  owner; everyone else (admin included) gets false + certificate
   *  null, while the RP row itself stays public. */
  canViewCertificate?: boolean;
  certificate?: any;
}

export interface RpHistoryEntry {
  id: string;
  userId: string;
  amount: number;
  sourceType: string;
  sourceLabel: string;
  reason: string;
  actorName?: string | null;
  balanceAfter?: number | null;
  referenceId?: string | null;
  createdAt?: number | null;
}

export interface RpHistoryPage {
  userId: string;
  balance: number;
  total: number;
  limit: number;
  offset: number;
  hasMore: boolean;
  history: RpHistoryEntry[];
}

export interface RpProfile {
  userId: string;
  username?: string;
  avatar?: string;
  totalRp: number;
  seasonRp: number;
  streak: number;
  wins: number;
  titles: string[];
  cosmetics?: string[];
  byCategory?: Record<string, number>;
  rewards?: RpRewardRow[];
}

export interface RpLeaderboardEntry {
  rank: number;
  userId: string;
  name?: string;
  username: string;
  avatar?: string;
  rp: number;
  titles?: string[];
  isBot?: boolean;
  lastInteractionAt?: number | null;
  lastActiveTime?: number | null;
}

export interface QuizParticipant {
  userId: string;
  username: string;
  avatar?: string;
  score: number;
  timestamp?: number;
  flagged?: boolean;
  flagReason?: string;
  durationMs?: number;
}

export type RpGivenByRole = 'admin' | 'moderator' | 'host' | 'user' | null;

/** A granted winner — from a Quiz Board quiz or a forum topic reward.
 *  Topic winners carry threadTitle instead of quizTitle. */
export interface QuizWinner {
  /** RewardApproval id — needed for the owner-only certificate fetch. */
  id?: string;
  /** Certificate privacy (2026-12-22): true only for the winner
   *  themselves; false/null-certificate for everyone else. */
  canViewCertificate?: boolean;
  certificate?: any;
  userId: string;
  username: string;
  avatar?: string;
  position: number;
  rp_amount: number;
  /** Plusses granted alongside the RP (always default 0; display only > 0).
   *  normalizeWinner always fills it; optional for hand-built literals. */
  plusses_amount?: number;
  reason?: string;
  quiz_id?: string;
  quiz_title?: string;
  forum_thread_id?: string;
  created_at?: number | string;
  actioned_at?: number | string;
  /** Who granted it manually; legacy rows may have null role/name. */
  givenByName?: string | null;
  givenByRole?: RpGivenByRole;
  // Server aliases (forum redesign 2026-12-13) — normalised on read.
  rp?: number;
  approvedAt?: number | string;
  quizTitle?: string;
  threadTitle?: string;
  target_user_id?: string;
}

export interface RpSeason {
  id: string;
  name: string;
  startsAt?: number | string;
  endsAt?: number | string;
  current?: boolean;
}

export interface RpCosmetic {
  id: string;
  name: string;
  kind: 'frame' | 'badge' | 'title' | string;
  priceRp: number;
  description?: string;
  preview?: string;
}

export interface RpFeedItem {
  id?: string;
  username: string;
  avatar?: string;
  userId?: string;
  position: number;
  rp_amount: number;
  quiz_title?: string;
  quiz_link?: string;
  created_at?: number | string;
}

export interface RpChallenge {
  id: string;
  fromUserId?: string;
  fromUsername?: string;
  friendId?: string;
  friendUsername?: string;
  quizId?: string;
  quizTitle?: string;
  message?: string;
  status?: 'pending' | 'accepted' | 'declined' | 'completed' | string;
  created_at?: number | string;
}

export interface RpQuizMeta {
  id?: string;
  category?: RpCategory;
  difficulty?: RpDifficulty;
  rpPool?: number;
  rpPoolSpent?: number;
  /** RP already committed to granted winners; remaining pool =
   *  (rpPool ?? 220) - rpPoolCommitted (fallback rpPoolSpent). */
  rpPoolCommitted?: number;
  forumThreadId?: string;
  forumLink?: string;
  isDaily?: boolean;
  startsAt?: number | string;
  endsAt?: number | string;
}

// ── RP math (client-side DISPLAY ONLY — the server computes the real grant) ──

export const RP_POSITION_PRESETS: Record<number, number> = {
  1: 100, 2: 70, 3: 50, 4: 30, 5: 20,
};

export const RP_DIFFICULTY_MULTIPLIER: Record<RpDifficulty, number> = {
  easy: 1, normal: 1.5, hard: 2,
};

export const RP_MAX_SINGLE_GRANT = 200;

export function positionMedal(position: number): string {
  if (position === 1) return '🥇';
  if (position === 2) return '🥈';
  if (position === 3) return '🥉';
  return '🏅';
}

export function positionLabel(position: number): string {
  // 2026-12-09 cleanup: bonus / generic approvals carry NO placement
  // (RewardApproval.position is null for them), and the old fallthrough
  // rendered "nullth place" on the profile RP tab. A missing position
  // has no ordinal — callers render the quiz title without a place.
  if (position === null || position === undefined || !Number.isFinite(position) || Math.floor(position) !== position || position < 1) return '';
  if (position === 1) return '1st';
  if (position === 2) return '2nd';
  if (position === 3) return '3rd';
  return `${position}th`;
}

/** Display-only preview of the RP a position earns at a difficulty. */
export function computeRp(position: number, difficulty: RpDifficulty = 'normal'): number {
  const base = RP_POSITION_PRESETS[position] ?? 10;
  const mult = RP_DIFFICULTY_MULTIPLIER[difficulty] ?? 1;
  return Math.min(Math.round(base * mult), RP_MAX_SINGLE_GRANT);
}

export function prizeBreakdown(pool: number, difficulty: RpDifficulty = 'normal'): { position: number; rp: number }[] {
  return [1, 2, 3].map(position => ({ position, rp: computeRp(position, difficulty) }));
}

// ── HTTP helpers (same pattern as mongoService: auth headers, 401 logout) ──

async function rpFetch<T>(path: string, options?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    headers: getAuthHeaders(),
    ...options,
  });
  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    let errBody: any = null;
    try {
      errBody = await res.json();
      msg = errBody?.error || errBody?.message || msg;
    } catch { /* keep default */ }
    const err: any = new Error(msg);
    err.status = res.status;
    // Keep the parsed body (e.g. remaining pool on a 409) for callers.
    err.body = errBody;
    throw err;
  }
  const text = await res.text();
  return (text ? JSON.parse(text) : {}) as T;
}

const get = <T>(path: string) => rpFetch<T>(path, { method: 'GET' });
const post = <T>(path: string, body: any) =>
  rpFetch<T>(path, { method: 'POST', body: JSON.stringify(body) });
const patch = <T>(path: string, body: any) =>
  rpFetch<T>(path, { method: 'PATCH', body: JSON.stringify(body) });
const del = <T>(path: string) => rpFetch<T>(path, { method: 'DELETE' });

function asArray<T>(data: any): T[] {
  if (Array.isArray(data)) return data as T[];
  if (Array.isArray(data?.items)) return data.items as T[];
  if (Array.isArray(data?.data)) return data.data as T[];
  if (Array.isArray(data?.approvals)) return data.approvals as T[];
  if (Array.isArray(data?.rewards)) return data.rewards as T[];
  if (Array.isArray(data?.leaderboard)) return data.leaderboard as T[];
  if (Array.isArray(data?.participants)) return data.participants as T[];
  if (Array.isArray(data?.winners)) return data.winners as T[];
  if (Array.isArray(data?.feed)) return data.feed as T[];
  if (Array.isArray(data?.champions)) return data.champions as T[];
  if (Array.isArray(data?.seasons)) return data.seasons as T[];
  if (Array.isArray(data?.cosmetics)) return data.cosmetics as T[];
  if (Array.isArray(data?.challenges)) return data.challenges as T[];
  if (Array.isArray(data?.quizzes)) return data.quizzes as T[];
  return [];
}

// ── Manual grant results (confirm = granted immediately) ───────────────────

export interface RpGrantResult {
  success: boolean;
  granted: boolean;
  approval?: RpApproval;
  credited?: boolean;
  rp_amount?: number;
  plusses_amount?: number;
  reason?: string;
  position?: number;
}

export interface RpBulkGrantResult {
  success: boolean;
  groupId?: string;
  created?: number | RpApproval[];
  granted?: number;
  skipped: { userId: string; position?: number; reason: string }[];
  results: {
    userId: string;
    position: number;
    granted: boolean;
    rp_amount?: number;
    plusses_amount?: number;
    reason?: string;
    approval?: RpApproval;
    error?: string;
  }[];
}

/** Normalise winner/history aliases so the UI reads rp_amount/created_at.
 *  Plusses default to 0; given-by name/role pass through (legacy = null). */
export function normalizeWinner(w: any): QuizWinner {
  return {
    ...w,
    userId: w?.userId || w?.target_user_id || w?.user_id || '',
    username: w?.username || w?.target_username || '',
    avatar: w?.avatar || w?.target_avatar || undefined,
    rp_amount: w?.rp_amount ?? w?.rp ?? 0,
    plusses_amount: typeof w?.plusses_amount === 'number' ? w.plusses_amount : 0,
    created_at: w?.created_at ?? w?.approvedAt ?? w?.actioned_at,
    quiz_title: w?.quiz_title || w?.quizTitle,
    threadTitle: w?.threadTitle || w?.thread_title,
    givenByName: w?.givenByName ?? null,
    givenByRole: w?.givenByRole ?? null,
  };
}

export function normalizeRewardRow(r: any): RpRewardRow {
  return {
    ...r,
    rp_amount: r?.rp_amount ?? r?.rp ?? 0,
    created_at: r?.created_at ?? r?.approvedAt ?? r?.actioned_at,
    quiz_title: r?.quiz_title || r?.quizTitle,
  };
}

// ── Reward approvals ────────────────────────────────────────────────────────

export const rpService = {
  /** Manually grant a single reward — confirm credits RP immediately.
   *  Reason is auto-generated server-side; rp_amount is the host's
   *  confirmed amount (pre-filled from computeRp, editable). */
  createRewardApproval: (body: {
    target_user_id: string;
    quiz_id: string;
    quiz_title?: string;
    quiz_link?: string;
    position: number;
    rp_amount?: number;
    /** Optional Plusses alongside the RP — always default 0. */
    plusses_amount?: number;
    reason?: string;
  }) => post<RpGrantResult>('/reward-approvals', body),

  /** Forum topic reward — decoupled from the Quiz Board. Winner must be
   *  a replier on the topic; RP is entered manually (no pool/preset);
   *  Plusses optional, default 0. Reason auto-generated server-side
   *  ("{1st|2nd|3rd} Winner Of {topic title}"). Admin/moderator only. */
  createTopicRewardApproval: (body: {
    target_user_id: string;
    forum_thread_id: string;
    position: number;
    rp_amount: number;
    plusses_amount: number;
  }) => post<RpGrantResult>('/reward-approvals', body),

  /** Bulk manual grant: 1st/2nd/3rd in one submit. Skipped/error rows
   *  come back in `skipped`/`results` for the modal to surface. */
  createBulkRewardApprovals: (body: {
    quiz_id: string;
    grants: { target_user_id: string; position: number; rp_amount?: number; plusses_amount?: number }[];
  }) => post<RpBulkGrantResult>('/reward-approvals/bulk', body),

  /** Admin queue. */
  getApprovals: (params: { status?: string; quizId?: string; groupId?: string } = {}) => {
    const q = new URLSearchParams();
    if (params.status) q.set('status', params.status);
    if (params.quizId) q.set('quizId', params.quizId);
    if (params.groupId) q.set('groupId', params.groupId);
    const qs = q.toString();
    return get<any>(`/reward-approvals${qs ? `?${qs}` : ''}`).then(asArray<RpApproval>);
  },

  /** My own requests (staff/host). */
  getMyApprovals: () => get<any>('/reward-approvals/mine').then(asArray<RpApproval>),

  decideApproval: (id: string, status: 'Approved' | 'Rejected', note?: string) =>
    patch<RpApproval>(`/reward-approvals/${encodeURIComponent(id)}`, { status, note }),

  approveAllForQuiz: (quizId: string) =>
    patch<any>(`/reward-approvals/quiz/${encodeURIComponent(quizId)}/approve-all`, {}),

  revokeApproval: (id: string, reason: string) =>
    post<RpApproval>(`/reward-approvals/${encodeURIComponent(id)}/revoke`, { reason }),

  disputeApproval: (id: string, reason: string) =>
    post<RpApproval>(`/reward-approvals/${encodeURIComponent(id)}/dispute`, { reason }),

  appealApproval: (id: string, reason: string, quiz_id?: string) =>
    post<RpApproval>(`/reward-approvals/${encodeURIComponent(id)}/appeal`, { reason, quiz_id }),

  // ── Quizzes ──────────────────────────────────────────────────────────────

  closeQuiz: (quizId: string) =>
    post<{ groupId?: string; placements?: any[]; participation?: number }>(
      `/quizzes/${encodeURIComponent(quizId)}/close`, {}),

  getQuizParticipants: (quizId: string) =>
    get<any>(`/quizzes/${encodeURIComponent(quizId)}/participants`).then(asArray<QuizParticipant>),

  getQuizWinners: (quizId: string) =>
    get<any>(`/quizzes/${encodeURIComponent(quizId)}/winners`)
      .then(asArray<any>).then(list => list.map(normalizeWinner)),

  /** Winners granted for one forum topic (same shape as quiz winners,
   *  with threadTitle instead of quizTitle). */
  getTopicWinners: (threadId: string) =>
    get<any>(`/forum/threads/${encodeURIComponent(threadId)}/winners`)
      .then(asArray<any>).then(list => list.map(normalizeWinner)),

  getDailyQuiz: () => get<any>('/quizzes/daily/today'),

  /** Linked-quiz lookup for a forum thread (client-side match fallback:
   *  GET /quizzes?forumThreadId= is not in the contract, so fetch the
   *  quiz list and match forumThreadId locally). */
  getQuizByThread: async (threadId: string) => {
    try {
      const list = await get<any>(`/quizzes?forumThreadId=${encodeURIComponent(threadId)}`);
      const arr = asArray<any>(list);
      if (arr.length > 0) return arr[0];
    } catch { /* query param may not exist — fall through */ }
    try {
      const all = await get<any>('/quizzes');
      const arr = asArray<any>(all);
      return arr.find((q: any) => q.forumThreadId === threadId || q.forumLink?.includes(threadId)) || null;
    } catch {
      return null;
    }
  },

  rateQuiz: (quizId: string, stars: number) =>
    post<any>(`/quizzes/${encodeURIComponent(quizId)}/rate`, { stars }),

  // ── Live Quiz (written questions + live rooms) ────────────────────────────

  /** Home card data: live-now + upcoming + today's daily quiz (real counts). */
  getLiveNow: () => get<any>('/quizzes/live-now'),

  /** Host: start a live room now (opens question 0 + notifies everyone). */
  startQuiz: (quizId: string) =>
    post<any>(`/quizzes/${encodeURIComponent(quizId)}/start`, {}),

  /** Host: advance the live room (skip/next). Omit index to advance one step. */
  nextQuizQuestion: (quizId: string, questionIndex?: number) =>
    post<any>(`/quizzes/${encodeURIComponent(quizId)}/next`, { questionIndex }),

  /** Answer the currently open live question (graded server-side). */
  submitLiveAnswer: (quizId: string, body: { questionIndex: number; optionIndex?: number; text?: string; ms?: number }) =>
    post<any>(`/quizzes/${encodeURIComponent(quizId)}/live-answer`, body),

  /** Host: live answers as they come in (written text visible to host only). */
  getLiveAnswers: (quizId: string) =>
    get<any>(`/quizzes/${encodeURIComponent(quizId)}/live-answers`).then(asArray<any>),

  /** Host: manually mark a written answer correct / incorrect. */
  markLiveAnswer: (quizId: string, body: { userId: string; questionIndex: number; correct: boolean }) =>
    post<any>(`/quizzes/${encodeURIComponent(quizId)}/mark`, body),

  /** "Notify Me" bell for a scheduled live quiz. */
  getReminder: (quizId: string) => get<any>(`/quizzes/${encodeURIComponent(quizId)}/remind`),
  setReminder: (quizId: string) => post<any>(`/quizzes/${encodeURIComponent(quizId)}/remind`, {}),
  clearReminder: (quizId: string) => del<any>(`/quizzes/${encodeURIComponent(quizId)}/remind`),

  // ── RP profile / leaderboard / seasons ────────────────────────────────────

  getRpLeaderboard: (params: { category?: string; season?: string; limit?: number } = {}) => {
    const q = new URLSearchParams();
    if (params.category) q.set('category', params.category);
    if (params.season) q.set('season', params.season);
    if (params.limit) q.set('limit', String(params.limit));
    const qs = q.toString();
    return get<any>(`/rp/leaderboard${qs ? `?${qs}` : ''}`).then(asArray<RpLeaderboardEntry>);
  },

  getHallOfFame: () => get<any>('/rp/hall-of-fame').then(asArray<RpLeaderboardEntry>),

  getMonthlyChampion: () => get<any>('/rp/monthly-champion'),

  getSeasons: () => get<any>('/rp/seasons').then(asArray<RpSeason>),

  getCurrentSeason: () => get<RpSeason>('/rp/seasons/current'),

  getChampions: () => get<any>('/rp/champions').then(asArray<any>),

  getRpProfile: (userId: string) =>
    get<RpProfile>(`/rp/profile/${encodeURIComponent(userId)}`),

  /** Public approved-reward list for a profile — use this in the Profile
   *  Rewards tab (the old /extras/reward-approvals route does not exist). */
  getRpProfileRewards: (userId: string) =>
    get<any>(`/rp/profile/${encodeURIComponent(userId)}/rewards`)
      .then(asArray<any>).then(list => list.map(normalizeRewardRow)),

  /** Owner-only certificate fetch — the server 403s strangers and
   *  admins alike; only the winner's own profile can open it. */
  /** Profile RP History — every RP source, newest first, paginated. */
  getRpHistory: (userId: string, limit = 20, offset = 0) =>
    get<RpHistoryPage>(`/rp/profile/${encodeURIComponent(userId)}/history?limit=${limit}&offset=${offset}`),

  getCertificate: (userId: string, rewardId: string) =>
    get<any>(`/rp/profile/${encodeURIComponent(userId)}/rewards/${encodeURIComponent(rewardId)}/certificate`),

  getRpFeed: (limit?: number) =>
    get<any>(`/rp/feed${limit ? `?limit=${limit}` : ''}`)
      .then(asArray<any>)
      .then(list => list.map((r: any) => ({
        ...r,
        rp_amount: r?.rp_amount ?? r?.rp ?? 0,
        created_at: r?.created_at ?? r?.approvedAt ?? r?.actioned_at,
        quiz_title: r?.quiz_title || r?.quizTitle,
      })) as RpFeedItem[]),

  getRpTitles: () => get<any>('/rp/titles').then(asArray<any>),

  // ── Cosmetics ─────────────────────────────────────────────────────────────

  getCosmetics: () => get<any>('/rp/cosmetics').then(asArray<RpCosmetic>),

  buyCosmetic: (itemId: string) => post<any>('/rp/cosmetics/buy', { itemId }),

  // ── Host / challenges ─────────────────────────────────────────────────────

  getHostDashboard: () => get<any>('/rp/host/dashboard'),

  createChallenge: (body: { friendId: string; quizId: string; message?: string }) =>
    post<RpChallenge>('/rp/challenges', body),

  getMyChallenges: () => get<any>('/rp/challenges/mine').then(asArray<RpChallenge>),
};

export default rpService;

// AdminPanel.tsx — Phase 2 rewrite (2026-12-01).
//
// FULL REDESIGN to the standard light-blue identity (bg #f0f7ff, primary
// #2563eb, navy #1e3a8a, white cards, border #cfe0f5) with the clean white
// header pattern from the Members / Shouts / Apps / Notifications /
// Settings redesigns. One shared admin shell for all tabs + quick links
// to /admin/approvals, /admin/stats and /manage-user/:userId.
//
// EVERYTHING HERE IS REAL — Phase 2 removed all of the old panel's fake
// behaviour:
//   • Users / shouts / activities now come from the server (mongoService
//     polling listeners), never from localStorage. The old panel loaded
//     users/shouts from `friends_bd_users` / `friends_bd_shouts`, so an
//     admin saw a stale local copy, not the site.
//   • The fake "Live System Logs" (random log lines on a 3.5s timer) are
//     GONE. The Logs tab shows only real admin logs (GET /admin-logs).
//   • The fake 12-hour "Platform Traffic" bars are GONE. The chart is
//     real new-users-per-day data from GET /api/admin/stats.
//   • The hardcoded "+12% this week" is GONE. Tile subtitles are real
//     data (new users today, shouts today, online counts).
//   • Online Now uses the ONE shared presence rule (services/presence.ts,
//     5-minute window + bot/ghost rules), not the old 30-minute check
//     with a missing timestamp counting as online.
//   • Broadcast actually sends: POST /notifications/:userId (via
//     mongoService.sendSystemNotice) to every user in the chosen
//     audience, and reports how many were reached.
//   • Config (announcement / lockdown / maintenance) is PATCH
//     /api/site-config on the server, not localStorage keys. The server
//     enforces lockdown / maintenance on shout + forum posts.
//   • Delete Shout / Clear All Shouts call DELETE /api/shouts/:id on
//     the server. The old Pin toggle is REMOVED: there is no server
//     endpoint to persist a pin (shouts routes have GET/POST/DELETE/
//     react only), so the old toggle only flipped localStorage.
//   • Reports Resolve/Dismiss send auth headers (the old Config-tab
//     calls sent none and 401'd) and send only { status } — resolvedBy
//     is always the token holder server-side.
//   • "Reset All Bans" unbans every banned user via admin-update on
//     the server. The old "Clear Activity Log" button is REMOVED: there
//     is no server endpoint to wipe activities, so it only cleared a
//     local copy and lied about it.
//   • No payment-gateway webhook and no push system are invented here.
//     Deposits are approved/rejected manually (PATCH
//     /wallet/deposits/:id) after the admin verifies the
//     bkash/nagad/rocket payment out of band, exactly as Phase 1 built it.
//
// Phase 1 endpoints used (base = API_BASE, admin = Bearer JWT + DB role
// admin): GET/PATCH /site-config, GET/POST/PATCH/DELETE /word-filters,
// GET/PATCH /appeals, GET /admin/wallet-overview, PATCH
// /wallet/deposits/:id, GET /users/premium, POST /users/:id/adjust-balance,
// POST /users/:id/strike, GET /admin/stats, GET /admin/export/users,
// GET /admin/login-history, POST /games/:id/spawn|schedule|cancel,
// GET/PATCH /reports, GET/PATCH /reward-approvals,
// POST /users/:id/admin-update, POST /users/:id/force-logout,
// GET /auth/me, GET /admin-logs, GET /users/:id/audit.
import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { ShoutEntry, User, ForumCategory, ForumThread } from '../types';
import { syncContextWithSession } from '../constants';
import { triggerToast } from '../components/NotificationToast';
import { forumService } from '../services/forumService';
import { gameService } from '../services/gameService';
import { mongoService, API_BASE, getAuthHeaders } from '../services/mongoService';
import { isUserOnline, lastSeenLabel, presenceState, presenceLabel } from '../services/presence';
import { hasPermission, hasAnyPermission, ADMIN_PANEL_TAB_POWER } from '../services/permissions';
import { isStaffUser, isPremiumActive } from '../services/membership';
import { formatAp, formatBalance } from '../utils/formatNumber';
import { formatShoutTime } from '../utils/formatTime';
import { fetchWithTimeout } from '../utils/loadTimeout';
// Template Shop (2026-12-10): Admin Panel "Default Set" — the site-wide
// default template per slot. Admin-only; users who own nothing see these.
import { templateApi } from '../services/siteFeatures';
import { TEMPLATE_DEFAULTS, TEMPLATE_DESIGNS, TEMPLATE_DESIGN_LABELS, TEMPLATE_SLOT_LABELS, TEMPLATE_SLOT_ORDER, UiTemplates } from '../utils/templates';
import Avatar from '../components/Avatar';
import RpApprovalCard from '../components/RpApprovalCard';
import { rpService } from '../services/rpService';
import SiteFeaturesAdminTabs, { SITE_FEATURE_ADMIN_TABS } from '../components/siteFeatures/AdminFeatureSections';
import StaffPinManager from '../components/StaffPinManager';
import DistrictConquestAdmin from '../components/DistrictConquestAdmin';
import RulesAdmin from '../components/RulesAdmin';
import { BBCodeParser } from '../components/BBCodeParser';
import { xpBadgeName } from '../utils/xpBadge';

const ROLES = [
  'user', 'starter', 'trusted_member', 'veteran_member', 'premium', 'elite_vip',
  'junior_moderator', 'moderator', 'senior_moderator', 'head_moderator',
  'content_creator', 'event_organizer', 'support_staff', 'system_bot', 'admin'
];

// FIX-09/FIX-10: staff + premium are defined ONCE in services/membership.ts
// (mirrored server-side) — imported above, not re-defined here.

const TABS = [
  { id: 'dashboard',  label: 'Dashboard',  icon: '📊' },
  { id: 'users',      label: 'Users',      icon: '👥' },
  { id: 'deleterequests', label: 'Delete Requests', icon: '🗑️' },
  { id: 'support',    label: 'Support',    icon: '💬' },
  { id: 'rules',      label: 'Rules',      icon: '📜' },
  { id: 'moderation', label: 'Moderation', icon: '🛡️' },
  { id: 'wallet',     label: 'Wallet & Economy', icon: '💰' },
  { id: 'broadcast',  label: 'Broadcast',  icon: '📡' },
  { id: 'shouts',     label: 'Shouts',     icon: '📢' },
  { id: 'forum',      label: 'Forum',      icon: '🗂️' },
  { id: 'games',      label: 'Games',      icon: '🎮' },
  { id: 'district',   label: 'District Conquest', icon: '🗺' },
  { id: 'config',     label: 'Config',     icon: '⚙️' },
  { id: 'analytics',  label: 'Analytics',  icon: '📈' },
  { id: 'system',     label: 'System & Security', icon: '🔐' },
  { id: 'logs',       label: 'Logs',       icon: '📋' },
  // 47 site features — staff tabs (components/siteFeatures/AdminFeatureSections.tsx).
  ...SITE_FEATURE_ADMIN_TABS,
];

// Power Checklist → panel tabs lives in services/permissions.ts
// (ADMIN_PANEL_TAB_POWER), shared with the Home gear icon so the
// gear shows exactly when this panel would show >=1 tab.
const TAB_POWER = ADMIN_PANEL_TAB_POWER;

function tabVisibleFor(user: any, tabId: string): boolean {
  if (!user) return false;
  if (user.role === 'admin') return true;
  const keys = TAB_POWER[tabId];
  if (!keys || keys.length === 0) return false;
  return hasAnyPermission(user, keys);
}

const ADJUST_FIELDS = [
  { value: 'points', label: 'Points (XP)' },
  { value: 'ap', label: 'AP (also mirrors balance_ap)' },
  { value: 'plusses', label: 'Plusses' },
  { value: 'goldenCoins', label: 'Golden Coins' },
  { value: 'silverPoints', label: 'Silver Points' },
  { value: 'colorBalls', label: 'Color Balls' },
  { value: 'balance_ap', label: 'Balance AP' },
  { value: 'balance_taka', label: 'Balance (Taka)' },
  { value: 'reputation_points', label: 'Reputation' },
] as const;

const GAME_IDS = [
  { type: 'gold' as const, docId: 'golden_coin', label: 'Golden Coin', icon: '🥇' },
  { type: 'silver' as const, docId: 'silver_coin', label: 'Silver Coin', icon: '🥈' },
  { type: 'color' as const, docId: 'color_ball', label: 'Color Ball', icon: '🎨' },
];

const toast = (msg: string) =>
  triggerToast({ id: 'adm-' + Date.now(), senderId: 'admin', senderName: 'Admin', senderAvatar: '', type: 'SYSTEM', message: msg, timestamp: Date.now(), isRead: false });

const errMsg = (err: any): string => {
  const m = err?.message || String(err || 'Unknown error');
  return m.length > 220 ? m.slice(0, 220) + '…' : m;
};

// Authenticated admin fetch. Throws an Error carrying the HTTP status and
// the server's message — callers surface it in a toast, never silently.
//
// Audit AP-1: this used to be a raw fetch() with NO deadline, so a cold
// Render backend could hang it indefinitely and the Analytics tab sat on
// "Loading analytics…" forever. Safe reads (GET) now get the shared 8s
// deadline (utils/loadTimeout). Mutations (POST/PATCH/DELETE) are
// deliberately NOT timed out — aborting a slow write that already landed
// server-side would risk duplicate actions (see utils/loadTimeout.ts).
async function adminApi<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  const isGet = !init?.method || init.method === 'GET';
  try {
    res = isGet
      ? await fetchWithTimeout(`${API_BASE}${path}`, { headers: getAuthHeaders(), ...init })
      : await fetch(`${API_BASE}${path}`, { headers: getAuthHeaders(), ...init });
  } catch (e: any) {
    throw new Error(`Network error on ${path}: ${e?.message || 'Failed to fetch'}`);
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    let detail = text;
    try { const j = JSON.parse(text); detail = j.error || j.message || text; } catch { /* keep raw text */ }
    const err: any = new Error(`[${res.status}] ${detail || res.statusText}`);
    err.status = res.status;
    throw err;
  }
  const text = await res.text();
  return (text ? JSON.parse(text) : {}) as T;
}

const fmtDateTime = (ts?: number | null) => {
  if (!ts) return '—';
  return new Date(ts).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
};
const fmtDate = (ts?: number | null) => {
  if (!ts) return '—';
  return new Date(ts).toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' });
};

// Audit AP-5: audit-log `details` can carry the actor's IP ("IP:
// 10.29.62.5", written by the login logger). IPs are never shown in the
// UI — the stored log row is untouched, only the display is scrubbed.
const stripIp = (s?: string | null): string =>
  (s || '').replace(/\bIP:\s*[0-9a-fA-F:.]+/g, '').replace(/[ \t]{2,}/g, ' ').trim();

// Audit AP-2 / FIX-08: competition ranking ("1224") — the same rule GET
// /api/leaderboard uses: equal values share one rank, the next rank is
// skipped. `values` must already be sorted descending (as the server
// returns the Top lists), so the rank is the position of the first entry
// with the same value.
const topRank = (values: number[], i: number): number => {
  let r = i + 1;
  while (r > 1 && values[r - 2] === values[i]) r--;
  return r;
};
// datetime-local input helpers (local time, no UTC shift).
const toLocalInput = (ts?: number | null): string => {
  if (!ts) return '';
  const d = new Date(ts);
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
};
const fromLocalInput = (v: string): number | null => {
  if (!v) return null;
  const t = new Date(v).getTime();
  return Number.isFinite(t) ? t : null;
};

const Toggle: React.FC<{ value: boolean; onChange: () => void; color?: string; disabled?: boolean }> = ({ value, onChange, color = 'bg-blue-600', disabled }) => (
  <button disabled={disabled} onClick={onChange} className={`w-12 h-6 rounded-full p-1 flex transition-all duration-300 shrink-0 disabled:opacity-40 ${value ? `${color} justify-end` : 'bg-slate-300 justify-start'}`}>
    <div className="w-4 h-4 bg-white rounded-full shadow" />
  </button>
);

const Card: React.FC<{ children: React.ReactNode; className?: string }> = ({ children, className = '' }) => (
  <div className={`bg-white border border-[#cfe0f5] rounded-2xl p-4 sm:p-5 shadow-sm ${className}`}>{children}</div>
);

const SectionTitle: React.FC<{ children: React.ReactNode; right?: React.ReactNode }> = ({ children, right }) => (
  <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
    <h3 className="text-sm font-black text-[#1e3a8a] uppercase tracking-widest">{children}</h3>
    {right}
  </div>
);

const StatCard: React.FC<{ icon: string; label: string; value: string | number; sub?: string; color: string }> = ({ icon, label, value, sub, color }) => (
  <div className="bg-white border border-[#cfe0f5] rounded-2xl p-4 flex flex-wrap items-center gap-4 shadow-sm">
    <div className={`w-12 h-12 rounded-2xl ${color} flex items-center justify-center text-2xl shrink-0`}>{icon}</div>
    <div className="min-w-0">
      <p className="text-xs font-black text-slate-500 uppercase tracking-widest">{label}</p>
      <p className="text-xl font-black text-[#1e3a8a]">{value}</p>
      {sub && <p className="text-xs text-slate-500 font-bold mt-0.5">{sub}</p>}
    </div>
  </div>
);

const inputCls = 'w-full bg-white border border-[#cfe0f5] rounded-xl px-4 py-2.5 text-sm text-slate-900 outline-none focus:border-[#2563eb] transition-colors font-medium placeholder-slate-400';
const btnPrimary = 'bg-[#2563eb] hover:bg-blue-700 text-white font-black text-xs uppercase tracking-widest px-4 py-2.5 rounded-xl active:scale-95 transition-all disabled:opacity-40';
const btnGhost = 'bg-slate-100 hover:bg-slate-200 text-slate-700 font-black text-xs uppercase tracking-widest px-4 py-2.5 rounded-xl active:scale-95 transition-all disabled:opacity-40';
const btnDanger = 'bg-rose-600 hover:bg-rose-500 text-white font-black text-xs uppercase tracking-widest px-4 py-2.5 rounded-xl active:scale-95 transition-all disabled:opacity-40';
const btnGood = 'bg-emerald-600 hover:bg-emerald-500 text-white font-black text-xs uppercase tracking-widest px-4 py-2.5 rounded-xl active:scale-95 transition-all disabled:opacity-40';
const chipCls = (active: boolean) => `px-3 py-1.5 rounded-xl text-xs font-black uppercase tracking-widest transition-all ${active ? 'bg-[#2563eb] text-white shadow' : 'bg-white text-slate-600 border border-[#cfe0f5] hover:bg-blue-50'}`;

interface SiteConfig {
  announcement: string;
  announcementStart: number | null;
  announcementEnd: number | null;
  lockdown: boolean;
  maintenance: boolean;
  maintenanceMessage: string;
  announcementActive?: boolean;
  updatedAt?: number;
}
interface AdminStats {
  usersTotal: number;
  newUsersPerDay: { date: string; count: number }[];
  // FIX-12: the window the series actually covers (30 days, extended back
  // to the earliest signup when registrations predate it), the earliest
  // signup, and how many users have no usable registration date.
  seriesDays?: number;
  earliestSignup?: number | null;
  newUsersUndated?: number;
  onlineNow: number;
  onlineUserIds?: string[];
  shoutsToday: number;
  topUsersByAp: { id: string; name: string; username: string; avatar: string; ap: number; points?: number; level: number }[];
  // FIX-12: this list carries `points`, not `ap` — the old type said `ap`
  // and both renders printed `u.ap` (undefined → "0 pts" for everyone).
  topUsersByPoints: { id: string; name: string; username: string; avatar: string; points: number; level: number }[];
  games: { id: string; active: boolean; spawnTime: number | null; claimedBy: string | null; claimedByName: string | null; nextSpawnTime: number | null }[];
}
interface HistoryData {
  shouts: ShoutEntry[];
  threads: ForumThread[];
  activities: any[];
  audit: any[];
  reports: any[];
  deposits: any[];
}

const AdminPanel: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  // ?tab= deep-link (Moderator Tools cards link to a specific tab, e.g.
  // /admin?tab=modqueue). Validated against the tab list; anything else
  // falls back to 'dashboard', exactly as before.
  const requestedTab = searchParams.get('tab');
  const sessionUserId = (() => {
    try { return JSON.parse(localStorage.getItem('user_session') || '{}').id; } catch { return null; }
  })();
  const adminIdentity = (() => {
    try {
      const s = JSON.parse(localStorage.getItem('user_session') || '{}');
      return { id: s.id as string | undefined, name: (s.name || s.username || 'Admin') as string };
    } catch { return { id: undefined, name: 'Admin' }; }
  })();

  // ── Core data (all from the server) ──────────────────────────────────
  const [adminVerified, setAdminVerified] = useState(false);
  // The verified staff member (from GET /auth/me — includes their own
  // `permissions` array). Admins see everything; moderators see only the
  // tabs and buttons their ticked powers allow.
  const [me, setMe] = useState<any>(null);
  const isAdmin = me?.role === 'admin';
  const can = (key: string) => hasPermission(me, key);
  const [shouts, setShouts] = useState<ShoutEntry[]>([]);
  const [usersList, setUsersList] = useState<User[]>([]);
  const [activities, setActivities] = useState<any[]>([]);
  const [adminLogs, setAdminLogs] = useState<any[]>([]);
  const [deleteRequests, setDeleteRequests] = useState<any[]>([]);
  const [deleteRequestsError, setDeleteRequestsError] = useState<string | null>(null);
  // Support tickets (support.review permission; Staff PIN server-side)
  const [supportTickets, setSupportTickets] = useState<any[]>([]);
  const [supportUnread, setSupportUnread] = useState(0);
  const [supportCat, setSupportCat] = useState('all');
  const [supportStatus, setSupportStatus] = useState('all');
  const [supportActive, setSupportActive] = useState<any>(null);
  const [supportReply, setSupportReply] = useState('');
  const [supportShotUrl, setSupportShotUrl] = useState('');
  const [supportShotBusy, setSupportShotBusy] = useState(false);
  const [supportError, setSupportError] = useState<string | null>(null);
  const [categories, setCategories] = useState<ForumCategory[]>([]);
  const [threads, setThreads] = useState<ForumThread[]>([]);
  const [threadsLoaded, setThreadsLoaded] = useState(false);
  const [siteConfig, setSiteConfig] = useState<SiteConfig>({ announcement: '', announcementStart: null, announcementEnd: null, lockdown: false, maintenance: false, maintenanceMessage: '' });
  // Template Shop (2026-12-10): site-wide default templates ("Default Set").
  const [tplDefaults, setTplDefaults] = useState<UiTemplates>({ ...TEMPLATE_DEFAULTS });
  const [adminStats, setAdminStats] = useState<AdminStats | null>(null);
  // Audit AP-1: a failed/timed-out stats load used to leave adminStats
  // null with no error state, so the tab rendered "Loading analytics…"
  // forever. adminStatsError keeps a failed load visibly distinct from
  // "still loading". Same pattern for threads (AP-3) and login history
  // (AP-6): a failed load must show an error + Retry, never a false
  // "nothing here yet" empty state.
  const [adminStatsError, setAdminStatsError] = useState<string | null>(null);
  const [threadsError, setThreadsError] = useState<string | null>(null);
  const [loginHistoryError, setLoginHistoryError] = useState<string | null>(null);
  // Audit AP-2: rank per user id from GET /api/leaderboard — the SAME
  // ranking source the main Leaderboard renders (FIX-08 competition
  // "1224" ranks, computed server-side). The Users tab used to show
  // `#userId` (the member number), which reads as a rank but is not one.
  const [leaderboardRanks, setLeaderboardRanks] = useState<Record<string, number>>({});

  // ── UI state ─────────────────────────────────────────────────────────
  const [activeTab, setActiveTab] = useState(
    requestedTab && TABS.some((t) => t.id === requestedTab) ? requestedTab : 'dashboard'
  );
  const [clock, setClock] = useState(new Date());
  const [busy, setBusy] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [userFilter, setUserFilter] = useState<'all' | 'online' | 'premium' | 'staff' | 'banned'>('all');
  const [selectedUsers, setSelectedUsers] = useState<Set<string>>(new Set());
  const [shoutQuery, setShoutQuery] = useState('');
  const [logQuery, setLogQuery] = useState('');
  const [editingUser, setEditingUser] = useState<User | null>(null);
  const [historyUser, setHistoryUser] = useState<User | null>(null);
  const [historyData, setHistoryData] = useState<HistoryData | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);

  // ── Games ────────────────────────────────────────────────────────────
  const [goldTimeLeft, setGoldTimeLeft] = useState('--:--');
  const [silverTimeLeft, setSilverTimeLeft] = useState('--:--');
  const [colorTimeLeft, setColorTimeLeft] = useState('--:--');
  const [goldInput, setGoldInput] = useState('');
  const [silverInput, setSilverInput] = useState('');
  const [colorInput, setColorInput] = useState('');

  // ── Forum category form ──────────────────────────────────────────────
  const [editingCategory, setEditingCategory] = useState<ForumCategory | null>(null);
  const [showCatForm, setShowCatForm] = useState(false);
  const [catFormData, setCatFormData] = useState<Omit<ForumCategory, 'id' | 'subCategories'>>({
    name: '', slug: '', description: '', icon: '💬', color: 'bg-blue-600', isHidden: false, allowedRoles: ['user', 'premium', 'moderator', 'admin']
  });

  // ── Broadcast / Config ───────────────────────────────────────────────
  const [broadcastTitle, setBroadcastTitle] = useState('');
  const [broadcastMsg, setBroadcastMsg] = useState('');
  const [broadcastTarget, setBroadcastTarget] = useState<'all' | 'premium' | 'staff' | 'online'>('all');
  const [broadcastResult, setBroadcastResult] = useState('');
  const [cfgAnnouncement, setCfgAnnouncement] = useState('');
  const [cfgAnnStart, setCfgAnnStart] = useState('');
  const [cfgAnnEnd, setCfgAnnEnd] = useState('');
  const [cfgLockdown, setCfgLockdown] = useState(false);
  const [cfgMaintenance, setCfgMaintenance] = useState(false);
  const [cfgMaintMsg, setCfgMaintMsg] = useState('');

  // ── Moderation ───────────────────────────────────────────────────────
  const [reports, setReports] = useState<any[]>([]);
  const [reportFilter, setReportFilter] = useState<'all' | 'pending' | 'resolved' | 'dismissed'>('pending');
  const [reportsLoaded, setReportsLoaded] = useState(false);
  const [wordFilters, setWordFilters] = useState<any[]>([]);
  const [wordFiltersLoaded, setWordFiltersLoaded] = useState(false);
  const [newWord, setNewWord] = useState('');
  const [newWordAction, setNewWordAction] = useState<'block' | 'flag'>('block');
  const [appeals, setAppeals] = useState<any[]>([]);
  const [appealFilter, setAppealFilter] = useState<'pending' | 'approved' | 'rejected'>('pending');
  const [appealsLoaded, setAppealsLoaded] = useState(false);

  // ── Wallet & Economy ─────────────────────────────────────────────────
  const [walletOverview, setWalletOverview] = useState<any | null>(null);
  const [walletLoaded, setWalletLoaded] = useState(false);
  const [premiumUsers, setPremiumUsers] = useState<any[]>([]);
  const [premiumLoaded, setPremiumLoaded] = useState(false);
  // FIX-09: a failed load used to leave the list empty, so the Wallet tab
  // showed "No premium users." even when the server says there are 4.
  // premiumError keeps a failed load visibly distinct from "genuinely none".
  const [premiumError, setPremiumError] = useState<string | null>(null);
  const [premiumDays, setPremiumDays] = useState('30');
  const [rewardApprovals, setRewardApprovals] = useState<any[]>([]);
  const [rewardFilter, setRewardFilter] = useState<'Pending' | 'Approved' | 'Rejected' | 'Revoked'>('Pending');
  const [rewardsLoaded, setRewardsLoaded] = useState(false);
  const [adjustUserId, setAdjustUserId] = useState('');
  const [adjustField, setAdjustField] = useState<string>('points');
  const [adjustDelta, setAdjustDelta] = useState('');
  const [adjustReason, setAdjustReason] = useState('');
  const [depositNote, setDepositNote] = useState('');

  // ── System & Security ────────────────────────────────────────────────
  const [loginHistory, setLoginHistory] = useState<any[]>([]);
  const [loginHistoryLoaded, setLoginHistoryLoaded] = useState(false);
  // Fix User Serials (2026-12-13): dry-run preview first, explicit
  // confirm before the renumber executes. Admin-only (the System tab
  // is already admin-only; the card also gates on isAdmin and the
  // server enforces the DB admin role).
  const [serialPreview, setSerialPreview] = useState<any | null>(null);
  const [serialResult, setSerialResult] = useState<any | null>(null);
  const [serialConfirm, setSerialConfirm] = useState(false);

  const withBusy = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    try { await fn(); } finally { setBusy(null); }
  };
  const fail = (label: string, err: any) => {
    console.warn(label, err);
    toast(`❌ ${label}: ${errMsg(err)}`);
  };

  // ── Loaders ──────────────────────────────────────────────────────────
  const loadDeleteRequests = async () => {
    try {
      const res = await fetch(`${API_BASE}/users/admin/delete-requests`, { headers: getAuthHeaders() });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not load delete requests');
      setDeleteRequests(data.requests || []); setDeleteRequestsError(null);
    } catch (e: any) { setDeleteRequestsError(e.message || 'Could not load delete requests'); }
  };
  const reviewDeleteRequest = async (r: any, action: 'accept' | 'reject') => {
    if (!confirm(action === 'accept' ? `Accept and permanently delete @${r.username}?` : `Reject delete request from @${r.username}?`)) return;
    await withBusy(`delreq-${r.userId}`, async () => {
      try {
        const res = await fetch(`${API_BASE}/users/admin/delete-requests/${r.userId}/${action}`, { method: 'POST', headers: getAuthHeaders() });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Review failed');
        setDeleteRequests(prev => prev.filter(x => x.userId !== r.userId));
        if (action === 'accept') setUsersList(prev => prev.filter(u => u.id !== r.userId));
        toast(action === 'accept' ? '🗑️ Account deleted.' : 'Delete request rejected.');
        loadAdminLogs();
      } catch (e) { fail('Delete request review failed', e); }
    });
  };
  const loadSupportTickets = async (cat = supportCat, status = supportStatus) => {
    try {
      const q = new URLSearchParams();
      if (cat !== 'all') q.set('category', cat);
      if (status !== 'all') q.set('status', status);
      const d = await adminApi<any>(`/support/admin/tickets?${q.toString()}`);
      setSupportTickets(d.tickets || []);
      setSupportUnread(d.unreadCount || 0);
      setSupportError(null);
    } catch (e: any) { setSupportError(errMsg(e)); }
  };
  const loadSupportUnread = async () => {
    try {
      const d = await adminApi<any>('/support/admin/unread-count');
      setSupportUnread(d.count || 0);
    } catch { /* badge stays; tab load surfaces real errors */ }
  };
  const openSupportTicket = async (t: any) => {
    setSupportActive(t);
    if (t.unreadForStaff) {
      try {
        await adminApi(`/support/admin/tickets/${t.id}/read`, { method: 'POST' });
        setSupportTickets(prev => prev.map(x => x.id === t.id ? { ...x, unreadForStaff: false } : x));
        setSupportUnread(n => Math.max(0, n - 1));
      } catch { /* read-mark is best-effort */ }
    }
  };
  const uploadSupportShot = async (file: File) => {
    setSupportShotBusy(true);
    try {
      const fd = new FormData();
      fd.append('image', file);
      const res = await fetch(`${API_BASE}/upload`, { method: 'POST', headers: getAuthHeaders(), body: fd });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d?.data?.url) throw new Error(d.message || 'Upload failed');
      setSupportShotUrl(d.data.url);
    } catch (e) { fail('Screenshot upload failed — you can still reply without it', e); }
    setSupportShotBusy(false);
  };
  const replySupportTicket = async () => {
    if (!supportActive || !supportReply.trim()) return;
    await withBusy(`sup-${supportActive.id}`, async () => {
      try {
        const d = await adminApi<any>(`/support/admin/tickets/${supportActive.id}/reply`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ message: supportReply.trim(), attachmentUrl: supportShotUrl || undefined }),
        });
        setSupportActive(d.ticket);
        setSupportTickets(prev => prev.map(x => x.id === d.ticket.id ? d.ticket : x));
        setSupportReply(''); setSupportShotUrl('');
        toast('💬 Support reply sent — member notified.');
      } catch (e) { fail('Support reply failed', e); }
    });
  };
  const updateSupportTicket = async (patch: any) => {
    if (!supportActive) return;
    await withBusy(`sup-${supportActive.id}`, async () => {
      try {
        const d = await adminApi<any>(`/support/admin/tickets/${supportActive.id}`, {
          method: 'PATCH', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patch),
        });
        setSupportActive(d.ticket);
        setSupportTickets(prev => prev.map(x => x.id === d.ticket.id ? d.ticket : x));
        toast('Support ticket updated.');
      } catch (e) { fail('Support update failed', e); }
    });
  };
  const loadAdminLogs = async () => {
    try {
      const res = await fetch(`${API_BASE}/admin-logs`, { headers: getAuthHeaders() });
      if (res.ok) setAdminLogs(await res.json());
    } catch { /* logs stay empty rather than fake */ }
  };
  // Template Shop (2026-12-10): site-wide default templates. The GET is
  // public; the PATCH is admin-only server-side (PATCH /templates/defaults).
  const loadTplDefaults = async () => {
    try {
      const d = await templateApi.defaults();
      setTplDefaults({ ...TEMPLATE_DEFAULTS, ...(d.defaults || {}) });
    } catch { /* built-in defaults stay */ }
  };
  const handleSaveTplDefaults = async () => {
    setBusy('save-tpl-defaults');
    try {
      const res = await templateApi.setDefaults(tplDefaults);
      setTplDefaults({ ...TEMPLATE_DEFAULTS, ...(res.defaults || {}) });
      toast('Template defaults saved — users without a purchase now see these.');
    } catch (e: any) {
      toast(e?.message || 'Could not save template defaults.');
    } finally {
      setBusy(null);
    }
  };
  const loadSiteConfig = async () => {
    try {
      const cfg = await adminApi<SiteConfig>('/site-config');
      setSiteConfig(cfg);
      setCfgAnnouncement(cfg.announcement || '');
      setCfgAnnStart(toLocalInput(cfg.announcementStart));
      setCfgAnnEnd(toLocalInput(cfg.announcementEnd));
      setCfgLockdown(!!cfg.lockdown);
      setCfgMaintenance(!!cfg.maintenance);
      setCfgMaintMsg(cfg.maintenanceMessage || '');
    } catch (e) { console.warn('Site config load failed:', e); }
  };
  // Audit AP-1: returns false on failure so Refresh buttons can toast
  // honestly instead of claiming "refreshed" when the load failed.
  const loadAdminStats = async (): Promise<boolean> => {
    setAdminStatsError(null);
    try {
      setAdminStats(await adminApi<AdminStats>('/admin/stats'));
      return true;
    } catch (e) {
      console.warn('Admin stats load failed:', e);
      setAdminStatsError(errMsg(e));
      return false;
    }
  };
  const loadForumData = async () => {
    try { setCategories(await forumService.fetchCategories()); } catch { /* empty */ }
  };
  // Audit AP-3: forumService.fetchThreads() swallows every error and
  // returns [], and the old loader marked threadsLoaded=true either way —
  // so one slow/failed request (cold Render easily exceeds the 8s fetch
  // deadline) left the tab on "No threads loaded yet" forever, with no
  // error and no reason to retry. This loader fetches directly so a
  // failure is visible: threadsLoaded stays false (revisiting the tab
  // retries) and threadsError drives an error + Retry in the render.
  // Returns false on failure so the Refresh button can toast honestly.
  const loadThreads = async (): Promise<boolean> => {
    setThreadsError(null);
    try {
      const res = await fetchWithTimeout(`${API_BASE}/forum/threads`, { headers: getAuthHeaders() });
      if (!res.ok) throw new Error(`Forum threads failed [${res.status}]`);
      const t = await res.json();
      setThreads(Array.isArray(t) ? t : []);
      setThreadsLoaded(true);
      return true;
    } catch (e) {
      console.warn('Forum threads load failed:', e);
      setThreadsError(errMsg(e));
      return false;
    }
  };
  const loadReports = async () => {
    const data = await adminApi<any[]>('/reports');
    setReports(Array.isArray(data) ? data : []);
    setReportsLoaded(true);
  };
  const loadWordFilters = async () => {
    const data = await adminApi<any[]>('/word-filters');
    setWordFilters(Array.isArray(data) ? data : []);
    setWordFiltersLoaded(true);
  };
  const loadAppeals = async (status: string) => {
    const data = await adminApi<any[]>(`/appeals?status=${status}`);
    setAppeals(Array.isArray(data) ? data : []);
    setAppealsLoaded(true);
  };
  const loadWalletOverview = async () => {
    const data = await adminApi<any>('/admin/wallet-overview');
    setWalletOverview(data);
    setWalletLoaded(true);
  };
  const loadPremiumUsers = async () => {
    try {
      const data = await adminApi<any[]>('/users/premium');
      setPremiumUsers(Array.isArray(data) ? data : []);
      setPremiumError(null);
      setPremiumLoaded(true);
    } catch (e) {
      // Keep premiumLoaded false so the tab shows the error, never the
      // "No premium users." empty state. Callers still toast via fail().
      setPremiumError(errMsg(e));
      throw e;
    }
  };
  const loadRewardApprovals = async (status: string) => {
    const data = await adminApi<any[]>(`/reward-approvals?status=${status}`);
    setRewardApprovals(Array.isArray(data) ? data : []);
    setRewardsLoaded(true);
  };
  // Audit AP-6: the server handler is correct — GET /api/admin/login-history
  // reads the same AdminLog 'admin_login' rows the Logs tab shows (written
  // by POST /auth/login for admin/mod logins). The broken side was this
  // client: a hung/failed load left loginHistory [] and the render showed
  // "No admin login history yet.", contradicting the Logs tab. Now a failed
  // load sets loginHistoryError (and leaves loginHistoryLoaded false, so
  // revisiting the tab retries); the empty message only renders after a
  // load actually succeeded with zero rows. Returns false on failure.
  const loadLoginHistory = async (): Promise<boolean> => {
    setLoginHistoryError(null);
    try {
      const data = await adminApi<any[]>('/admin/login-history?limit=100');
      setLoginHistory(Array.isArray(data) ? data : []);
      setLoginHistoryLoaded(true);
      return true;
    } catch (e) {
      console.warn('Login history load failed:', e);
      setLoginHistoryError(errMsg(e));
      return false;
    }
  };
  // Audit AP-2: the Users tab ranks come from GET /api/leaderboard — the
  // exact source the main Leaderboard renders, ranks included. A failed
  // load leaves ranks unknown (rows show "—") rather than a wrong rank.
  const loadLeaderboardRanks = async () => {
    try {
      const res = await fetchWithTimeout(`${API_BASE}/leaderboard?period=alltime`, { headers: getAuthHeaders() });
      if (!res.ok) return;
      const d = await res.json();
      const map: Record<string, number> = {};
      for (const u of (d.users || [])) {
        if (u?.id && typeof u.rank === 'number') map[u.id] = u.rank;
      }
      setLeaderboardRanks(map);
    } catch (e) { console.warn('Leaderboard ranks load failed:', e); }
  };
  // One-shot user refresh (pollers refresh every 5s anyway).
  const refreshUsers = async () => {
    try {
      const data = await adminApi<User[]>('/users');
      const now = Date.now();
      setUsersList((Array.isArray(data) ? data : []).map(u => ({ ...u, isOnline: isUserOnline(u, now) })));
    } catch { /* poller will retry */ }
  };

  // ── Mount: verify staff server-side, then load real data ────────────
  // H-8: the localStorage session proves nothing — the panel verifies
  // the role via /auth/me and redirects non-staff away. Admins see every
  // tab; moderators see only the tabs their ticked powers allow (see
  // TAB_POWER above). The server remains the real control; this only
  // keeps non-staff out of the UI.
  useEffect(() => {
    fetch(`${API_BASE}/auth/me`, { headers: getAuthHeaders() })
      .then(async (res) => {
        if (!res.ok) throw new Error('Not authorized');
        const meData = await res.json();
        if (meData?.role !== 'admin' && meData?.role !== 'moderator') throw new Error('Not staff');
        setMe(meData);
        setAdminVerified(true);
        // ?tab= deep-link: honour it only when this staff member may
        // actually see the tab; otherwise fall back to the first visible
        // tab (moderators) or Dashboard (admins). Without ?tab= the old
        // behaviour is unchanged: moderators land on their first visible
        // tab instead of a hidden Dashboard.
        if (requestedTab && TABS.some((t) => t.id === requestedTab) && tabVisibleFor(meData, requestedTab)) {
          setActiveTab(requestedTab);
        } else {
          const first = TABS.find(t => tabVisibleFor(meData, t.id));
          if (first && !tabVisibleFor(meData, 'dashboard')) setActiveTab(first.id);
          else if (requestedTab) setActiveTab('dashboard');
        }
        // Loads gated by the staff member's own powers — a 403 load must
        // never toast an error at a moderator who simply lacks the power.
        if (meData.role === 'admin') loadAdminLogs();
        loadSiteConfig();
        loadTplDefaults();
        if (hasPermission(meData, 'analytics.view')) loadAdminStats();
        if (hasPermission(meData, 'support.review')) loadSupportUnread();
        loadForumData();
        loadLeaderboardRanks();
      })
      .catch(() => navigate('/home'));

    const unsubUsers = mongoService.listenUsersFull(setUsersList);
    const unsubShouts = mongoService.listenShouts(setShouts);
    const unsubActs = mongoService.listenActivities(setActivities);

    const clockTimer = setInterval(() => setClock(new Date()), 1000);
    const gameTimer = setInterval(() => {
      const fmt = (next: number | null, active: boolean) => {
        if (!next) return active ? 'ACTIVE' : 'READY';
        const diff = next - Date.now();
        if (diff <= 0) return 'DROP!';
        const m = Math.floor(diff / 60000);
        const s = Math.floor((diff % 60000) / 1000);
        return `${m}:${s < 10 ? '0' : ''}${s}`;
      };
      setGoldTimeLeft(fmt(gameService.getNextSpawnTime('gold'), gameService.checkActiveCoin('gold')));
      setSilverTimeLeft(fmt(gameService.getNextSpawnTime('silver'), gameService.checkActiveCoin('silver')));
      setColorTimeLeft(fmt(gameService.getNextSpawnTime('color'), gameService.checkActiveCoin('color')));
    }, 1000);
    return () => { unsubUsers(); unsubShouts(); unsubActs(); clearInterval(clockTimer); clearInterval(gameTimer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Lazy-load tab data on first visit. Each load is guarded by the
  // staff member's own powers, so a moderator never triggers a 403
  // toast for a queue they were never shown.
  useEffect(() => {
    if (!adminVerified) return;
    if (activeTab === 'moderation' && !reportsLoaded && can('report.review')) loadReports().catch(e => fail('Could not load reports', e));
    if (activeTab === 'moderation' && !wordFiltersLoaded && can('wordfilter.manage')) loadWordFilters().catch(e => fail('Could not load word filters', e));
    if (activeTab === 'moderation' && !appealsLoaded && can('appeal.review')) loadAppeals(appealFilter).catch(e => fail('Could not load appeals', e));
    if (activeTab === 'wallet' && !walletLoaded && can('deposit.approve')) loadWalletOverview().catch(e => fail('Could not load wallet overview', e));
    if (activeTab === 'wallet' && !premiumLoaded && isAdmin) loadPremiumUsers().catch(e => fail('Could not load premium users', e));
    if (activeTab === 'wallet' && !rewardsLoaded && can('reward.approve')) loadRewardApprovals(rewardFilter).catch(e => fail('Could not load reward approvals', e));
    if (activeTab === 'forum' && !threadsLoaded) loadThreads();
    if (activeTab === 'system' && !loginHistoryLoaded) loadLoginHistory();
    if (activeTab === 'users') loadLeaderboardRanks();
    if (activeTab === 'deleterequests' && isAdmin) loadDeleteRequests();
    if (activeTab === 'support' && can('support.review')) loadSupportTickets();
    if ((activeTab === 'analytics' || activeTab === 'dashboard') && can('analytics.view')) loadAdminStats();
    if (activeTab === 'logs') loadAdminLogs();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, adminVerified]);

  // ── User handlers (all via POST /users/:id/admin-update) ─────────────
  const applyLocalUser = (uid: string, patch: Partial<User>) =>
    setUsersList(prev => prev.map(u => u.id === uid ? { ...u, ...patch } : u));

  const handleUpdateRole = async (uid: string, role: string) => {
    await withBusy(`role-${uid}`, async () => {
      try {
        await mongoService.adminUpdateUser(uid, { role: role as any, user_role: role as any }, `Role changed to ${role} from Admin Panel`);
        applyLocalUser(uid, { role: role as any, user_role: role as any });
        syncContextWithSession();
        toast(`Role updated to ${role}`);
      } catch (e) { fail('Role update failed — no changes were saved', e); }
    });
  };

  const handleToggleVerified = async (uid: string) => {
    const user = usersList.find(u => u.id === uid);
    if (!user) return;
    const newStatus = !user.isVerified;
    await withBusy(`verify-${uid}`, async () => {
      try {
        await mongoService.adminUpdateUser(uid, { isVerified: newStatus }, `Verification ${newStatus ? 'granted' : 'revoked'} from Admin Panel`);
        applyLocalUser(uid, { isVerified: newStatus });
        syncContextWithSession();
        toast('Verification status updated.');
      } catch (e) { fail('Verification update failed — no changes were saved', e); }
    });
  };

  const handleTogglePremium = async (uid: string) => {
    const user = usersList.find(u => u.id === uid);
    if (!user) return;
    const newStatus = !user.isPremium;
    await withBusy(`premium-${uid}`, async () => {
      try {
        await mongoService.adminUpdateUser(uid, { isPremium: newStatus }, `Premium ${newStatus ? 'granted' : 'revoked'} from Admin Panel`);
        applyLocalUser(uid, { isPremium: newStatus });
        syncContextWithSession();
        toast('Premium status updated.');
      } catch (e) { fail('Premium update failed — no changes were saved', e); }
    });
  };

  const handleBanUser = async (uid: string) => {
    const user = usersList.find(u => u.id === uid);
    if (!user) return;
    const newStatus = !(user as any).isBanned;
    await withBusy(`ban-${uid}`, async () => {
      try {
        await mongoService.adminUpdateUser(uid, { isBanned: newStatus }, `${newStatus ? 'Ban' : 'Unban'} from Admin Panel`);
        applyLocalUser(uid, { isBanned: newStatus } as Partial<User>);
        toast(newStatus ? '🚫 User banned.' : '🔓 User unbanned.');
      } catch (e) { fail('Ban update failed — no changes were saved', e); }
    });
  };

  const handleShadowBan = async (uid: string) => {
    const user = usersList.find(u => u.id === uid);
    if (!user) return;
    const newStatus = !(user as any).isShadowBanned;
    await withBusy(`shadow-${uid}`, async () => {
      try {
        await mongoService.adminUpdateUser(uid, { isShadowBanned: newStatus }, `Shadow ban ${newStatus ? 'enabled' : 'disabled'} from Admin Panel`);
        applyLocalUser(uid, { isShadowBanned: newStatus } as Partial<User>);
        toast('👻 Shadow ban toggled.');
      } catch (e) { fail('Shadow-ban update failed — no changes were saved', e); }
    });
  };

  const handleDeleteUser = async (uid: string) => {
    if (uid === sessionUserId) { alert('Cannot delete your own session.'); return; }
    if (!confirm('Delete this user permanently?')) return;
    await withBusy(`del-user-${uid}`, async () => {
      try {
        await mongoService.deleteUser(uid);
        setUsersList(prev => prev.filter(u => u.id !== uid));
        toast('🗑️ User deleted.');
      } catch (e) { fail('Delete user failed', e); }
    });
  };

  const handleStrikeUser = async (uid: string, username: string) => {
    const reason = prompt(`Strike @${username} — reason (shown to the user):`, 'Violation of community rules');
    if (reason === null) return;
    if (!reason.trim()) { toast('⚠️ A strike needs a reason.'); return; }
    await withBusy(`strike-${uid}`, async () => {
      const res = await mongoService.issueStrike(uid, reason.trim());
      if (!res) { toast('❌ Strike failed — the server did not confirm it.'); return; }
      applyLocalUser(uid, { strikes: res.strikes } as Partial<User>);
      if (res.banned) applyLocalUser(uid, { isBanned: true } as Partial<User>);
      toast(res.banned ? `⚠️ Strike ${res.strikes} issued — user auto-banned at 3 strikes.` : `⚠️ Strike ${res.strikes} issued to @${username}.`);
      loadAdminLogs();
    });
  };

  const handleForceLogout = async (uid: string, username: string) => {
    if (!confirm(`Force-logout @${username}? Their JWT will stop working immediately.`)) return;
    await withBusy(`logout-${uid}`, async () => {
      const ok = await mongoService.forceLogoutUser(uid, 'Force logout from Admin Panel', adminIdentity.id || '', adminIdentity.name);
      toast(ok ? `🔒 @${username} has been logged out on all devices.` : '❌ Force logout failed.');
    });
  };

  const handleSaveUserStats = async () => {
    if (!editingUser) return;
    // NOTE: the server admin-update allow-list accepts role/user_role,
    // isPremium, isVerified, level, points, silverPoints, goldenCoins, ap,
    // plusses (and balance fields, totalAp, etc.) — fields outside it are
    // dropped server-side, so a "saved" value the server drops is not
    // silently trusted here: the list refreshes from the server.
    await withBusy('save-user-stats', async () => {
      try {
        await mongoService.adminUpdateUser(editingUser.id, {
          goldenCoins: editingUser.goldenCoins,
          silverPoints: editingUser.silverPoints,
          colorBalls: editingUser.colorBalls,
          goldenBalls: editingUser.goldenBalls,
          reputation_points: editingUser.reputation_points,
          points: editingUser.points,
          plusses: editingUser.plusses,
          level: editingUser.level,
          stamina: editingUser.stamina,
          ap: editingUser.ap,
          totalAp: editingUser.totalAp,
          role: editingUser.user_role || editingUser.role,
          user_role: editingUser.user_role || editingUser.role,
          isPremium: editingUser.isPremium,
          isVerified: editingUser.isVerified
        }, 'User stats edited from Admin Panel');
        applyLocalUser(editingUser.id, { ...editingUser });
        if (editingUser.id === sessionUserId) {
          const sess = JSON.parse(localStorage.getItem('user_session') || '{}');
          localStorage.setItem('user_session', JSON.stringify({ ...sess, ...editingUser }));
        }
        setEditingUser(null);
        toast('✅ User stats saved.');
      } catch (e) { fail('User stats update failed — no changes were saved', e); }
    });
  };

  // Bulk actions over the selected users (real server calls, counted).
  const handleBulk = async (action: 'ban' | 'unban' | 'premium' | 'unpremium') => {
    const ids = [...selectedUsers];
    if (ids.length === 0) { toast('⚠️ Select at least one user first.'); return; }
    const label = action === 'ban' ? 'ban' : action === 'unban' ? 'unban' : action === 'premium' ? 'grant Premium to' : 'revoke Premium from';
    if (!confirm(`${label === 'ban' ? 'Ban' : label === 'unban' ? 'Unban' : label} ${ids.length} selected user(s)?`)) return;
    await withBusy('bulk', async () => {
      const updates: Record<string, unknown> =
        action === 'ban' ? { isBanned: true } : action === 'unban' ? { isBanned: false } :
        action === 'premium' ? { isPremium: true } : { isPremium: false };
      const results = await Promise.allSettled(ids.map(id =>
        mongoService.adminUpdateUser(id, updates, `Bulk ${action} from Admin Panel`)));
      const ok = results.filter(r => r.status === 'fulfilled').length;
      const failed = results.length - ok;
      if (ok > 0) {
        setUsersList(prev => prev.map(u => selectedUsers.has(u.id) ? { ...u, ...updates } as User : u));
        setSelectedUsers(new Set());
      }
      toast(failed === 0 ? `✅ Bulk ${action}: ${ok} user(s) updated.` : `⚠️ Bulk ${action}: ${ok} succeeded, ${failed} failed — check the logs.`);
      if (failed > 0) loadAdminLogs();
    });
  };

  // ── User history (one place: shouts, forum threads, activities, audit, reports, pending deposits) ──
  const openHistory = async (user: User) => {
    setHistoryUser(user);
    setHistoryData(null);
    setHistoryLoading(true);
    try {
      // Fetch fresh copies here (not the state values, which would be the
      // stale closure values from before the lazy loads above resolve).
      const [freshReports, freshThreads, freshOverview, acts, audit] = await Promise.all([
        (async () => { try { const d = await adminApi<any[]>('/reports'); setReports(Array.isArray(d) ? d : []); setReportsLoaded(true); return Array.isArray(d) ? d : []; } catch { return reports; } })(),
        (async () => { try { const t = await forumService.fetchThreads(); setThreads(t); setThreadsLoaded(true); return t; } catch { return threads; } })(),
        (async () => { try { const w = await adminApi<any>('/admin/wallet-overview'); setWalletOverview(w); setWalletLoaded(true); return w; } catch { return walletOverview; } })(),
        mongoService.getUserActivities(user.username),
        mongoService.getUserAuditLogs(user.id),
      ]);
      setHistoryData({
        shouts: shouts.filter(s => s.userId === user.id || s.username === user.username),
        threads: freshThreads.filter(t => t.authorId === user.id || t.authorName === user.name),
        activities: acts || [],
        audit: audit || [],
        reports: freshReports.filter(r => r.targetId === user.id || r.reporterId === user.id || r.targetName === user.name),
        deposits: (freshOverview?.pending || []).filter((d: any) => d.userId === user.id),
      });
    } catch (e) {
      fail('Could not load full user history', e);
      setHistoryData({ shouts: [], threads: [], activities: [], audit: [], reports: [], deposits: [] });
    } finally { setHistoryLoading(false); }
  };

  // ── Shouts (server-side delete) ──────────────────────────────────────
  const handleDeleteShout = async (id: string) => {
    if (!confirm('Delete this shout from the server?')) return;
    await withBusy(`del-shout-${id}`, async () => {
      try {
        await mongoService.deleteShout(id);
        setShouts(prev => prev.filter(s => s.id !== id));
        toast('Shout deleted.');
        loadAdminLogs();
      } catch (e) { fail('Delete shout failed — it is still live', e); }
    });
  };

  const handleClearAllShouts = async () => {
    if (shouts.length === 0) { toast('No shouts to clear.'); return; }
    if (!confirm(`Permanently delete ALL ${shouts.length} shouts from the server?`)) return;
    await withBusy('clear-shouts', async () => {
      const results = await Promise.allSettled(shouts.map(s => mongoService.deleteShout(s.id)));
      const ok = results.filter(r => r.status === 'fulfilled').length;
      const failed = results.length - ok;
      const failedIds = new Set(shouts.filter((_, i) => results[i]?.status !== 'fulfilled').map(s => s.id));
      setShouts(prev => prev.filter(s => failedIds.has(s.id)));
      toast(failed === 0 ? `🗑️ All ${ok} shouts deleted from the server.` : `⚠️ Deleted ${ok}, failed ${failed} — the rest are still live.`);
      loadAdminLogs();
    });
  };

  // Content moderation: delete the bad content, then warn the author.
  const handleModerateShout = async (shout: ShoutEntry) => {
    if (!confirm(`Delete this shout by ${shout.user} and issue them a strike?`)) return;
    await withBusy(`mod-shout-${shout.id}`, async () => {
      try {
        await mongoService.deleteShout(shout.id);
        setShouts(prev => prev.filter(s => s.id !== shout.id));
      } catch (e) { fail('Delete shout failed — no strike was issued', e); return; }
      const res = shout.userId ? await mongoService.issueStrike(shout.userId, `Shout removed by moderator: "${(shout.content || '').slice(0, 80)}"`) : null;
      if (res) toast(`🛡️ Shout deleted. Strike ${res.strikes} issued${res.banned ? ' — user auto-banned at 3 strikes' : ''}.`);
      else toast('🛡️ Shout deleted. (Author could not be struck — no user id on the shout.)');
      loadAdminLogs();
    });
  };

  // ── Forum ────────────────────────────────────────────────────────────
  const handleDeleteCategory = async (id: string) => {
    if (!confirm('Delete this category?')) return;
    await withBusy(`del-cat-${id}`, async () => {
      try { await forumService.deleteCategory(id); await loadForumData(); toast('Category deleted.'); }
      catch (e) { fail('Delete category failed', e); }
    });
  };

  const handleSaveCategory = async () => {
    if (!catFormData.name || !catFormData.slug) { toast('⚠️ Category name and slug are required.'); return; }
    await withBusy('save-cat', async () => {
      try {
        if (editingCategory) await forumService.updateCategory(editingCategory.id, catFormData);
        else await forumService.createCategory(catFormData);
        await loadForumData();
        setShowCatForm(false);
        setEditingCategory(null);
        setCatFormData({ name: '', slug: '', description: '', icon: '💬', color: 'bg-blue-600', isHidden: false, allowedRoles: ['user', 'premium', 'moderator', 'admin'] });
        toast('Forum category saved.');
      } catch (e) { fail('Save category failed', e); }
    });
  };

  const handleDeleteThread = async (thread: ForumThread) => {
    if (!confirm(`Delete forum thread "${(thread as any).title || thread.id}"?`)) return;
    await withBusy(`del-thread-${thread.id}`, async () => {
      try {
        await forumService.deleteThread(thread.id);
        setThreads(prev => prev.filter(t => t.id !== thread.id));
        toast('Thread deleted.');
      } catch (e) { fail('Delete thread failed — it is still live', e); }
    });
  };

  const handleDeletePost = async (threadId: string, postId: string) => {
    if (!confirm('Delete this forum post?')) return;
    await withBusy(`del-post-${postId}`, async () => {
      try {
        await forumService.deletePost(threadId, postId);
        toast('Post deleted.');
      } catch (e) { fail('Delete post failed — it is still live', e); }
    });
  };

  // ── Broadcast (actually sends, per user, and counts the result) ──────
  const handleSendBroadcast = async () => {
    if (!broadcastTitle.trim() || !broadcastMsg.trim()) { toast('⚠️ Broadcast needs a title and a message.'); return; }
    const now = Date.now();
    const targets = usersList.filter(u => {
      if (broadcastTarget === 'all') return true;
      if (broadcastTarget === 'premium') return isPremiumActive(u);
      if (broadcastTarget === 'staff') return isStaffUser(u);
      if (broadcastTarget === 'online') return isUserOnline(u, now);
      return true;
    });
    if (targets.length === 0) { toast('⚠️ Nobody matches that audience.'); return; }
    if (!confirm(`Send "${broadcastTitle}" to ${targets.length} user(s) (${broadcastTarget})?`)) return;
    await withBusy('broadcast', async () => {
      const message = `${broadcastTitle}\n${broadcastMsg}`;
      const results = await Promise.allSettled(targets.map(u => mongoService.sendSystemNotice(u.id, message)));
      const ok = results.filter(r => r.status === 'fulfilled' && r.value === true).length;
      const failed = targets.length - ok;
      setBroadcastResult(`Sent to ${ok} of ${targets.length} (${broadcastTarget})${failed ? ` — ${failed} failed` : ''} · ${new Date().toLocaleTimeString()}`);
      toast(failed === 0 ? `📡 Broadcast sent to ${ok} user(s).` : `⚠️ Broadcast reached ${ok} of ${targets.length} user(s).`);
      setBroadcastTitle('');
      setBroadcastMsg('');
    });
  };

  // ── Site config (server-side, enforced by the backend) ───────────────
  const handleSaveSiteConfig = async () => {
    await withBusy('save-config', async () => {
      try {
        const updated = await adminApi<SiteConfig>('/site-config', {
          method: 'PATCH',
          body: JSON.stringify({
            announcement: cfgAnnouncement,
            announcementStart: fromLocalInput(cfgAnnStart),
            announcementEnd: fromLocalInput(cfgAnnEnd),
            lockdown: cfgLockdown,
            maintenance: cfgMaintenance,
            maintenanceMessage: cfgMaintMsg,
          }),
        });
        setSiteConfig(updated);
        toast(`✅ Config saved on the server${updated.announcementActive ? ' — announcement is live now' : ''}.`);
        loadAdminLogs();
      } catch (e) { fail('Config save failed — server config unchanged', e); }
    });
  };

  const handleResetAllBans = async () => {
    const banned = usersList.filter(u => (u as any).isBanned);
    if (banned.length === 0) { toast('No banned users.'); return; }
    if (!confirm(`Unban all ${banned.length} banned user(s)?`)) return;
    await withBusy('reset-bans', async () => {
      const results = await Promise.allSettled(banned.map(u =>
        mongoService.adminUpdateUser(u.id, { isBanned: false }, 'All bans reset from Admin Panel')));
      const ok = results.filter(r => r.status === 'fulfilled').length;
      setUsersList(prev => prev.map(u => (u as any).isBanned ? { ...u, isBanned: false } as User : u));
      toast(`🔓 ${ok} of ${banned.length} user(s) unbanned.`);
    });
  };

  // ── Moderation: reports / word filters / appeals ─────────────────────
  const handleDecideReport = async (report: any, status: 'resolved' | 'dismissed') => {
    await withBusy(`report-${report.id}`, async () => {
      try {
        // PATCH body is { status } only — resolvedBy is the token holder.
        await adminApi(`/reports/${report.id}`, { method: 'PATCH', body: JSON.stringify({ status }) });
        setReports(prev => prev.map(r => r.id === report.id ? { ...r, status } : r));
        toast(status === 'resolved' ? '✅ Report resolved.' : '⛔ Report dismissed.');
        loadAdminLogs();
      } catch (e) { fail('Report update failed', e); }
    });
  };

  const handleAddWordFilter = async () => {
    const word = newWord.trim().toLowerCase();
    if (!word) { toast('⚠️ Enter a word to filter.'); return; }
    await withBusy('add-filter', async () => {
      try {
        const res = await adminApi<{ success: boolean; filter: any }>('/word-filters', { method: 'POST', body: JSON.stringify({ word, action: newWordAction }) });
        setWordFilters(prev => [...prev, res.filter]);
        setNewWord('');
        toast(`Word filter added: "${word}" (${newWordAction}).`);
      } catch (e) { fail('Add word filter failed (it may already exist — 409)', e); }
    });
  };

  const handleUpdateWordFilter = async (filter: any, action: 'block' | 'flag') => {
    await withBusy(`filter-${filter.id}`, async () => {
      try {
        const res = await adminApi<{ success: boolean; filter: any }>(`/word-filters/${filter.id}`, { method: 'PATCH', body: JSON.stringify({ action }) });
        setWordFilters(prev => prev.map(f => f.id === filter.id ? res.filter : f));
        toast('Word filter updated.');
      } catch (e) { fail('Update word filter failed', e); }
    });
  };

  const handleDeleteWordFilter = async (filter: any) => {
    if (!confirm(`Remove word filter "${filter.word}"?`)) return;
    await withBusy(`del-filter-${filter.id}`, async () => {
      try {
        await adminApi(`/word-filters/${filter.id}`, { method: 'DELETE' });
        setWordFilters(prev => prev.filter(f => f.id !== filter.id));
        toast('Word filter removed.');
      } catch (e) { fail('Delete word filter failed', e); }
    });
  };

  const handleDecideAppeal = async (appeal: any, status: 'approved' | 'rejected') => {
    const note = status === 'rejected' ? (prompt('Rejection note for the user (optional):', '') || undefined) : undefined;
    await withBusy(`appeal-${appeal.id}`, async () => {
      try {
        const res = await adminApi<{ success: boolean; appeal: any }>(`/appeals/${appeal.id}`, { method: 'PATCH', body: JSON.stringify({ status, note }) });
        setAppeals(prev => prev.map(a => a.id === appeal.id ? res.appeal : a));
        if (status === 'approved') { toast('✅ Appeal approved — user unbanned, strikes cleared, sessions revoked.'); refreshUsers(); }
        else toast('Appeal rejected.');
        loadAdminLogs();
      } catch (e) { fail('Appeal decision failed', e); }
    });
  };

  // ── Wallet & Economy ─────────────────────────────────────────────────
  const handleDecideDeposit = async (txn: any, status: 'approved' | 'rejected') => {
    await withBusy(`deposit-${txn.id}`, async () => {
      try {
        // Manual admin decision (NOT a gateway webhook): the admin verifies
        // the bkash/nagad/rocket payment out of band, then approves here.
        // Approved credits balance_taka exactly once (server guard);
        // rejected marks the transaction failed with no credit.
        const res = await adminApi<{ success: boolean; txn: any; newBalanceTaka: number | null }>(`/wallet/deposits/${txn.id}`, {
          method: 'PATCH', body: JSON.stringify({ status, note: depositNote || undefined }),
        });
        setWalletOverview((prev: any) => prev ? {
          ...prev,
          pending: prev.pending.filter((p: any) => p.id !== txn.id),
          totals: { ...prev.totals, pendingCount: Math.max(0, (prev.totals?.pendingCount || 1) - 1), pendingAmount: Math.max(0, (prev.totals?.pendingAmount || 0) - (txn.amount || 0)) },
        } : prev);
        setDepositNote('');
        toast(status === 'approved'
          ? `✅ Deposit approved — ৳${txn.amount} credited (new balance ৳${res.newBalanceTaka ?? '—'}).`
          : 'Deposit rejected — no credit was given.');
        loadAdminLogs();
      } catch (e) { fail('Deposit decision failed (409 = already decided)', e); }
    });
  };

  const handleAdjustBalance = async () => {
    const delta = parseInt(adjustDelta, 10);
    if (!adjustUserId) { toast('⚠️ Pick a user first.'); return; }
    if (!Number.isInteger(delta) || delta === 0) { toast('⚠️ Delta must be a non-zero whole number (use a minus sign to subtract).'); return; }
    if (!adjustReason.trim()) { toast('⚠️ A reason is required — it is written to the audit log.'); return; }
    await withBusy('adjust-balance', async () => {
      try {
        const res = await adminApi<{ success: boolean; userId: string; field: string; delta: number; balances: any }>(`/users/${adjustUserId}/adjust-balance`, {
          method: 'POST', body: JSON.stringify({ field: adjustField, delta, reason: adjustReason.trim() }),
        });
        const target = usersList.find(u => u.id === adjustUserId);
        toast(`✅ ${adjustField} ${delta > 0 ? '+' : ''}${delta} for @${target?.username || adjustUserId}. New ${adjustField}: ${res.balances?.[adjustField] ?? '—'}.`);
        setAdjustDelta('');
        setAdjustReason('');
        refreshUsers();
      } catch (e) { fail('Balance adjustment failed (400 = insufficient balance / bad field)', e); }
    });
  };

  const handleExtendPremium = async (user: any) => {
    const days = parseInt(premiumDays, 10);
    if (!Number.isInteger(days) || days <= 0) { toast('⚠️ Enter a valid number of days.'); return; }
    const base = Math.max(Date.now(), user.premiumExpiry || 0);
    const expiry = base + days * 24 * 60 * 60 * 1000;
    await withBusy(`extend-${user.id}`, async () => {
      try {
        await mongoService.adminUpdateUser(user.id, { isPremium: true, premiumExpiry: expiry }, `Premium extended ${days} day(s) from Admin Panel`);
        setPremiumUsers(prev => prev.map(p => p.id === user.id ? { ...p, isPremium: true, premiumExpiry: expiry } : p));
        applyLocalUser(user.id, { isPremium: true, premiumExpiry: expiry });
        toast(`👑 Premium extended ${days} day(s) for @${user.username} (until ${fmtDate(expiry)}).`);
      } catch (e) { fail('Premium extension failed', e); }
    });
  };

  const handleDecideReward = async (approval: any, status: 'Approved' | 'Rejected', note?: string) => {
    await withBusy(`reward-${approval.id}`, async () => {
      try {
        const res = await adminApi<{ success: boolean; approval: any; credited: { plusses: number; reputation_points: number } | null }>(`/reward-approvals/${approval.id}`, {
          method: 'PATCH', body: JSON.stringify({ status, note }),
        });
        setRewardApprovals(prev => prev.map(a => a.id === approval.id ? res.approval : a));
        toast(status === 'Approved'
          ? `✅ Reward approved${res.credited ? ` — credited +${res.credited.plusses} plusses, +${res.credited.reputation_points} reputation` : ''}.`
          : 'Reward rejected.');
        loadAdminLogs();
      } catch (e) { fail('Reward decision failed', e); }
    });
  };

  // RP: revoke an Approved reward (reason required, audit-logged server-side).
  const handleRevokeReward = async (approval: any, reason: string) => {
    await withBusy(`reward-${approval.id}`, async () => {
      try {
        await rpService.revokeApproval(approval.id, reason);
        setRewardApprovals(prev => prev.map(a => a.id === approval.id ? { ...a, status: 'Revoked' } : a));
        toast('↩️ Reward revoked.');
        loadAdminLogs();
      } catch (e) { fail('Reward revoke failed', e); }
    });
  };

  // ── Games ────────────────────────────────────────────────────────────
  const handleDropCoin = async (type: 'gold' | 'silver' | 'color') => {
    await withBusy(`drop-${type}`, async () => {
      try {
        const game = await gameService.dropCoin(type);
        toast(game?.forceOpen
          ? `🪙 ${type === 'gold' ? 'Gold' : type === 'silver' ? 'Silver' : 'Color Ball'} force-opened for 30 minutes!`
          : `🪙 ${type === 'gold' ? 'Gold' : type === 'silver' ? 'Silver' : 'Color Ball'} dropped manually!`);
      } catch (e: any) { fail('Failed to drop coin', e); }
    });
  };

  const handleSetSpawnTimer = async (type: 'gold' | 'silver' | 'color', minsStr: string) => {
    const mins = parseFloat(minsStr);
    if (isNaN(mins) || mins <= 0) { toast('⚠️ Please enter a valid number of minutes.'); return; }
    await withBusy(`timer-${type}`, async () => {
      try {
        const targetTime = Date.now() + mins * 60 * 1000;
        await gameService.setNextSpawnTime(type, targetTime);
        toast(`⏰ Next spawn set in ${mins} minute(s).`);
        if (type === 'gold') setGoldInput('');
        else if (type === 'silver') setSilverInput('');
        else setColorInput('');
      } catch (e: any) { fail('Failed to set timer', e); }
    });
  };

  const handleCancelGame = async (docId: string, label: string) => {
    if (!confirm(`Cancel the active ${label} game?`)) return;
    await withBusy(`cancel-${docId}`, async () => {
      try {
        await adminApi(`/games/${docId}/cancel`, { method: 'POST', body: JSON.stringify({}) });
        toast(`🛑 ${label} game cancelled.`);
        loadAdminStats();
      } catch (e) { fail('Cancel game failed', e); }
    });
  };

  // ── System & Security: export ────────────────────────────────────────
  const handleExportUsers = async () => {
    await withBusy('export-users', async () => {
      try {
        const data = await adminApi<{ exportedAt: number; count: number; users: any[] }>('/admin/export/users');
        const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `friendsbd-users-export-${new Date().toISOString().slice(0, 10)}.json`;
        a.click();
        URL.revokeObjectURL(url);
        toast(`⬇️ Exported ${data.count} users (public projection only — no passwords or tokens).`);
      } catch (e) { fail('Export failed', e); }
    });
  };

  // ── System & Security: Fix User Serials ──────────────────────────────
  // Chatgirl #1, System Admin #2, everyone else by registration time.
  // Preview is a server dry-run (writes nothing); applying requires
  // the explicit two-step confirm in the card below.
  const handleSerialPreview = async () => {
    await withBusy('fix-serials-preview', async () => {
      try {
        const data = await adminApi<any>('/users/meta/fix-serials', { method: 'POST', body: JSON.stringify({ dryRun: true }) });
        setSerialPreview(data);
        setSerialResult(null);
        setSerialConfirm(false);
      } catch (e) { fail('Serial preview failed', e); }
    });
  };
  const handleSerialApply = async () => {
    await withBusy('fix-serials-apply', async () => {
      try {
        const data = await adminApi<any>('/users/meta/fix-serials', { method: 'POST', body: JSON.stringify({ dryRun: false }) });
        setSerialResult(data);
        setSerialPreview(data);
        setSerialConfirm(false);
        toast(`✅ Serials fixed: ${data.renumbered} of ${data.total} users renumbered. Counter set to ${data.counter}.`);
        loadAdminLogs();
      } catch (e) { fail('Fix serials failed', e); }
    });
  };

  // ── Derived stats (real data only) ───────────────────────────────────
  const now = Date.now();
  const onlineUsers = useMemo(() => usersList.filter(u => isUserOnline(u, now)), [usersList, now]);
  const premiumOnline = useMemo(() => usersList.filter(u => isPremiumActive(u) && isUserOnline(u, now)), [usersList, now]);
  const staffOnline = useMemo(() => usersList.filter(u => isStaffUser(u) && isUserOnline(u, now)), [usersList, now]);
  const bannedCount = usersList.filter(u => (u as any).isBanned).length;
  const staffCount = usersList.filter(isStaffUser).length;
  const premiumCount = usersList.filter(u => isPremiumActive(u)).length;
  const newUsersToday = adminStats?.newUsersPerDay?.length ? adminStats.newUsersPerDay[adminStats.newUsersPerDay.length - 1].count : undefined;
  const stats = useMemo(() => [
    { icon: '👥', label: 'Total Users', value: adminStats?.usersTotal ?? usersList.length, sub: newUsersToday !== undefined ? `+${newUsersToday} today` : 'All accounts', color: 'bg-blue-100 text-blue-700' },
    { icon: '🟢', label: 'Online Now', value: adminStats?.onlineNow ?? onlineUsers.length, sub: `${staffOnline.length} staff · ${premiumOnline.length} premium online`, color: 'bg-emerald-100 text-emerald-700' },
    { icon: '📢', label: 'Shouts Today', value: adminStats?.shoutsToday ?? shouts.length, sub: `${shouts.length} shouts loaded`, color: 'bg-amber-100 text-amber-700' },
    { icon: '👑', label: 'Premium', value: premiumCount, sub: `${premiumOnline.length} premium online now`, color: 'bg-amber-100 text-amber-700' },
    { icon: '🛡️', label: 'Staff', value: staffCount, sub: `${staffOnline.length} staff online now`, color: 'bg-blue-100 text-blue-700' },
    { icon: '🚫', label: 'Banned', value: bannedCount, sub: 'Accounts', color: 'bg-rose-100 text-rose-700' },
  ], [adminStats, usersList.length, onlineUsers.length, premiumOnline.length, staffOnline.length, premiumCount, staffCount, bannedCount, shouts.length, newUsersToday]);

  const filteredUsers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return usersList.filter(u => {
      if (userFilter === 'online' && !isUserOnline(u, now)) return false;
      if (userFilter === 'premium' && !isPremiumActive(u)) return false;
      if (userFilter === 'staff' && !isStaffUser(u)) return false;
      if (userFilter === 'banned' && !(u as any).isBanned) return false;
      if (!q) return true;
      return (u.name || '').toLowerCase().includes(q)
        || (u.username || '').toLowerCase().includes(q)
        || ((u as any).email || '').toLowerCase().includes(q)
        || ((u as any).user_role || (u as any).role || '').toLowerCase().includes(q);
    });
  }, [usersList, searchQuery, userFilter, now]);

  const filteredShouts = useMemo(() => {
    const q = shoutQuery.trim().toLowerCase();
    if (!q) return shouts;
    return shouts.filter(s => (s.content || '').toLowerCase().includes(q) || (s.user || '').toLowerCase().includes(q) || (s.username || '').toLowerCase().includes(q));
  }, [shouts, shoutQuery]);

  const filteredReports = useMemo(() => {
    if (reportFilter === 'all') return reports;
    return reports.filter(r => (r.status || 'pending') === reportFilter);
  }, [reports, reportFilter]);

  const filteredLogs = useMemo(() => {
    const q = logQuery.trim().toLowerCase();
    if (!q) return adminLogs;
    return adminLogs.filter(l => ((l.action || '') + ' ' + (l.details || '') + ' ' + (l.deletedByName || '') + ' ' + (l.targetId || '')).toLowerCase().includes(q));
  }, [adminLogs, logQuery]);

  const maxNewUsers = Math.max(1, ...(adminStats?.newUsersPerDay || []).map(d => d.count));

  // Tabs this staff member may see (admins: all 12; moderators: only
  // the tabs their ticked powers open — see TAB_POWER).
  const visibleTabs = TABS.filter(t => tabVisibleFor(me, t.id));

  // Keep the active tab visible in the horizontally scrolling mobile
  // strip (District Conquest is 9th of 23 tabs — off-screen on phones).
  useEffect(() => {
    document.querySelector(`[data-admin-tab="${activeTab}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
  }, [activeTab, adminVerified]);

  // H-8: do not render any admin UI until /auth/me has confirmed the
  // staff role (see the mount effect above).
  if (!adminVerified) {
    return (
      <div className="min-h-screen bg-[#f0f7ff] flex items-center justify-center font-inter">
        <p className="text-sm font-bold text-slate-500">Checking admin access…</p>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#f0f7ff] font-inter text-slate-900">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-4 sm:py-6 space-y-4">

        {/* ── Shared admin shell: clean white header ── */}
        <div className="bg-white border border-[#cfe0f5] rounded-2xl p-4 sm:p-5 shadow-sm">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <span className="text-xs font-black text-[#2563eb] uppercase tracking-[0.3em] block mb-0.5">Admin Console · FriendsBD</span>
              <h1 className="text-xl sm:text-2xl font-black text-[#1e3a8a]">Admin Panel</h1>
              <p className="text-sm text-slate-500 font-medium mt-0.5">
                {TABS.find(t => t.id === activeTab)?.label} · {clock.toLocaleTimeString([], { hour12: true })}
                {siteConfig.lockdown && <span className="ml-2 text-xs font-black uppercase bg-rose-100 text-rose-700 px-2 py-0.5 rounded-full">🔒 Lockdown</span>}
                {siteConfig.maintenance && <span className="ml-2 text-xs font-black uppercase bg-amber-100 text-amber-700 px-2 py-0.5 rounded-full">🛠️ Maintenance</span>}
                {siteConfig.announcementActive && <span className="ml-2 text-xs font-black uppercase bg-emerald-100 text-emerald-700 px-2 py-0.5 rounded-full">📢 Announcement live</span>}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="flex items-center gap-1.5 text-xs font-black uppercase bg-emerald-100 text-emerald-700 px-3 py-1.5 rounded-full">
                <span className="relative flex h-2 w-2"><span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-500 opacity-75" /><span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-600" /></span>
                Live
              </span>
              {tabVisibleFor(me, 'district') && <button onClick={() => setActiveTab('district')} className={btnPrimary + ' shrink-0 whitespace-nowrap min-h-[44px]'}>🗺 District Conquest</button>}
              {can('reward.approve') && <button onClick={() => navigate('/admin/approvals')} className={btnGhost}>Reward Approvals</button>}
              {can('analytics.view') && <button onClick={() => navigate('/admin/stats')} className={btnGhost}>Member Stats</button>}
              <button onClick={() => navigate('/home')} className={btnGhost}>← Home</button>
            </div>
          </div>
          <div className="flex flex-wrap gap-x-6 gap-y-1 mt-4 pt-3 border-t border-[#cfe0f5] text-sm">
            <span><b className="text-[#1e3a8a]">{adminStats?.onlineNow ?? onlineUsers.length}</b> <span className="text-slate-500 font-medium">online now</span></span>
            <span><b className="text-[#1e3a8a]">{adminStats?.usersTotal ?? usersList.length}</b> <span className="text-slate-500 font-medium">total members</span></span>
            <span><b className="text-[#1e3a8a]">{premiumOnline.length}</b> <span className="text-slate-500 font-medium">premium online</span></span>
            <span><b className="text-[#1e3a8a]">{adminStats?.shoutsToday ?? '—'}</b> <span className="text-slate-500 font-medium">shouts today</span></span>
            <span><b className="text-[#1e3a8a]">{reports.filter(r => (r.status || 'pending') === 'pending').length}</b> <span className="text-slate-500 font-medium">pending reports</span></span>
            <span><b className="text-[#1e3a8a]">{appeals.filter(a => a.status === 'pending').length}</b> <span className="text-slate-500 font-medium">pending appeals</span></span>
          </div>
        </div>

        {/* ── Tab nav (sticky) ── */}
        {/* FIX-24: the 12-tab strip must stay usable at 360px. It scrolls
            horizontally (never clips a tab off-screen): flex-nowrap +
            overflow-x-auto, labels never wrap (whitespace-nowrap), and the
            sticky bar bleeds edge-to-edge on phones so the scroll
            affordance is visible. No layout breakage: the sticky bar is
            NOT given overflow-x-hidden (that would break position:sticky),
            and every tab section below already wraps its own rows. */}
        <div className="sticky top-0 z-40 bg-[#f0f7ff]/95 backdrop-blur py-2 -mx-4 px-4 sm:mx-0 sm:px-0">
          <p className="text-[11px] font-black uppercase tracking-widest text-slate-500 mb-1 sm:hidden">Admin tabs — swipe sideways →</p>
          <div className="flex flex-nowrap gap-2 overflow-x-auto pb-1 [-webkit-overflow-scrolling:touch] [scrollbar-width:thin]">
            {visibleTabs.map(tab => (
              <button key={tab.id} data-admin-tab={tab.id} onClick={() => setActiveTab(tab.id)}
                className={`shrink-0 whitespace-nowrap px-3 py-2.5 min-h-[44px] rounded-xl text-xs font-black uppercase tracking-widest transition-all ${activeTab === tab.id ? 'bg-[#2563eb] text-white shadow' : tab.id === 'district' ? 'bg-amber-100 text-[#1e3a8a] border-2 border-amber-400 hover:bg-amber-200' : 'bg-white text-slate-600 border border-[#cfe0f5] hover:bg-blue-50'}`}>
                {tab.icon} {tab.label}
                {tab.id === 'users' && usersList.length > 0 && <span className="ml-1 text-[10px] bg-white/20 px-1.5 py-0.5 rounded-full">{usersList.length}</span>}
                {tab.id === 'moderation' && reports.filter(r => (r.status || 'pending') === 'pending').length > 0 && <span className="ml-1 text-[10px] bg-rose-500 text-white px-1.5 py-0.5 rounded-full">{reports.filter(r => (r.status || 'pending') === 'pending').length}</span>}
                {tab.id === 'support' && supportUnread > 0 && <span className="ml-1 text-[10px] bg-rose-500 text-white px-1.5 py-0.5 rounded-full">{supportUnread}</span>}
                {tab.id === 'wallet' && (walletOverview?.totals?.pendingCount || 0) > 0 && <span className="ml-1 text-[10px] bg-amber-500 text-white px-1.5 py-0.5 rounded-full">{walletOverview.totals.pendingCount}</span>}
              </button>
            ))}
          </div>
        </div>

        <main>
          <AnimatePresence mode="wait">

            {/* ── DASHBOARD ── */}
            {activeTab === 'dashboard' && (
              <motion.div key="dashboard" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }} className="space-y-4">
                {tabVisibleFor(me, 'district') && (
                  <button onClick={() => setActiveTab('district')} className="w-full text-left rounded-2xl p-4 text-white shadow bg-gradient-to-r from-[#1e3a8a] to-[#2563eb] active:scale-[0.99] transition-all min-h-[64px]">
                    <span className="block text-base font-black">🗺 District Conquest — Admin Control</span>
                    <span className="block text-xs font-medium opacity-90 mt-0.5">Boss District, announcement, events, anti-cheat audit, player freeze — tap to open</span>
                  </button>
                )}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {stats.map(s => <StatCard key={s.label} {...s} />)}
                </div>

                {/* Game Timers — Power Checklist `game.manage` only. */}
                {can('game.manage') && (
                <Card>
                  <SectionTitle>🎮 Game Coin Timers</SectionTitle>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    {[
                      { label: 'Gold Coin', value: goldTimeLeft, color: 'text-amber-600', type: 'gold' as const, inputVal: goldInput, setInputVal: setGoldInput },
                      { label: 'Silver Coin', value: silverTimeLeft, color: 'text-slate-600', type: 'silver' as const, inputVal: silverInput, setInputVal: setSilverInput },
                      { label: 'Color Ball', value: colorTimeLeft, color: 'text-rose-600', type: 'color' as const, inputVal: colorInput, setInputVal: setColorInput },
                    ].map(coin => (
                      <div key={coin.label} className="bg-[#f0f7ff] rounded-2xl p-4 text-center border border-[#cfe0f5] flex flex-col justify-between">
                        <div>
                          <p className="text-xs font-black text-slate-500 uppercase tracking-widest mb-1">{coin.label}</p>
                          <p className={`text-xl sm:text-2xl font-black font-mono ${coin.color} mb-2`}>{coin.value}</p>
                        </div>
                        <div className="space-y-2 mt-3">
                          <button disabled={busy === `drop-${coin.type}`} onClick={() => handleDropCoin(coin.type)} className={btnGhost + ' w-full'}>Force Drop</button>
                          <div className="flex gap-1">
                            <input type="number" step="any" placeholder="Mins" value={coin.inputVal} onChange={e => coin.setInputVal(e.target.value)} className="w-[45%] bg-white border border-[#cfe0f5] rounded-lg text-sm text-center font-bold outline-none text-slate-900 focus:border-[#2563eb]" />
                            <button disabled={busy === `timer-${coin.type}`} onClick={() => handleSetSpawnTimer(coin.type, coin.inputVal)} className={btnPrimary + ' flex-1'}>Set Timer</button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </Card>
                )}

                {/* Real new-users chart (was: fake 12h traffic bars) */}
                <Card>
                  <SectionTitle right={<span className="text-xs text-slate-500 font-bold">Last {adminStats?.seriesDays ?? 30} days · real signups</span>}>📈 New Users Per Day</SectionTitle>
                  {adminStats ? (
                    <>
                      <div className="h-32 flex items-end gap-1 border-b border-[#cfe0f5] px-1 pb-0">
                        {adminStats.newUsersPerDay.map((d) => (
                          <div key={d.date} className="group relative flex-1 h-full flex items-end" title={`${d.date}: ${d.count} new user(s)`}>
                            <div className="w-full bg-gradient-to-t from-[#2563eb] to-blue-400 rounded-t-md hover:from-blue-700 hover:to-blue-500 cursor-pointer" style={{ height: `${Math.max(d.count === 0 ? 2 : 8, (d.count / maxNewUsers) * 100)}%` }} />
                          </div>
                        ))}
                      </div>
                      <div className="flex justify-between pt-2 text-[10px] text-slate-500 font-mono">
                        <span>{adminStats.newUsersPerDay[0]?.date}</span>
                        <span>{adminStats.newUsersPerDay[adminStats.newUsersPerDay.length - 1]?.date}</span>
                      </div>
                    </>
                  ) : adminStatsError ? (
                    <div className="py-3 sm:py-6 text-center">
                      <p className="text-sm text-red-600 font-bold">Could not load analytics ({adminStatsError}).</p>
                      <button onClick={() => { loadAdminStats(); }} className={btnPrimary + ' mt-3'}>Retry</button>
                    </div>
                  ) : (
                    <p className="text-sm text-slate-500 py-3 sm:py-6 text-center">Loading analytics…</p>
                  )}
                </Card>

                {/* Recent Activity (real server activities) */}
                <Card>
                  <SectionTitle>🕒 Recent Activity</SectionTitle>
                  <div className="space-y-2 max-h-48 overflow-y-auto">
                    {activities.slice(0, 8).map((act, i) => (
                      <div key={act.id || i} className="flex flex-wrap items-start gap-3 p-2.5 bg-[#f0f7ff] rounded-xl border border-[#cfe0f5]">
                        <span className="text-xs font-mono text-slate-500 bg-white px-2 py-1 rounded-lg shrink-0 border border-[#cfe0f5]">{act.time || fmtDateTime(act.timestamp)}</span>
                        <p className="text-sm text-slate-600"><span className="font-black text-slate-900">@{act.username}</span> {act.msg}</p>
                      </div>
                    ))}
                    {activities.length === 0 && <p className="text-center text-slate-500 text-sm py-3 sm:py-6">No activity yet</p>}
                  </div>
                </Card>

                {/* Top users (real, from /api/admin/stats) */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <Card>
                    <SectionTitle>🏆 Top Users by AP</SectionTitle>
                    <div className="space-y-2">
                      {(adminStats?.topUsersByAp || []).map((u, i) => (
                        <div key={u.id} className="flex items-center gap-3 p-2 bg-[#f0f7ff] rounded-xl border border-[#cfe0f5]">
                          <span className="text-xs font-black text-slate-500 w-5">#{topRank((adminStats?.topUsersByAp || []).map(x => x.ap ?? 0), i)}</span>
                          <Avatar src={u.avatar} name={u.name} gender={u.gender} className="w-7 h-7 rounded-lg object-cover shrink-0" />
                          <span className="text-sm font-black text-slate-900 flex-1 truncate">{u.name}</span>
                          <span className="text-xs font-black text-[#2563eb]">{formatAp(u.ap)} AP · {xpBadgeName((u as any).points)}</span>
                        </div>
                      ))}
                      {(!adminStats || adminStats.topUsersByAp.length === 0) && <p className="text-center text-slate-500 text-sm py-4">No data</p>}
                    </div>
                  </Card>
                  <Card>
                    <SectionTitle>⭐ Top Users by Points</SectionTitle>
                    <div className="space-y-2">
                      {(adminStats?.topUsersByPoints || []).map((u, i) => (
                        <div key={u.id} className="flex items-center gap-3 p-2 bg-[#f0f7ff] rounded-xl border border-[#cfe0f5]">
                          <span className="text-xs font-black text-slate-500 w-5">#{topRank((adminStats?.topUsersByPoints || []).map(x => x.points ?? 0), i)}</span>
                          <Avatar src={u.avatar} name={u.name} gender={u.gender} className="w-7 h-7 rounded-lg object-cover shrink-0" />
                          <span className="text-sm font-black text-slate-900 flex-1 truncate">{u.name}</span>
                          <span className="text-xs font-black text-[#2563eb]">{formatBalance(u.points)} pts · {xpBadgeName(u.points)}</span>
                        </div>
                      ))}
                      {(!adminStats || adminStats.topUsersByPoints.length === 0) && <p className="text-center text-slate-500 text-sm py-4">No data</p>}
                    </div>
                  </Card>
                </div>
              </motion.div>
            )}

            {/* ── USERS ── */}
            {activeTab === 'users' && (
              <motion.div key="users" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="space-y-4">
                <Card>
                  <div className="flex flex-wrap gap-2">
                    <div className="flex-1 min-w-[220px] flex items-center gap-2 bg-white border border-[#cfe0f5] rounded-xl px-3 focus-within:border-[#2563eb]">
                      <span className="text-slate-500 text-sm">🔍</span>
                      <input placeholder="Search name, username, email, role…" value={searchQuery} onChange={e => setSearchQuery(e.target.value)} className="flex-1 bg-transparent border-none text-sm text-slate-900 placeholder-slate-400 py-2.5 outline-none font-medium" />
                    </div>
                    <div className="flex gap-1.5 flex-wrap">
                      {(['all', 'online', 'premium', 'staff', 'banned'] as const).map(f => (
                        <button key={f} onClick={() => setUserFilter(f)} className={chipCls(userFilter === f)}>
                          {f === 'all' ? `All (${usersList.length})` : f === 'online' ? `Online (${onlineUsers.length})` : f === 'premium' ? `Premium (${premiumCount})` : f === 'staff' ? `Staff (${staffCount})` : `Banned (${bannedCount})`}
                        </button>
                      ))}
                    </div>
                  </div>
                  {selectedUsers.size > 0 && (
                    <div className="flex flex-wrap items-center gap-2 mt-3 p-3 bg-blue-50 border border-blue-200 rounded-xl">
                      <span className="text-sm font-black text-[#1e3a8a]">{selectedUsers.size} selected</span>
                      <button disabled={busy === 'bulk'} onClick={() => handleBulk('ban')} className={btnDanger}>Ban</button>
                      <button disabled={busy === 'bulk'} onClick={() => handleBulk('unban')} className={btnGood}>Unban</button>
                      <button disabled={busy === 'bulk'} onClick={() => handleBulk('premium')} className={btnPrimary}>Grant Premium</button>
                      <button disabled={busy === 'bulk'} onClick={() => handleBulk('unpremium')} className={btnGhost}>Revoke Premium</button>
                      <button onClick={() => setSelectedUsers(new Set())} className="text-xs font-black text-slate-500 underline">Clear selection</button>
                    </div>
                  )}
                </Card>

                <div className="space-y-2">
                  {filteredUsers.map(u => {
                    const online = isUserOnline(u, now); const presence = presenceState(u, now);
                    return (
                      <div key={u.id} className="bg-white border border-[#cfe0f5] rounded-2xl p-3 flex flex-wrap items-center gap-3 hover:border-[#2563eb]/40 transition-colors shadow-sm">
                        <input type="checkbox" checked={selectedUsers.has(u.id)} onChange={e => {
                          const next = new Set(selectedUsers);
                          if (e.target.checked) next.add(u.id); else next.delete(u.id);
                          setSelectedUsers(next);
                        }} className="w-4 h-4 accent-[#2563eb] shrink-0" aria-label={`Select ${u.username}`} />
                        <div className="relative shrink-0">
                          <Avatar src={u.avatar} name={u.name} gender={u.gender} className="w-11 h-11 rounded-xl object-cover border-2 border-[#cfe0f5]" />
                          <div className={`absolute -bottom-1 -right-1 w-3 h-3 border-2 border-white rounded-full ${presence === 'online' ? 'bg-emerald-500' : presence === 'idle' ? 'bg-amber-400' : 'bg-slate-300'}`} title={presenceLabel(u, now)} />
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <button onClick={() => openHistory(u)} className="text-sm font-black text-[#1e3a8a] truncate hover:underline" title="Open full user history">{u.name}</button>
                            {u.isVerified && <span className="text-[10px] bg-blue-100 text-blue-700 px-1.5 py-0.5 rounded-full font-black">✔ Verified</span>}
                            {isPremiumActive(u) && <span className="text-[10px] bg-amber-100 text-amber-700 px-1.5 py-0.5 rounded-full font-black">👑 Premium</span>}
                            {(u as any).isBanned && <span className="text-[10px] bg-rose-100 text-rose-700 px-1.5 py-0.5 rounded-full font-black">🚫 BANNED</span>}
                            {(u as any).isShadowBanned && <span className="text-[10px] bg-blue-100 text-blue-700 px-1.5 py-0.5 rounded-full font-black">👻 Shadow</span>}
                            {(u as any).strikes ? <span className="text-[10px] bg-orange-100 text-orange-700 px-1.5 py-0.5 rounded-full font-black">⚠️ {(u as any).strikes} strike(s)</span> : null}
                            <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-black ${presence === 'online' ? 'bg-emerald-100 text-emerald-700' : presence === 'idle' ? 'bg-amber-100 text-amber-700' : 'bg-slate-100 text-slate-500'}`}>{presence === 'offline' ? (lastSeenLabel(u) || 'Offline') : presenceLabel(u, now)}</span>
                          </div>
                          <p className="text-xs text-slate-500 font-bold mt-0.5">Rank #{leaderboardRanks[u.id] ?? '—'} · @{u.username} · {formatBalance(u.points || 0)} pts · {xpBadgeName(u.points)} · RP: {((u as any).reputation_points || 0) > 0 ? formatBalance((u as any).reputation_points) : '—'} · 🥇: {formatBalance((u as any).goldenCoins || 0)} · ৳{formatBalance((u as any).balance_taka || 0)}</p>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0 flex-wrap justify-end">
                          <select value={u.user_role || u.role || 'user'} disabled={busy === `role-${u.id}`} onChange={e => handleUpdateRole(u.id, e.target.value)}
                            className="bg-white border border-[#cfe0f5] rounded-lg text-xs font-black text-slate-600 py-1.5 px-2 outline-none cursor-pointer">
                            {ROLES.map(r => <option key={r} value={r}>{r.replace('_', ' ')}</option>)}
                          </select>
                          {[
                            { title: 'Full history', icon: '📜', action: () => openHistory(u), active: false, activeColor: '' },
                            { title: 'Advanced Config', icon: '⚙️', action: () => navigate(`/manage-user/${u.id}`), active: false, activeColor: '' },
                            { title: 'Edit Stats', icon: '✏️', action: () => setEditingUser(u), active: false, activeColor: '' },
                            { title: 'Strike (auto-ban at 3)', icon: '⚠️', action: () => handleStrikeUser(u.id, u.username), active: false, activeColor: '' },
                            { title: 'Force logout', icon: '🔒', action: () => handleForceLogout(u.id, u.username), active: false, activeColor: '' },
                            { title: 'Verify', icon: '✔️', action: () => handleToggleVerified(u.id), active: !!u.isVerified, activeColor: 'bg-blue-100 border-blue-300' },
                            { title: 'Premium', icon: '👑', action: () => handleTogglePremium(u.id), active: !!u.isPremium, activeColor: 'bg-amber-100 border-amber-300' },
                            { title: 'Shadow Ban', icon: '👻', action: () => handleShadowBan(u.id), active: !!(u as any).isShadowBanned, activeColor: 'bg-blue-100 border-blue-300' },
                            { title: (u as any).isBanned ? 'Unban' : 'Ban', icon: '🚫', action: () => handleBanUser(u.id), active: !!(u as any).isBanned, activeColor: 'bg-rose-100 border-rose-300' },
                            { title: 'Delete', icon: '🗑️', action: () => handleDeleteUser(u.id), active: false, activeColor: '' },
                          ].map(btn => (
                            <button key={btn.title} title={btn.title} onClick={btn.action}
                              disabled={btn.icon === '🗑️' && u.id === sessionUserId}
                              className={`w-10 h-10 rounded-xl flex items-center justify-center text-sm border transition-all active:scale-90 ${btn.active ? btn.activeColor : 'bg-slate-50 border-[#cfe0f5]'} hover:bg-blue-50 disabled:opacity-20`}>
                              {btn.icon}
                            </button>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                  {filteredUsers.length === 0 && (
                    <div className="py-16 text-center text-slate-500 text-sm font-bold bg-white border border-[#cfe0f5] rounded-2xl">No users found.</div>
                  )}
                </div>
                <p className="text-xs text-slate-500 font-medium text-center">Showing {filteredUsers.length} of {usersList.length} users · Ranks match the public Leaderboard (same points source, ties share a rank) · Online = interaction within 5 minutes · Idle 5–30 minutes · Offline after 30 minutes · Click a name for full history</p>
              </motion.div>
            )}

            {activeTab === 'deleterequests' && isAdmin && (
              <motion.div key="deleterequests" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="space-y-4">
                <Card>
                  <SectionTitle right={<button onClick={loadDeleteRequests} className={btnGhost}>Refresh</button>}>🗑️ Account Delete Requests ({deleteRequests.length})</SectionTitle>
                  <p className="text-xs text-slate-500 mb-3">Users cannot delete their own account directly. Accept deletes the account permanently; reject keeps it active and notifies the user.</p>
                  {deleteRequestsError && <p className="text-sm font-bold text-red-600 mb-3">{deleteRequestsError}</p>}
                  <div className="space-y-2">
                    {deleteRequests.map((r: any) => (
                      <div key={r.userId} className="flex flex-wrap items-center gap-3 p-3 bg-red-50/60 border border-red-200 rounded-xl">
                        <div className="flex-1 min-w-[200px]">
                          <p className="text-sm font-black text-[#1e3a8a]">{r.name || r.username} <span className="text-slate-500">@{r.username}</span></p>
                          <p className="text-xs text-slate-500">{r.email || ''} · Requested {r.requestedAt ? new Date(r.requestedAt).toLocaleString('en-GB', { timeZone: 'Asia/Dhaka' }) : ''}</p>
                          {r.reason && <p className="text-xs text-slate-600 mt-1">{r.reason}</p>}
                        </div>
                        <button disabled={busy === `delreq-${r.userId}`} onClick={() => reviewDeleteRequest(r, 'reject')} className={btnGhost}>Reject</button>
                        <button disabled={busy === `delreq-${r.userId}`} onClick={() => reviewDeleteRequest(r, 'accept')} className={btnDanger}>Accept & Delete</button>
                      </div>
                    ))}
                    {deleteRequests.length === 0 && !deleteRequestsError && <p className="py-10 text-center text-sm font-bold text-slate-500">No pending delete requests.</p>}
                  </div>
                </Card>
              </motion.div>
            )}

            {activeTab === 'support' && can('support.review') && (
              <motion.div key="support" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="space-y-4">
                <Card>
                  <SectionTitle right={<button onClick={() => loadSupportTickets()} className={btnGhost}>Refresh</button>}>💬 Support Tickets ({supportTickets.length}){supportUnread > 0 ? ` · ${supportUnread} unread` : ''}</SectionTitle>
                  <div className="flex flex-wrap gap-2 mb-3">
                    <select value={supportCat} onChange={e => { setSupportCat(e.target.value); loadSupportTickets(e.target.value, supportStatus); }} className="bg-white border border-[#cfe0f5] rounded-xl px-3 py-2.5 text-sm font-bold min-h-[44px]">
                      <option value="all">All categories</option>
                      {['Account','Reward','Payment','Game','Report','Other'].map(c => <option key={c} value={c}>{c}</option>)}
                    </select>
                    <select value={supportStatus} onChange={e => { setSupportStatus(e.target.value); loadSupportTickets(supportCat, e.target.value); }} className="bg-white border border-[#cfe0f5] rounded-xl px-3 py-2.5 text-sm font-bold min-h-[44px]">
                      <option value="all">All statuses</option>
                      <option value="open">Open</option>
                      <option value="answered">Answered</option>
                      <option value="closed">Closed</option>
                    </select>
                  </div>
                  {supportError && <p className="text-sm font-bold text-red-600 mb-3">{supportError}</p>}
                  <div className="space-y-2">
                    {supportTickets.map((t: any) => (
                      <button key={t.id} onClick={() => openSupportTicket(t)} className={`w-full text-left p-3 rounded-xl border ${supportActive?.id === t.id ? 'bg-blue-50 border-blue-300' : 'bg-white border-[#cfe0f5]'}`}>
                        <span className="flex flex-wrap items-center gap-2">
                          <span className="text-[11px] font-black uppercase bg-[#f0f7ff] text-[#2563eb] px-2 py-0.5 rounded-full">{t.category}</span>
                          <span className={`text-[11px] font-black uppercase px-2 py-0.5 rounded-full ${t.status === 'open' ? 'bg-amber-100 text-amber-700' : t.status === 'answered' ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-200 text-slate-600'}`}>{t.status}</span>
                          {t.unreadForStaff && <span className="text-[11px] font-black text-rose-600">● Unread</span>}
                          <span className="ml-auto text-xs text-slate-400">{fmtDateTime(t.updatedAt)}</span>
                        </span>
                        <span className="block mt-1 text-sm font-black text-[#1e3a8a] truncate">{t.subject}</span>
                        <span className="block text-xs text-slate-500 truncate">@{t.username || t.userId}{t.assignedName ? ` · Assigned: ${t.assignedName}` : ''} · {t.messages?.[t.messages.length - 1]?.text || ''}</span>
                      </button>
                    ))}
                    {supportTickets.length === 0 && !supportError && <p className="py-10 text-center text-sm font-bold text-slate-500">No support tickets.</p>}
                  </div>
                </Card>
                {supportActive && (
                  <Card>
                    <SectionTitle>🎫 {supportActive.subject}</SectionTitle>
                    <p className="text-xs text-slate-500 mb-3">@{supportActive.username || supportActive.userId} · {supportActive.category} · {supportActive.status}{supportActive.assignedName ? ` · Assigned: ${supportActive.assignedName}` : ''}</p>
                    <div className="space-y-3 mb-4">
                      {(supportActive.messages || []).map((m: any) => (
                        <div key={m.id} className={`flex ${m.senderRole === 'staff' ? 'justify-end' : 'justify-start'}`}>
                          <div className={`max-w-[85%] p-3 rounded-2xl text-sm ${m.senderRole === 'staff' ? 'bg-[#2563eb] text-white rounded-br-none' : 'bg-[#f0f7ff] text-slate-700 border border-[#cfe0f5] rounded-bl-none'}`}>
                            <p className="text-[11px] font-black opacity-70">{m.senderRole === 'staff' ? `🛡️ ${m.senderName || 'Support'}` : `@${supportActive.username || 'member'}`} · {fmtDateTime(m.timestamp)}</p>
                            <div className="break-words bbcode-render"><BBCodeParser rawText={m.text} inverse={m.senderRole === 'staff'} /></div>
                            {m.attachmentUrl && <img src={m.attachmentUrl} alt="Attachment" className="mt-2 max-h-48 rounded-xl" />}
                          </div>
                        </div>
                      ))}
                    </div>
                    <textarea value={supportReply} onChange={e => setSupportReply(e.target.value)} rows={3} maxLength={2000} placeholder="Write a reply to the member..."
                      className="w-full bg-[#f0f7ff] border border-[#cfe0f5] rounded-2xl px-4 py-3 text-sm outline-none focus:border-blue-500" />
                    <div className="flex flex-wrap items-center gap-3 mt-2">
                      <label className="px-4 py-2.5 rounded-xl bg-white border border-[#cfe0f5] text-xs font-black text-[#2563eb] cursor-pointer min-h-[44px] flex items-center">
                        {supportShotBusy ? 'Uploading…' : supportShotUrl ? '✅ Screenshot added' : '📷 Add screenshot (optional)'}
                        <input type="file" accept="image/*" className="hidden" disabled={supportShotBusy}
                          onChange={(e) => { const f = e.target.files?.[0]; if (f) uploadSupportShot(f); }} />
                      </label>
                      {supportShotUrl && <img src={supportShotUrl} alt="Screenshot" className="h-14 rounded-xl border border-[#cfe0f5]" />}
                      {supportShotUrl && (
                        <button type="button" onClick={() => setSupportShotUrl('')}
                          className="px-3 py-2 rounded-xl bg-white border border-rose-200 text-rose-600 text-xs font-black min-h-[44px]">Remove</button>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-2 mt-3">
                      <button disabled={busy === `sup-${supportActive.id}` || !supportReply.trim()} onClick={replySupportTicket} className="flex-1 min-w-[140px] py-3 rounded-xl bg-[#2563eb] text-white font-black text-sm disabled:opacity-50">Send Reply</button>
                      <select value={supportActive.status} onChange={e => updateSupportTicket({ status: e.target.value })} className="bg-white border border-[#cfe0f5] rounded-xl px-3 py-3 text-sm font-bold min-h-[44px]" aria-label="Ticket status">
                        <option value="open">Open</option>
                        <option value="answered">Answered</option>
                        <option value="closed">Closed</option>
                      </select>
                      <select value={supportActive.assignedTo || ''} onChange={e => updateSupportTicket({ assignedTo: e.target.value })} className="bg-white border border-[#cfe0f5] rounded-xl px-3 py-3 text-sm font-bold min-h-[44px]" aria-label="Assign moderator">
                        <option value="">Unassigned</option>
                        {usersList.filter((u: any) => u.role === 'admin' || u.role === 'moderator').map((u: any) => (
                          <option key={u.id} value={u.id}>{u.name || u.username} (@{u.username})</option>
                        ))}
                      </select>
                    </div>
                  </Card>
                )}
              </motion.div>
            )}

            {/* ── MODERATION ── */}
            {activeTab === 'moderation' && (
              <motion.div key="moderation" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="space-y-4">
                {/* Reports — Power Checklist `report.review` only. */}
                {can('report.review') && (
                <Card>
                  <SectionTitle right={<button onClick={() => { loadReports().then(() => toast('Reports refreshed.')).catch(e => fail('Could not load reports', e)); }} className={btnGhost}>Refresh</button>}>
                    🚨 Report Queue ({filteredReports.length})
                  </SectionTitle>
                  <div className="flex gap-1.5 flex-wrap mb-3">
                    {(['pending', 'resolved', 'dismissed', 'all'] as const).map(f => (
                      <button key={f} onClick={() => setReportFilter(f)} className={chipCls(reportFilter === f)}>{f}</button>
                    ))}
                  </div>
                  <div className="space-y-2 max-h-96 overflow-y-auto">
                    {filteredReports.map((r: any) => (
                      <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 p-3 bg-amber-50/60 rounded-xl border border-amber-200">
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-bold text-slate-900 truncate">Report: {r.reason || r.details || 'No reason given'} {r.priority ? <span className="text-xs font-black px-2 py-0.5 rounded-full bg-amber-100 border border-amber-300 text-amber-800 align-middle">👑 Elite priority</span> : null}</p>
                          <p className="text-xs text-slate-500 font-medium">Target: {r.targetName || r.targetId} ({r.targetType || 'user'}) · by {r.reporterName || r.reporterId || 'unknown'} · {fmtDateTime(r.createdAt || r.timestamp)} · <b>{r.status || 'pending'}</b></p>
                        </div>
                        {(r.status || 'pending') === 'pending' && (
                          <div className="flex gap-1.5 shrink-0">
                            <button disabled={busy === `report-${r.id}`} onClick={() => handleDecideReport(r, 'resolved')} className={btnGood}>✅ Resolve</button>
                            <button disabled={busy === `report-${r.id}`} onClick={() => handleDecideReport(r, 'dismissed')} className={btnDanger}>⛔ Dismiss</button>
                          </div>
                        )}
                      </div>
                    ))}
                    {filteredReports.length === 0 && <p className="text-sm text-slate-500 text-center py-3 sm:py-6">No {reportFilter === 'all' ? '' : reportFilter + ' '}reports.</p>}
                  </div>
                </Card>
                )}

                {/* Word Filters — Power Checklist `wordfilter.manage` only. */}
                {can('wordfilter.manage') && (
                <Card>
                  <SectionTitle right={<span className="text-xs text-slate-500 font-bold">block = rejected + strike · flag = allowed, strike logged</span>}>🔤 Word Filters ({wordFilters.length})</SectionTitle>
                  <div className="flex flex-wrap gap-2 mb-3">
                    <input value={newWord} onChange={e => setNewWord(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') handleAddWordFilter(); }} className={inputCls + ' flex-1 min-w-[160px]'} placeholder="Word or phrase to filter…" />
                    <select value={newWordAction} onChange={e => setNewWordAction(e.target.value as 'block' | 'flag')} className="bg-white border border-[#cfe0f5] rounded-xl px-3 py-2.5 text-sm font-bold text-slate-700 outline-none">
                      <option value="block">Block</option>
                      <option value="flag">Flag</option>
                    </select>
                    <button disabled={busy === 'add-filter'} onClick={handleAddWordFilter} className={btnPrimary}>+ Add Filter</button>
                  </div>
                  <div className="space-y-2 max-h-64 overflow-y-auto">
                    {wordFilters.map((f: any) => (
                      <div key={f.id} className="flex flex-wrap items-center gap-2 p-2.5 bg-[#f0f7ff] rounded-xl border border-[#cfe0f5]">
                        <span className="text-sm font-black text-slate-900 flex-1">“{f.word}”</span>
                        <span className={`text-[10px] font-black uppercase px-2 py-0.5 rounded-full ${f.action === 'block' ? 'bg-rose-100 text-rose-700' : 'bg-amber-100 text-amber-700'}`}>{f.action}</span>
                        <span className="text-xs text-slate-500 font-medium">by {f.createdBy || 'admin'} · {fmtDate(f.createdAt)}</span>
                        <button disabled={busy === `filter-${f.id}`} onClick={() => handleUpdateWordFilter(f, f.action === 'block' ? 'flag' : 'block')} className={btnGhost}>Switch to {f.action === 'block' ? 'flag' : 'block'}</button>
                        <button disabled={busy === `del-filter-${f.id}`} onClick={() => handleDeleteWordFilter(f)} className={btnDanger}>Delete</button>
                      </div>
                    ))}
                    {wordFilters.length === 0 && <p className="text-sm text-slate-500 text-center py-3 sm:py-6">No word filters yet.</p>}
                  </div>
                </Card>
                )}

                {/* Ban Appeals — Power Checklist `appeal.review` only. */}
                {can('appeal.review') && (
                <Card>
                  <SectionTitle right={<button onClick={() => { loadAppeals(appealFilter).then(() => toast('Appeals refreshed.')).catch(e => fail('Could not load appeals', e)); }} className={btnGhost}>Refresh</button>}>
                    📝 Ban Appeals ({appeals.length})
                  </SectionTitle>
                  <div className="flex gap-1.5 flex-wrap mb-3">
                    {(['pending', 'approved', 'rejected'] as const).map(f => (
                      <button key={f} onClick={() => { setAppealFilter(f); loadAppeals(f).catch(e => fail('Could not load appeals', e)); }} className={chipCls(appealFilter === f)}>{f}</button>
                    ))}
                  </div>
                  <div className="space-y-2 max-h-80 overflow-y-auto">
                    {appeals.map((a: any) => (
                      <div key={a.id} className="flex flex-wrap items-center justify-between gap-2 p-3 bg-[#f0f7ff] rounded-xl border border-[#cfe0f5]">
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-bold text-slate-900">Appeal from {a.userName || (a.username ? `@${a.username}` : 'Unknown user')}</p>
                          <p className="text-xs text-slate-500 font-medium truncate">“{a.reason}” · {fmtDateTime(a.createdAt || a.timestamp)} · <b>{a.status}</b>{a.note ? ` · Note: ${a.note}` : ''}</p>
                        </div>
                        {a.status === 'pending' && (
                          <div className="flex gap-1.5 shrink-0">
                            <button disabled={busy === `appeal-${a.id}`} onClick={() => handleDecideAppeal(a, 'approved')} className={btnGood}>✅ Approve (unban)</button>
                            <button disabled={busy === `appeal-${a.id}`} onClick={() => handleDecideAppeal(a, 'rejected')} className={btnDanger}>Reject</button>
                          </div>
                        )}
                      </div>
                    ))}
                    {appeals.length === 0 && <p className="text-sm text-slate-500 text-center py-3 sm:py-6">No {appealFilter} appeals.</p>}
                  </div>
                </Card>
                )}

                {/* Content Moderation — Shouts: `shout.delete` (Delete + Strike
                    also needs `user.strike`). */}
                {can('shout.delete') && (
                <Card>
                  <SectionTitle>🗑️ Content Moderation — Shouts</SectionTitle>
                  <p className="text-xs text-slate-500 font-medium mb-3">Delete a bad shout and warn its author with one click (delete + strike). Full shout list lives on the Shouts tab.</p>
                  <div className="space-y-2 max-h-80 overflow-y-auto">
                    {shouts.slice(0, 10).map(s => (
                      <div key={s.id} className="flex flex-wrap items-center gap-2 p-2.5 bg-[#f0f7ff] rounded-xl border border-[#cfe0f5]">
                        <Avatar src={s.avatar} name={s.user} className="w-7 h-7 rounded-lg object-cover shrink-0" />
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-bold text-slate-900 truncate">{s.user} <span className="text-slate-500 font-medium">· {formatShoutTime(s.timestamp)}</span></p>
                          <p className="text-xs text-slate-500 truncate">{s.content}</p>
                        </div>
                        {can('user.strike') && <button disabled={busy === `mod-shout-${s.id}`} onClick={() => handleModerateShout(s)} className={btnDanger}>Delete + Strike</button>}
                        <button disabled={busy === `del-shout-${s.id}`} onClick={() => handleDeleteShout(s.id)} className={btnGhost}>Delete only</button>
                      </div>
                    ))}
                    {shouts.length === 0 && <p className="text-sm text-slate-500 text-center py-3 sm:py-6">No shouts.</p>}
                  </div>
                </Card>
                )}
              </motion.div>
            )}

            {/* ── WALLET & ECONOMY ── */}
            {activeTab === 'wallet' && (
              <motion.div key="wallet" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="space-y-4">
                {/* Wallet Overview — Power Checklist `deposit.approve` only. */}
                {can('deposit.approve') && (
                <Card>
                  <SectionTitle right={<button onClick={() => { loadWalletOverview().catch(e => fail('Could not load wallet overview', e)); }} className={btnGhost}>Refresh</button>}>
                    💰 Wallet Overview — Pending Deposits
                  </SectionTitle>
                  {walletOverview ? (
                    <>
                      <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 mb-4">
                        <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 text-center"><p className="text-lg font-black text-amber-700">{walletOverview.totals?.pendingCount ?? 0}</p><p className="text-[11px] font-black text-slate-500 uppercase">Pending</p></div>
                        <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 text-center"><p className="text-lg font-black text-amber-700">৳{walletOverview.totals?.pendingAmount ?? 0}</p><p className="text-[11px] font-black text-slate-500 uppercase">Pending amount</p></div>
                        <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3 text-center"><p className="text-lg font-black text-emerald-700">{walletOverview.totals?.completedCount ?? 0}</p><p className="text-[11px] font-black text-slate-500 uppercase">Completed</p></div>
                        <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3 text-center"><p className="text-lg font-black text-emerald-700">৳{walletOverview.totals?.completedAmount ?? 0}</p><p className="text-[11px] font-black text-slate-500 uppercase">Completed amount</p></div>
                      </div>
                      <p className="text-xs text-slate-500 font-medium mb-3">Manual decisions only — verify the bkash / nagad / rocket payment out of band first, then approve. Approving credits the balance exactly once; rejecting gives no credit. There is no payment-gateway webhook.</p>
                      <input value={depositNote} onChange={e => setDepositNote(e.target.value)} className={inputCls + ' mb-3'} placeholder="Decision note (optional, saved with the decision)…" />
                      <div className="space-y-2 max-h-96 overflow-y-auto">
                        {(walletOverview.pending || []).map((d: any) => (
                          <div key={d.id} className="flex flex-wrap items-center gap-2 p-3 bg-[#f0f7ff] rounded-xl border border-[#cfe0f5]">
                            <div className="flex-1 min-w-0">
                              <p className="text-sm font-black text-slate-900">৳{d.amount} · {d.method} <span className="text-slate-500 font-bold">· {d.userName || (d.username ? `@${d.username}` : 'Unknown user')}</span></p>
                              <p className="text-xs text-slate-500 font-medium">Ref: {d.reference || d.id} · balance now ৳{d.currentBalanceTaka ?? '—'} · {fmtDateTime(d.createdAt)}</p>
                            </div>
                            <div className="flex gap-1.5 shrink-0">
                              <button disabled={busy === `deposit-${d.id}`} onClick={() => handleDecideDeposit(d, 'approved')} className={btnGood}>✅ Approve</button>
                              <button disabled={busy === `deposit-${d.id}`} onClick={() => handleDecideDeposit(d, 'rejected')} className={btnDanger}>Reject</button>
                            </div>
                          </div>
                        ))}
                        {(walletOverview.pending || []).length === 0 && <p className="text-sm text-slate-500 text-center py-3 sm:py-6">No pending deposits.</p>}
                      </div>
                    </>
                  ) : (
                    <p className="text-sm text-slate-500 py-3 sm:py-6 text-center">Loading wallet overview…</p>
                  )}
                </Card>
                )}

                {/* Coin / AP Control — Power Checklist `balance.adjust` only. */}
                {can('balance.adjust') && (
                <Card>
                  <SectionTitle>⚖️ Coin / AP Control</SectionTitle>
                  <p className="text-xs text-slate-500 font-medium mb-3">Adjust one balance with a reason (written to the audit log). Negative deltas are rejected if the balance would go below 0. AP also mirrors to balance_ap.</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <select value={adjustUserId} onChange={e => setAdjustUserId(e.target.value)} className={inputCls + ' appearance-none cursor-pointer'}>
                      <option value="">Select user…</option>
                      {usersList.map(u => <option key={u.id} value={u.id}>@{u.username} — {u.name}</option>)}
                    </select>
                    <select value={adjustField} onChange={e => setAdjustField(e.target.value)} className={inputCls + ' appearance-none cursor-pointer'}>
                      {ADJUST_FIELDS.map(f => <option key={f.value} value={f.value}>{f.label}</option>)}
                    </select>
                    <input type="number" step="1" value={adjustDelta} onChange={e => setAdjustDelta(e.target.value)} className={inputCls} placeholder="Delta, e.g. 100 or -50" />
                    <input value={adjustReason} onChange={e => setAdjustReason(e.target.value)} className={inputCls} placeholder="Reason (required)…" />
                  </div>
                  <button disabled={busy === 'adjust-balance'} onClick={handleAdjustBalance} className={btnPrimary + ' w-full mt-3'}>Apply Adjustment</button>
                </Card>
                )}

                {/* Elite / Premium Manage — admin only (premium list endpoint is admin-only). */}
                {isAdmin && (
                <Card>
                  <SectionTitle right={<button onClick={() => navigate('/admin/approvals')} className={btnGhost}>Open full approvals page →</button>}>
                    👑 Elite / Premium Manage
                  </SectionTitle>
                  <div className="flex flex-wrap items-center gap-2 mb-3">
                    <label className="text-xs font-black text-slate-500 uppercase">Extend by</label>
                    <input type="number" min={1} value={premiumDays} onChange={e => setPremiumDays(e.target.value)} className="w-20 bg-white border border-[#cfe0f5] rounded-xl px-3 py-2 text-sm font-bold outline-none" />
                    <span className="text-xs font-bold text-slate-500">day(s) from the current expiry (or from today)</span>
                    <button onClick={() => { loadPremiumUsers().catch(e => fail('Could not load premium users', e)); }} className={btnGhost}>Refresh</button>
                  </div>
                  <div className="space-y-2 max-h-80 overflow-y-auto">
                    {premiumUsers.map((p: any) => (
                      <div key={p.id} className="flex flex-wrap items-center gap-2 p-2.5 bg-[#f0f7ff] rounded-xl border border-[#cfe0f5]">
                        <Avatar src={p.avatar} name={p.name} className="w-8 h-8 rounded-lg object-cover shrink-0" />
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-black text-slate-900 truncate">{p.name} <span className="text-slate-500 font-bold">@{p.username}</span></p>
                          <p className="text-xs text-slate-500 font-medium">{p.premiumPlan || 'Premium'} · expires {p.premiumExpiry ? fmtDate(p.premiumExpiry) : 'No expiry'} {p.premiumExpiry && p.premiumExpiry < Date.now() ? '· ⚠️ EXPIRED' : ''}</p>
                        </div>
                        <button disabled={busy === `extend-${p.id}`} onClick={() => handleExtendPremium(p)} className={btnPrimary}>Extend +{premiumDays}d</button>
                        <button onClick={() => navigate(`/manage-user/${p.id}`)} className={btnGhost}>Manage</button>
                      </div>
                    ))}
                    {premiumError && <p className="text-sm text-red-600 font-bold text-center py-3 sm:py-6">Could not load premium users ({premiumError}). Try Refresh — the Dashboard premium count comes from the same server list.</p>}
                    {!premiumError && !premiumLoaded && <p className="text-sm text-slate-500 text-center py-3 sm:py-6">Loading premium users…</p>}
                    {!premiumError && premiumLoaded && premiumUsers.length === 0 && <p className="text-sm text-slate-500 text-center py-3 sm:py-6">No premium users.</p>}
                  </div>
                </Card>
                )}

                {/* Reward Approvals — Power Checklist `reward.approve` only. */}
                {can('reward.approve') && (
                <Card>
                  <SectionTitle right={<button onClick={() => navigate('/admin/approvals')} className={btnGhost}>Open full page →</button>}>
                    🎁 Reward Approvals (inline)
                  </SectionTitle>
                  <div className="flex gap-1.5 flex-wrap mb-3">
                    {(['Pending', 'Approved', 'Rejected', 'Revoked'] as const).map(f => (
                      <button key={f} onClick={() => { setRewardFilter(f); loadRewardApprovals(f).catch(e => fail('Could not load reward approvals', e)); }} className={chipCls(rewardFilter === f)}>{f}</button>
                    ))}
                  </div>
                  <div className="space-y-3 max-h-96 overflow-y-auto">
                    {rewardApprovals.map((a: any) => (
                      <RpApprovalCard
                        key={a.id}
                        approval={a}
                        busy={busy === `reward-${a.id}`}
                        onDecide={handleDecideReward}
                        onRevoke={isAdmin && a.status === 'Approved' ? handleRevokeReward : undefined}
                      />
                    ))}
                    {rewardApprovals.length === 0 && <p className="text-sm text-slate-500 text-center py-3 sm:py-6">No {rewardFilter.toLowerCase()} reward approvals.</p>}
                  </div>
                </Card>
                )}
              </motion.div>
            )}

            {/* ── BROADCAST & NOTICE ── */}
            {activeTab === 'broadcast' && (
              <motion.div key="broadcast" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="space-y-4">
                <Card>
                  <SectionTitle>📡 Global Broadcast</SectionTitle>
                  <p className="text-xs text-slate-500 font-medium mb-3">Sends a real system notification to every user in the chosen audience and reports how many were reached.</p>
                  <div className="space-y-3">
                    <input value={broadcastTitle} onChange={e => setBroadcastTitle(e.target.value)} className={inputCls} placeholder="Broadcast title..." />
                    <textarea value={broadcastMsg} onChange={e => setBroadcastMsg(e.target.value)} className={inputCls + ' resize-none h-28'} placeholder="Message body..." />
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <p className="text-xs font-black text-slate-500 uppercase tracking-widest mb-2">Target Audience</p>
                        <select value={broadcastTarget} onChange={e => setBroadcastTarget(e.target.value as any)} className={inputCls + ' appearance-none cursor-pointer'}>
                          <option value="all">All Users ({usersList.length})</option>
                          <option value="premium">Premium Only ({premiumCount})</option>
                          <option value="staff">Staff Only ({staffCount})</option>
                          <option value="online">Online Users ({onlineUsers.length})</option>
                        </select>
                      </div>
                      <div className="flex items-end">
                        <button onClick={handleSendBroadcast} disabled={(!broadcastTitle.trim() || !broadcastMsg.trim()) || busy === 'broadcast'} className={btnPrimary + ' w-full py-3'}>
                          📡 Send Broadcast
                        </button>
                      </div>
                    </div>
                    {broadcastResult && <p className="text-xs font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2">{broadcastResult}</p>}
                  </div>
                </Card>

                <Card>
                  <SectionTitle right={siteConfig.announcementActive ? <span className="text-xs font-black uppercase bg-emerald-100 text-emerald-700 px-2 py-1 rounded-full">Live now</span> : <span className="text-xs font-black uppercase bg-slate-100 text-slate-500 px-2 py-1 rounded-full">Not live</span>}>
                    📢 Site Announcement Banner
                  </SectionTitle>
                  <p className="text-xs text-slate-500 font-medium mb-3">Saved to the server. The banner shows only between the start and end times, when both are set.</p>
                  <div className="space-y-3">
                    <textarea value={cfgAnnouncement} onChange={e => setCfgAnnouncement(e.target.value)} className={inputCls + ' resize-none h-20'} placeholder="Announcement text for marquee ticker..." />
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="text-xs font-black text-slate-500 uppercase block mb-1">Start time (optional)</label>
                        <input type="datetime-local" value={cfgAnnStart} onChange={e => setCfgAnnStart(e.target.value)} className={inputCls} />
                      </div>
                      <div>
                        <label className="text-xs font-black text-slate-500 uppercase block mb-1">End time (optional)</label>
                        <input type="datetime-local" value={cfgAnnEnd} onChange={e => setCfgAnnEnd(e.target.value)} className={inputCls} />
                      </div>
                    </div>
                    <button disabled={busy === 'save-config'} onClick={handleSaveSiteConfig} className={btnPrimary + ' w-full py-3'}>Save Announcement</button>
                  </div>
                </Card>
              </motion.div>
            )}

            {/* ── SHOUTS ── */}
            {activeTab === 'shouts' && (
              <motion.div key="shouts" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="space-y-4">
                <Card>
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="flex-1 min-w-[200px] flex items-center gap-2 bg-white border border-[#cfe0f5] rounded-xl px-3 focus-within:border-[#2563eb]">
                      <span className="text-slate-500 text-sm">🔍</span>
                      <input placeholder="Search shouts…" value={shoutQuery} onChange={e => setShoutQuery(e.target.value)} className="flex-1 bg-transparent border-none text-sm text-slate-900 placeholder-slate-400 py-2.5 outline-none font-medium" />
                    </div>
                    <p className="text-xs text-slate-500 font-bold uppercase tracking-widest">{filteredShouts.length} of {shouts.length} shouts</p>
                    {isAdmin && <button onClick={handleClearAllShouts} disabled={busy === 'clear-shouts' || shouts.length === 0} className={btnDanger}>🗑️ Clear All (server)</button>}
                  </div>
                </Card>
                <div className="space-y-2">
                  {filteredShouts.map(shout => (
                    <div key={shout.id} className={`bg-white border rounded-2xl p-4 shadow-sm ${shout.isPinned ? 'border-amber-300' : 'border-[#cfe0f5]'}`}>
                      <div className="flex flex-wrap items-center gap-3 mb-2">
                        <Avatar src={shout.avatar} name={shout.user} className="w-8 h-8 rounded-xl object-cover shrink-0" />
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-black text-slate-900">{shout.user}</p>
                          <p className="text-xs text-slate-500 font-bold">{formatShoutTime(shout.timestamp)}</p>
                        </div>
                        {shout.isPinned && <span className="text-[10px] font-black text-amber-700 bg-amber-100 px-2 py-0.5 rounded-full border border-amber-200">📌 Pinned</span>}
                        <div className="flex flex-wrap gap-1.5 shrink-0">
                          {can('user.strike') && <button onClick={() => handleModerateShout(shout)} className={btnDanger}>Delete + Strike</button>}
                          <button disabled={busy === `del-shout-${shout.id}`} onClick={() => handleDeleteShout(shout.id)} className={btnGhost}>Delete</button>
                        </div>
                      </div>
                      <div className="text-sm text-slate-600 font-medium leading-relaxed bbcode-render"><BBCodeParser rawText={shout.content} /></div>
                      <p className="text-xs text-slate-500 font-bold mt-2">{Object.keys(shout.userReactions || {}).length} reactions · {(shout.replies || []).length} replies</p>
                    </div>
                  ))}
                  {filteredShouts.length === 0 && <div className="py-16 text-center text-slate-500 text-sm font-bold bg-white border border-[#cfe0f5] rounded-2xl">No shouts.</div>}
                </div>
              </motion.div>
            )}

            {/* ── FORUM ── */}
            {activeTab === 'forum' && (
              <motion.div key="forum" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="space-y-4">
                {/* Forum Categories — admin only (category CRUD is admin-only server-side). */}
                {isAdmin && (
                <Card>
                  <SectionTitle right={<button onClick={() => { setShowCatForm(true); setEditingCategory(null); setCatFormData({ name: '', slug: '', description: '', icon: '💬', color: 'bg-blue-600', isHidden: false, allowedRoles: ROLES }); }} className={btnPrimary}>+ New Category</button>}>
                    🗂️ Forum Categories ({categories.length})
                  </SectionTitle>
                  <AnimatePresence>
                    {showCatForm && (
                      <motion.div initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }} className="bg-[#f0f7ff] border border-[#2563eb]/30 rounded-2xl p-5 space-y-4 mb-4">
                        <h4 className="text-sm font-black text-[#1e3a8a]">{editingCategory ? 'Edit Category' : 'New Category'}</h4>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <input value={catFormData.name} onChange={e => setCatFormData({ ...catFormData, name: e.target.value })} className={inputCls} placeholder="Category Name" />
                          <input value={catFormData.slug} onChange={e => setCatFormData({ ...catFormData, slug: e.target.value })} className={inputCls} placeholder="slug-name" />
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <input value={catFormData.icon} onChange={e => setCatFormData({ ...catFormData, icon: e.target.value })} className={inputCls} placeholder="Icon emoji" />
                          <input value={catFormData.color} onChange={e => setCatFormData({ ...catFormData, color: e.target.value })} className={inputCls} placeholder="bg-blue-600" />
                        </div>
                        <textarea value={catFormData.description} onChange={e => setCatFormData({ ...catFormData, description: e.target.value })} className={inputCls + ' resize-none h-20'} placeholder="Description" />
                        <div className="flex items-center justify-between p-3 bg-white rounded-xl border border-[#cfe0f5]">
                          <span className="text-sm font-black text-slate-600">Hidden from Public</span>
                          <Toggle value={!!catFormData.isHidden} onChange={() => setCatFormData({ ...catFormData, isHidden: !catFormData.isHidden })} />
                        </div>
                        <div>
                          <p className="text-xs font-black text-slate-500 uppercase tracking-widest mb-2">Allowed Roles</p>
                          <div className="flex flex-wrap gap-2">
                            {ROLES.map(r => (
                              <button key={r} onClick={() => setCatFormData(prev => ({ ...prev, allowedRoles: prev.allowedRoles?.includes(r) ? prev.allowedRoles.filter(x => x !== r) : [...(prev.allowedRoles || []), r] }))}
                                className={`px-3 py-1.5 rounded-xl text-xs font-black uppercase tracking-widest transition-all ${catFormData.allowedRoles?.includes(r) ? 'bg-[#2563eb] text-white' : 'bg-white text-slate-600 border border-[#cfe0f5] hover:bg-blue-50'}`}>
                                {r}
                              </button>
                            ))}
                          </div>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <button disabled={busy === 'save-cat'} onClick={handleSaveCategory} className={btnPrimary + ' flex-1 py-3'}>Save</button>
                          <button onClick={() => setShowCatForm(false)} className={btnGhost}>Cancel</button>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                  <div className="space-y-2">
                    {categories.map(cat => (
                      <div key={cat.id} className="bg-[#f0f7ff] border border-[#cfe0f5] rounded-2xl p-4 flex flex-wrap items-center gap-4">
                        <div className={`w-12 h-12 rounded-2xl ${cat.color} flex items-center justify-center text-2xl shrink-0`}>{cat.icon}</div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <h4 className="text-sm font-black text-slate-900">{cat.name}</h4>
                            {cat.isHidden && <span className="text-[10px] font-black text-slate-500 bg-white px-1.5 py-0.5 rounded-full uppercase border border-[#cfe0f5]">Hidden</span>}
                          </div>
                          <p className="text-xs text-slate-500 font-bold">{cat.allowedRoles?.join(', ') || 'Public'}</p>
                        </div>
                        <div className="flex flex-wrap gap-2 shrink-0">
                          <button onClick={() => { setEditingCategory(cat); setCatFormData({ name: cat.name, slug: cat.slug, description: cat.description, icon: cat.icon, color: cat.color, isHidden: cat.isHidden, allowedRoles: cat.allowedRoles || [] }); setShowCatForm(true); }} className="w-9 h-9 bg-white hover:bg-blue-50 border border-[#cfe0f5] rounded-xl flex items-center justify-center text-sm active:scale-90 transition-all">✏️</button>
                          <button disabled={busy === `del-cat-${cat.id}`} onClick={() => handleDeleteCategory(cat.id)} className="w-9 h-9 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-xl flex items-center justify-center text-sm active:scale-90 transition-all">🗑️</button>
                        </div>
                      </div>
                    ))}
                    {categories.length === 0 && <div className="py-16 text-center text-slate-500 text-sm font-bold">No categories yet.</div>}
                  </div>
                </Card>
                )}

                <Card>
                  <SectionTitle right={<button onClick={() => { loadThreads().then(ok => toast(ok ? 'Threads refreshed.' : 'Could not load threads — please retry.')); }} className={btnGhost}>Refresh</button>}>
                    🧵 Recent Threads ({threads.length})
                  </SectionTitle>
                  <div className="space-y-2 max-h-96 overflow-y-auto">
                    {threads.slice(0, 30).map(t => (
                      <div key={t.id} className="flex flex-wrap items-center gap-2 p-2.5 bg-[#f0f7ff] rounded-xl border border-[#cfe0f5]">
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-bold text-slate-900 truncate">{t.title || t.id}</p>
                          <p className="text-xs text-slate-500 font-medium">by {t.authorName || 'unknown'} · {fmtDateTime(t.createdAt)}</p>
                        </div>
                        {can('forum.thread.delete') && <button disabled={busy === `del-thread-${t.id}`} onClick={() => handleDeleteThread(t)} className={btnDanger}>Delete Thread</button>}
                      </div>
                    ))}
                    {threadsError && (
                      <div className="py-3 sm:py-6 text-center">
                        <p className="text-sm text-red-600 font-bold">Could not load threads ({threadsError}).</p>
                        <button onClick={() => { loadThreads(); }} className={btnPrimary + ' mt-3'}>Retry</button>
                      </div>
                    )}
                    {!threadsError && threads.length === 0 && !threadsLoaded && <p className="text-sm text-slate-500 text-center py-3 sm:py-6">Loading threads…</p>}
                    {!threadsError && threads.length === 0 && threadsLoaded && <p className="text-sm text-slate-500 text-center py-3 sm:py-6">No threads yet.</p>}
                  </div>
                </Card>
              </motion.div>
            )}

            {/* ── GAMES ── */}
            {activeTab === 'games' && (
              <motion.div key="games" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="space-y-4">
                {GAME_IDS.map(g => {
                  const timer = g.type === 'gold' ? goldTimeLeft : g.type === 'silver' ? silverTimeLeft : colorTimeLeft;
                  const inputVal = g.type === 'gold' ? goldInput : g.type === 'silver' ? silverInput : colorInput;
                  const setInputVal = g.type === 'gold' ? setGoldInput : g.type === 'silver' ? setSilverInput : setColorInput;
                  const serverGame = adminStats?.games?.find(sg => sg.id === g.docId);
                  return (
                    <Card key={g.type}>
                      <div className="flex items-center justify-between mb-4 flex-wrap gap-2">
                        <div className="flex flex-wrap items-center gap-3">
                          <span className="text-3xl">{g.icon}</span>
                          <div>
                            <h4 className="text-sm font-black text-[#1e3a8a]">{g.label} Game</h4>
                            <p className="text-xs font-black text-slate-500 uppercase tracking-widest">
                              Next drop: {timer}
                              {serverGame ? ` · Server: ${serverGame.active ? `ACTIVE${serverGame.claimedByName ? ` — claimed by ${serverGame.claimedByName}` : ''}` : 'idle'}${serverGame.nextSpawnTime ? ` · next ${fmtDateTime(serverGame.nextSpawnTime)}` : ''}` : ''}
                            </p>
                          </div>
                        </div>
                        <div className="text-xl sm:text-2xl font-black font-mono text-[#2563eb]">{timer}</div>
                      </div>
                      <div className="space-y-3">
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                          <button disabled={busy === `drop-${g.type}`} onClick={() => handleDropCoin(g.type)} className={btnPrimary + ' py-3'}>🪙 Force Drop</button>
                          <button disabled={busy === `cancel-${g.docId}`} onClick={() => handleCancelGame(g.docId, g.label)} className={btnDanger + ' py-3'}>🛑 Cancel Game</button>
                          <div className="flex flex-wrap items-center gap-2 bg-[#f0f7ff] p-2 rounded-xl border border-[#cfe0f5]">
                            <span className="text-xs font-bold text-slate-500 shrink-0">Next drop in (mins):</span>
                            <input type="number" step="any" placeholder="e.g. 0.5" value={inputVal} onChange={e => setInputVal(e.target.value)} className="flex-1 min-w-[70px] bg-white border border-[#cfe0f5] rounded-lg text-sm py-1.5 px-3 outline-none text-slate-900 focus:border-[#2563eb]" />
                            <button disabled={busy === `timer-${g.type}`} onClick={() => handleSetSpawnTimer(g.type, inputVal)} className={btnPrimary}>Apply</button>
                          </div>
                        </div>
                      </div>
                    </Card>
                  );
                })}

                <Card>
                  <SectionTitle>🏆 Top Coin Holders</SectionTitle>
                  <div className="space-y-2">
                    {[...usersList].sort((a, b) => ((b as any).goldenCoins || 0) - ((a as any).goldenCoins || 0)).slice(0, 5).map((u, i) => (
                      <div key={u.id} className="flex flex-wrap items-center gap-3 p-2.5 bg-[#f0f7ff] rounded-xl border border-[#cfe0f5]">
                        <span className="text-xs font-black text-slate-500 w-5">#{topRank([...usersList].sort((a, b) => ((b as any).goldenCoins || 0) - ((a as any).goldenCoins || 0)).slice(0, 5).map(x => (x as any).goldenCoins || 0), i)}</span>
                        <Avatar src={u.avatar} name={u.name} gender={u.gender} className="w-7 h-7 rounded-lg object-cover shrink-0" />
                        <span className="text-sm font-black text-slate-900 flex-1">{u.name}</span>
                        <span className="text-xs font-black text-amber-600">🥇 {(u as any).goldenCoins || 0}</span>
                        <span className="text-xs font-black text-slate-500">🥈 {(u as any).silverPoints || 0}</span>
                      </div>
                    ))}
                    {usersList.length === 0 && <p className="text-center text-slate-500 text-sm py-4">No data</p>}
                  </div>
                </Card>
              </motion.div>
            )}

            {/* ── RULES MANAGER (Admin only; server requireAdmin + PIN) ── */}
            {activeTab === 'rules' && isAdmin && (
              <motion.div key="rules" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="space-y-4">
                <Card>
                  <SectionTitle>📜 Rules Manager</SectionTitle>
                  <p className="text-xs text-slate-500 font-medium mb-3">
                    Edit the public Rules page (Site / Quiz / Winner, English + Bangla).
                    Changes save to the server and show on /rules immediately. Every change is audit-logged.
                  </p>
                  <RulesAdmin />
                </Card>
              </motion.div>
            )}

            {/* ── DISTRICT CONQUEST (Admin Panel only controls) ── */}
            {activeTab === 'district' && (
              <motion.div key="district" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="space-y-4">
                <DistrictConquestAdmin />
              </motion.div>
            )}

            {/* ── CONFIG ── */}
            {activeTab === 'config' && (
              <motion.div key="config" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="space-y-4">
                <Card>
                  <SectionTitle right={<button onClick={() => { loadSiteConfig().then(() => toast('Config reloaded from server.')); }} className={btnGhost}>Reload from server</button>}>
                    🌐 Platform Controls
                  </SectionTitle>
                  <p className="text-xs text-slate-500 font-medium mb-3">Saved to the server and enforced by the backend: while maintenance is on, shout + forum posts return 503 for non-admins; while lockdown is on they return 403. The toggles below only change local form state until you press Save.</p>
                  <div className="space-y-3">
                    {[
                      { label: '🔒 Global Lockdown', sub: 'Prevent all user posts (403 for non-admins)', value: cfgLockdown, onChange: () => setCfgLockdown(!cfgLockdown), color: 'bg-rose-600' },
                      { label: '🛠️ Maintenance Mode', sub: 'Show maintenance page to users (503 for non-admins)', value: cfgMaintenance, onChange: () => setCfgMaintenance(!cfgMaintenance), color: 'bg-amber-500' },
                    ].map(item => (
                      <div key={item.label} className="flex items-center justify-between p-4 bg-[#f0f7ff] rounded-xl border border-[#cfe0f5]">
                        <div>
                          <p className="text-sm font-black text-slate-900">{item.label}</p>
                          <p className="text-xs text-slate-500 font-bold mt-0.5">{item.sub}</p>
                        </div>
                        <Toggle value={item.value} onChange={item.onChange} color={item.color} />
                      </div>
                    ))}
                    <div>
                      <label className="text-xs font-black text-slate-500 uppercase block mb-1">Maintenance message (shown to users)</label>
                      <input value={cfgMaintMsg} onChange={e => setCfgMaintMsg(e.target.value)} className={inputCls} placeholder="e.g. We are back shortly…" />
                    </div>
                    <button disabled={busy === 'save-config'} onClick={handleSaveSiteConfig} className={btnPrimary + ' w-full py-3.5'}>💾 Save &amp; Apply on Server</button>
                    <p className="text-xs text-slate-500 font-medium text-center">Server state now: lockdown {siteConfig.lockdown ? 'ON' : 'off'} · maintenance {siteConfig.maintenance ? 'ON' : 'off'}{siteConfig.maintenanceMessage ? ` · “${siteConfig.maintenanceMessage}”` : ''}</p>
                  </div>
                </Card>

                {/* Template Shop (2026-12-10): "Default Set" — admin-only.
                    The site-wide default template per slot; users who own
                    nothing see these. Only admins see this card; the PATCH
                    is admin-only server-side too. */}
                {isAdmin && (
                  <Card>
                    <SectionTitle>🎨 Template Defaults</SectionTitle>
                    <p className="text-xs text-slate-500 font-medium mb-3">The default design for each area, shown to every user who has not bought a template. Buying is per-category in Elite Tools → Templates; these defaults never cost anyone anything.</p>
                    <div className="space-y-3">
                      {TEMPLATE_SLOT_ORDER.map((slot) => (
                        <div key={slot} className="flex flex-wrap items-center justify-between gap-2 p-3 bg-[#f0f7ff] rounded-xl border border-[#cfe0f5]">
                          <label className="text-sm font-black text-slate-900">{TEMPLATE_SLOT_LABELS[slot]}</label>
                          <select
                            value={tplDefaults[slot] || TEMPLATE_DEFAULTS[slot]}
                            onChange={(e) => setTplDefaults((d) => ({ ...d, [slot]: e.target.value }))}
                            className="bg-white border border-[#cfe0f5] rounded-lg text-sm py-2 px-3 outline-none text-slate-900 focus:border-[#2563eb]"
                          >
                            {TEMPLATE_DESIGNS[slot].map((design) => (
                              <option key={design} value={design}>{TEMPLATE_DESIGN_LABELS[slot][design]}</option>
                            ))}
                          </select>
                        </div>
                      ))}
                      <button disabled={busy === 'save-tpl-defaults'} onClick={handleSaveTplDefaults} className={btnPrimary + ' w-full py-3.5'}>💾 Save Template Defaults</button>
                    </div>
                  </Card>
                )}

                <Card>
                  <SectionTitle>⚠️ Danger Zone</SectionTitle>
                  <div className="space-y-3">
                    {[
                      { label: 'Clear All Shouts', sub: `Permanently deletes all ${shouts.length} shouts from the server`, action: handleClearAllShouts, icon: '🗑️', busyKey: 'clear-shouts' },
                      { label: 'Reset All Bans', sub: `Unban all ${bannedCount} banned user(s) via the server`, action: handleResetAllBans, icon: '🔓', busyKey: 'reset-bans' },
                    ].map(item => (
                      <div key={item.label} className="flex items-center justify-between p-4 bg-rose-50 rounded-xl border border-rose-200">
                        <div>
                          <p className="text-sm font-black text-slate-900">{item.icon} {item.label}</p>
                          <p className="text-xs text-slate-500 font-bold">{item.sub}</p>
                        </div>
                        <button disabled={busy === item.busyKey} onClick={item.action} className={btnDanger}>Execute</button>
                      </div>
                    ))}
                  </div>
                </Card>
              </motion.div>
            )}

            {/* ── ANALYTICS ── */}
            {activeTab === 'analytics' && (
              <motion.div key="analytics" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="space-y-4">
                <Card>
                  <SectionTitle right={<button onClick={() => { loadAdminStats().then(ok => toast(ok ? 'Analytics refreshed.' : 'Analytics refresh failed — please retry.')); }} className={btnGhost}>Refresh</button>}>
                    📈 Analytics
                  </SectionTitle>
                  {adminStats ? (
                    <div className="space-y-5">
                      <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                        <div className="bg-[#f0f7ff] border border-[#cfe0f5] rounded-xl p-3 text-center"><p className="text-xl font-black text-[#1e3a8a]">{adminStats.usersTotal}</p><p className="text-[11px] font-black text-slate-500 uppercase">Total users</p></div>
                        <div className="bg-[#f0f7ff] border border-[#cfe0f5] rounded-xl p-3 text-center"><p className="text-xl font-black text-[#1e3a8a]">{adminStats.onlineNow}</p><p className="text-[11px] font-black text-slate-500 uppercase">Online now</p></div>
                        <div className="bg-[#f0f7ff] border border-[#cfe0f5] rounded-xl p-3 text-center"><p className="text-xl font-black text-[#1e3a8a]">{adminStats.shoutsToday}</p><p className="text-[11px] font-black text-slate-500 uppercase">Shouts today</p></div>
                        <div className="bg-[#f0f7ff] border border-[#cfe0f5] rounded-xl p-3 text-center"><p className="text-xl font-black text-[#1e3a8a]">{premiumOnline.length}</p><p className="text-[11px] font-black text-slate-500 uppercase">Premium online</p></div>
                      </div>
                      <div>
                        <h4 className="text-xs font-black text-slate-500 uppercase tracking-widest mb-2">New users per day — last {adminStats.seriesDays ?? 30} days{adminStats.earliestSignup ? ` (since ${fmtDate(adminStats.earliestSignup)})` : ''}</h4>
                        <div className="h-40 flex items-end gap-1 border-b border-[#cfe0f5] px-1">
                          {adminStats.newUsersPerDay.map(d => (
                            <div key={d.date} className="flex-1 h-full flex items-end" title={`${d.date}: ${d.count} new user(s)`}>
                              <div className="w-full bg-gradient-to-t from-[#2563eb] to-blue-400 rounded-t-md" style={{ height: `${Math.max(d.count === 0 ? 2 : 8, (d.count / maxNewUsers) * 100)}%` }} />
                            </div>
                          ))}
                        </div>
                        <div className="flex justify-between pt-2 text-[10px] text-slate-500 font-mono">
                          <span>{adminStats.newUsersPerDay[0]?.date}</span>
                          <span>{adminStats.newUsersPerDay[adminStats.newUsersPerDay.length - 1]?.date}</span>
                        </div>
                        {/* FIX-12: users with no usable registration date are in the total but in no daily bucket. */}
                        {(adminStats.newUsersUndated ?? 0) > 0 && (
                          <p className="text-[11px] text-amber-700 font-bold mt-1">⚠️ {adminStats.newUsersUndated} user(s) have no usable registration date and are not in this chart.</p>
                        )}
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div>
                          <h4 className="text-xs font-black text-slate-500 uppercase tracking-widest mb-2">Top users by AP</h4>
                          <div className="space-y-2">
                            {adminStats.topUsersByAp.map((u, i) => (
                              <div key={u.id} className="flex items-center gap-3 p-2 bg-[#f0f7ff] rounded-xl border border-[#cfe0f5]">
                                <span className="text-xs font-black text-slate-500 w-5">#{topRank(adminStats.topUsersByAp.map(x => x.ap ?? 0), i)}</span>
                                <Avatar src={u.avatar} name={u.name} gender={u.gender} className="w-7 h-7 rounded-lg object-cover shrink-0" />
                                <span className="text-sm font-black text-slate-900 flex-1 truncate">{u.name} <span className="text-slate-500 font-bold">@{u.username}</span></span>
                                <span className="text-xs font-black text-[#2563eb]">{formatAp(u.ap)} AP</span>
                              </div>
                            ))}
                          </div>
                        </div>
                        <div>
                          <h4 className="text-xs font-black text-slate-500 uppercase tracking-widest mb-2">Top users by Points</h4>
                          <div className="space-y-2">
                            {adminStats.topUsersByPoints.map((u, i) => (
                              <div key={u.id} className="flex items-center gap-3 p-2 bg-[#f0f7ff] rounded-xl border border-[#cfe0f5]">
                                <span className="text-xs font-black text-slate-500 w-5">#{topRank(adminStats.topUsersByPoints.map(x => x.points ?? 0), i)}</span>
                                <Avatar src={u.avatar} name={u.name} gender={u.gender} className="w-7 h-7 rounded-lg object-cover shrink-0" />
                                <span className="text-sm font-black text-slate-900 flex-1 truncate">{u.name} <span className="text-slate-500 font-bold">@{u.username}</span></span>
                                <span className="text-xs font-black text-[#2563eb]">{formatBalance(u.points)} pts</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      </div>
                      <div>
                        <h4 className="text-xs font-black text-slate-500 uppercase tracking-widest mb-2">Games — live state</h4>
                        <div className="space-y-2">
                          {(adminStats.games || []).map(g => (
                            <div key={g.id} className="flex flex-wrap items-center gap-2 p-3 bg-[#f0f7ff] rounded-xl border border-[#cfe0f5]">
                              <span className="text-sm font-black text-slate-900 flex-1">{g.id}</span>
                              <span className={`text-[10px] font-black uppercase px-2 py-0.5 rounded-full ${g.active ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-500'}`}>{g.active ? 'Active' : 'Idle'}</span>
                              <span className="text-xs text-slate-500 font-medium">spawn {g.spawnTime ? fmtDateTime(g.spawnTime) : '—'} · claimed by {g.claimedByName || '—'} · next {g.nextSpawnTime ? fmtDateTime(g.nextSpawnTime) : '—'}</span>
                            </div>
                          ))}
                          {(adminStats.games || []).length === 0 && <p className="text-sm text-slate-500 text-center py-4">No game state returned.</p>}
                        </div>
                      </div>
                    </div>
                  ) : adminStatsError ? (
                    <div className="py-3 sm:py-6 text-center">
                      <p className="text-sm text-red-600 font-bold">Could not load analytics ({adminStatsError}).</p>
                      <button onClick={() => { loadAdminStats(); }} className={btnPrimary + ' mt-3'}>Retry</button>
                    </div>
                  ) : (
                    <p className="text-sm text-slate-500 py-3 sm:py-6 text-center">Loading analytics…</p>
                  )}
                </Card>
              </motion.div>
            )}

            {/* ── SYSTEM & SECURITY ── */}
            {activeTab === 'system' && (
              <motion.div key="system" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="space-y-4">
                <Card>
                  <SectionTitle>🔐 Staff PIN</SectionTitle>
                  <StaffPinManager onMessage={toast} />
                </Card>

                <Card>
                  <SectionTitle>👥 Role Management</SectionTitle>
                  <p className="text-xs text-slate-500 font-medium mb-3">Admins, moderators and staff. Role changes are checked against the database role, audit-logged, and bump the user's token version, so a demoted admin's session stops working.</p>
                  <div className="space-y-2 max-h-96 overflow-y-auto">
                    {usersList.filter(isStaffUser).map(u => (
                      <div key={u.id} className="flex flex-wrap items-center gap-2 p-2.5 bg-[#f0f7ff] rounded-xl border border-[#cfe0f5]">
                        <Avatar src={u.avatar} name={u.name} gender={u.gender} className="w-8 h-8 rounded-lg object-cover shrink-0" />
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-black text-slate-900 truncate">{u.name} <span className="text-slate-500 font-bold">@{u.username}</span></p>
                          <p className="text-xs text-slate-500 font-medium">{(u as any).user_role || (u as any).role} · {presenceState(u, now) === 'offline' ? (lastSeenLabel(u) || 'Offline') : presenceLabel(u, now)}</p>
                        </div>
                        <select value={u.user_role || u.role || 'user'} disabled={busy === `role-${u.id}`} onChange={e => handleUpdateRole(u.id, e.target.value)} className="bg-white border border-[#cfe0f5] rounded-lg text-xs font-black text-slate-600 py-1.5 px-2 outline-none cursor-pointer">
                          {ROLES.map(r => <option key={r} value={r}>{r.replace('_', ' ')}</option>)}
                        </select>
                        <button onClick={() => handleForceLogout(u.id, u.username)} className={btnGhost}>Force logout</button>
                        <button onClick={() => navigate(`/manage-user/${u.id}`)} className={btnGhost}>Manage</button>
                      </div>
                    ))}
                    {usersList.filter(isStaffUser).length === 0 && <p className="text-sm text-slate-500 text-center py-3 sm:py-6">No staff users found.</p>}
                  </div>
                </Card>

                <Card>
                  <SectionTitle right={<button onClick={() => { loadLoginHistory().then(ok => { if (!ok) toast('Could not load login history — please retry.'); }); }} className={btnGhost}>Refresh</button>}>
                    🔑 Admin Login History
                  </SectionTitle>
                  <div className="space-y-2 max-h-80 overflow-y-auto">
                    {loginHistory.map((h: any, i: number) => (
                      <div key={h.id || i} className="flex flex-wrap items-center gap-3 p-2.5 bg-[#f0f7ff] rounded-xl border border-[#cfe0f5]">
                        <span className="text-xs font-mono text-slate-500 bg-white px-2 py-1 rounded-lg border border-[#cfe0f5] shrink-0">{fmtDateTime(h.timestamp)}</span>
                        <p className="text-sm text-slate-600 flex-1 min-w-0"><span className="font-black text-slate-900">{h.adminName || h.adminId || 'Admin'}</span> logged in</p>
                      </div>
                    ))}
                    {loginHistoryError && (
                      <div className="py-3 sm:py-6 text-center">
                        <p className="text-sm text-red-600 font-bold">Could not load login history ({loginHistoryError}).</p>
                        <button onClick={() => { loadLoginHistory(); }} className={btnPrimary + ' mt-3'}>Retry</button>
                      </div>
                    )}
                    {!loginHistoryError && !loginHistoryLoaded && <p className="text-sm text-slate-500 text-center py-3 sm:py-6">Loading login history…</p>}
                    {!loginHistoryError && loginHistoryLoaded && loginHistory.length === 0 && <p className="text-sm text-slate-500 text-center py-3 sm:py-6">No admin login history yet.</p>}
                  </div>
                </Card>

                <Card>
                  <SectionTitle>💾 Backup / Export</SectionTitle>
                  <p className="text-xs text-slate-500 font-medium mb-3">Downloads the user list as JSON. The export contains the public projection only — no passwords, tokens or secrets.</p>
                  <button disabled={busy === 'export-users'} onClick={handleExportUsers} className={btnPrimary}>⬇️ Download Users Export (JSON)</button>
                </Card>

                {isAdmin && (
                <Card>
                  <SectionTitle>🔢 Fix User Serials</SectionTitle>
                  <p className="text-xs text-slate-500 font-medium mb-3">Renumber every User ID by registration time: Chatgirl #1, System Admin #2, everyone else in registration order. Preview first — nothing changes until you confirm. The run is audit-logged and safe to repeat.</p>
                  <div className="flex flex-wrap gap-2">
                    <button disabled={busy === 'fix-serials-preview' || busy === 'fix-serials-apply'} onClick={handleSerialPreview} className={btnPrimary}>👀 Preview Serial Fix</button>
                    {serialPreview && !serialResult && !serialConfirm && (
                      <button disabled={busy === 'fix-serials-apply'} onClick={() => setSerialConfirm(true)} className={btnGhost}>Apply Renumber…</button>
                    )}
                    {serialPreview && !serialResult && serialConfirm && (
                      <>
                        <button disabled={busy === 'fix-serials-apply'} onClick={handleSerialApply} className="bg-red-600 hover:bg-red-700 text-white font-black text-xs uppercase tracking-widest px-4 py-2.5 rounded-xl active:scale-95 transition-all disabled:opacity-40">⚠️ Yes, Renumber {serialPreview.changed} Users</button>
                        <button disabled={busy === 'fix-serials-apply'} onClick={() => setSerialConfirm(false)} className={btnGhost}>Cancel</button>
                      </>
                    )}
                  </div>
                  {serialPreview && (
                    <div className="mt-3">
                      <p className="text-xs font-black text-slate-700 mb-2">
                        {serialResult
                          ? `✅ Done: ${serialResult.renumbered} of ${serialResult.total} users renumbered · counter set to ${serialResult.counter} · unique index ${serialResult.index?.created ? 'created' : 'not created'}`
                          : `Preview: ${serialPreview.changed} of ${serialPreview.total} users will change serial. Nothing has been written yet.`}
                      </p>
                      {(serialPreview.warnings || []).map((w: string, i: number) => (
                        <p key={i} className="text-xs font-bold text-amber-700 mb-1">⚠️ {w}</p>
                      ))}
                      <div className="max-h-80 overflow-y-auto rounded-xl border border-[#cfe0f5]">
                        <table className="w-full text-xs">
                          <thead>
                            <tr className="bg-[#f0f7ff] text-slate-500 uppercase tracking-widest text-left">
                              <th className="px-3 py-2 font-black">User</th>
                              <th className="px-3 py-2 font-black">Joined</th>
                              <th className="px-3 py-2 font-black">Old ID</th>
                              <th className="px-3 py-2 font-black">New ID</th>
                            </tr>
                          </thead>
                          <tbody>
                            {(serialPreview.mapping || []).map((m: any) => (
                              <tr key={m.id} className={`border-t border-[#cfe0f5] ${m.changed ? 'bg-amber-50' : 'bg-white'}`}>
                                <td className="px-3 py-2 font-bold text-slate-900">{m.name || '—'} <span className="text-slate-500">@{m.username}</span></td>
                                <td className="px-3 py-2 text-slate-500 font-medium">{m.joinedAt ? fmtDate(m.joinedAt) : '—'}</td>
                                <td className="px-3 py-2 font-mono text-slate-500">{m.oldSerial ? `#${m.oldSerial}` : '—'}</td>
                                <td className="px-3 py-2 font-mono font-black text-[#1e3a8a]">#{m.newSerial}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </Card>
                )}

                <Card>
                  <SectionTitle right={<button onClick={() => setActiveTab('logs')} className={btnGhost}>Open full logs →</button>}>
                    🧾 Recent Admin Activity
                  </SectionTitle>
                  <div className="space-y-2 max-h-64 overflow-y-auto">
                    {adminLogs.slice(0, 10).map((log, i) => (
                      <div key={log.id || i} className="flex flex-wrap items-start gap-3 p-2.5 bg-[#f0f7ff] rounded-xl border border-[#cfe0f5]">
                        <span className="text-xs font-mono text-slate-500 bg-white px-2 py-1 rounded-lg border border-[#cfe0f5] shrink-0">{fmtDateTime(log.timestamp)}</span>
                        <p className="text-sm text-slate-600 flex-1 min-w-0"><span className="font-black text-slate-900">{log.action}</span> {stripIp(log.details) ? `— ${stripIp(log.details)}` : ''} <span className="text-slate-500">({log.deletedByName || log.byName || ''})</span></p>
                      </div>
                    ))}
                    {adminLogs.length === 0 && <p className="text-sm text-slate-500 text-center py-3 sm:py-6">No admin activity logged yet.</p>}
                  </div>
                </Card>
              </motion.div>
            )}

            {/* ── LOGS (real admin logs only — the fake simulated feed is gone) ── */}
            {activeTab === 'logs' && (
              <motion.div key="logs" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="space-y-4">
                <Card>
                  <SectionTitle right={<button onClick={() => { loadAdminLogs(); toast('Logs refreshed.'); }} className={btnGhost}>Refresh</button>}>
                    📋 Admin Action Logs ({filteredLogs.length})
                  </SectionTitle>
                  <p className="text-xs text-slate-500 font-medium mb-3">Only real server audit entries. There is no simulated feed here — if nothing happened, the list is empty.</p>
                  <input value={logQuery} onChange={e => setLogQuery(e.target.value)} className={inputCls + ' mb-3'} placeholder="Filter by action, admin, target or details…" />
                  <div className="space-y-2 max-h-[28rem] overflow-y-auto">
                    {filteredLogs.map((log, i) => (
                      <div key={log.id || i} className="flex flex-wrap items-start gap-3 p-3 bg-[#f0f7ff] rounded-xl border border-[#cfe0f5]">
                        <span className="text-xs font-mono text-slate-500 bg-white px-2 py-1 rounded-lg border border-[#cfe0f5] shrink-0 mt-0.5">{fmtDateTime(log.timestamp)}</span>
                        <div className="flex-1 min-w-0">
                          <p className="text-sm text-slate-600 leading-relaxed">
                            <span className="font-black text-[#1e3a8a]">{log.action}</span>
                            {stripIp(log.details) ? ` — ${stripIp(log.details)}` : ''}
                          </p>
                          <p className="text-xs text-slate-500 font-medium mt-0.5">by {log.deletedByName || (log as any).byName || 'unknown'}{log.targetId ? ` · target ${log.targetType || ''} ${log.targetId}` : ''}</p>
                        </div>
                      </div>
                    ))}
                    {filteredLogs.length === 0 && <p className="text-center text-slate-500 text-sm py-4 sm:py-8">No admin logs match.</p>}
                  </div>
                </Card>

                <Card>
                  <SectionTitle>🗑️ Deleted Shout Logs</SectionTitle>
                  <div className="space-y-2 max-h-64 overflow-y-auto">
                    {adminLogs.filter(l => l.action === 'SHOUT_DELETED').length > 0 ? adminLogs.filter(l => l.action === 'SHOUT_DELETED').map((log, i) => (
                      <div key={log.id || i} className="flex flex-wrap items-start gap-3 p-3 bg-rose-50 rounded-xl border border-rose-200">
                        <span className="text-xs font-mono text-rose-500 bg-white px-2 py-1 rounded-lg border border-rose-200 shrink-0 mt-0.5">{fmtDateTime(log.timestamp)}</span>
                        <p className="text-sm text-rose-900/70 leading-relaxed flex-1 min-w-0">
                          <span className="font-black text-rose-700">{log.deletedByName}</span> deleted {stripIp(log.details)}
                        </p>
                      </div>
                    )) : (
                      <p className="text-center text-slate-500 text-sm py-4 sm:py-8">No deletion logs yet.</p>
                    )}
                  </div>
                </Card>
              </motion.div>
            )}

            {/* 47 site features — staff tabs (mod queue, staff stats,
                digest, banner, verification, join approval, scheduled,
                mass announce, keyword alerts). Each section loads its own
                data on mount, so no lazy-load entry is needed here. */}
            {['modqueue', 'staffstats', 'digest', 'banner', 'verification', 'joinapproval', 'scheduled', 'mass', 'keywords', 'specialdays'].includes(activeTab) && (
              <motion.div key={activeTab} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="space-y-4">
                <SiteFeaturesAdminTabs tab={activeTab as any} />
              </motion.div>
            )}
          </AnimatePresence>
        </main>
      </div>

      {/* ── EDIT USER STATS MODAL ── */}
      <AnimatePresence>
        {editingUser && (
          <>
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              onClick={() => setEditingUser(null)} className="fixed inset-0 bg-[#1e3a8a]/40 z-[300] backdrop-blur-sm" />
            <div className="fixed inset-0 flex items-center justify-center z-[301] pointer-events-none p-4">
              <motion.div initial={{ opacity: 0, scale: 0.9, y: 20 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.9, y: 20 }}
                className="bg-white border border-[#cfe0f5] rounded-[2rem] shadow-2xl p-4 sm:p-6 w-full max-w-4xl mx-auto max-h-[95vh] flex flex-col pointer-events-auto">
                <div className="flex flex-wrap items-center gap-3 mb-5 pb-4 border-b border-[#cfe0f5]">
                  <Avatar src={editingUser.avatar} name={editingUser.name} className="w-12 h-12 rounded-2xl object-cover border-2 border-[#2563eb]/30" />
                  <div>
                    <h3 className="text-base font-black text-[#1e3a8a]">{editingUser.name}</h3>
                    <p className="text-xs text-[#2563eb] font-bold">@{editingUser.username}</p>
                  </div>
                </div>
                <div className="flex-1 overflow-y-auto pr-2 space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-4 gap-3">
                    {[
                      { label: 'Legacy Level (internal)', key: 'level' },
                      { label: 'Points (XP)', key: 'points' },
                      { label: 'Plusses', key: 'plusses' },
                      { label: 'Golden Coins', key: 'goldenCoins' },
                      { label: 'Silver Points', key: 'silverPoints' },
                      { label: 'Color Balls', key: 'colorBalls' },
                      { label: 'Golden Balls', key: 'goldenBalls' },
                      { label: 'Reputation', key: 'reputation_points' },
                      { label: 'Stamina', key: 'stamina' },
                      { label: 'Daily AP', key: 'ap' },
                      { label: 'Total AP', key: 'totalAp' },
                    ].map(field => (
                      <div key={field.key}>
                        <label className="text-[11px] font-black text-slate-500 uppercase tracking-widest block mb-1">{field.label}</label>
                        <input type="number" value={(editingUser as any)[field.key] || 0}
                          onChange={e => setEditingUser({ ...editingUser, [field.key]: parseInt(e.target.value) || 0 } as User)}
                          className={inputCls} />
                      </div>
                    ))}
                    <div>
                      <label className="text-[11px] font-black text-slate-500 uppercase tracking-widest block mb-1">Role</label>
                      <select value={editingUser.user_role || editingUser.role || 'user'} onChange={e => setEditingUser({ ...editingUser, user_role: e.target.value as any, role: e.target.value as any })}
                        className={inputCls + ' appearance-none cursor-pointer font-bold'}>
                        {ROLES.map(r => <option key={r} value={r}>{r.replace('_', ' ')}</option>)}
                      </select>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-4">
                    <div className="flex items-center justify-between p-3 bg-[#f0f7ff] rounded-xl border border-[#cfe0f5]">
                      <span className="text-sm font-black text-slate-600">Verified Badge</span>
                      <Toggle value={!!editingUser.isVerified} onChange={() => setEditingUser({ ...editingUser, isVerified: !editingUser.isVerified })} />
                    </div>
                    <div className="flex items-center justify-between p-3 bg-[#f0f7ff] rounded-xl border border-[#cfe0f5]">
                      <span className="text-sm font-black text-slate-600">Premium Status</span>
                      <Toggle value={!!editingUser.isPremium} onChange={() => setEditingUser({ ...editingUser, isPremium: !editingUser.isPremium })} color="bg-amber-500" />
                    </div>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2 mt-5 pt-4 border-t border-[#cfe0f5] shrink-0">
                  <button disabled={busy === 'save-user-stats'} onClick={handleSaveUserStats} className={btnPrimary + ' flex-1 py-3'}>Save Changes</button>
                  <button onClick={() => setEditingUser(null)} className={btnGhost}>Cancel</button>
                </div>
              </motion.div>
            </div>
          </>
        )}
      </AnimatePresence>

      {/* ── USER HISTORY MODAL ── */}
      <AnimatePresence>
        {historyUser && (
          <>
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              onClick={() => { setHistoryUser(null); setHistoryData(null); }} className="fixed inset-0 bg-[#1e3a8a]/40 z-[300] backdrop-blur-sm" />
            <div className="fixed inset-0 flex items-center justify-center z-[301] pointer-events-none p-4">
              <motion.div initial={{ opacity: 0, scale: 0.9, y: 20 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.9, y: 20 }}
                className="bg-white border border-[#cfe0f5] rounded-[2rem] shadow-2xl p-4 sm:p-6 w-full max-w-2xl mx-auto max-h-[95vh] flex flex-col pointer-events-auto">
                <div className="flex flex-wrap items-center gap-3 mb-4 pb-4 border-b border-[#cfe0f5]">
                  <Avatar src={historyUser.avatar} name={historyUser.name} className="w-12 h-12 rounded-2xl object-cover border-2 border-[#2563eb]/30" />
                  <div className="flex-1 min-w-0">
                    <h3 className="text-base font-black text-[#1e3a8a]">{historyUser.name}</h3>
                    <p className="text-xs text-[#2563eb] font-bold">@{historyUser.username} · {(historyUser as any).email || 'no email on file'} · {presenceState(historyUser, now) === 'offline' ? (lastSeenLabel(historyUser) || 'Offline') : presenceLabel(historyUser, now)}</p>
                  </div>
                  <button onClick={() => navigate(`/manage-user/${historyUser.id}`)} className={btnPrimary}>Manage User →</button>
                  <button onClick={() => { setHistoryUser(null); setHistoryData(null); }} className={btnGhost}>Close</button>
                </div>
                <div className="flex-1 overflow-y-auto pr-2 space-y-4">
                  {historyLoading && <p className="text-sm text-slate-500 text-center py-4 sm:py-8">Loading full history…</p>}
                  {!historyLoading && historyData && (
                    <>
                      {([
                        { title: `💬 Shouts (${historyData.shouts.length})`, items: historyData.shouts.map(s => `${formatShoutTime(s.timestamp)} — ${s.content}`) },
                        { title: `🧵 Forum threads (${historyData.threads.length})`, items: historyData.threads.map(t => (t as any).title || t.id) },
                        { title: `🕒 Activity (${historyData.activities.length})`, items: historyData.activities.slice(0, 20).map(a => `${a.time || fmtDateTime(a.timestamp)} — ${a.msg}`) },
                        { title: `🧾 Admin audit (${historyData.audit.length})`, items: historyData.audit.slice(0, 20).map(a => `${fmtDateTime(a.timestamp)} — ${a.action}${stripIp(a.details) ? ` — ${stripIp(a.details)}` : ''}`) },
                        { title: `🚨 Reports involving user (${historyData.reports.length})`, items: historyData.reports.map(r => `${r.status || 'pending'} — ${r.reason || ''} (target ${r.targetId || ''})`) },
                        { title: `💰 Pending deposits (${historyData.deposits.length})`, items: historyData.deposits.map(d => `৳${d.amount} via ${d.method} — ${d.status} — ref ${d.reference || d.id}`) },
                      ] as { title: string; items: string[] }[]).map(sec => (
                        <div key={sec.title}>
                          <h4 className="text-xs font-black text-slate-500 uppercase tracking-widest mb-2">{sec.title}</h4>
                          {sec.items.length > 0 ? (
                            <div className="space-y-1.5">
                              {sec.items.map((it, i) => <p key={i} className="text-sm text-slate-600 bg-[#f0f7ff] border border-[#cfe0f5] rounded-xl px-3 py-2 break-words">{it}</p>)}
                            </div>
                          ) : (
                            <p className="text-sm text-slate-500 py-1">None.</p>
                          )}
                        </div>
                      ))}
                      <p className="text-xs text-slate-500 font-medium">Note: wallet transactions can only be read by their owner, so only this user's pending deposits from the wallet overview are shown here.</p>
                    </>
                  )}
                </div>
              </motion.div>
            </div>
          </>
        )}
      </AnimatePresence>
    </div>
  );
};

export default AdminPanel;

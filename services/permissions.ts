// Per-user moderator powers (Power Checklist) — client mirror of
// server/middleware/admin.js PERMISSION_GROUPS. The server is the real
// control (requirePermission() reads the DB record on every request);
// this file only decides what the UI shows, so a moderator never sees a
// button the server would 403.
//
// Rules (same as the server):
//   - role 'admin' holds every power implicitly.
//   - role 'moderator' holds only the keys ticked in `permissions`.
//   - everyone else holds nothing.
// The logged-in user's own permissions arrive via GET /auth/me (and are
// stored in the `user_session` localStorage record at login). A moderator
// whose powers were just changed needs to log in again before the UI
// reflects them — the server enforces the new powers immediately.

export interface PermissionKeyDef {
  key: string;
  label: string;
  desc: string;
}

export interface PermissionGroup {
  id: string;
  label: string;
  keys: PermissionKeyDef[];
}

export const PERMISSION_GROUPS: PermissionGroup[] = [
  {
    id: 'content', label: '📝 Content',
    keys: [
      { key: 'shout.delete', label: 'Delete Shout', desc: 'Delete any shout' },
      { key: 'shout.pin', label: 'Pin / Lock Shout', desc: 'Pin, unpin, lock or open a shout' },
      { key: 'forum.thread.delete', label: 'Delete Forum Thread', desc: 'Delete any forum thread + its replies' },
      { key: 'forum.post.delete', label: 'Delete Forum Reply', desc: 'Delete any forum reply' },
      { key: 'marketplace.remove', label: 'Remove Marketplace Listing', desc: 'Cancel any marketplace listing' },
      { key: 'story.remove', label: 'Remove Story', desc: 'Delete any story' },
    ],
  },
  {
    id: 'users', label: '👥 Users',
    keys: [
      { key: 'user.warn', label: 'Warn User', desc: 'Send a system warning to a user' },
      { key: 'user.strike', label: 'Issue Strike', desc: 'Give a strike (auto-ban at 3)' },
      { key: 'user.ban', label: 'Ban / Unban User', desc: 'Ban or unban a user account' },
      { key: 'appeal.review', label: 'Review Ban Appeals', desc: 'Approve or reject ban appeals' },
      { key: 'report.review', label: 'Review Reports', desc: 'Resolve or dismiss user reports' },
      { key: 'support.review', label: 'Support Tickets', desc: 'Reply to and manage support tickets' },
    ],
  },
  {
    id: 'money', label: '💰 Money & Rewards',
    keys: [
      { key: 'deposit.approve', label: 'Approve Deposits', desc: 'Approve or reject wallet deposits' },
      { key: 'balance.adjust', label: 'Adjust Balance', desc: 'Give or take wallet balances' },
      { key: 'reward.approve', label: 'Approve Rewards', desc: 'Approve or reject reward redemptions' },
    ],
  },
  {
    id: 'site', label: '⚙️ Site',
    keys: [
      { key: 'wordfilter.manage', label: 'Manage Word Filters', desc: 'Add, edit or delete word filters' },
      { key: 'announcement.post', label: 'Post Announcements', desc: 'Create or delete announcements' },
      { key: 'siteconfig.manage', label: 'Manage Site Config', desc: 'Change site settings (lockdown, maintenance…)' },
      { key: 'analytics.view', label: 'View Analytics', desc: 'See admin stats and analytics' },
      { key: 'game.manage', label: 'Manage Games', desc: 'Spawn, schedule or cancel coin games' },
    ],
  },
];

export const PERMISSION_KEYS: string[] = PERMISSION_GROUPS.flatMap(g => g.keys.map(k => k.key));

export type MaybeUser = { role?: string; permissions?: string[] } | null | undefined;

/** Does this user hold one moderator power? Admins hold them all. */
export function hasPermission(user: MaybeUser, key: string): boolean {
  if (!user) return false;
  if (user.role === 'admin') return true;
  if (user.role !== 'moderator') return false;
  return Array.isArray(user.permissions) && user.permissions.includes(key);
}

/** Does this user hold ANY of the given powers? */
export function hasAnyPermission(user: MaybeUser, keys: string[]): boolean {
  return keys.some(k => hasPermission(user, k));
}

// Power Checklist → Admin Panel tabs. A tab is visible when the staff
// member holds ANY of its keys. Admins hold every power, so they see
// all tabs. An empty key list means admin-only (no checklist key opens
// it). The server still enforces every action — this only hides UI.
// Shared by AdminPanel (tab visibility) and Home (gear icon) so the
// two can never drift: the gear shows exactly when the panel inside
// it would show the viewer at least one tab.
export const ADMIN_PANEL_TAB_POWER: Record<string, string[]> = {
  dashboard: ['analytics.view', 'game.manage'],
  users: [],
  deleterequests: [], // Admin only: account delete requests
  support: ['support.review'],
  rules: [], // Admin only: Rules page manager (server requireAdmin + Staff PIN)
  moderation: ['wordfilter.manage', 'appeal.review', 'report.review', 'shout.delete'],
  wallet: ['deposit.approve', 'reward.approve', 'balance.adjust'],
  broadcast: ['announcement.post'],
  shouts: ['shout.delete'],
  forum: ['forum.thread.delete', 'forum.post.delete'],
  games: ['game.manage'],
  district: ['game.manage'],
  config: ['siteconfig.manage'],
  analytics: ['analytics.view'],
  system: [],
  logs: [],
  // Site-feature staff tabs (components/siteFeatures/AdminFeatureSections).
  modqueue: ['report.review'],
  staffstats: [],
  digest: [],
  banner: [],
  verification: ['report.review'],
  joinapproval: [],
  scheduled: ['announcement.post'],
  mass: ['announcement.post'],
  keywords: [],
  // Special Day auto-wish settings are admin-only (server requireAdmin).
  specialdays: [],
};

/** Every power that opens at least one Admin Panel tab. */
export const ADMIN_PANEL_POWER_KEYS: string[] = [
  ...new Set(Object.values(ADMIN_PANEL_TAB_POWER).flat()),
];

/**
 * Home gear icon (Admin Panel entry) visibility (user rule
 * 2026-12-23): Admin and Moderator see the gear, but a moderator
 * with NO Admin Panel access permission must not see it at all.
 * So: admin always; moderator only with >=1 panel-tab power;
 * Elite/member/guest never. Fail-closed: permissions not loaded
 * yet (undefined) hides the gear until they are confirmed.
 */
export function canSeeAdminPanelGear(user: MaybeUser): boolean {
  if (!user) return false;
  if (user.role === 'admin') return true;
  if (user.role !== 'moderator') return false;
  return hasAnyPermission(user, ADMIN_PANEL_POWER_KEYS);
}

/** Read the logged-in user (with their own permissions) from the session. */
export function getSessionUser(): { role?: string; permissions?: string[] } | null {
  try {
    const s = JSON.parse(localStorage.getItem('user_session') || 'null');
    return s && typeof s === 'object' ? s : null;
  } catch {
    return null;
  }
}

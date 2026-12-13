import React, { useState, useEffect } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { mongoService, API_BASE, getAuthHeaders } from '../services/mongoService';
import { profileApi } from '../services/siteFeatures';
// Template Shop (2026-12-10): admin grant — add a template category or
// the All Package to this user free, 30 days. Admin-only, server-enforced.
import { templateApi } from '../services/siteFeatures';
import { TEMPLATE_ALL_PACKAGE, TEMPLATE_CATEGORY_PRICES, TemplateCategory } from '../utils/templates';
import { PERMISSION_GROUPS } from '../services/permissions';
import { isPremiumActive } from '../services/membership';
import { formatBalance, formatReputation } from '../utils/formatNumber';
import { triggerToast } from '../components/NotificationToast';
import { formatSerialUserId } from '../utils/serialUserId';
import { xpBadgeName } from '../utils/xpBadge';

// Manage User (User Edit) — tabbed admin page.
// Tabs: Profile | Roles & Permissions | Wallet & Coins | Moderation | History.
// Every mutation goes through a real server endpoint with an audit log:
//   - admin-update (POST /users/:id/admin-update) for role / verify /
//     premium / bans / badges / strikes-reset (absolute values)
//   - adjust-balance (POST /users/:id/adjust-balance) for wallet deltas
//     (atomic, non-negative guard — never a local-only "Set")
//   - strike (POST /users/:id/strike) — server auto-bans at 3
//   - force-logout (POST /users/:id/force-logout) — bumps tokenVersion,
//     so it actually revokes the user's sessions (H-2)
//   - change-password (POST /users/:id/change-password) — admin sets the
//     user's password (bcrypt, min 10 chars, tokenVersion bump, audit log)
//   - appeals / reports (GET + PATCH) for the History tab
// Nothing here only changes local state: a button that cannot call the
// server does not exist on this page.

type TabId = 'profile' | 'roles' | 'wallet' | 'moderation' | 'history';

const TABS: { id: TabId; label: string }[] = [
  { id: 'profile', label: '👤 Profile' },
  { id: 'roles', label: '🛡️ Roles & Permissions' },
  { id: 'wallet', label: '💰 Wallet & Coins' },
  { id: 'moderation', label: '🚨 Moderation' },
  { id: 'history', label: '📋 History' },
];

// Role tiers shown on the Roles tab. `role` is the real auth role
// (User.role enum: admin | moderator | user) — the field the server's
// requireAdmin / moderation checks actually read. `user_role` is the
// display tier. Granting a moderation tier MUST set both, otherwise the
// user looks like a moderator in the UI but has no powers server-side.
// Non-staff tiers keep role 'user'.
const ROLE_TIERS: { group: string; roles: { id: string; label: string }[] }[] = [
  {
    group: 'General & VIP Tiers',
    roles: [
      { id: 'starter', label: 'Starter' },
      { id: 'user', label: 'User' },
      { id: 'trusted_member', label: 'Trusted Member' },
      { id: 'veteran_member', label: 'Veteran Member' },
      { id: 'premium', label: 'Premium' },
      { id: 'elite_vip', label: 'Elite VIP' },
    ],
  },
  {
    group: 'Moderation Team',
    roles: [
      { id: 'junior_moderator', label: '🟢 Jr. Moderator' },
      { id: 'moderator', label: '🔵 Moderator' },
      { id: 'senior_moderator', label: '🟡 Sr. Moderator' },
      { id: 'head_moderator', label: '🔥 Head Moderator' },
      { id: 'admin', label: '👑 Admin' },
    ],
  },
  {
    group: 'Functional Staff',
    roles: [
      { id: 'content_creator', label: '✍️ Content Creator' },
      { id: 'event_organizer', label: '🏏 Event Organizer' },
      { id: 'support_staff', label: '🛠️ Support Staff' },
      { id: 'system_bot', label: '🤖 System Bot' },
    ],
  },
];

const MODERATOR_TIERS = ['junior_moderator', 'moderator', 'senior_moderator', 'head_moderator'];

function rolePayloadForTier(tier: string): Record<string, string> {
  if (tier === 'admin') return { role: 'admin', user_role: 'admin' };
  if (MODERATOR_TIERS.includes(tier)) return { role: 'moderator', user_role: tier };
  return { role: 'user', user_role: tier };
}

// Wallet fields the admin adjust-balance endpoint accepts (Phase 1).
// `ap` deltas also mirror to balance_ap server-side.
// Order matches the approved Manage Wallet mobile preview (2026-12-13);
// Points (XP) stays last so no existing give/take ability is removed.
// Admin-only give (user rule 2026-12-13): AP, Golden Balls and Taka
// Balance may only be ADDED by an Admin. Moderators with the
// balance.adjust power may still Take those and Give/Take every other
// currency; the server enforces the give gate on adjust-balance, the
// adminOnlyGive flag + note only drive UI.
const WALLET_FIELDS: { field: string; label: string; key: string; adminOnlyGive?: boolean; adminOnlyNote?: string }[] = [
  { field: 'ap', label: '⚡ AP', key: 'ap', adminOnlyGive: true, adminOnlyNote: 'AP can only be added by an Admin.' },
  { field: 'reputation_points', label: '🏅 Reputation', key: 'reputation_points' },
  { field: 'plusses', label: '👍 Plusses', key: 'plusses' },
  { field: 'goldenCoins', label: '🪙 Gold Coins', key: 'goldenCoins' },
  { field: 'silverPoints', label: '🔘 Silver Coins', key: 'silverPoints' },
  { field: 'colorBalls', label: '🎱 Color Balls', key: 'colorBalls' },
  { field: 'goldenBalls', label: '🏐 Golden Balls', key: 'goldenBalls', adminOnlyGive: true, adminOnlyNote: 'Golden Balls can only be added by an Admin.' },
  { field: 'balance_taka', label: '💵 Taka Balance', key: 'balance_taka', adminOnlyGive: true, adminOnlyNote: 'Taka Balance can only be added by an Admin.' },
  { field: 'points', label: '⭐ Points', key: 'points' },
];

const AdminUserManagement: React.FC = () => {
  const { userId } = useParams();
  const navigate = useNavigate();
  const [loading, setLoading] = useState(true);
  const [targetUser, setTargetUser] = useState<any>(null);

  const [activeTab, setActiveTab] = useState<TabId>('profile');
  // Profile Design 2026-12-07: moderators may enter the page, but the
  // admin-only Roles tab (role assignment, trial moderator, permission
  // editor — all call the admin-only admin-update endpoint) is hidden
  // for them. Admin ID gating (2026-12-10): the same isAdmin gate also
  // hides the Verified/Premium toggles, Gamified Badges, strike
  // buttons and restriction toggles from moderators. isAdmin comes
  // from the live /auth/me check below.
  const [isAdmin, setIsAdmin] = useState(false);
  // Template Shop (2026-12-10): admin grant — free template category /
  // All Package for this user, 30 days. Admin-only, server-enforced.
  const [grantBusy, setGrantBusy] = useState<string | null>(null);
  const [grantMsg, setGrantMsg] = useState('');
  const handleGrantTemplate = async (item: TemplateCategory) => {
    if (!targetUser?.id) return;
    setGrantBusy(item);
    setGrantMsg('');
    try {
      const res = await templateApi.grant(targetUser.id, item);
      setGrantMsg(`${item === 'all' ? 'All Package' : TEMPLATE_CATEGORY_PRICES[item as Exclude<TemplateCategory, 'all'>]?.label || item} granted free until ${new Date(res.expiresAt).toLocaleDateString('en-GB')}.`);
      triggerToast({ id: `tpl-grant-${Date.now()}`, senderId: 'system', senderName: 'Templates', senderAvatar: '', type: 'SYSTEM', message: `Template granted to ${targetUser.name || targetUser.username}.`, timestamp: Date.now(), isRead: false });
    } catch (e: any) {
      setGrantMsg(e?.message || 'Grant failed.');
    } finally {
      setGrantBusy(null);
    }
  };
  const visibleTabs = isAdmin ? TABS : TABS.filter((t) => t.id !== 'roles');

  // Mobile tab bar scrolls sideways; keep the active tab visible.
  useEffect(() => {
    if (typeof window === 'undefined' || window.innerWidth >= 640) return;
    document.querySelector(`[data-manage-tab="${activeTab}"]`)
      ?.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
  }, [activeTab]);

  // Action reason — required by the server for admin-update,
  // adjust-balance, strike and force-logout (audit log).
  const [reason, setReason] = useState('');

  // Roles tab
  const [selectedRole, setSelectedRole] = useState('user');
  const [confirmRemoveRole, setConfirmRemoveRole] = useState(false);
  const [badges, setBadges] = useState<string[]>([]);
  // Trial moderator — POST /users/:id/trial-moderator {days} sets role
  // moderator + trialModeratorUntil; the server demotes expired trials.
  const [trialDays, setTrialDays] = useState(7);
  const [trialBusy, setTrialBusy] = useState(false);

  // Power Checklist — the per-user moderator powers the admin ticks.
  // Loaded from the target's `permissions` array (admin view only) and
  // saved with admin-update; the server validates every key and enforces
  // them on every request. Default: all OFF for a new moderator.
  const [selectedPermissions, setSelectedPermissions] = useState<string[]>([]);

  // Profile tab — admin identity change (username + display name).
  // Admin-only in the UI and on the server endpoint; moderators keep
  // the read-only Identity grid and never see these controls.
  const [identityUsername, setIdentityUsername] = useState('');
  const [identityName, setIdentityName] = useState('');
  const [identityBusy, setIdentityBusy] = useState(false);
  const [identityMsg, setIdentityMsg] = useState('');

  // Profile tab — admin password change
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [confirmChangePassword, setConfirmChangePassword] = useState(false);
  const [changingPassword, setChangingPassword] = useState(false);

  // Wallet tab — per-field give/take amounts
  const [walletAmounts, setWalletAmounts] = useState<Record<string, string>>({});

  // Moderation tab
  const [banStates, setBanStates] = useState({
    fullBan: false,
    pmBan: false,
    shoutBan: false,
    chatBan: false,
    shadowBan: false,
  });
  const [strikes, setStrikes] = useState(0);
  const [activeSession, setActiveSession] = useState(false);
  const [systemNotice, setSystemNotice] = useState('');

  // History tab
  const [activityTimeline, setActivityTimeline] = useState<any[]>([]);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [userReports, setUserReports] = useState<any[]>([]);
  const [userAppeals, setUserAppeals] = useState<any[]>([]);

  // Admin identity comes from the real logged-in session (the server
  // derives the acting admin from the JWT anyway; these are only passed
  // through for the audit log display).
  const sessionAdmin = (() => {
    try { return JSON.parse(localStorage.getItem('user_session') || '{}'); } catch { return {}; }
  })();
  const adminId = sessionAdmin.id || 'admin_session';
  const adminName = sessionAdmin.name || sessionAdmin.username || 'System Moderator';

  // H-8 (defense in depth, same as AdminPanel): the link to this page is
  // staff-gated in UserProfile, but the route itself must also verify the
  // role live via /auth/me — a localStorage session proves nothing. The
  // server remains the real control; this only keeps non-staff out of
  // the UI. Profile Design 2026-12-07: moderators may now ENTER the page
  // (route + GET /:id/manage admit admin/moderator), but the admin-only
  // tools stay admin-only — the Roles tab, Change Password block,
  // Verified/Premium toggles, Gamified Badges, strike buttons and
  // restriction toggles are hidden for moderators, and the admin-update
  // / change-password endpoints 403 them server-side.
  useEffect(() => {
    fetch(`${API_BASE}/auth/me`, { headers: getAuthHeaders() })
      .then(async (res) => {
        if (!res.ok) throw new Error('Not authorized');
        const me = await res.json();
        if (me?.role !== 'admin' && me?.role !== 'moderator') throw new Error('Not staff');
        setIsAdmin(me?.role === 'admin');
      })
      .catch(() => navigate('/home'));
  }, []);

  const loadUser = async () => {
    if (!userId) return;
    try {
      // FIX (2026-12-01, "Edit This User" target broken): this raw fetch
      // sent no Authorization header, but GET /users/:userId requires
      // authenticateToken since the security hardening (H-7) — the same
      // bug PR #22 fixed in UserProfile. The server answered 401 and the
      // page showed "User not found" even when the link was reached.
      // Send the token (same PR #22 pattern); only a real 404 means the
      // user does not exist. No security fix weakened — the endpoint
      // stays authenticated.
      // Profile Design 2026-12-07: the full manage record comes from the
      // new GET /users/:id/manage (admin/moderator only) instead of the
      // public GET /:id, which withholds wallet/bans/permissions. A
      // normal user probing this page gets 403 from the endpoint — and
      // the route guard bounces them first.
      const res = await fetch(`${API_BASE}/users/${userId}/manage`, { headers: getAuthHeaders() });
      if (!res.ok) throw new Error('User not found');
      const userData = await res.json();

      setTargetUser(userData);
      setIdentityUsername(userData.username || '');
      setIdentityName(userData.name || '');
      setIdentityMsg('');
      setSelectedRole(userData.user_role || userData.role || 'user');
      setBadges(userData.badges || []);
      setSelectedPermissions(Array.isArray(userData.permissions) ? userData.permissions : []);
      setStrikes(userData.strikes || 0);
      setBanStates({
        fullBan: !!userData.isBanned,
        pmBan: !!userData.pmBan,
        shoutBan: !!userData.shoutBan,
        chatBan: !!userData.chatBan,
        shadowBan: !!userData.isShadowBanned,
      });
      // Profile Design 2026-12-07: the manage endpoint returns a
      // hasActiveSession boolean instead of the session token itself —
      // the token is never sent to the client.
      setActiveSession(!!userData.hasActiveSession);

      // Fetch activities
      const username = userData.username || userData.name;
      if (username) {
        const acts = await mongoService.getUserActivities(username);
        setActivityTimeline(acts);
      }
      setLoading(false);
    } catch (err) {
      console.error(err);
      setLoading(false);
    }
  };

  useEffect(() => {
    let active = true;
    (async () => { if (active) await loadUser(); })();
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  // History tab data — loaded when the tab opens.
  useEffect(() => {
    if (activeTab !== 'history' || !userId || !targetUser) return;
    mongoService.getUserAuditLogs(userId).then(setAuditLogs);
    fetchReports().then((all) => {
      setUserReports((all || []).filter((r: any) => r.targetId === targetUser.id));
    });
    fetchAppeals().then((all) => {
      setUserAppeals((all || []).filter((a: any) => a.userId === targetUser.id));
    });
  }, [activeTab, userId, targetUser]);

  // Small admin API helpers used only by this page (Phase 1 endpoints).
  // All send the Bearer token via getAuthHeaders(); failures return a
  // safe empty value so the page degrades instead of crashing.
  const fetchReports = async (): Promise<any[]> => {
    try {
      const res = await fetch(`${API_BASE}/reports`, { headers: getAuthHeaders() });
      if (!res.ok) return [];
      return await res.json();
    } catch { return []; }
  };

  const fetchAppeals = async (): Promise<any[]> => {
    try {
      const res = await fetch(`${API_BASE}/appeals`, { headers: getAuthHeaders() });
      if (!res.ok) return [];
      return await res.json();
    } catch { return []; }
  };

  // POST /users/:id/adjust-balance (Phase 1): signed delta, applied
  // atomically with a non-negative guard. Returns the server payload
  // ({ success, balances }) or null on failure.
  const adjustUserBalance = async (targetId: string, field: string, delta: number, reasonText: string): Promise<any | null> => {
    try {
      const res = await fetch(`${API_BASE}/users/${targetId}/adjust-balance`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ field, delta, reason: reasonText }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) return { error: data?.error || 'Failed to adjust balance.' };
      return data;
    } catch { return null; }
  };

  // Authed PATCH helper for the admin-only reports/appeals endpoints.
  const patchAdmin = async (path: string, body: any): Promise<boolean> => {
    try {
      const res = await fetch(`${API_BASE}${path}`, {
        method: 'PATCH',
        headers: getAuthHeaders(),
        body: JSON.stringify(body),
      });
      return res.ok;
    } catch { return false; }
  };

  const toastOk = (message: string) =>
    triggerToast({ id: `ok-${Date.now()}`, type: 'SYSTEM', message, senderId: 'sys', senderName: 'System', timestamp: Date.now(), isRead: true });
  const toastErr = (message: string) =>
    triggerToast({ id: `err-${Date.now()}`, type: 'SYSTEM', message, senderId: 'sys', senderName: 'System', timestamp: Date.now(), isRead: true });

  const requireReason = (): boolean => {
    if (!reason.trim()) {
      toastErr('Action Reason is required!');
      return false;
    }
    return true;
  };

  const handleAdminUpdate = async (updates: any) => {
    if (!requireReason()) return;
    // adminUpdateUser throws on failure (and returns the updated user),
    // so success is only toasted after it resolves.
    try {
      const res = await mongoService.adminUpdateUser(targetUser.id, updates, reason, adminId, adminName);
      if (res) {
        setTargetUser(res);
        // Keep the role highlight in sync — the old code only set it on
        // load, so the "current role" stayed stale after assigning one.
        setSelectedRole(res.user_role || res.role || 'user');
        setBanStates({
          fullBan: !!res.isBanned,
          pmBan: !!res.pmBan,
          shoutBan: !!res.shoutBan,
          chatBan: !!res.chatBan,
          shadowBan: !!res.isShadowBanned,
        });
        setStrikes(res.strikes || 0);
        setBadges(res.badges || []);
        setSelectedPermissions(Array.isArray(res.permissions) ? res.permissions : []);
      }
      toastOk('User updated successfully.');
      setReason(''); // clear reason
    } catch (err: any) {
      console.error(err);
      toastErr(`Failed to update user: ${err?.message || 'Unknown error'}`);
    }
  };

  // ── Roles ─────────────────────────────────────────────────────────────
  const assignRole = (tier: string) => handleAdminUpdate(rolePayloadForTier(tier));

  const setTrialModerator = async () => {
    if (!targetUser) return;
    const days = Math.max(1, Math.min(90, Math.floor(trialDays) || 7));
    setTrialBusy(true);
    try {
      const res: any = await profileApi.trialModerator(targetUser.id, days);
      const until = res?.trialModeratorUntil ?? res?.user?.trialModeratorUntil;
      if (until) setTargetUser((u: any) => u ? { ...u, role: 'moderator', trialModeratorUntil: until } : u);
      else {
        const fresh = await mongoService.getUser(targetUser.id);
        if (fresh) setTargetUser(fresh);
      }
      setSelectedRole('moderator');
      toastOk(`Trial moderator set for ${days} day${days === 1 ? '' : 's'}.`);
    } catch (err: any) {
      toastErr(`Failed to set trial moderator: ${err?.message || 'Unknown error'}`);
    } finally {
      setTrialBusy(false);
    }
  };

  const removeRole = async () => {
    if (!confirmRemoveRole) {
      setConfirmRemoveRole(true);
      return;
    }
    setConfirmRemoveRole(false);
    // Back to a normal user: BOTH fields — `role` is what the server
    // checks for admin/mod powers, `user_role` is the display tier.
    // The server bumps tokenVersion on a role change, so the user's
    // sessions are revoked immediately.
    await handleAdminUpdate({ role: 'user', user_role: 'user' });
  };

  const hasAnyRole = (targetUser?.role && targetUser.role !== 'user') || (targetUser?.user_role && targetUser.user_role !== 'user');

  // ── Power Checklist ───────────────────────────────────────────────
  // Tick/untick one power (local state only — nothing is saved until
  // "Save Powers" is tapped, and the server validates every key).
  const togglePermission = (key: string) => {
    setSelectedPermissions(prev =>
      prev.includes(key) ? prev.filter(k => k !== key) : [...prev, key]
    );
  };

  const savePermissions = async () => {
    // handleAdminUpdate requires the Action Reason and toasts on success.
    await handleAdminUpdate({ permissions: selectedPermissions });
  };

  // ── Admin identity change (Profile tab) ─────────────────────────────
  // POST /users/:id/admin-identity — admin only. The server validates
  // username format/uniqueness and display-name rules and writes the
  // AdminLog entry (old -> new); this form only collects the values.
  // The shared Action Reason is required, like every Manage mutation.
  const saveIdentity = async () => {
    if (!targetUser?.id || identityBusy) return;
    if (!requireReason()) return;
    const username = identityUsername.trim().toLowerCase();
    const name = identityName.trim();
    if (!username || !name) {
      toastErr('Username and display name are both required.');
      return;
    }
    if (username === (targetUser.username || '').toLowerCase() && name === (targetUser.name || '')) {
      toastErr('No identity changes to save.');
      return;
    }
    setIdentityBusy(true);
    setIdentityMsg('');
    try {
      const res = await fetch(`${API_BASE}/users/${targetUser.id}/admin-identity`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ username, name, reason: reason.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || 'Failed to change identity');
      const updated = data?.user || data;
      setTargetUser(updated);
      setIdentityUsername(updated.username || username);
      setIdentityName(updated.name || name);
      setIdentityMsg(`Saved — @${updated.username || username} · ${updated.name || name}.`);
      // If the admin edited their own account, keep the local session
      // label in sync (the JWT itself carries only the internal id).
      if (updated.id === adminId) {
        try {
          const session = JSON.parse(localStorage.getItem('user_session') || '{}');
          localStorage.setItem('user_session', JSON.stringify({ ...session, username: updated.username, name: updated.name }));
        } catch { /* session label refresh is best-effort */ }
      }
      toastOk('Username and display name updated.');
      setReason('');
    } catch (err: any) {
      console.error(err);
      setIdentityMsg(err?.message || 'Failed to change identity.');
      toastErr(err?.message || 'Failed to change identity.');
    } finally {
      setIdentityBusy(false);
    }
  };

  // ── Admin password change (Profile tab) ─────────────────────────────
  // POST /users/:id/change-password — admin only. Two-step confirm (same
  // pattern as Remove Role): first tap arms, second tap sends. The new
  // password is never stored anywhere client-side after the call, and the
  // shared Action Reason is required (audit log).
  const changeUserPassword = async () => {
    if (!requireReason()) return;
    if (newPassword.length < 10) {
      toastErr('New password must be at least 10 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      toastErr('New password and confirmation do not match.');
      return;
    }
    if (!confirmChangePassword) {
      setConfirmChangePassword(true);
      return;
    }
    setConfirmChangePassword(false);
    setChangingPassword(true);
    try {
      const res = await fetch(`${API_BASE}/users/${targetUser.id}/change-password`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ newPassword, reason: reason.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || 'Failed to change password');
      toastOk('Password changed. The user is logged out everywhere and will be asked to set their own password on next login.');
      setNewPassword('');
      setConfirmPassword('');
      setReason('');
    } catch (err: any) {
      console.error(err);
      toastErr(`Failed to change password: ${err?.message || 'Unknown error'}`);
    } finally {
      setChangingPassword(false);
    }
  };

  const handleToggleBadge = async (badgeId: string) => {
    if (!requireReason()) return;
    const hasBadge = badges.includes(badgeId);
    const updatedBadges = hasBadge
      ? badges.filter(b => b !== badgeId)
      : [...badges, badgeId];
    setBadges(updatedBadges);
    await handleAdminUpdate({ badges: updatedBadges });
  };

  const extendPremium = async () => {
    if (!requireReason()) return;
    const now = Date.now();
    const currentExpiry = targetUser.premiumExpiry || 0;
    const newExpiry = Math.max(now, currentExpiry) + 30 * 24 * 3600 * 1000;
    await handleAdminUpdate({ isPremium: true, premiumExpiry: newExpiry });
  };

  // ── Wallet ────────────────────────────────────────────────────────────
  const adjustBalance = async (field: string, sign: 1 | -1) => {
    // AP / Golden Balls / Taka give is Admin-only (server enforces too).
    const walletItem = WALLET_FIELDS.find((item) => item.field === field);
    if (walletItem?.adminOnlyGive && sign > 0 && !isAdmin) {
      toastErr(walletItem.adminOnlyNote || 'This can only be added by an Admin.');
      return;
    }
    if (!requireReason()) return;
    const amount = parseInt(walletAmounts[field] || '0', 10);
    if (!amount || amount <= 0) {
      toastErr('Enter an amount greater than 0.');
      return;
    }
    const res = await adjustUserBalance(targetUser.id, field, sign * amount, reason);
    if (res?.balances) {
      setTargetUser((prev: any) => (prev ? { ...prev, ...res.balances } : prev));
      toastOk(`${sign > 0 ? 'Gave' : 'Took'} ${amount} ${field}. New balance: ${res.balances[field]}.`);
      setWalletAmounts((prev) => ({ ...prev, [field]: '' }));
      setReason('');
    } else {
      toastErr(res?.error || 'Failed to adjust balance (insufficient balance or server error).');
    }
  };

  // ── Moderation ────────────────────────────────────────────────────────
  const handleToggleBan = async (key: string, dbField: string) => {
    if (!requireReason()) return;
    const isActive = (banStates as any)[key];
    const newState = !isActive;
    setBanStates(prev => ({ ...prev, [key]: newState }));
    await handleAdminUpdate({ [dbField]: newState });
  };

  // Strike via the dedicated endpoint (Phase 1): increments strikes
  // server-side, auto-bans at 3, logs to adminLogs and notifies the user.
  // The old code set strikes through admin-update, which logged the change
  // but never notified the user.
  const issueStrike = async () => {
    if (!requireReason()) return;
    const result = await mongoService.issueStrike(targetUser.id, reason);
    if (result) {
      setStrikes(result.strikes);
      setBanStates(prev => ({ ...prev, fullBan: result.banned || prev.fullBan }));
      setTargetUser((prev: any) => prev ? { ...prev, strikes: result.strikes, isBanned: result.banned || prev.isBanned } : prev);
      toastOk(result.banned ? 'Strike issued — user auto-banned at 3 strikes.' : `Strike issued (${result.strikes}/3).`);
      setReason('');
    } else {
      toastErr('Failed to issue strike.');
    }
  };

  const resetStrikes = async () => {
    if (!requireReason()) return;
    // admin-update allows `strikes`; setting 0 clears the count (the ban
    // itself is a separate flag — unban with the Full Ban toggle).
    await handleAdminUpdate({ strikes: 0 });
  };

  const forceLogout = async () => {
    if (!requireReason()) return;
    const success = await mongoService.forceLogoutUser(targetUser.id, reason, adminId, adminName);
    if (success) {
      setActiveSession(false);
      toastOk('User forcefully logged out.');
      setReason(''); // clear reason
    } else {
      toastErr('Failed to force logout.');
    }
  };

  const injectAlert = async () => {
    if (!systemNotice.trim()) return;
    const success = await mongoService.sendSystemNotice(targetUser.id, systemNotice);
    if (success) {
      setSystemNotice('');
      toastOk('System alert injected successfully.');
    } else {
      toastErr('Failed to send system notice.');
    }
  };

  // ── History ───────────────────────────────────────────────────────────
  const decideReport = async (reportId: string, status: 'resolved' | 'dismissed') => {
    const ok = await patchAdmin(`/reports/${reportId}`, { status });
    if (ok) {
      setUserReports((prev) => prev.map((r: any) => (r.id === reportId ? { ...r, status } : r)));
      toastOk(`Report ${status}.`);
    } else {
      toastErr('Failed to update report.');
    }
  };

  const decideAppeal = async (appealId: string, status: 'approved' | 'rejected') => {
    const ok = await patchAdmin(`/appeals/${appealId}`, { status, note: reason || undefined });
    if (ok) {
      setUserAppeals((prev) => prev.map((a: any) => (a.id === appealId ? { ...a, status } : a)));
      toastOk(status === 'approved' ? 'Appeal approved — user unbanned, strikes reset.' : 'Appeal rejected.');
      if (status === 'approved') await loadUser();
    } else {
      toastErr('Failed to decide appeal.');
    }
  };

  function timeAgo(ts: number) {
    if (!ts) return 'Unknown';
    const s = Math.floor((Date.now() - ts) / 1000);
    if (s < 60) return 'Just now';
    if (s < 3600) return `${Math.floor(s / 60)}m ago`;
    if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
    return `${Math.floor(s / 86400)}d ago`;
  }

  function formatTime(seconds: number) {
    if (!seconds) return '0m';
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    if (h > 0) return `${h}h ${m}m`;
    return `${m}m`;
  }

  function formatDate(ts: number) {
    if (!ts) return '—';
    return new Date(ts).toLocaleDateString();
  }

  if (loading) {
    return <div className="min-h-screen bg-[#f0f7ff] flex items-center justify-center text-slate-900 font-black animate-pulse">LOADING USER DATA...</div>;
  }

  if (!targetUser) {
    return (
      <div className="min-h-screen bg-[#f0f7ff] flex flex-col items-center justify-center text-slate-900 gap-4">
        <h2 className="text-xl font-black text-red-500">USER NOT FOUND</h2>
        <Link to="/admin" className="px-4 py-2 bg-blue-100 rounded-xl hover:bg-blue-100 transition-all">Go Back</Link>
      </div>
    );
  }

  const currentTier = targetUser.user_role || targetUser.role || 'user';
  const currentRole = targetUser.role || 'user';
  const premiumActive = isPremiumActive(targetUser);

  return (
    <div className="min-h-screen bg-[#f0f7ff] text-slate-900 pb-12 font-inter w-full overflow-x-hidden text-sm sm:text-base">

      {/* HEADER SECTION — clean white header, same pattern as the other redesigns */}
      <header className="bg-white border-b border-[#cfe0f5] px-4 pt-6 pb-5">
        <div className="max-w-4xl mx-auto">
          <button onClick={() => navigate('/admin')} className="text-blue-600 text-sm font-bold mb-2 hover:underline">← Back to Admin Panel</button>
          <p className="text-blue-600 text-xs font-black uppercase tracking-widest">FriendsBD · Manage User</p>
          <h1 className="text-xl sm:text-3xl font-black text-[#1e3a8a] mt-1">Edit User</h1>
          <p className="text-slate-500 text-sm mt-1">Managing <span className="text-blue-600 font-bold">@{targetUser.username || targetUser.name}</span> — every change is saved to the server and written to the audit log.</p>
        </div>
      </header>

      {/* MAIN CONTAINER */}
      <div className="px-4 mt-5 space-y-5 relative z-10 max-w-4xl mx-auto w-full">

        {/* TARGET USER PROFILE CARD (Always Visible) */}
        <div className="bg-white border border-[#cfe0f5] rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center gap-4 shadow-sm">
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <img src={targetUser.avatar} alt="avatar" className="w-14 h-14 shrink-0 rounded-full object-cover border border-[#cfe0f5]" />
            <div className="min-w-0">
              <h3 className="text-lg sm:text-xl font-black text-slate-900 flex flex-wrap items-center gap-2">
                @{targetUser.username || targetUser.name}
                {targetUser.isBanned || targetUser.strikes >= 3 ? (
                  <span className="text-xs bg-red-500/20 text-red-600 font-black px-2.5 py-1 rounded-full uppercase">Banned</span>
                ) : (
                  <span className="text-xs bg-emerald-500/20 text-emerald-600 font-black px-2.5 py-1 rounded-full uppercase">Clean</span>
                )}
                {premiumActive && (
                  <span className="text-xs bg-amber-500/20 text-amber-700 font-black px-2.5 py-1 rounded-full uppercase">👑 Premium</span>
                )}
                {targetUser.isVerified && (
                  <span className="text-xs bg-blue-500/20 text-blue-700 font-black px-2.5 py-1 rounded-full uppercase">✓ Verified</span>
                )}
              </h3>
              <p className="text-sm text-slate-500 font-mono mt-1 truncate">ID: {formatSerialUserId(targetUser.userId)}</p>
              <p className="text-sm text-slate-500 mt-0.5">
                Role: <span className="font-bold text-slate-900">{currentRole}</span>
                {' · '}Tier: <span className="font-bold text-slate-900">{currentTier}</span>
                {targetUser.premiumExpiry ? ` · Premium until ${formatDate(targetUser.premiumExpiry)}` : ''}
              </p>
            </div>
          </div>
          <Link to={`/profile/${targetUser.username || targetUser.id}`} className="shrink-0 px-4 py-2 bg-blue-50 border border-[#cfe0f5] text-blue-700 font-bold text-sm rounded-xl hover:bg-blue-100 text-center">
            View Profile →
          </Link>
        </div>

        {/* ACTION REASON — required for all modifications, always visible */}
        <div className="bg-white border border-amber-500/30 rounded-2xl p-4 sm:p-5 space-y-3 shadow-sm">
          <label className="text-sm sm:text-base font-black text-amber-600 uppercase tracking-wider flex items-center gap-2">
            ⚠️ Action Reason <span className="text-red-500 text-xs sm:text-sm">(Required for all modifications)</span>
          </label>
          <input
            type="text"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Provide a valid reason for auditing logs (e.g. 'Spamming in shoutbox')..."
            className="w-full bg-[#f0f7ff] border border-[#cfe0f5] focus:border-amber-500/50 rounded-xl px-4 py-3.5 text-base sm:text-lg text-slate-900 placeholder-slate-400/60 outline-none transition-all font-medium"
          />
        </div>

        {/* TAB BAR */}
        <div className="flex gap-2 bg-white border border-[#cfe0f5] p-1.5 rounded-2xl relative z-20 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {visibleTabs.map((tab) => (
            <button
              key={tab.id}
              data-manage-tab={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`shrink-0 whitespace-nowrap min-h-[44px] py-2.5 px-3 text-sm sm:text-base font-black rounded-xl text-center transition-all ${activeTab === tab.id ? 'bg-blue-600 text-white shadow-lg' : 'text-slate-500 hover:text-slate-900 hover:bg-blue-50'}`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <AnimatePresence mode="wait">

          {/* =========================================
              PROFILE TAB
          ========================================= */}
          {activeTab === 'profile' && (
            <motion.div
              key="profile"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              transition={{ duration: 0.2 }}
              className="space-y-5"
            >
              {/* Identity */}
              <div className="bg-white border border-[#cfe0f5] rounded-2xl p-4 sm:p-5 space-y-4">
                <h4 className="text-sm sm:text-base font-black text-slate-500 uppercase tracking-widest">👤 Identity</h4>
                <div className="grid grid-cols-2 gap-2.5 sm:gap-3 text-sm">
                  {[
                    { label: 'Name', value: targetUser.name || '—' },
                    { label: 'Username', value: targetUser.username ? `@${targetUser.username}` : '—' },
                    { label: 'Email', value: targetUser.email || '—' },
                    { label: 'User ID', value: formatSerialUserId(targetUser.userId) },
                    { label: 'Joined', value: formatDate(targetUser.createdAt) },
                    { label: 'Country', value: targetUser.fromCountry || targetUser.country || '—' },
                    { label: 'Gender', value: targetUser.gender || '—' },
                    { label: 'Location', value: targetUser.currentLocation || '—' },
                    { label: 'Education', value: targetUser.education || '—' },
                    { label: 'Work', value: targetUser.work || '—' },
                  ].map((row) => (
                    <div key={row.label} className="bg-[#f0f7ff] border border-[#cfe0f5] rounded-xl px-3 py-3 sm:px-4 min-w-0">
                      <p className="text-xs font-bold text-slate-400 uppercase tracking-wider">{row.label}</p>
                      <p className="font-bold text-slate-900 mt-0.5 break-words">{row.value}</p>
                    </div>
                  ))}
                </div>
                {targetUser.bio && (
                  <div className="bg-[#f0f7ff] border border-[#cfe0f5] rounded-xl px-4 py-3">
                    <p className="text-xs font-bold text-slate-400 uppercase tracking-wider">Bio</p>
                    <p className="font-medium text-slate-900 mt-0.5">{targetUser.bio}</p>
                  </div>
                )}
                {targetUser.customStatus && (
                  <div className="bg-[#f0f7ff] border border-[#cfe0f5] rounded-xl px-4 py-3">
                    <p className="text-xs font-bold text-slate-400 uppercase tracking-wider">Custom Status</p>
                    <p className="font-medium text-slate-900 mt-0.5">{targetUser.customStatus}</p>
                  </div>
                )}
              </div>

              {/* Admin identity edit — admin only; moderators never see
                  these controls and the endpoint 403s them. */}
              {isAdmin && (
                <div className="bg-white border border-blue-500/30 rounded-2xl p-4 sm:p-5 space-y-4">
                  <h4 className="text-sm sm:text-base font-black text-slate-500 uppercase tracking-widest">✏️ Change Username &amp; Display Name</h4>
                  <p className="text-sm text-slate-500">
                    Admin can change any user's username and display name here. Username must be 3–20 characters (letters, numbers and underscore only) and unique; it is stored lowercase. The change is written to the audit log with the Action Reason above.
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="text-xs font-bold text-slate-400 uppercase tracking-wider" htmlFor="manage-identity-username">Username</label>
                      <div className="mt-1 flex items-center bg-[#f0f7ff] border border-[#cfe0f5] focus-within:border-blue-500 rounded-xl px-4">
                        <span className="text-slate-400 font-black">@</span>
                        <input
                          id="manage-identity-username"
                          type="text"
                          value={identityUsername}
                          onChange={(e) => { setIdentityUsername(e.target.value); setIdentityMsg(''); }}
                          placeholder="username"
                          autoComplete="off"
                          maxLength={20}
                          className="w-full bg-transparent py-3 pl-1 text-base text-slate-900 placeholder-slate-400/60 outline-none font-medium"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="text-xs font-bold text-slate-400 uppercase tracking-wider" htmlFor="manage-identity-name">Display Name</label>
                      <input
                        id="manage-identity-name"
                        type="text"
                        value={identityName}
                        onChange={(e) => { setIdentityName(e.target.value); setIdentityMsg(''); }}
                        placeholder="Display name"
                        autoComplete="off"
                        maxLength={100}
                        className="mt-1 w-full bg-[#f0f7ff] border border-[#cfe0f5] focus:border-blue-500 rounded-xl px-4 py-3 text-base text-slate-900 placeholder-slate-400/60 outline-none font-medium"
                      />
                    </div>
                  </div>
                  {identityMsg && <p className="text-sm font-bold text-slate-600">{identityMsg}</p>}
                  <button
                    onClick={saveIdentity}
                    disabled={identityBusy}
                    className="w-full sm:w-auto px-5 py-3 min-h-[44px] rounded-xl font-black text-sm uppercase tracking-wider transition-all active:scale-95 disabled:opacity-50 bg-blue-600 text-white shadow-lg hover:bg-blue-500"
                  >
                    {identityBusy ? 'Saving…' : 'Save Username & Display Name'}
                  </button>
                </div>
              )}

              {/* Engagement stats */}
              <div className="bg-white border border-[#cfe0f5] rounded-2xl p-4 sm:p-5 space-y-4">
                <h4 className="text-sm sm:text-base font-black text-slate-500 uppercase tracking-widest">📈 Engagement</h4>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                  <div className="bg-[#f0f7ff] border border-[#cfe0f5] rounded-xl p-4">
                    <p className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-1">Avg Online/Day</p>
                    <p className="text-xl font-black text-slate-900">{formatTime(targetUser.todayOnlineTime || 0)}</p>
                  </div>
                  <div className="bg-[#f0f7ff] border border-[#cfe0f5] rounded-xl p-4">
                    <p className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-1">Total Online</p>
                    <p className="text-xl font-black text-slate-900">{formatTime(targetUser.totalOnlineTime || 0)}</p>
                  </div>
                  <div className="bg-[#f0f7ff] border border-[#cfe0f5] rounded-xl p-4">
                    <p className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-1">Badge</p>
                    <p className="text-xl font-black text-blue-600">{xpBadgeName(targetUser.points)}</p>
                  </div>
                  <div className="bg-[#f0f7ff] border border-[#cfe0f5] rounded-xl p-4">
                    <p className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-1">Points</p>
                    {/* AUDIT-B: raw toLocaleString() printed stored float
                        residue — round on display via formatBalance. */}
                    <p className="text-xl font-black text-amber-600">{formatBalance(targetUser.points || 0)}</p>
                  </div>
                  <div className="bg-[#f0f7ff] border border-[#cfe0f5] rounded-xl p-4">
                    <p className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-1">Followers</p>
                    <p className="text-xl font-black text-slate-900">{targetUser.followers?.length || 0}</p>
                  </div>
                  <div className="bg-[#f0f7ff] border border-[#cfe0f5] rounded-xl p-4">
                    <p className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-1">Following</p>
                    <p className="text-xl font-black text-slate-900">{targetUser.following?.length || 0}</p>
                  </div>
                </div>
              </div>

              {/* Change Password (admin only — moderators see the page but not this block) */}
              {isAdmin && (
              <div className="bg-white border border-red-500/30 rounded-2xl p-4 sm:p-5 space-y-4">
                <h4 className="text-sm sm:text-base font-black text-slate-500 uppercase tracking-widest">🔑 Change Password</h4>
                <p className="text-sm text-slate-500">
                  Set a new password for <span className="font-bold text-slate-900">@{targetUser.username || targetUser.name}</span>. The old password is never shown — it is stored hashed and nobody can see it. After the change the user is logged out on all devices and will be asked to set their own password at next login.
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs font-bold text-slate-400 uppercase tracking-wider">New password</label>
                    <input
                      type="password"
                      value={newPassword}
                      onChange={(e) => { setNewPassword(e.target.value); setConfirmChangePassword(false); }}
                      placeholder="At least 10 characters"
                      autoComplete="new-password"
                      className="mt-1 w-full bg-[#f0f7ff] border border-[#cfe0f5] focus:border-blue-500 rounded-xl px-4 py-3 text-base text-slate-900 placeholder-slate-400/60 outline-none font-medium"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-bold text-slate-400 uppercase tracking-wider">Confirm new password</label>
                    <input
                      type="password"
                      value={confirmPassword}
                      onChange={(e) => { setConfirmPassword(e.target.value); setConfirmChangePassword(false); }}
                      placeholder="Repeat the new password"
                      autoComplete="new-password"
                      className="mt-1 w-full bg-[#f0f7ff] border border-[#cfe0f5] focus:border-blue-500 rounded-xl px-4 py-3 text-base text-slate-900 placeholder-slate-400/60 outline-none font-medium"
                    />
                  </div>
                </div>
                <button
                  onClick={changeUserPassword}
                  disabled={changingPassword}
                  className={`w-full sm:w-auto px-5 py-3 min-h-[44px] rounded-xl font-black text-sm uppercase tracking-wider transition-all active:scale-95 disabled:opacity-50 ${confirmChangePassword ? 'bg-red-600 text-white shadow-lg' : 'bg-red-500/10 border border-red-500/50 text-red-600 hover:bg-red-500/20'}`}
                >
                  {changingPassword ? 'Changing…' : confirmChangePassword ? '⚠️ Tap again to confirm password change' : '🔑 Change Password'}
                </button>
                <p className="text-xs text-slate-400">Requires an Action Reason above (written to the audit log). To change your own password, use Settings instead.</p>
              </div>
              )}
            </motion.div>
          )}

          {/* =========================================
              ROLES & PERMISSIONS TAB — admin only. The tab bar already
              hides it from moderators; the isAdmin guard here is
              defense in depth so the content can never render for a
              moderator even if activeTab is forced to 'roles'.
          ========================================= */}
          {activeTab === 'roles' && isAdmin && (
            <motion.div
              key="roles"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              transition={{ duration: 0.2 }}
              className="space-y-5"
            >
              {/* Current role + Remove */}
              <div className="bg-white border border-[#cfe0f5] rounded-2xl p-4 sm:p-5 space-y-3">
                <h4 className="text-sm sm:text-base font-black text-slate-500 uppercase tracking-widest">🎖️ Current Role</h4>
                <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                  <div className="flex-1 bg-[#f0f7ff] border border-[#cfe0f5] rounded-xl px-4 py-3">
                    <p className="text-xs font-bold text-slate-400 uppercase tracking-wider">Auth role · Tier</p>
                    <p className="font-black text-slate-900 text-lg mt-0.5">{currentRole} · {currentTier}</p>
                    <p className="text-xs text-slate-500 mt-1">
                      Moderation tiers also set the auth role, so the powers work server-side — a tier alone is only a label.
                    </p>
                  </div>
                  {hasAnyRole ? (
                    <button
                      onClick={removeRole}
                      className={`shrink-0 px-5 py-3 rounded-xl font-black text-sm uppercase tracking-wider transition-all active:scale-95 ${confirmRemoveRole ? 'bg-red-600 text-white shadow-lg' : 'bg-red-500/10 border border-red-500/50 text-red-600 hover:bg-red-500/20'}`}
                    >
                      {confirmRemoveRole ? '⚠️ Tap again to confirm removal' : '🗑️ Remove Role'}
                    </button>
                  ) : (
                    <span className="shrink-0 px-4 py-3 rounded-xl bg-blue-50 text-slate-500 font-bold text-sm">Normal user — no role to remove</span>
                  )}
                </div>
              </div>

              {/* Trial moderator — time-boxed moderator role. The server
                  demotes the user when trialModeratorUntil passes. */}
              <div className="bg-white border border-[#cfe0f5] rounded-2xl p-4 sm:p-5 space-y-3">
                <h4 className="text-sm sm:text-base font-black text-slate-500 uppercase tracking-widest">⏳ Trial Moderator</h4>
                {targetUser?.trialModeratorUntil && targetUser.trialModeratorUntil > Date.now() ? (
                  <p className="text-sm font-bold text-amber-700 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">
                    Trial active — {Math.ceil((targetUser.trialModeratorUntil - Date.now()) / 86400000)} day(s) left (until {new Date(targetUser.trialModeratorUntil).toLocaleDateString()}).
                  </p>
                ) : targetUser?.trialModeratorUntil ? (
                  <p className="text-sm font-bold text-slate-500 bg-[#f0f7ff] border border-[#cfe0f5] rounded-xl px-3 py-2">
                    Trial expired {new Date(targetUser.trialModeratorUntil).toLocaleDateString()} — the server demotes expired trials to user.
                  </p>
                ) : (
                  <p className="text-sm text-slate-500">Not a trial moderator. Set a trial to give moderator powers for a limited number of days.</p>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  <label className="text-sm font-bold text-slate-500" htmlFor="trial-days">Days</label>
                  <input id="trial-days" type="number" min={1} max={90} value={trialDays} onChange={e => setTrialDays(Number(e.target.value))}
                    className="w-24 bg-white border border-[#cfe0f5] rounded-xl px-3 py-2.5 min-h-[44px] text-sm outline-none focus:border-[#2563eb]" />
                  <button onClick={setTrialModerator} disabled={trialBusy}
                    className="px-5 py-2.5 min-h-[44px] rounded-xl bg-[#2563eb] text-white font-black text-sm uppercase tracking-wider disabled:opacity-50">
                    {trialBusy ? 'Setting…' : 'Set Trial Moderator'}
                  </button>
                </div>
              </div>

              {/* Role tier groups */}
              {ROLE_TIERS.map((group) => (
                <div key={group.group} className="bg-white border border-[#cfe0f5] rounded-2xl p-4 sm:p-5 space-y-4">
                  <h4 className="text-sm sm:text-base font-black text-slate-500 uppercase tracking-widest">{group.group}</h4>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                    {group.roles.map((role) => (
                      <button
                        key={role.id}
                        onClick={() => assignRole(role.id)}
                        className={`min-h-[44px] py-2.5 px-3 rounded-xl text-sm font-black uppercase tracking-wider transition-all border ${
                          selectedRole === role.id
                            ? 'bg-blue-600 text-white border-blue-600 shadow-lg'
                            : 'bg-[#f0f7ff] text-slate-500 border-[#cfe0f5] hover:bg-blue-50'
                        }`}
                      >
                        {role.label}
                      </button>
                    ))}
                  </div>
                </div>
              ))}

              {/* ── Power Checklist (moderators only) ──
                  Admin ticks exactly what this moderator may do. New
                  moderators start with everything OFF. The server
                  enforces these on every request — unticking a box takes
                  effect immediately, no re-login needed for enforcement
                  (the moderator's own UI picks it up at next login). */}
              {currentRole === 'moderator' && (
                <div className="bg-white border border-[#2563eb]/40 rounded-2xl p-4 sm:p-5 space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h4 className="text-sm sm:text-base font-black text-slate-500 uppercase tracking-widest">✅ Power Checklist</h4>
                      <p className="text-xs sm:text-sm text-slate-500 mt-1">
                        Tick what <span className="font-bold text-slate-900">@{targetUser.username || targetUser.name}</span> may do.
                        Unticked powers are blocked server-side (403). {selectedPermissions.length} of {PERMISSION_GROUPS.flatMap(g => g.keys).length} powers on.
                      </p>
                    </div>
                    <div className="flex gap-2 shrink-0">
                      <button
                        onClick={() => setSelectedPermissions(PERMISSION_GROUPS.flatMap(g => g.keys.map(k => k.key)))}
                        className="min-h-[44px] px-4 py-2 rounded-xl bg-blue-50 border border-[#cfe0f5] text-blue-700 font-black text-xs sm:text-sm hover:bg-blue-100"
                      >
                        Select all
                      </button>
                      <button
                        onClick={() => setSelectedPermissions([])}
                        className="min-h-[44px] px-4 py-2 rounded-xl bg-blue-50 border border-[#cfe0f5] text-slate-500 font-black text-xs sm:text-sm hover:bg-blue-100"
                      >
                        Clear all
                      </button>
                    </div>
                  </div>
                  {PERMISSION_GROUPS.map((group) => (
                    <div key={group.id}>
                      <p className="text-xs font-black text-slate-400 uppercase tracking-widest mb-2">{group.label}</p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        {group.keys.map((perm) => {
                          const on = selectedPermissions.includes(perm.key);
                          return (
                            <button
                              key={perm.key}
                              onClick={() => togglePermission(perm.key)}
                              aria-pressed={on}
                              className={`min-h-[44px] px-4 py-2.5 rounded-xl text-left flex items-center gap-3 transition-all border ${
                                on
                                  ? 'bg-blue-600 text-white border-blue-600 shadow-lg'
                                  : 'bg-[#f0f7ff] text-slate-500 border-[#cfe0f5] hover:bg-blue-50'
                              }`}
                            >
                              <span className={`shrink-0 w-6 h-6 rounded-md flex items-center justify-center text-sm font-black ${on ? 'bg-white text-blue-600' : 'bg-white border border-[#cfe0f5] text-transparent'}`}>✓</span>
                              <span className="min-w-0">
                                <span className="block text-sm font-black">{perm.label}</span>
                                <span className={`block text-xs font-medium ${on ? 'text-blue-100' : 'text-slate-400'}`}>{perm.desc}</span>
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                  <button
                    onClick={savePermissions}
                    className="w-full min-h-[44px] py-3 rounded-xl bg-blue-600 text-white font-black text-sm uppercase tracking-wider shadow-lg hover:bg-blue-700 active:scale-[0.99] transition-all"
                  >
                    💾 Save Powers ({selectedPermissions.length} on)
                  </button>
                  <p className="text-xs text-slate-400">Saving needs an Action Reason above (written to the audit log).</p>
                </div>
              )}
              {currentRole === 'admin' && (
                <div className="bg-white border border-amber-500/30 rounded-2xl p-4 sm:p-5">
                  <h4 className="text-sm sm:text-base font-black text-slate-500 uppercase tracking-widest">👑 Admin Powers</h4>
                  <p className="text-sm text-slate-500 mt-1">Admins hold every power automatically — no checklist needed for this user.</p>
                </div>
              )}

              {/* Account status: Verify / Premium — admin only (2026-12-10):
                  both toggles call the admin-only admin-update endpoint,
                  so moderators must not see the option at all. */}
              {isAdmin && (
              <div className="bg-white border border-[#cfe0f5] rounded-2xl p-4 sm:p-5 space-y-4">
                <h4 className="text-sm sm:text-base font-black text-slate-500 uppercase tracking-widest">✅ Account Status</h4>
                <div className="space-y-3">
                  <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between bg-[#f0f7ff] border border-[#cfe0f5] rounded-xl px-4 py-3">
                    <div>
                      <p className="font-bold text-slate-900">Verified badge</p>
                      <p className="text-xs text-slate-500">Shows the ✓ Verified badge on the profile.</p>
                    </div>
                    <button
                      onClick={() => handleAdminUpdate({ isVerified: !targetUser.isVerified })}
                      className={`shrink-0 px-4 py-2 rounded-xl font-black text-sm transition-all ${targetUser.isVerified ? 'bg-blue-600 text-white' : 'bg-blue-100 text-slate-500'}`}
                    >
                      {targetUser.isVerified ? 'ON' : 'OFF'}
                    </button>
                  </div>
                  <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between bg-[#f0f7ff] border border-[#cfe0f5] rounded-xl px-4 py-3">
                    <div>
                      <p className="font-bold text-slate-900">Premium</p>
                      <p className="text-xs text-slate-500">
                        {premiumActive ? (targetUser.premiumExpiry ? `Active until ${formatDate(targetUser.premiumExpiry)}` : 'Active — no expiry date.') : 'Not premium.'}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2 shrink-0">
                      {premiumActive && (
                        <button onClick={extendPremium} className="px-4 py-2 rounded-xl font-black text-sm bg-amber-500/10 border border-amber-500/50 text-amber-700 hover:bg-amber-500/20">
                          +30 days
                        </button>
                      )}
                      <button
                        onClick={() => handleAdminUpdate(premiumActive ? { isPremium: false, premiumExpiry: 0 } : { isPremium: true, premiumExpiry: Date.now() + 30 * 24 * 3600 * 1000 })}
                        className={`px-4 py-2 rounded-xl font-black text-sm transition-all ${premiumActive ? 'bg-amber-500 text-white' : 'bg-blue-100 text-slate-500'}`}
                      >
                        {premiumActive ? 'ON' : 'OFF'}
                      </button>
                    </div>
                  </div>
                </div>
                <p className="text-xs text-slate-400">Premium ON grants 30 days by default. Use +30 days to extend an active Premium.</p>
              </div>
              )}

              {/* Template Shop (2026-12-10): admin grant — add a template
                  category or the All Package to this user, FREE (no RP/GC),
                  valid 30 days. Admin-only: moderators never see this card,
                  and the server 403s non-admin grant calls. */}
              {isAdmin && (
                <div className="bg-white border border-[#cfe0f5] rounded-2xl p-4 sm:p-5 space-y-3">
                  <h4 className="text-sm sm:text-base font-black text-[#1e3a8a] uppercase tracking-widest">🎨 Grant Templates</h4>
                  <p className="text-xs text-slate-500">Free for this user — no RP or GC charged. Valid 30 days from the grant; you can grant again after expiry. Logged in the Admin Log.</p>
                  <div className="flex flex-wrap gap-2">
                    {(Object.keys(TEMPLATE_CATEGORY_PRICES) as Exclude<TemplateCategory, 'all'>[]).map((cat) => (
                      <button
                        key={cat}
                        disabled={grantBusy !== null}
                        onClick={() => handleGrantTemplate(cat)}
                        className="px-3.5 py-2.5 rounded-xl bg-[#2563eb] text-white text-xs font-black disabled:opacity-50"
                      >
                        {grantBusy === cat ? 'Granting…' : `Grant ${TEMPLATE_CATEGORY_PRICES[cat].label}`}
                      </button>
                    ))}
                    <button
                      disabled={grantBusy !== null}
                      onClick={() => handleGrantTemplate('all')}
                      className="px-3.5 py-2.5 rounded-xl bg-amber-400 text-amber-900 text-xs font-black disabled:opacity-50"
                    >
                      {grantBusy === 'all' ? 'Granting…' : `Grant All Package (${TEMPLATE_ALL_PACKAGE.rp} RP value)`}
                    </button>
                  </div>
                  {grantMsg && <p className="text-xs font-bold text-emerald-700">{grantMsg}</p>}
                </div>
              )}

              {/* Gamified badges — admin only (2026-12-10): badge toggles
                  call the admin-only admin-update endpoint. */}
              {isAdmin && (
              <div className="bg-white border border-emerald-500/20 rounded-2xl p-4 sm:p-5 space-y-4">
                <h4 className="text-sm sm:text-base font-black text-emerald-600 uppercase tracking-widest">🎮 Gamified Badges</h4>
                <div className="grid grid-cols-2 gap-2.5">
                  {[
                    { id: 'prediction_master', label: '🔮 Prediction Master' },
                    { id: 'league_champion', label: '🥇 League Champion' },
                    { id: 'shout_king', label: '💥 Shout King' },
                    { id: 'night_owl', label: '🌙 Night Owl' },
                    { id: 'coin_tycoon', label: '💎 Coin Tycoon' },
                    { id: 'verified_merchant', label: '🛡️ Verified Merchant' },
                  ].map((badge) => {
                    const isActive = badges.includes(badge.id);
                    return (
                      <button
                        key={badge.id}
                        onClick={() => handleToggleBadge(badge.id)}
                        className={`min-h-[44px] py-2.5 px-3 rounded-xl text-sm font-black transition-all border flex flex-col items-center justify-center gap-1 ${
                          isActive
                            ? 'bg-emerald-600/20 text-emerald-600 border-emerald-500/50'
                            : 'bg-[#f0f7ff] text-slate-400 border-[#cfe0f5] hover:border-emerald-500/30 hover:text-emerald-600/60'
                        }`}
                      >
                        <span>{badge.label}</span>
                        <span className={`text-[10px] sm:text-xs uppercase tracking-widest px-2 py-0.5 rounded-full ${isActive ? 'bg-emerald-500 text-white' : 'bg-blue-100'}`}>
                          {isActive ? 'ENABLED' : 'DISABLED'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
              )}
            </motion.div>
          )}

          {/* =========================================
              WALLET & COINS TAB
          ========================================= */}
          {activeTab === 'wallet' && (
            <motion.div
              key="wallet"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              transition={{ duration: 0.2 }}
              className="space-y-5"
            >
              <div className="bg-white border border-[#cfe0f5] rounded-2xl p-4 sm:p-5 space-y-4">
                <h4 className="text-sm sm:text-base font-black text-slate-500 uppercase tracking-widest">💰 Wallet &amp; Coins — Give / Take</h4>
                <p className="text-xs sm:text-sm text-slate-500">
                  Amounts are applied as atomic deltas on the server (never below zero) and written to the audit log. Use Give to reward, Take to deduct.
                </p>
                {/* Mobile redesign (approved preview 2026-12-13): one
                    currency per row, full-width card, so amount + Give +
                    Take always fit inside the card (the old sm 2-column
                    grid squeezed cards and cut the Take button off).
                    Two columns return at lg (PC), layout there unchanged. */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  {WALLET_FIELDS.map((item) => (
                    <div key={item.field} className="bg-[#f0f7ff] border border-[#cfe0f5] rounded-xl p-4 space-y-3 min-w-0">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-sm font-bold text-slate-600">{item.label}</span>
                        {/* AUDIT-B: raw toLocaleString() printed stored
                            float residue (e.g. 125.89999999999998) — all
                            balances go through formatBalance. Reputation
                            has no awarding source, so 0 renders as "—". */}
                        <span className="text-lg font-black text-slate-900 font-mono">{item.field === 'reputation_points' ? formatReputation(targetUser[item.key]) : formatBalance(targetUser[item.key])}</span>
                      </div>
                      <div className="flex gap-2 min-w-0">
                        <input
                          type="number"
                          min="1"
                          value={walletAmounts[item.field] || ''}
                          onChange={(e) => setWalletAmounts((prev) => ({ ...prev, [item.field]: e.target.value }))}
                          placeholder="Amount"
                          className="flex-1 w-0 min-w-0 min-h-[44px] bg-white border border-[#cfe0f5] rounded-xl px-3 py-2.5 text-base text-slate-900 font-mono outline-none"
                        />
                        {item.adminOnlyGive && !isAdmin ? (
                          <button disabled title={item.adminOnlyNote} className="bg-slate-200 text-slate-400 font-black text-sm px-3 sm:px-4 min-h-[44px] rounded-xl shrink-0 whitespace-nowrap cursor-not-allowed">
                            + Give
                          </button>
                        ) : (
                          <button onClick={() => adjustBalance(item.field, 1)} className="bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white font-black text-sm px-3 sm:px-4 min-h-[44px] rounded-xl shrink-0 whitespace-nowrap transition-all">
                            + Give
                          </button>
                        )}
                        <button onClick={() => adjustBalance(item.field, -1)} className="bg-red-500/10 hover:bg-red-500/20 border border-red-500/50 text-red-600 font-black text-sm px-3 sm:px-4 min-h-[44px] rounded-xl shrink-0 whitespace-nowrap transition-all">
                          − Take
                        </button>
                      </div>
                      {item.adminOnlyGive && !isAdmin && (
                        <p className="text-xs font-bold text-slate-400">{item.adminOnlyNote}</p>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </motion.div>
          )}

          {/* =========================================
              MODERATION TAB
          ========================================= */}
          {activeTab === 'moderation' && (
            <motion.div
              key="moderation"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              transition={{ duration: 0.2 }}
              className="space-y-5"
            >
              {/* Sessions */}
              <div className="bg-white border border-[#cfe0f5] rounded-2xl p-4 sm:p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <h4 className="text-sm sm:text-base font-black text-slate-500 uppercase tracking-widest">📱 Active Sessions</h4>
                  <button onClick={forceLogout} className="bg-red-500/10 hover:bg-red-500/20 border border-red-500/50 text-red-600 font-black text-sm uppercase tracking-wider py-2.5 px-4 rounded-xl active:scale-95 transition-all w-full sm:w-auto">
                    Force Logout All
                  </button>
                </div>
                {activeSession ? (
                  <div className="bg-[#f0f7ff] border border-[#cfe0f5] rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <p className="text-sm sm:text-base font-bold text-slate-900 flex items-center gap-2">
                        Primary Session
                        <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                      </p>
                      <p className="text-xs sm:text-sm font-medium text-slate-400 mt-1">Logged in via Auth Token — force logout revokes it immediately.</p>
                    </div>
                    <div className="text-xs sm:text-sm font-bold text-slate-400 uppercase tracking-wider bg-blue-50 px-3 py-1.5 rounded-lg w-fit">Active</div>
                  </div>
                ) : (
                  <p className="text-sm text-slate-400 font-bold p-2">No active sessions found.</p>
                )}
              </div>

              {/* Strike system */}
              <div className="bg-white border border-[#cfe0f5] rounded-2xl p-4 sm:p-5 space-y-4">
                <h4 className="text-sm sm:text-base font-black text-slate-500 uppercase tracking-widest">🚨 Strike &amp; Warning System</h4>
                <div className="bg-[#f0f7ff] border border-[#cfe0f5] p-4 sm:p-5 rounded-xl space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm sm:text-base font-bold text-slate-700 uppercase">Warning Level</span>
                    <span className="text-sm sm:text-base font-black text-amber-600">{strikes} / 3 Strikes</span>
                  </div>
                  <div className="flex gap-2 h-3">
                    {[1, 2, 3].map(s => (
                      <div key={s} className={`flex-1 rounded-full ${s <= strikes ? (s === 3 ? 'bg-red-500' : 'bg-amber-500') : 'bg-blue-100'}`} />
                    ))}
                  </div>
                  <p className="text-xs sm:text-sm text-slate-400 font-medium">
                    Hitting 3 strikes automatically triggers a system restriction (Full Ban) and notifies the user.
                  </p>
                  {/* Strike buttons — admin only (2026-12-10). The Warning
                      Level meter above stays visible to moderators; only
                      the actions are hidden. */}
                  {isAdmin && (
                  <div className="flex flex-col sm:flex-row gap-2">
                    <button
                      onClick={issueStrike}
                      className="flex-1 bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/50 text-amber-600 font-black text-sm sm:text-base uppercase tracking-wider py-3 px-4 rounded-xl active:scale-[0.98] transition-all flex items-center justify-center gap-2"
                    >
                      <span className="text-lg">⚠️</span> Issue +1 Strike
                    </button>
                    {strikes > 0 && (
                      <button
                        onClick={resetStrikes}
                        className="flex-1 bg-blue-50 hover:bg-blue-100 border border-[#cfe0f5] text-blue-700 font-black text-sm sm:text-base uppercase tracking-wider py-3 px-4 rounded-xl active:scale-[0.98] transition-all"
                      >
                        Reset Strikes to 0
                      </button>
                    )}
                  </div>
                  )}
                </div>
              </div>

              {/* Restriction toggles — admin only (2026-12-10): every toggle
                  calls the admin-only admin-update endpoint. */}
              {isAdmin && (
              <div className="bg-white border border-[#cfe0f5] rounded-2xl p-4 sm:p-5 space-y-4">
                <h4 className="text-sm sm:text-base font-black text-slate-500 uppercase tracking-widest">🚫 Restriction Toggles</h4>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                  {[
                    { key: 'fullBan', label: 'Full Ban', dbField: 'isBanned' },
                    { key: 'pmBan', label: 'PM Ban', dbField: 'pmBan' },
                    { key: 'shoutBan', label: 'Shout Ban', dbField: 'shoutBan' },
                    { key: 'chatBan', label: 'Chat Ban', dbField: 'chatBan' },
                    { key: 'shadowBan', label: 'Shadow Ban', dbField: 'isShadowBanned' },
                  ].map((toggle) => {
                    const isActive = (banStates as any)[toggle.key];
                    return (
                      <button
                        key={toggle.key}
                        onClick={() => handleToggleBan(toggle.key, toggle.dbField)}
                        className={`p-3.5 sm:p-4 rounded-xl border text-center transition-all flex flex-col items-center justify-center min-w-0 active:scale-[0.95] ${isActive ? 'bg-red-600/10 border-red-500 text-slate-900 font-black' : 'bg-[#f0f7ff] border-[#cfe0f5] text-slate-500 font-medium hover:bg-blue-50'}`}
                      >
                        <span className="text-sm sm:text-base font-bold truncate w-full mb-1.5">{toggle.label}</span>
                        <span className={`text-[11px] sm:text-xs px-2.5 py-1 rounded-full font-black uppercase tracking-wider ${isActive ? 'bg-red-500 text-white' : 'bg-blue-100 text-slate-400'}`}>
                          {isActive ? 'ON' : 'OFF'}
                        </span>
                      </button>
                    );
                  })}
                </div>
                {banStates.shadowBan && (
                  <p className="text-xs sm:text-sm text-blue-700/80 font-medium bg-indigo-50 border border-indigo-200 p-3 rounded-xl">
                    Ghost Restrict Active: User can post normally, but their content is globally hidden from other users.
                  </p>
                )}
              </div>
              )}

              {/* Direct system notice */}
              <div className="bg-white border border-cyan-500/30 rounded-2xl p-4 sm:p-5 space-y-4">
                <h4 className="text-sm sm:text-base font-black text-cyan-600 uppercase tracking-widest">✉️ Send Direct System Notice</h4>
                <p className="text-xs sm:text-sm text-slate-500">
                  This notice will pop up natively on the user&apos;s active viewport and lock their screen until they acknowledge it.
                </p>
                <div className="space-y-3">
                  <textarea
                    value={systemNotice}
                    onChange={(e) => setSystemNotice(e.target.value)}
                    placeholder="e.g., Please avoid using bad words..."
                    className="w-full bg-[#f0f7ff] border border-[#cfe0f5] focus:border-cyan-500/50 rounded-xl px-4 py-3.5 text-sm sm:text-base text-slate-900 placeholder-slate-400/60 outline-none min-h-[100px] resize-y"
                  />
                  <button onClick={injectAlert} className="w-full bg-cyan-500 hover:bg-cyan-600 text-white font-black text-sm sm:text-base uppercase tracking-wider py-3.5 rounded-xl active:scale-[0.98] transition-all">
                    Inject Alert Now
                  </button>
                </div>
              </div>
            </motion.div>
          )}

          {/* =========================================
              HISTORY TAB
          ========================================= */}
          {activeTab === 'history' && (
            <motion.div
              key="history"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              transition={{ duration: 0.2 }}
              className="space-y-5"
            >
              {/* Reports about this user */}
              <div className="bg-white border border-[#cfe0f5] rounded-2xl p-4 sm:p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-sm sm:text-base font-black text-slate-500 uppercase tracking-widest">🚩 Reports About This User</h4>
                  <span className="text-xs bg-blue-50 text-slate-400 px-3 py-1 rounded-full font-bold">{userReports.length} reports</span>
                </div>
                {userReports.length === 0 ? (
                  <p className="text-sm text-slate-400 font-bold text-center py-4">No reports filed against this user.</p>
                ) : (
                  <div className="space-y-3">
                    {userReports.map((rep: any) => (
                      <div key={rep.id} className="bg-[#f0f7ff] border border-[#cfe0f5] rounded-xl p-4 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="font-bold text-slate-900 text-sm">{rep.reason || 'Report'}</p>
                          <span className={`text-[11px] px-2 py-1 rounded-full font-black uppercase ${rep.status === 'pending' ? 'bg-amber-500/20 text-amber-700' : rep.status === 'resolved' ? 'bg-emerald-500/20 text-emerald-700' : 'bg-blue-100 text-slate-500'}`}>{rep.status}</span>
                        </div>
                        {rep.details && <p className="text-sm text-slate-600 italic border-l-2 border-amber-500/50 pl-3">&quot;{rep.details}&quot;</p>}
                        <p className="text-xs text-slate-400 font-bold">By {rep.reporterName || rep.reporterId || 'Unknown'} · {rep.createdAt ? new Date(rep.createdAt).toLocaleString() : ''}</p>
                        {rep.status === 'pending' && (
                          <div className="flex gap-2 pt-1">
                            <button onClick={() => decideReport(rep.id, 'resolved')} className="px-4 py-2 bg-emerald-600 text-white font-black text-xs uppercase rounded-xl hover:bg-emerald-700">Resolve</button>
                            <button onClick={() => decideReport(rep.id, 'dismissed')} className="px-4 py-2 bg-blue-100 text-slate-500 font-black text-xs uppercase rounded-xl hover:bg-blue-100">Dismiss</button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Appeals by this user */}
              <div className="bg-white border border-[#cfe0f5] rounded-2xl p-4 sm:p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-sm sm:text-base font-black text-slate-500 uppercase tracking-widest">🙏 Ban Appeals</h4>
                  <span className="text-xs bg-blue-50 text-slate-400 px-3 py-1 rounded-full font-bold">{userAppeals.length} appeals</span>
                </div>
                {userAppeals.length === 0 ? (
                  <p className="text-sm text-slate-400 font-bold text-center py-4">No appeals from this user.</p>
                ) : (
                  <div className="space-y-3">
                    {userAppeals.map((ap: any) => (
                      <div key={ap.id} className="bg-[#f0f7ff] border border-[#cfe0f5] rounded-xl p-4 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="font-bold text-slate-900 text-sm">Appeal</p>
                          <span className={`text-[11px] px-2 py-1 rounded-full font-black uppercase ${ap.status === 'pending' ? 'bg-amber-500/20 text-amber-700' : ap.status === 'approved' ? 'bg-emerald-500/20 text-emerald-700' : 'bg-blue-100 text-slate-500'}`}>{ap.status}</span>
                        </div>
                        {ap.reason && <p className="text-sm text-slate-600 italic border-l-2 border-amber-500/50 pl-3">&quot;{ap.reason}&quot;</p>}
                        <p className="text-xs text-slate-400 font-bold">{ap.createdAt ? new Date(ap.createdAt).toLocaleString() : ''}</p>
                        {ap.status === 'pending' && (
                          <div className="flex gap-2 pt-1">
                            <button onClick={() => decideAppeal(ap.id, 'approved')} className="px-4 py-2 bg-emerald-600 text-white font-black text-xs uppercase rounded-xl hover:bg-emerald-700">Approve — Unban</button>
                            <button onClick={() => decideAppeal(ap.id, 'rejected')} className="px-4 py-2 bg-blue-100 text-slate-500 font-black text-xs uppercase rounded-xl hover:bg-blue-100">Reject</button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Activity timeline */}
              <div className="bg-white border border-[#cfe0f5] rounded-2xl p-4 sm:p-5 space-y-4">
                <h4 className="text-sm sm:text-base font-black text-slate-500 uppercase tracking-widest">🕒 Activity Timeline</h4>
                <div className="bg-[#f0f7ff] border border-[#cfe0f5] rounded-xl p-4 max-h-[250px] overflow-y-auto space-y-4">
                  {activityTimeline.length === 0 ? (
                    <p className="text-sm text-slate-400 font-bold text-center py-4">No recent activity found.</p>
                  ) : activityTimeline.map((act, idx) => (
                    <div key={act.id || idx} className="flex gap-4 relative">
                      <div className="w-4 h-4 rounded-full bg-blue-500 border-4 border-white shrink-0 mt-1" />
                      <div>
                        <p className="text-sm sm:text-base font-bold text-slate-900/90">{act.msg || (act.isTopic ? 'Created a new topic' : 'Activity logged')}</p>
                        <p className="text-xs sm:text-sm font-bold text-slate-400 mt-0.5">{timeAgo(act.timestamp)}</p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Audit log */}
              <div className="bg-white border border-[#cfe0f5] rounded-2xl p-4 sm:p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-sm sm:text-base font-black text-slate-500 uppercase tracking-widest">📋 Administrative Audit Log</h4>
                  <span className="text-xs bg-blue-50 text-slate-400 px-3 py-1 rounded-full font-bold">{auditLogs.length} Events Logged</span>
                </div>
                {auditLogs.length === 0 ? (
                  <div className="bg-[#f0f7ff] border border-[#cfe0f5] rounded-xl p-4 sm:p-8 text-center">
                    <p className="text-slate-400 font-bold text-sm sm:text-base">No administrative actions have been logged for this user.</p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {auditLogs.map((log) => (
                      <div key={log.id} className="bg-[#f0f7ff] border border-[#cfe0f5] rounded-xl p-4 flex flex-col gap-2">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-[#cfe0f5] pb-2">
                          <p className="text-sm sm:text-base font-black text-slate-900">{log.action}</p>
                          <p className="text-[11px] sm:text-xs font-bold text-slate-400 bg-blue-50 px-2 py-1 rounded w-fit">{new Date(log.timestamp).toLocaleString()}</p>
                        </div>
                        <div>
                          <p className="text-xs sm:text-sm font-bold text-slate-500 uppercase tracking-wider mb-1">Moderator Reason</p>
                          <p className="text-sm text-slate-900/90 font-medium italic border-l-2 border-amber-500/50 pl-3">&quot;{log.details}&quot;</p>
                        </div>
                        <div className="flex items-center gap-2 mt-1">
                          <span className="w-5 h-5 rounded-full bg-blue-500/20 text-blue-600 flex items-center justify-center text-[10px] font-black">
                            {log.deletedByName ? log.deletedByName.charAt(0) : 'S'}
                          </span>
                          <p className="text-xs font-bold text-slate-400">Action taken by: {log.deletedByName || 'System'}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>

      </div>
    </div>
  );
};

export default AdminUserManagement;

import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { mongoService, API_BASE } from '../services/mongoService';
import { isPremiumActive } from '../services/membership';
import { usernameChangeApi, shoutNotifApi, NotifPrefs, sfErr } from '../services/siteFeatures';
import {
  PUSH_TYPES, PUSH_TYPE_DEFAULTS, PushPrefs, PushState, PushSubscriptionInfo,
  defaultPushPrefs, normalizePushPrefs, isPushSupported, getPushState,
  subscribePush, unsubscribePush, getPushPrefs, updatePushPrefs,
  listPushSubscriptions, sendTestPush,
} from '../services/pushService';
import { invalidateSession } from '../services/sessionService';
import SecuritySettings from '../components/siteFeatures/SecuritySettings';
import { formatSerialUserId } from '../utils/serialUserId';
import { xpBadgeName } from '../utils/xpBadge';

// ── Per-type notification preferences ──────────────────────────────────────
// Reactions / Replies / Mentions are server-side preferences now (GET +
// PATCH /api/users/me/notif-prefs) — the server decides what to send, so
// these toggles sync there. The other toggles on this page stay
// device-local, in the same localStorage prefs bucket as before.
// Server keys map to the local keys: shoutReaction → notifReactions,
// shoutReply → notifReplies, shoutMention → notifMentions.
const SERVER_NOTIF_KEYS: Record<string, keyof NotifPrefs> = {
  notifReactions: 'shoutReaction',
  notifReplies: 'shoutReply',
  notifMentions: 'shoutMention',
};
const NOTIF_TYPES = [
  { key: 'notifReactions', label: 'Reactions', desc: 'Someone reacts to your shout or post', icon: '❤️' },
  { key: 'notifReplies', label: 'Replies', desc: 'Someone replies to your shout or comment', icon: '💬' },
  { key: 'notifMentions', label: 'Mentions', desc: 'Someone mentions @you', icon: '@' },
  { key: 'notifFriendRequests', label: 'Friend requests', desc: 'New friend requests and follows', icon: '👥' },
  { key: 'notifMessages', label: 'Messages', desc: 'New chat messages', icon: '✉️' },
  { key: 'notifShouts', label: 'Shouts', desc: 'New shouts from people you follow', icon: '📣' },
  { key: 'notifRewards', label: 'Rewards & badges', desc: 'Coins, rewards and new badges', icon: '🏆' },
  { key: 'notifGames', label: 'Quiz & games', desc: 'Live quiz starts and game alerts', icon: '🎮' },
  { key: 'notifSystem', label: 'System notices', desc: 'Announcements from FriendsBD admins', icon: '📢' },
] as const;

type NotifKey = (typeof NOTIF_TYPES)[number]['key'];

const SECTION_NAV = [
  { id: 'account', label: 'Account' },
  { id: 'privacy', label: 'Privacy' },
  { id: 'security', label: 'Security' },
  { id: 'notifications', label: 'Notifications' },
  { id: 'referrals', label: 'Referrals' },
  { id: 'support', label: 'Support' },
] as const;

const Settings: React.FC = () => {
  const navigate = useNavigate();
  const [currentUser, setCurrentUser] = useState<any>(null);
  const [activeModal, setActiveModal] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = (msg: string) => { setToast(msg); setTimeout(() => setToast(null), 2500); };

  const [editName, setEditName] = useState('');
  const [editBio, setEditBio] = useState('');
  const [editAvatar, setEditAvatar] = useState('');
  const [editUsername, setEditUsername] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editGender, setEditGender] = useState('');
  const [editCountry, setEditCountry] = useState('');
  const [editEducation, setEditEducation] = useState('');
  const [editWork, setEditWork] = useState('');
  const [editStatus, setEditStatus] = useState('');
  const [supportMessage, setSupportMessage] = useState('');

  const [pushNotifications, setPushNotifications] = useState(true);

  // Browser push (GET/PATCH /api/push/prefs) — the master toggle above
  // now saves to the push prefs endpoint, not the old notif-prefs one.
  // The server maps the old endpoint to the same master for other callers.
  const [pushPrefs, setPushPrefs] = useState<PushPrefs | null>(null);
  const [pushState, setPushState] = useState<PushState>('unsubscribed');
  const [pushDevices, setPushDevices] = useState<PushSubscriptionInfo[]>([]);
  const [pushTestResult, setPushTestResult] = useState<string | null>(null);
  const [pushBusy, setPushBusy] = useState(false);
  const [soundEffects, setSoundEffects] = useState(true);
  const [emailNotifications, setEmailNotifications] = useState(true);
  const [publicProfile, setPublicProfile] = useState(true);
  const [showOnlineStatus, setShowOnlineStatus] = useState(true);
  const [ghostMode, setGhostMode] = useState(false);
  const [hiddenVisit, setHiddenVisit] = useState(false);
  // Elite Tools (Phase 1): Ghost Mode / Hidden Visits turn-ON is
  // server-gated to Elite-or-staff in PATCH /users/:id, so the toggles
  // below lock for free members (tapping them goes to Subscribe) instead
  // of silently failing. Turning them OFF stays allowed for everyone,
  // including legacy free members who had them on.
  const isElite = isPremiumActive(currentUser);
  const [activeBanner, setActiveBanner] = useState('default');
  const [notifPrefs, setNotifPrefs] = useState<Record<NotifKey, boolean>>({
    notifReactions: true,
    notifReplies: true,
    notifMentions: true,
    notifFriendRequests: true,
    notifMessages: true,
    notifShouts: true,
    notifRewards: true,
    notifGames: true,
    notifSystem: true,
  });

  // Password reset link flow (see sendPasswordReset below).
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordSent, setPasswordSent] = useState(false);

  useEffect(() => {
    const session = localStorage.getItem('user_session');
    if (session) {
      const parsed = JSON.parse(session);
      setCurrentUser(parsed);
      setEditName(parsed.name || '');
      setEditBio(parsed.bio || '');
      setEditAvatar(parsed.avatar || '');
      setEditUsername(parsed.username || '');
      setEditEmail(parsed.email || '');
      setEditGender(parsed.gender || '');
      setEditCountry(parsed.fromCountry || '');
      setEditEducation(parsed.education || '');
      setEditWork(parsed.work || '');
      setEditStatus(parsed.customStatus || '');
      setGhostMode(!!parsed.ghostMode);
      setHiddenVisit(!!parsed.hiddenVisit);
      const prefs = JSON.parse(localStorage.getItem(`settings_prefs_${parsed.id}`) || '{}');
      if (prefs.pushNotifications !== undefined) setPushNotifications(prefs.pushNotifications);
      if (prefs.soundEffects !== undefined) setSoundEffects(prefs.soundEffects);
      if (prefs.emailNotifications !== undefined) setEmailNotifications(prefs.emailNotifications);
      if (prefs.publicProfile !== undefined) setPublicProfile(prefs.publicProfile);
      if (prefs.showOnlineStatus !== undefined) setShowOnlineStatus(prefs.showOnlineStatus);
      // AUDIT-G: Ghost Mode and Show Online Status contradict each other
      // (ghost hides you from presence entirely), so a stored
      // showOnlineStatus=true from before ghost was turned on must not win.
      if (parsed.ghostMode) {
        setShowOnlineStatus(false);
        const healed = JSON.parse(localStorage.getItem(`settings_prefs_${parsed.id}`) || '{}');
        healed.showOnlineStatus = false;
        localStorage.setItem(`settings_prefs_${parsed.id}`, JSON.stringify(healed));
      }
      if (prefs.profileBanner !== undefined) setActiveBanner(prefs.profileBanner);
      setNotifPrefs((prev) => {
        const next = { ...prev };
        (Object.keys(next) as NotifKey[]).forEach((k) => {
          if (prefs[k] !== undefined) next[k] = !!prefs[k];
        });
        return next;
      });
      // Serial User ID (2026-12-13): an old local session may not carry
      // the numeric serial (`userId`). Refresh it from the server record
      // so Account Info shows #N, never the internal string id. Failure
      // leaves the session values (and an em dash) in place.
      if (parsed.id && parsed.id !== 'me') {
        mongoService.getUser(parsed.id).then((fresh: any) => {
          if (fresh && (fresh.userId !== undefined || fresh.username || fresh.name)) {
            setCurrentUser((prev: any) => prev ? { ...prev, userId: fresh.userId, username: fresh.username || prev.username, name: fresh.name || prev.name } : prev);
          }
        }).catch(() => {});
      }
      // Server-side shout prefs (idea 7) override the local cache for the
      // three shout types; on load failure the local values stand.
      shoutNotifApi.getNotifPrefs().then((server: NotifPrefs) => {
        if (!server) return;
        setNotifPrefs((prev) => ({
          ...prev,
          notifReactions: server.shoutReaction !== undefined ? !!server.shoutReaction : prev.notifReactions,
          notifReplies: server.shoutReply !== undefined ? !!server.shoutReply : prev.notifReplies,
          notifMentions: server.shoutMention !== undefined ? !!server.shoutMention : prev.notifMentions,
        }));
      }).catch(() => {});
    }
  }, []);

  // Load browser-push state + server prefs. Failures leave the local
  // defaults in place — push settings must never break Settings.
  useEffect(() => {
    if (!isPushSupported()) { setPushState('unsupported'); return; }
    getPushState().then(setPushState).catch(() => {});
    getPushPrefs().then((p) => { setPushPrefs(p); setPushNotifications(p.master); }).catch(() => {});
    listPushSubscriptions().then(setPushDevices).catch(() => {});
  }, []);

  // Master browser-push toggle: turning it ON subscribes this browser
  // (asks permission if needed) and then saves master=true; turning it
  // OFF saves master=false and unsubscribes this browser.
  const handlePushMasterToggle = async (v: boolean) => {
    const prevMaster = pushPrefs ? pushPrefs.master : pushNotifications;
    setPushNotifications(v);
    savePreferences('pushNotifications', v);
    if (v) {
      const res = await subscribePush();
      setPushState(res.state);
      if (!res.ok) {
        setPushNotifications(prevMaster);
        savePreferences('pushNotifications', prevMaster);
        showToast(res.error || 'Could not turn push on');
        return;
      }
      try {
        const saved = await updatePushPrefs({ master: true });
        setPushPrefs(saved);
        listPushSubscriptions().then(setPushDevices).catch(() => {});
      } catch {
        showToast('Push is on in this browser, but the server setting did not save.');
      }
    } else {
      try {
        const saved = await updatePushPrefs({ master: false });
        setPushPrefs(saved);
      } catch {
        setPushNotifications(prevMaster);
        savePreferences('pushNotifications', prevMaster);
        showToast('Could not save that setting — kept the previous value.');
        return;
      }
      const res = await unsubscribePush();
      setPushState(res.state);
      listPushSubscriptions().then(setPushDevices).catch(() => {});
    }
  };

  // Request / enable push from the Push Subscription card.
  const handlePushRequest = async () => {
    if (pushState === 'subscribed') { showToast('✅ Push notifications are already active'); return; }
    const res = await subscribePush();
    setPushState(res.state);
    showToast(res.ok ? '✅ Push notifications enabled' : (res.error || '❌ Could not enable push'));
    if (res.ok) listPushSubscriptions().then(setPushDevices).catch(() => {});
  };

  const handlePushDisable = async () => {
    const res = await unsubscribePush();
    setPushState(res.state);
    showToast(res.ok ? 'Push notifications turned off on this browser' : (res.error || 'Could not turn push off'));
    if (res.ok) listPushSubscriptions().then(setPushDevices).catch(() => {});
  };

  // One browser-push type toggle — PATCH /api/push/prefs { types: { [key]: v } }.
  // On save failure the toggle reverts (no fake success).
  const handlePushTypeToggle = (key: string, value: boolean) => {
    const prev = pushPrefs;
    const base = prev || defaultPushPrefs();
    setPushPrefs(normalizePushPrefs({ ...base, types: { ...base.types, [key]: value } }));
    updatePushPrefs({ types: { [key]: value } }).then(setPushPrefs).catch(() => {
      setPushPrefs(prev);
      showToast('Could not save that setting — kept the previous value.');
    });
  };

  // Quiet hours — PATCH /api/push/prefs { quietHours: {...} }. Times are Dhaka time.
  const handleQuietHoursChange = (patch: Partial<{ enabled: boolean; start: string; end: string }>) => {
    const prev = pushPrefs;
    const base = prev || defaultPushPrefs();
    const next = { ...base, quietHours: { ...base.quietHours, ...patch } };
    setPushPrefs(next);
    updatePushPrefs({ quietHours: next.quietHours }).then(setPushPrefs).catch(() => {
      setPushPrefs(prev);
      showToast('Could not save quiet hours — kept the previous value.');
    });
  };

  const handleTestPush = async () => {
    setPushBusy(true);
    const res = await sendTestPush();
    setPushBusy(false);
    setPushTestResult(res.success
      ? `Test push sent to ${res.sent} device(s)${res.failed ? `, ${res.failed} failed` : ''}. Check your notifications.`
      : (res.error || 'Test push failed.'));
    showToast(res.success ? '✅ Test push sent' : '❌ Test push failed');
  };

  // Toggle a per-type notification preference. The three shout types save
  // to the server; on save failure the toggle reverts to its previous
  // value (no fake success) while staying usable locally.
  const handleNotifToggle = (key: NotifKey, value: boolean) => {
    const prev = notifPrefs[key];
    setNotifPrefs((p) => ({ ...p, [key]: value }));
    savePreferences(key, value);
    const serverKey = SERVER_NOTIF_KEYS[key];
    if (!serverKey) return;
    shoutNotifApi.updateNotifPrefs({ [serverKey]: value } as Partial<NotifPrefs>)
      .catch(() => {
        setNotifPrefs((p) => ({ ...p, [key]: prev }));
        savePreferences(key, prev);
        showToast('Could not save that setting — kept the previous value.');
      });
  };

  const savePreferences = (key: string, value: any) => {
    if (!currentUser) return;
    const prefs = JSON.parse(localStorage.getItem(`settings_prefs_${currentUser.id}`) || '{}');
    prefs[key] = value;
    localStorage.setItem(`settings_prefs_${currentUser.id}`, JSON.stringify(prefs));
  };

  const updateSession = (updates: any) => {
    if (!currentUser) return;
    const updated = { ...currentUser, ...updates };
    setCurrentUser(updated);
    localStorage.setItem('user_session', JSON.stringify(updated));
  };

  // Persist a profile flag (ghost mode / hidden visits) to the server right
  // away. Previously these toggles only reached the server if the user later
  // opened Edit Profile and saved — toggling them alone did nothing.
  const persistProfileFlag = async (updates: any) => {
    updateSession(updates);
    if (currentUser.id !== 'me') {
      try { await mongoService.updateUser(currentUser.id, updates); } catch (e) {}
    }
  };

  // AUDIT-G: Ghost Mode and Show Online Status are mutually exclusive.
  // Ghost Mode is the server-side presence flag (presence.ts hides the
  // user entirely); Show Online Status is a local preference, so letting
  // both be ON at once promised something Ghost Mode silently overrode.
  // Turning one on turns the other off.
  const handleGhostChange = (v: boolean) => {
    setGhostMode(v);
    persistProfileFlag({ ghostMode: v });
    if (v) { setShowOnlineStatus(false); savePreferences('showOnlineStatus', false); }
  };
  const handleShowOnlineChange = (v: boolean) => {
    setShowOnlineStatus(v);
    savePreferences('showOnlineStatus', v);
    if (v && ghostMode) { setGhostMode(false); persistProfileFlag({ ghostMode: false }); }
  };

  const updateProfile = async () => {
    if (!currentUser) return;
    const updates: any = {};
    if (editName !== currentUser.name) updates.name = editName;
    if (editBio !== currentUser.bio) updates.bio = editBio;
    if (editAvatar !== currentUser.avatar) updates.avatar = editAvatar;
    if (editGender !== currentUser.gender) updates.gender = editGender;
    if (editCountry !== currentUser.fromCountry) updates.fromCountry = editCountry;
    if (editEducation !== (currentUser.education || '')) updates.education = editEducation;
    if (editWork !== (currentUser.work || '')) updates.work = editWork;
    if (editStatus !== (currentUser.customStatus || '')) updates.customStatus = editStatus;
    if (editEmail !== currentUser.email) updates.email = editEmail;
    if (ghostMode !== !!currentUser.ghostMode) updates.ghostMode = ghostMode;
    if (hiddenVisit !== !!currentUser.hiddenVisit) updates.hiddenVisit = hiddenVisit;
    updateSession(updates);
    if (currentUser.id !== 'me' && Object.keys(updates).length > 0) {
      try { await mongoService.updateUser(currentUser.id, updates); } catch (e) {}
    }
    setActiveModal(null);
    showToast('Profile updated');
  };

  // Username change goes through the PAID server route (500 points, max
  // once a month) — the old free PATCH /users/:id rename is closed
  // server-side, so this must not call updateUser with a username.
  const updateUsername = async () => {
    if (!currentUser || !editUsername.trim()) return;
    try {
      const res: any = await usernameChangeApi.change(editUsername.trim());
      const newName = (res?.username || editUsername.trim()).toLowerCase();
      updateSession({ username: newName });
      setActiveModal(null);
      showToast('Username updated');
    } catch (e: any) {
      showToast(sfErr(e));
    }
  };

  // Change password — there is no "change password while logged in" endpoint
  // on the server, so the old modal (which only showed a fake "Password
  // updated" toast and shared one state between its two fields) could never
  // have worked. Instead we use the existing reset flow: POST
  // /auth/forgot-password sends a real reset link to the registered email,
  // and POST /auth/reset-password sets the new password from that link.
  const sendPasswordReset = async () => {
    if (!currentUser?.email) { showToast('No email on this account'); return; }
    setPasswordBusy(true);
    try {
      const res = await fetch(`${API_BASE}/auth/forgot-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: currentUser.email }),
      });
      if (!res.ok) throw new Error('Request failed');
      setPasswordSent(true);
      showToast('Reset link sent to your email');
    } catch (e) {
      showToast('Could not send reset link — try again');
    } finally {
      setPasswordBusy(false);
    }
  };

  const sendSupport = () => {
    showToast('Message sent to support');
    setSupportMessage('');
    setActiveModal(null);
  };

  const handleLogout = () => {
    localStorage.removeItem('user_session');
    localStorage.removeItem('auth_token');
    navigate('/welcome');
  };

  // Log out everywhere: invalidate the server session token (the app is
  // single-device — a fresh login elsewhere already kicks this device out),
  // then clear the local session. Previously this button had no handler.
  const logoutAllSessions = async () => {
    if (!currentUser) return;
    try { await invalidateSession(currentUser.id); } catch (e) {}
    localStorage.removeItem('user_session');
    navigate('/welcome');
    showToast('Logged out from all devices');
  };

  const handleDeleteAccount = async () => {
    if (!currentUser) return;
    if (!window.confirm('Are you absolutely sure you want to permanently delete your account? This cannot be undone.')) return;
    try {
      // Real delete: DELETE /users/:id (authenticated, self only).
      // Previously this only cleared the local session and left the account.
      if (currentUser.id !== 'me') await mongoService.deleteUser(currentUser.id);
      localStorage.removeItem('user_session');
      localStorage.removeItem('auth_token');
      navigate('/welcome');
    } catch (e) {
      showToast('Could not delete account — try again');
    }
  };

  const scrollToSection = (id: string) => {
    document.getElementById(`settings-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const joinedDate = currentUser?.createdAt ? new Date(currentUser.createdAt).toLocaleDateString() : '-';
  // WALLET AUDIT E2 (2026-12-10): prefer the canonical
  // `reputation_points` — the legacy `total_rp` diverges from it
  // (only some grant paths update both), so Settings must not show
  // the stale legacy number while Profile/Leaderboard show the real one.
  const reputation = currentUser?.reputation_points ?? currentUser?.total_rp ?? 0;

  return (
    <div className="min-h-screen bg-[#f0f7ff] font-inter pb-4 sm:pb-24 overflow-x-hidden">
      <style>{`
        @keyframes pulse-dot { 0%,100%{opacity:1} 50%{opacity:0.4} }
        .st-card { background:#ffffff; border:1px solid #cfe0f5; border-radius:20px; }
        .animate-fade-in { animation: fadeIn 0.5s cubic-bezier(0.4, 0, 0.2, 1) forwards; }
        @keyframes fadeIn { from { opacity: 0; transform: translateY(15px); } to { opacity: 1; transform: translateY(0); } }
        .custom-scrollbar::-webkit-scrollbar { width: 3px; }
        .custom-scrollbar::-webkit-scrollbar-track { background: transparent; }
        .custom-scrollbar::-webkit-scrollbar-thumb { background: #cfe0f5; border-radius: 10px; }
      `}</style>

      {toast && (
        <div className="fixed top-4 left-1/2 -translate-x-1/2 z-[100] px-4 sm:px-6 py-3 rounded-xl bg-[#1e3a8a] text-white text-sm font-bold shadow-lg shadow-blue-900/30">
          {toast}
        </div>
      )}

      <div className="max-w-6xl mx-auto px-4 sm:px-6 pt-5 space-y-4">
        {/* Header — clean white card (same pattern as Members / Shouts / Apps) */}
        <header className="st-card p-5 sm:p-6 animate-fade-in">
          <div className="flex items-start gap-4">
            <button
              onClick={() => navigate(-1)}
              className="p-2 bg-blue-50 border border-[#cfe0f5] rounded-full text-[#1e3a8a] active:scale-90 transition-transform shrink-0"
              aria-label="Back"
            >
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 19l-7-7m0 0l7-7m-7 7h18" /></svg>
            </button>
            <div className="min-w-0 flex-1">
              <p className="text-[11px] font-black uppercase tracking-[0.2em] text-[#2563eb]">FriendsBD · Account</p>
              <h2 className="text-xl sm:text-3xl font-black text-[#1e3a8a] tracking-tight mt-1">Settings</h2>
              <p className="text-xs sm:text-sm text-slate-500 font-medium mt-1 leading-relaxed">
                Manage your profile, privacy, notifications and account.
              </p>
            </div>
            {currentUser && (
              <div className="hidden sm:flex items-center gap-3 shrink-0">
                <div className="text-right">
                  <p className="text-sm font-black text-[#1e3a8a] truncate max-w-[160px]">{currentUser.name || 'User'}</p>
                  <p className="text-xs text-slate-500 font-medium truncate max-w-[160px]">@{currentUser.username || 'username'}</p>
                </div>
                {currentUser.avatar ? (
                  <img src={currentUser.avatar} alt="" className="w-11 h-11 rounded-full object-cover border-2 border-[#cfe0f5]" />
                ) : (
                  <div className="w-11 h-11 rounded-full bg-[#2563eb] text-white flex items-center justify-center text-lg font-black">
                    {(currentUser.name || 'U').charAt(0).toUpperCase()}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Stats row */}
          <div className="flex items-stretch divide-x divide-[#cfe0f5] mt-5 -mb-1">
            <div className="flex-1 text-center px-2">
              <p className="text-lg sm:text-xl font-black text-[#1e3a8a] tabular-nums">{xpBadgeName(currentUser?.points)}</p>
              <p className="text-[10px] sm:text-xs font-bold uppercase tracking-wider text-slate-500">Badge</p>
            </div>
            <div className="flex-1 text-center px-2">
              <p className="text-lg sm:text-xl font-black text-[#1e3a8a] tabular-nums">{reputation}</p>
              <p className="text-[10px] sm:text-xs font-bold uppercase tracking-wider text-slate-500">Reputation</p>
            </div>
            <div className="flex-1 text-center px-2">
              <p className="text-lg sm:text-xl font-black text-[#1e3a8a] tabular-nums">{currentUser?.role || '-'}</p>
              <p className="text-[10px] sm:text-xs font-bold uppercase tracking-wider text-slate-500">Role</p>
            </div>
            <div className="flex-1 text-center px-2">
              <p className="text-base sm:text-lg font-black text-[#1e3a8a] tabular-nums truncate">{joinedDate}</p>
              <p className="text-[10px] sm:text-xs font-bold uppercase tracking-wider text-slate-500">Joined</p>
            </div>
          </div>
        </header>

        {/* Section quick nav */}
        <div className="flex gap-1.5 overflow-x-auto pb-0.5 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {SECTION_NAV.map((s) => (
            <button
              key={s.id}
              onClick={() => scrollToSection(s.id)}
              className="py-2 px-3 rounded-xl text-xs font-black uppercase tracking-wider whitespace-nowrap transition-all shrink-0 text-slate-500 hover:text-[#1e3a8a] hover:bg-blue-50 bg-white border border-[#cfe0f5]"
            >
              {s.label}
            </button>
          ))}
          <button
            onClick={() => scrollToSection('danger')}
            className="py-2 px-3 rounded-xl text-xs font-black uppercase tracking-wider whitespace-nowrap transition-all shrink-0 text-red-600 hover:bg-red-50 bg-white border border-red-200"
          >
            Danger Zone
          </button>
        </div>

        {/* ── Account ── */}
        <section id="settings-account" className="st-card overflow-hidden scroll-mt-5 animate-fade-in">
          <SectionHead icon="👤" title="Account" subtitle="Manage your account settings" />
          <div className="p-2 space-y-1">
            <RowButton icon="📝" title="Edit Profile" desc="Name, bio, avatar, gender, country & more" onClick={() => setActiveModal('profile')} />
            <RowButton icon="@" title="Change Username" desc={`@${currentUser?.username || 'username'}`} onClick={() => setActiveModal('username')} />
            <RowButton icon="🔒" title="Change Password" desc="A secure reset link will be emailed to you" onClick={() => { setPasswordSent(false); setActiveModal('password'); }} />
            <RowButton icon="🎨" title="Appearance" desc="Profile banner theme" onClick={() => setActiveModal('appearance')} />
          </div>
          <div className="px-4 sm:px-6 pb-5 pt-1">
            <p className="text-[11px] font-black text-slate-500 uppercase tracking-widest mb-3">Account Info</p>
            <div className="space-y-3">
              {[
                { label: 'Email', value: currentUser?.email },
                { label: 'User ID', value: formatSerialUserId(currentUser?.userId) },
                { label: 'Role', value: currentUser?.role },
                { label: 'Joined', value: joinedDate },
                { label: 'Badge', value: xpBadgeName(currentUser?.points) },
                { label: 'Reputation', value: reputation },
              ].map(item => (
                <div key={item.label} className="flex flex-wrap justify-between items-center gap-2">
                  <span className="text-sm text-slate-500 shrink-0">{item.label}</span>
                  <span className="text-sm font-bold text-slate-700 text-right truncate max-w-[180px] sm:max-w-none">{item.value || '-'}</span>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* ── Privacy & Security ── */}
        <section id="settings-privacy" className="st-card overflow-hidden scroll-mt-5 animate-fade-in">
          <SectionHead icon="🛡️" title="Privacy & Security" subtitle="Control who sees you and how you appear" />
          <div className="p-4 sm:p-5 space-y-5">
            <ToggleRow label="Public Profile" desc="Allow others to view your profile" value={publicProfile} onChange={(v) => { setPublicProfile(v); savePreferences('publicProfile', v); }} />
            <ToggleRow label="Show Online Status" desc="Let others see when you're active — turning it on switches Ghost Mode off" value={showOnlineStatus} onChange={handleShowOnlineChange} />
            <ToggleRow label="Ghost Mode" desc="Appear offline to others — turning it on hides your online status" value={ghostMode} onChange={handleGhostChange} locked={!isElite} onLocked={() => navigate('/subscribe')} />
            <ToggleRow label="Hidden Visits" desc="Don't show profile visits — saved right away" value={hiddenVisit} onChange={(v) => { setHiddenVisit(v); persistProfileFlag({ hiddenVisit: v }); }} locked={!isElite} onLocked={() => navigate('/subscribe')} />
            <button onClick={() => setActiveModal('sessions')} className="w-full bg-white p-4 rounded-xl flex justify-between items-center border border-[#cfe0f5] hover:bg-blue-50/50 transition-colors">
              <div className="text-left"><p className="text-sm font-black text-slate-700">Sessions</p><p className="text-xs sm:text-sm text-slate-500">Manage active sessions</p></div>
              <svg className="w-5 h-5 text-slate-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" /></svg>
            </button>
          </div>
        </section>

        {/* ── Security (2FA, login alerts, username change) ── */}
        <section id="settings-security" className="st-card overflow-hidden scroll-mt-5 animate-fade-in">
          <SectionHead icon="🔐" title="Security" subtitle="Two-factor auth, login alerts & username" />
          <SecuritySettings />
        </section>

        {/* ── Notifications & Push ── */}
        <section id="settings-notifications" className="st-card overflow-hidden scroll-mt-5 animate-fade-in">
          <SectionHead icon="🔔" title="Notifications & Push" subtitle="Manage notification preferences" />
          <div className="p-4 sm:p-5 space-y-5">
            <ToggleRow label="Push Notifications" desc="Master switch for browser push notifications — turning it on subscribes this browser" value={pushPrefs ? pushPrefs.master : pushNotifications} onChange={handlePushMasterToggle} />
            <ToggleRow label="Sound Effects" desc="Play sounds for notifications" value={soundEffects} onChange={(v) => { setSoundEffects(v); savePreferences('soundEffects', v); }} />
            <ToggleRow label="Email Notifications" desc="Receive email updates" value={emailNotifications} onChange={(v) => { setEmailNotifications(v); savePreferences('emailNotifications', v); }} />
            <div className="bg-white border border-[#cfe0f5] rounded-xl p-3 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-black text-slate-700">Push Subscription</p>
                <p className="text-xs text-slate-500">
                  {pushState === 'unsupported'
                    ? '❌ Not supported in this browser'
                    : pushState === 'denied'
                      ? '❌ Blocked — allow notifications in your browser settings to turn push on'
                      : pushState === 'subscribed'
                        ? '✅ Active on this browser'
                        : '🔕 Not subscribed on this browser'}
                </p>
              </div>
              {pushState === 'subscribed' ? (
                <button onClick={handlePushDisable} className="px-4 py-2 bg-white border border-[#cfe0f5] text-slate-700 font-bold rounded-xl text-sm shrink-0">Disable</button>
              ) : (
                <button onClick={handlePushRequest} disabled={pushState === 'unsupported'} className="px-4 py-2 bg-[#2563eb] text-white font-bold rounded-xl text-sm shrink-0 disabled:opacity-50">Request</button>
              )}
            </div>

            {/* What you get notified about */}
            <div>
              <p className="text-[11px] font-black text-slate-500 uppercase tracking-widest mb-1">What you get notified about</p>
              <p className="text-xs text-slate-500 mb-3">Choose which kinds of notifications you want. Reactions, replies and mentions are saved on the server; the rest are saved on this device.</p>
              <div className="grid sm:grid-cols-2 gap-x-6 gap-y-5">
                {NOTIF_TYPES.map((t) => (
                  <div key={t.key} className="flex justify-between items-center gap-3">
                    <div className="flex items-start gap-3 min-w-0">
                      <span className="w-9 h-9 rounded-xl bg-blue-50 text-[#2563eb] flex items-center justify-center text-base shrink-0">{t.icon}</span>
                      <div className="min-w-0">
                        <p className="text-sm font-black text-slate-700">{t.label}</p>
                        <p className="text-xs text-slate-500">{t.desc}</p>
                      </div>
                    </div>
                    <ToggleSwitch value={notifPrefs[t.key]} onChange={(v) => handleNotifToggle(t.key, v)} />
                  </div>
                ))}
              </div>
            </div>
            {/* Browser push types — saved on the server via PATCH /api/push/prefs */}
            <div>
              <p className="text-[11px] font-black text-slate-500 uppercase tracking-widest mb-1">Browser push types</p>
              <p className="text-xs text-slate-500 mb-3">Which browser push notifications you get, even with the tab closed. Saved on the server. &lsquo;Friend online&rsquo; is off by default.</p>
              <div className="grid sm:grid-cols-2 gap-x-6 gap-y-5">
                {PUSH_TYPES.map((t) => (
                  <div key={t.key} className="flex justify-between items-center gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-black text-slate-700">{t.label}</p>
                    </div>
                    <ToggleSwitch value={pushPrefs ? !!pushPrefs.types[t.key] : !!PUSH_TYPE_DEFAULTS[t.key]} onChange={(v) => handlePushTypeToggle(t.key, v)} />
                  </div>
                ))}
              </div>
            </div>

            {/* Quiet hours (Dhaka time) */}
            <div>
              <p className="text-[11px] font-black text-slate-500 uppercase tracking-widest mb-1">Quiet hours (Dhaka time)</p>
              <p className="text-xs text-slate-500 mb-3">No browser push notifications between these times. Default 00:00–06:00.</p>
              <div className="flex flex-wrap items-center gap-3">
                <ToggleSwitch value={pushPrefs ? pushPrefs.quietHours.enabled : true} onChange={(v) => handleQuietHoursChange({ enabled: v })} />
                <label className="text-xs font-bold text-slate-500">From
                  <input type="time" value={pushPrefs ? pushPrefs.quietHours.start : '00:00'} onChange={(e) => handleQuietHoursChange({ start: e.target.value })} className="ml-2 bg-white border border-[#cfe0f5] rounded-xl px-3 py-2 text-sm text-slate-700 focus:outline-none focus:border-blue-500" />
                </label>
                <label className="text-xs font-bold text-slate-500">To
                  <input type="time" value={pushPrefs ? pushPrefs.quietHours.end : '06:00'} onChange={(e) => handleQuietHoursChange({ end: e.target.value })} className="ml-2 bg-white border border-[#cfe0f5] rounded-xl px-3 py-2 text-sm text-slate-700 focus:outline-none focus:border-blue-500" />
                </label>
              </div>
            </div>

            {/* Test push + subscribed devices */}
            <div className="flex flex-wrap items-center gap-3">
              <button onClick={handleTestPush} disabled={pushBusy || pushState !== 'subscribed'} className="px-4 py-2 bg-[#2563eb] text-white font-bold rounded-xl text-sm disabled:opacity-50">Send test push</button>
              {pushTestResult && <p className="text-xs text-slate-500">{pushTestResult}</p>}
              {pushState !== 'subscribed' && <p className="text-xs text-slate-500">Subscribe this browser first to receive a test push.</p>}
            </div>
            <div>
              <p className="text-[11px] font-black text-slate-500 uppercase tracking-widest mb-1">Subscribed devices</p>
              {pushDevices.length === 0 ? (
                <p className="text-xs text-slate-500">No devices subscribed yet.</p>
              ) : (
                <div className="space-y-2">
                  {pushDevices.map((d, i) => (
                    <div key={i} className="bg-white border border-[#cfe0f5] rounded-xl px-3 py-2">
                      <p className="text-xs font-bold text-slate-700 break-all">{d.userAgent || 'Unknown browser'}</p>
                      <p className="text-xs text-slate-500">{d.createdAt ? new Date(d.createdAt).toLocaleString() : ''}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </section>

        {/* ── Referrals ── */}
        <section id="settings-referrals" className="st-card overflow-hidden scroll-mt-5 animate-fade-in">
          <SectionHead icon="🎁" title="Referrals" subtitle="Invite friends and earn rewards" accent="emerald" />
          <div className="p-4 sm:p-5 space-y-3">
            <p className="text-xs font-bold text-slate-500 uppercase tracking-widest">Your Referral Link</p>
            <div className="bg-blue-50/50 border border-[#cfe0f5] rounded-xl p-3 text-sm text-slate-500 break-all">
              {currentUser ? `${window.location.origin}/signup?ref=${currentUser.id}` : 'Login to get your link'}
            </div>
            <button onClick={() => { if (currentUser) { navigator.clipboard.writeText(`${window.location.origin}/signup?ref=${currentUser.id}`); showToast('✅ Referral link copied!'); } }} className="w-full bg-gradient-to-r from-emerald-600 to-teal-600 text-white font-bold py-2.5 rounded-xl text-sm">Copy Referral Link</button>
            <button onClick={() => navigate('/referrals')} className="w-full bg-white border border-[#cfe0f5] text-slate-900 font-bold py-2.5 rounded-xl text-sm">View Referrals</button>
          </div>
        </section>

        {/* ── Help & Support ── */}
        <section id="settings-support" className="st-card overflow-hidden scroll-mt-5 animate-fade-in">
          <SectionHead icon="💬" title="Help & Support" subtitle="Get help when you need it" />
          <div className="p-2 space-y-1">
            <RowButton icon="💬" title="Contact Support" desc="Get in touch with our team" onClick={() => setActiveModal('support')} />
            <RowButton icon="ℹ️" title="About" desc="Version 1.0.0 - FriendsBD" onClick={() => setActiveModal('about')} />
          </div>
        </section>

        {/* ── Danger Zone ── */}
        <section id="settings-danger" className="st-card overflow-hidden scroll-mt-5 animate-fade-in !border-red-200">
          <div className="px-4 sm:px-6 pt-5 pb-3 flex items-center gap-3">
            <span className="w-10 h-10 rounded-xl bg-red-50 text-red-600 flex items-center justify-center text-lg shrink-0">⚠️</span>
            <div>
              <h3 className="text-sm font-black text-red-600 uppercase tracking-widest">Danger Zone</h3>
              <p className="text-xs sm:text-sm text-red-400/80">These actions cannot be undone</p>
            </div>
          </div>
          <div className="p-2 pt-0 space-y-1">
            <button onClick={handleLogout} className="w-full flex items-center justify-between p-4 bg-white rounded-xl hover:bg-red-50 transition-all border border-[#cfe0f5]">
              <div className="flex flex-wrap items-center gap-4">
                <div className="w-10 h-10 rounded-xl bg-red-50 flex items-center justify-center text-lg">🚪</div>
                <div className="text-left"><p className="text-sm font-black text-red-600">Logout</p><p className="text-xs sm:text-sm text-red-500/60">Sign out of your account</p></div>
              </div>
              <svg className="w-5 h-5 text-red-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" /></svg>
            </button>
            <button onClick={handleDeleteAccount} className="w-full flex items-center justify-between p-4 bg-white rounded-xl hover:bg-red-50 transition-all border border-[#cfe0f5]">
              <div className="flex flex-wrap items-center gap-4">
                <div className="w-10 h-10 rounded-xl bg-red-50 flex items-center justify-center text-lg">❌</div>
                <div className="text-left"><p className="text-sm font-black text-red-600">Delete Account</p><p className="text-xs sm:text-sm text-red-500/60">Permanently delete your account from FriendsBD</p></div>
              </div>
              <svg className="w-5 h-5 text-red-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" /></svg>
            </button>
          </div>
        </section>
      </div>

      {/* ── Modals ── */}
      {activeModal && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm z-50 flex items-center justify-center p-4" onClick={() => setActiveModal(null)}>
          <div className="bg-white w-full max-w-sm rounded-[2rem] overflow-hidden shadow-2xl border border-[#cfe0f5]" onClick={e => e.stopPropagation()}>

            {/* Edit Profile */}
            {activeModal === 'profile' && (
              <div className="p-4 sm:p-6">
                <h3 className="text-lg font-black text-slate-700 mb-4 flex flex-wrap items-center gap-2">Edit Profile</h3>
                <div className="space-y-4 max-h-[60vh] overflow-y-auto pr-1 custom-scrollbar">
                  <Field label="Display Name" value={editName} onChange={setEditName} placeholder="Your name" />
                  <Field label="Bio" value={editBio} onChange={setEditBio} textarea placeholder="Tell us about yourself" />
                  <Field label="Avatar URL" value={editAvatar} onChange={setEditAvatar} placeholder="https://..." />
                  {/* Elite Tools (Phase 2): the server caps custom status
                      at 80 plain-text characters, no HTML — the input
                      enforces the same limit so the save cannot fail. */}
                  <Field label="Custom Status" value={editStatus} onChange={setEditStatus} placeholder="What's on your mind?" maxLength={80} />
                  <Field label="Email" value={editEmail} onChange={setEditEmail} placeholder="email@example.com" />
                  <div>
                    <label className="text-xs sm:text-sm font-bold text-gray-500 uppercase tracking-widest pl-2">Gender</label>
                    <select value={editGender} onChange={e => setEditGender(e.target.value)} className="w-full bg-white border border-[#cfe0f5] rounded-xl px-4 py-3 text-sm text-slate-700 focus:outline-none focus:border-blue-500 transition-colors placeholder-gray-500">
                      <option value="">Select gender</option>
                      <option value="male">Male</option>
                      <option value="female">Female</option>
                      <option value="other">Other</option>
                    </select>
                  </div>
                  <Field label="Country" value={editCountry} onChange={setEditCountry} placeholder="Bangladesh" />
                  <Field label="Education" value={editEducation} onChange={setEditEducation} placeholder="School, college, university" />
                  <Field label="Work" value={editWork} onChange={setEditWork} placeholder="Job title / company" />
                </div>
                <div className="mt-6 flex flex-wrap gap-3">
                  <button onClick={() => setActiveModal(null)} className="flex-1 px-4 py-3 rounded-xl font-bold text-gray-500 bg-white hover:bg-white text-sm border border-[#cfe0f5]">Cancel</button>
                  <button onClick={updateProfile} className="flex-1 px-4 py-3 rounded-xl font-bold text-white bg-[#2563eb] hover:opacity-90 text-sm shadow-lg shadow-blue-900/20">Save</button>
                </div>
              </div>
            )}

            {/* Change Username */}
            {activeModal === 'username' && (
              <div className="p-4 sm:p-6">
                <h3 className="text-lg font-black text-slate-700 mb-4">Change Username</h3>
                <div className="relative">
                  <span className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-500 font-bold">@</span>
                  <input type="text" value={editUsername} onChange={e => setEditUsername(e.target.value)} className="w-full bg-white border border-[#cfe0f5] rounded-2xl pl-10 pr-4 py-3 text-sm text-slate-700 focus:outline-none focus:border-blue-500 transition-colors font-medium" />
                </div>
                <p className="text-xs text-slate-500 mt-2">Costs 500 points · max once a month · 3–20 chars, letters/numbers/_ only.</p>
                <div className="mt-6 flex flex-wrap gap-3">
                  <button onClick={() => setActiveModal(null)} className="flex-1 px-4 py-3 rounded-xl font-bold text-gray-500 bg-white hover:bg-white text-sm border border-[#cfe0f5]">Cancel</button>
                  <button onClick={updateUsername} disabled={!editUsername.trim()} className="flex-1 px-4 py-3 rounded-xl font-bold text-white bg-[#2563eb] hover:opacity-90 disabled:opacity-50 text-sm shadow-lg shadow-blue-900/20">Update</button>
                </div>
              </div>
            )}

            {/* Change Password — via the existing reset-link flow */}
            {activeModal === 'password' && (
              <div className="p-4 sm:p-6">
                <h3 className="text-lg font-black text-slate-700 mb-2">Change Password</h3>
                {passwordSent ? (
                  <div className="space-y-4">
                    <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4">
                      <p className="text-sm font-bold text-emerald-700">✅ Reset link sent</p>
                      <p className="text-xs sm:text-sm text-emerald-600 mt-1 leading-relaxed">
                        Check <span className="font-bold">{currentUser?.email}</span> and open the link to set a new password. The link expires in 1 hour.
                      </p>
                    </div>
                    <button onClick={() => setActiveModal(null)} className="w-full px-4 py-3 rounded-xl font-bold text-white bg-[#2563eb] hover:opacity-90 text-sm shadow-lg shadow-blue-900/20">Done</button>
                  </div>
                ) : (
                  <div className="space-y-4">
                    <p className="text-sm text-slate-500 leading-relaxed">
                      For your security, password changes go through a reset link. We will email a secure link to <span className="font-bold text-slate-700">{currentUser?.email || 'your registered email'}</span> — open it to set a new password.
                    </p>
                    <div className="mt-6 flex flex-wrap gap-3">
                      <button onClick={() => setActiveModal(null)} className="flex-1 px-4 py-3 rounded-xl font-bold text-gray-500 bg-white hover:bg-white text-sm border border-[#cfe0f5]">Cancel</button>
                      <button onClick={sendPasswordReset} disabled={passwordBusy || !currentUser?.email} className="flex-1 px-4 py-3 rounded-xl font-bold text-white bg-[#2563eb] hover:opacity-90 disabled:opacity-50 text-sm shadow-lg shadow-blue-900/20">
                        {passwordBusy ? 'Sending…' : 'Send Reset Link'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Appearance - Banner */}
            {activeModal === 'appearance' && (
              <div className="p-4 sm:p-6">
                <h3 className="text-lg font-black text-slate-700 mb-4 flex flex-wrap gap-2 items-center">Profile Banner</h3>
                <div className="grid grid-cols-2 gap-3">
                  {[
                    { id: 'default', name: 'Default', bg: 'bg-gradient-to-r from-blue-600 to-blue-600' },
                    { id: 'sunset', name: 'Sunset', bg: 'bg-gradient-to-br from-orange-400 to-rose-500' },
                    { id: 'ocean', name: 'Ocean', bg: 'bg-gradient-to-br from-cyan-400 to-blue-600' },
                    { id: 'forest', name: 'Forest', bg: 'bg-gradient-to-br from-emerald-400 to-teal-600' },
                    { id: 'cosmic', name: 'Cosmic', bg: 'bg-gradient-to-br from-indigo-500 via-blue-500 to-blue-500' },
                    { id: 'midnight', name: 'Midnight', bg: 'bg-white border border-[#cfe0f5]' },
                    { id: 'ember', name: 'Ember', bg: 'bg-gradient-to-br from-red-500 to-orange-600' },
                    { id: 'amethyst', name: 'Amethyst', bg: 'bg-gradient-to-br from-blue-600 to-blue-600' },
                  ].map(banner => (
                    <button key={banner.id} onClick={() => { setActiveBanner(banner.id); savePreferences('profileBanner', banner.id); }} className={`overflow-hidden rounded-xl border-2 transition-all ${activeBanner === banner.id ? 'border-blue-500 scale-105 shadow-md shadow-blue-900/40' : 'border-transparent hover:border-slate-300'}`}>
                      <div className={`h-14 w-full ${banner.bg}`}></div>
                      <div className="bg-white py-1.5 text-xs sm:text-sm font-black text-gray-500 uppercase tracking-widest">{banner.name}</div>
                    </button>
                  ))}
                </div>
                <div className="mt-6"><button onClick={() => setActiveModal(null)} className="w-full px-4 py-3 rounded-xl font-bold text-gray-500 bg-white hover:bg-white text-sm border border-[#cfe0f5]">Close</button></div>
              </div>
            )}

            {/* Sessions */}
            {activeModal === 'sessions' && (
              <div className="p-4 sm:p-6">
                <h3 className="text-lg font-black text-slate-700 mb-4">Active Sessions</h3>
                <div className="space-y-3">
                  <div className="bg-white p-4 rounded-xl border border-[#cfe0f5] flex flex-wrap items-center gap-3">
                    <div className="w-2 h-2 rounded-full bg-green-400 shadow-sm shadow-green-400/50"></div>
                    <div className="flex-1"><p className="text-sm font-bold text-slate-700">Current session</p><p className="text-xs sm:text-sm text-gray-500">This device — signed in now</p></div>
                  </div>
                  <p className="text-xs text-slate-500 leading-relaxed">
                    FriendsBD uses single-device login: signing in on another device signs this one out. “Logout all sessions” signs out every device, including this one.
                  </p>
                </div>
                <div className="mt-6"><button onClick={logoutAllSessions} className="w-full px-4 py-3 rounded-xl font-bold text-orange-600 bg-white hover:bg-orange-50 text-sm border border-[#cfe0f5]">Logout all sessions</button></div>
                <div className="mt-3"><button onClick={() => setActiveModal(null)} className="w-full px-4 py-3 rounded-xl font-bold text-gray-500 bg-white hover:bg-white text-sm border border-[#cfe0f5]">Close</button></div>
              </div>
            )}

            {/* Support */}
            {activeModal === 'support' && (
              <div className="p-4 sm:p-6">
                <h3 className="text-lg font-black text-slate-700 mb-4 flex flex-wrap gap-2 items-center">Contact Support</h3>
                <textarea value={supportMessage} onChange={e => setSupportMessage(e.target.value)} rows={4} placeholder="Describe your issue..." className="w-full bg-white border border-[#cfe0f5] rounded-2xl px-4 py-3 text-sm text-slate-700 focus:outline-none focus:border-blue-500 transition-colors placeholder-gray-500" />
                <div className="mt-6 flex flex-wrap gap-3">
                  <button onClick={() => setActiveModal(null)} className="flex-1 px-4 py-3 rounded-xl font-bold text-gray-500 bg-white hover:bg-white text-sm border border-[#cfe0f5]">Cancel</button>
                  <button onClick={sendSupport} disabled={!supportMessage.trim()} className="flex-1 px-4 py-3 rounded-xl font-bold text-white bg-[#2563eb] hover:opacity-90 disabled:opacity-50 text-sm shadow-lg shadow-blue-900/20">Send</button>
                </div>
              </div>
            )}

            {/* About */}
            {activeModal === 'about' && (
              <div className="p-4 sm:p-6 text-center">
                <div className="w-16 h-16 mx-auto mb-3 rounded-2xl bg-gradient-to-r from-blue-600 to-blue-600 flex items-center justify-center text-2xl text-white font-black">FBD</div>
                <h3 className="text-lg font-black text-slate-700">FriendsBD</h3>
                <p className="text-sm text-gray-500 mt-1">Version 1.0.0</p>
                <p className="text-xs sm:text-sm text-gray-500 mt-4 leading-relaxed">A social platform built for everyone.<br />Stay connected, share moments, and have fun!</p>
                <div className="mt-6"><button onClick={() => setActiveModal(null)} className="w-full px-4 py-3 rounded-xl font-bold text-gray-500 bg-white hover:bg-white text-sm border border-[#cfe0f5]">Close</button></div>
              </div>
            )}

          </div>
        </div>
      )}
    </div>
  );
};

const SectionHead: React.FC<{ icon: string; title: string; subtitle: string; accent?: 'emerald' }> = ({ icon, title, subtitle, accent }) => (
  <div className="px-4 sm:px-6 pt-5 pb-3 flex items-center gap-3">
    <span className={`w-10 h-10 rounded-xl flex items-center justify-center text-lg shrink-0 ${accent === 'emerald' ? 'bg-emerald-50 text-emerald-600' : 'bg-blue-50 text-[#2563eb]'}`}>{icon}</span>
    <div>
      <h3 className="text-sm font-black text-[#1e3a8a] uppercase tracking-widest">{title}</h3>
      <p className="text-xs sm:text-sm text-slate-500">{subtitle}</p>
    </div>
  </div>
);

const RowButton: React.FC<{ icon: string; title: string; desc: string; onClick: () => void }> = ({ icon, title, desc, onClick }) => (
  <button onClick={onClick} className="w-full flex flex-wrap items-center gap-4 p-4 hover:bg-blue-50/50 rounded-xl transition-all">
    <div className="bg-blue-50 text-[#2563eb] w-10 h-10 rounded-xl flex items-center justify-center text-lg shrink-0">{icon}</div>
    <div className="text-left min-w-0 flex-1"><p className="text-sm font-black text-slate-700">{title}</p><p className="text-xs sm:text-sm text-slate-500 font-medium truncate">{desc}</p></div>
    <svg className="w-5 h-5 text-slate-400 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" /></svg>
  </button>
);

const ToggleSwitch: React.FC<{ value: boolean; onChange: (v: boolean) => void }> = ({ value, onChange }) => (
  <button
    type="button"
    role="switch"
    aria-checked={value}
    onClick={() => onChange(!value)}
    className={`w-12 h-6 rounded-full p-1 flex items-center transition-colors shrink-0 ${value ? 'bg-[#2563eb] justify-end' : 'bg-[#cfe0f5] justify-start'}`}
  >
    <div className="w-4 h-4 bg-white rounded-full shadow-sm"></div>
  </button>
);

const ToggleRow: React.FC<{ label: string; desc: string; value: boolean; onChange: (v: boolean) => void; locked?: boolean; onLocked?: () => void }> = ({ label, desc, value, onChange, locked, onLocked }) => {
  // Locked rows (Elite-only toggles): turning ON goes to Subscribe;
  // turning OFF is always allowed, so legacy users can exit Ghost Mode.
  const handleToggle = (v: boolean) => {
    if (locked && v === true) { onLocked?.(); return; }
    onChange(v);
  };
  return (
  <div className="flex justify-between items-center gap-3 cursor-pointer" onClick={() => handleToggle(!value)}>
    <div className="min-w-0"><p className="text-sm font-black text-slate-700">{label}{locked && !value ? <span className="ml-2 text-[10px] font-black uppercase tracking-widest text-amber-700 bg-amber-100 border border-amber-300 px-1.5 py-0.5 rounded-full">Elite only</span> : null}</p><p className="text-xs sm:text-sm text-slate-500">{desc}</p></div>
    <ToggleSwitch value={value} onChange={handleToggle} />
  </div>
  );
};

const Field: React.FC<{ label: string; value: string; onChange: (v: string) => void; textarea?: boolean; type?: string; placeholder?: string; maxLength?: number }> = ({ label, value, onChange, textarea, type = 'text', placeholder, maxLength }) => (
  <div>
    <label className="text-xs sm:text-sm font-bold text-gray-500 uppercase tracking-widest pl-2">{label}</label>
    {textarea ? (
      <textarea value={value} onChange={e => onChange(e.target.value)} rows={3} maxLength={maxLength} placeholder={placeholder} className="w-full bg-white border border-[#cfe0f5] rounded-xl px-4 py-3 text-sm text-slate-700 focus:outline-none focus:border-blue-500 transition-colors placeholder-gray-500" />
    ) : (
      <input type={type} value={value} onChange={e => onChange(e.target.value)} maxLength={maxLength} placeholder={placeholder} className="w-full bg-white border border-[#cfe0f5] rounded-xl px-4 py-3 text-sm text-slate-700 focus:outline-none focus:border-blue-500 transition-colors placeholder-gray-500" />
    )}
  </div>
);

export default Settings;

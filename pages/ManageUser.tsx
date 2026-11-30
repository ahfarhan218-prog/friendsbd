import React, { useState, useEffect } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { mongoService, API_BASE, getAuthHeaders } from '../services/mongoService';
import { triggerToast } from '../components/NotificationToast';

const AdminUserManagement: React.FC = () => {
  const { userId } = useParams();
  const navigate = useNavigate();
  const [loading, setLoading] = useState(true);
  const [targetUser, setTargetUser] = useState<any>(null);

  // Tab State
  const [activeTab, setActiveTab] = useState<'dashboard' | 'tools' | 'audit'>('tools');

  // Tools Form States
  const [reason, setReason] = useState('');
  const [plusses, setPlusses] = useState('0');
  const [goldCoins, setGoldCoins] = useState('0');
  const [silverCoins, setSilverCoins] = useState('0');
  const [takaBalance, setTakaBalance] = useState('0');
  const [selectedRole, setSelectedRole] = useState('user');
  const [badges, setBadges] = useState<string[]>([]);

  // Restrictions States
  const [banStates, setBanStates] = useState({
    fullBan: false,
    pmBan: false,
    shoutBan: false,
    chatBan: false,
    shadowBan: false,
  });

  // Automated Strike System
  const [strikes, setStrikes] = useState(0);

  // 2FA Security
  const [disable2FAConfirm, setDisable2FAConfirm] = useState(false);

  // Direct System Notice
  const [systemNotice, setSystemNotice] = useState('');

  // Dashboard States
  const [activeSession, setActiveSession] = useState(false);
  const [activityTimeline, setActivityTimeline] = useState<any[]>([]);

  // Audit States
  const [auditLogs, setAuditLogs] = useState<any[]>([]);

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
  // role live via /auth/me — a localStorage session proves nothing, and a
  // moderator (who sees the profile link) cannot use the admin-only
  // admin-update endpoint the tools below call. The server remains the
  // real control; this only keeps non-admins out of the UI.
  useEffect(() => {
    fetch(`${API_BASE}/auth/me`, { headers: getAuthHeaders() })
      .then(async (res) => {
        if (!res.ok) throw new Error('Not authorized');
        const me = await res.json();
        if (me?.role !== 'admin') throw new Error('Not an admin');
      })
      .catch(() => navigate('/home'));
  }, []);

  // H-8 (defense in depth, same as AdminPanel): the link to this page is
  // staff-gated in UserProfile, but the route itself must also verify the
  // role live via /auth/me — a localStorage session proves nothing, and a
  // moderator (who sees the profile link) cannot use the admin-only
  // admin-update endpoint the tools below call. The server remains the
  // real control; this only keeps non-admins out of the UI.
  useEffect(() => {
    fetch(`${API_BASE}/auth/me`, { headers: getAuthHeaders() })
      .then(async (res) => {
        if (!res.ok) throw new Error('Not authorized');
        const me = await res.json();
        if (me?.role !== 'admin') throw new Error('Not an admin');
      })
      .catch(() => navigate('/home'));
  }, []);

  useEffect(() => {
    let active = true;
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
        const res = await fetch(`${API_BASE}/users/${userId}`, { headers: getAuthHeaders() });
        if (!res.ok) throw new Error('User not found');
        const userData = await res.json();
        
        if (active) {
          setTargetUser(userData);
          setPlusses(userData.plusses?.toString() || '0');
          setGoldCoins(userData.goldenCoins?.toString() || '0');
          setSilverCoins(userData.silverPoints?.toString() || '0');
          setTakaBalance(userData.balance_taka?.toString() || '0');
          setSelectedRole(userData.user_role || userData.role || 'user');
          setBadges(userData.badges || []);
          setStrikes(userData.strikes || 0);
          setBanStates({
            fullBan: !!userData.isBanned,
            pmBan: !!userData.pmBan,
            shoutBan: !!userData.shoutBan,
            chatBan: !!userData.chatBan,
            shadowBan: !!userData.isShadowBanned,
          });
          setActiveSession(!!userData.sessionToken);

          // Fetch activities
          const username = userData.username || userData.name;
          if (username) {
             const acts = await mongoService.getUserActivities(username);
             setActivityTimeline(acts);
          }
          setLoading(false);
        }
      } catch (err) {
        console.error(err);
        if (active) setLoading(false);
      }
    };
    loadUser();
    return () => { active = false; };
  }, [userId]);

  // Load audit logs when switching to audit tab
  useEffect(() => {
    if (activeTab === 'audit' && userId) {
      mongoService.getUserAuditLogs(userId).then(setAuditLogs);
    }
  }, [activeTab, userId]);

  const handleAdminUpdate = async (updates: any) => {
    if (!reason.trim()) {
      triggerToast({ id: 'err-reason', type: 'SYSTEM', message: 'Action Reason is required!', senderId: 'sys', senderName: 'System', timestamp: Date.now(), isRead: true });
      return;
    }
    // adminUpdateUser throws on failure (and returns the updated user),
    // so success is only toasted after it resolves.
    try {
      const res = await mongoService.adminUpdateUser(targetUser.id, updates, reason, adminId, adminName);
      if (res) setTargetUser(res);
      triggerToast({ id: `ok-${Date.now()}`, type: 'SYSTEM', message: 'User updated successfully.', senderId: 'sys', senderName: 'System', timestamp: Date.now(), isRead: true });
      setReason(''); // clear reason
    } catch (err: any) {
      console.error(err);
      triggerToast({ id: `err-${Date.now()}`, type: 'SYSTEM', message: `Failed to update user: ${err?.message || 'Unknown error'}`, senderId: 'sys', senderName: 'System', timestamp: Date.now(), isRead: true });
    }
  };

  const handleToggleBan = async (key: string, dbField: string) => {
    if (!reason.trim()) {
      triggerToast({ id: 'err-reason', type: 'SYSTEM', message: 'Action Reason is required!', senderId: 'sys', senderName: 'System', timestamp: Date.now(), isRead: true });
      return;
    }
    const isActive = (banStates as any)[key];
    const newState = !isActive;
    setBanStates(prev => ({ ...prev, [key]: newState }));
    await handleAdminUpdate({ [dbField]: newState });
  };

  const handleToggleBadge = async (badgeId: string) => {
    if (!reason.trim()) {
      triggerToast({ id: 'err-reason', type: 'SYSTEM', message: 'Action Reason is required!', senderId: 'sys', senderName: 'System', timestamp: Date.now(), isRead: true });
      return;
    }
    const hasBadge = badges.includes(badgeId);
    const updatedBadges = hasBadge 
      ? badges.filter(b => b !== badgeId)
      : [...badges, badgeId];
    
    setBadges(updatedBadges);
    await handleAdminUpdate({ badges: updatedBadges });
  };

  // Strike via the dedicated endpoint (Phase 1): increments strikes
  // server-side, auto-bans at 3, logs to adminLogs and notifies the user.
  // The old code set strikes through admin-update, which logged the change
  // but never notified the user.
  const issueStrike = async () => {
    if (!reason.trim()) {
      triggerToast({ id: 'err-reason', type: 'SYSTEM', message: 'Action Reason is required!', senderId: 'sys', senderName: 'System', timestamp: Date.now(), isRead: true });
      return;
    }
    const result = await mongoService.issueStrike(targetUser.id, reason);
    if (result) {
      setStrikes(result.strikes);
      setBanStates(prev => ({ ...prev, fullBan: result.banned || prev.fullBan }));
      setTargetUser((prev: any) => prev ? { ...prev, strikes: result.strikes, isBanned: result.banned || prev.isBanned } : prev);
      triggerToast({ id: `ok-${Date.now()}`, type: 'SYSTEM', message: result.banned ? 'Strike issued — user auto-banned at 3 strikes.' : `Strike issued (${result.strikes}/3).`, senderId: 'sys', senderName: 'System', timestamp: Date.now(), isRead: true });
      setReason('');
    } else {
      triggerToast({ id: `err-${Date.now()}`, type: 'SYSTEM', message: 'Failed to issue strike.', senderId: 'sys', senderName: 'System', timestamp: Date.now(), isRead: true });
    }
  };

  const forceLogout = async () => {
    if (!reason.trim()) {
      triggerToast({ id: 'err-reason', type: 'SYSTEM', message: 'Action Reason is required!', senderId: 'sys', senderName: 'System', timestamp: Date.now(), isRead: true });
      return;
    }
    const success = await mongoService.forceLogoutUser(targetUser.id, reason, adminId, adminName);
    if (success) {
      setActiveSession(false);
      triggerToast({ id: 'logout', type: 'SYSTEM', message: 'User forcefully logged out.', senderId: 'sys', senderName: 'System', timestamp: Date.now(), isRead: true });
      setReason(''); // clear reason
    }
  };

  const injectAlert = async () => {
    if (!systemNotice.trim()) return;
    const success = await mongoService.sendSystemNotice(targetUser.id, systemNotice);
    if (success) {
      setSystemNotice('');
      triggerToast({ id: 'alert', type: 'SYSTEM', message: 'System alert injected successfully.', senderId: 'sys', senderName: 'System', timestamp: Date.now(), isRead: true });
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

  return (
    <div className="min-h-screen bg-[#f0f7ff] text-slate-900 pb-12 font-inter w-full overflow-x-hidden text-sm sm:text-base">

      {/* HEADER SECTION */}
      <header className="relative overflow-hidden bg-gradient-to-br from-[#1e3a8a] via-[#2563eb] to-[#1d4ed8] pt-8 pb-16 px-4">
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_60%_0%,_#2563eb23,_transparent_70%)]" />
        <div className="relative z-10 max-w-4xl mx-auto flex flex-col gap-2">
          <div className="flex items-center gap-2">
            <span className="text-2xl">🛡️</span>
            <h1 className="text-xl sm:text-2xl font-black tracking-tight uppercase">Admin Control Panel</h1>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-sm text-slate-900/70 bg-blue-50 border border-[#cfe0f5] px-3 py-2 rounded-xl w-fit">
            <span>Managing <span className="text-blue-600 font-bold">@{targetUser.username || targetUser.name}</span></span>
            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
            <span className="text-[11px] bg-red-500/20 text-red-600 font-black px-2 py-0.5 rounded uppercase tracking-wider">RBAC Active</span>
          </div>
        </div>
      </header>

      {/* MAIN CONTAINER */}
      <div className="px-4 -mt-8 space-y-5 relative z-10 max-w-4xl mx-auto w-full">

        {/* TOP SUB-NAV BAR */}
        <div className="grid grid-cols-3 gap-2 bg-white border border-[#cfe0f5] p-1.5 rounded-2xl relative z-20">
          <button 
            onClick={() => setActiveTab('dashboard')} 
            className={`py-2.5 text-sm sm:text-base font-black rounded-xl text-center transition-all ${activeTab === 'dashboard' ? 'bg-blue-600 text-white shadow-lg' : 'text-slate-900/40 hover:text-slate-900/70 hover:bg-blue-50'}`}>
            📊 Dashboard
          </button>
          <button 
            onClick={() => setActiveTab('tools')} 
            className={`py-2.5 text-sm sm:text-base font-black rounded-xl text-center transition-all ${activeTab === 'tools' ? 'bg-blue-600 text-white shadow-lg' : 'text-slate-900/40 hover:text-slate-900/70 hover:bg-blue-50'}`}>
            🔧 User Tools
          </button>
          <button 
            onClick={() => setActiveTab('audit')} 
            className={`py-2.5 text-sm sm:text-base font-black rounded-xl text-center transition-all ${activeTab === 'audit' ? 'bg-blue-600 text-white shadow-lg' : 'text-slate-900/40 hover:text-slate-900/70 hover:bg-blue-50'}`}>
            📋 Audit Log
          </button>
        </div>

        {/* TARGET USER PROFILE CARD (Always Visible) */}
        <div className="bg-white border border-blue-500/30 rounded-2xl p-4 sm:p-5 flex items-center justify-between gap-4 shadow-lg shadow-blue-900/10">
          <div className="flex items-center gap-3 min-w-0">
            <img src={targetUser.avatar} alt="avatar" className="w-12 h-12 rounded-full object-cover border border-[#cfe0f5]" />
            <div>
              <h3 className="text-lg sm:text-xl font-black text-slate-900 flex items-center gap-2">
                @{targetUser.username || targetUser.name}
                {targetUser.isBanned || targetUser.strikes >= 3 ? (
                  <span className="text-xs bg-red-500/20 text-red-600 font-black px-2.5 py-1 rounded-full uppercase">Banned</span>
                ) : (
                  <span className="text-xs bg-emerald-500/20 text-emerald-600 font-black px-2.5 py-1 rounded-full uppercase">Clean</span>
                )}
              </h3>
              <p className="text-sm text-slate-900/50 font-mono mt-1 truncate">ID: {targetUser.id} · Role: {targetUser.user_role || targetUser.role}</p>
            </div>
          </div>
        </div>

        <AnimatePresence mode="wait">

          {/* =========================================
              DASHBOARD TAB
          ========================================= */}
          {activeTab === 'dashboard' && (
            <motion.div 
              key="dashboard"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              transition={{ duration: 0.2 }}
              className="space-y-5"
            >
              {/* 5. USER ENGAGEMENT STATS ANALYTICS MINI-DASHBOARD */}
              <div className="bg-white border border-[#cfe0f5] rounded-2xl p-4 sm:p-5 space-y-4">
                <h4 className="text-sm sm:text-base font-black text-slate-900/60 uppercase tracking-widest flex items-center gap-2">
                  📈 Engagement Analytics
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="bg-white border border-[#cfe0f5] rounded-xl p-4">
                    <p className="text-xs sm:text-sm font-bold text-slate-900/40 uppercase tracking-wider mb-1">Avg Online/Day</p>
                    <p className="text-xl sm:text-2xl font-black text-slate-900">{formatTime(targetUser.todayOnlineTime || 0)}</p>
                  </div>
                  <div className="bg-white border border-[#cfe0f5] rounded-xl p-4">
                    <p className="text-xs sm:text-sm font-bold text-slate-900/40 uppercase tracking-wider mb-1">Total Points</p>
                    <p className="text-xl sm:text-2xl font-black text-amber-600">{targetUser.points?.toLocaleString() || 0}</p>
                  </div>
                  <div className="bg-white border border-[#cfe0f5] rounded-xl p-4">
                    <p className="text-xs sm:text-sm font-bold text-slate-900/40 uppercase tracking-wider mb-1">Level</p>
                    <p className="text-xl sm:text-2xl font-black text-blue-600 truncate">Lvl {targetUser.level || 1}</p>
                  </div>
                </div>
              </div>

              {/* 3. DETAILED USER ACTIVITY TIMELINE */}
              <div className="bg-white border border-[#cfe0f5] rounded-2xl p-4 sm:p-5 space-y-4">
                <h4 className="text-sm sm:text-base font-black text-slate-900/60 uppercase tracking-widest flex items-center gap-2">
                  🕒 24h Activity Timeline
                </h4>
                <div className="bg-white border border-[#cfe0f5] rounded-xl p-4 max-h-[250px] overflow-y-auto custom-scrollbar space-y-4">
                  {activityTimeline.length === 0 ? (
                    <p className="text-sm text-slate-900/40 font-bold text-center py-4">No recent activity found.</p>
                  ) : activityTimeline.map((act, idx) => (
                    <div key={act.id || idx} className="flex gap-4 relative">
                      <div className="absolute top-2.5 left-2 w-0.5 h-full bg-blue-50 -z-10" />
                      <div className="w-4 h-4 rounded-full bg-blue-500 border-4 border-[#ffffff] shrink-0 mt-1" />
                      <div>
                        <p className="text-sm sm:text-base font-bold text-slate-900/90">{act.msg || (act.isTopic ? 'Created a new topic' : 'Activity logged')}</p>
                        <p className="text-xs sm:text-sm font-bold text-slate-900/40 mt-0.5">{timeAgo(act.timestamp)}</p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </motion.div>
          )}

          {/* =========================================
              USER TOOLS TAB
          ========================================= */}
          {activeTab === 'tools' && (
            <motion.div 
              key="tools"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              transition={{ duration: 0.2 }}
              className="space-y-5"
            >
              {/* ACTION REASON - INPUT (Must be prominent at the top) */}
              <div className="bg-white border border-amber-500/30 rounded-2xl p-4 sm:p-5 space-y-3 shadow-lg shadow-amber-900/10">
                <label className="text-sm sm:text-base font-black text-amber-600 uppercase tracking-wider flex items-center gap-2">
                  ⚠️ Action Reason <span className="text-red-500 text-xs sm:text-sm">(Required for all modifications)</span>
                </label>
                <input
                  type="text"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Provide a valid reason for auditing logs (e.g. 'Spamming in shoutbox')..."
                  className="w-full bg-[#f0f7ff] border border-[#cfe0f5] focus:border-amber-500/50 rounded-xl px-4 py-3.5 text-base sm:text-lg text-slate-900 placeholder-slate-400/20 outline-none transition-all font-medium"
                />
              </div>

              {/* 1. ACTIVE DEVICES & SESSION TRACKER */}
              <div className="bg-white border border-[#cfe0f5] rounded-2xl p-4 sm:p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <h4 className="text-sm sm:text-base font-black text-slate-900/60 uppercase tracking-widest flex items-center gap-2">
                    📱 Active Sessions
                  </h4>
                  <button onClick={forceLogout} className="bg-red-500/10 hover:bg-red-500/20 border border-red-500/50 text-red-600 font-black text-sm uppercase tracking-wider py-2.5 px-4 rounded-xl active:scale-95 transition-all w-full sm:w-auto">
                    Force Logout All
                  </button>
                </div>
                <div className="space-y-2">
                  {activeSession ? (
                    <div className="bg-white border border-[#cfe0f5] rounded-xl p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div>
                        <p className="text-sm sm:text-base font-bold text-slate-900 flex items-center gap-2">
                          Primary Session
                          <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                        </p>
                        <p className="text-xs sm:text-sm font-medium text-slate-900/40 mt-1">Logged in via Auth Token</p>
                      </div>
                      <div className="text-xs sm:text-sm font-bold text-slate-900/30 uppercase tracking-wider bg-blue-50 px-3 py-1.5 rounded-lg w-fit">
                        Active
                      </div>
                    </div>
                  ) : (
                    <p className="text-sm text-slate-900/40 font-bold p-2">No active sessions found.</p>
                  )}
                </div>
              </div>

              {/* 4. AUTOMATED STRIKE & WARNING SYSTEM */}
              <div className="bg-white border border-[#cfe0f5] rounded-2xl p-4 sm:p-5 space-y-4">
                <h4 className="text-sm sm:text-base font-black text-slate-900/60 uppercase tracking-widest flex items-center gap-2">
                  🚨 Automated Strike System
                </h4>
                <div className="bg-white border border-[#cfe0f5] p-4 sm:p-5 rounded-xl space-y-4">
                  <div className="flex items-center justify-between">
                    <span className="text-sm sm:text-base font-bold text-slate-900/80 uppercase">Warning Level</span>
                    <span className="text-sm sm:text-base font-black text-amber-600">{strikes} / 3 Strikes</span>
                  </div>
                  
                  {/* Progress Bar */}
                  <div className="flex gap-2 h-3">
                    {[1, 2, 3].map(s => (
                      <div key={s} className={`flex-1 rounded-full ${s <= strikes ? (s === 3 ? 'bg-red-500 shadow-[0_0_10px_rgba(239,68,68,0.5)]' : 'bg-amber-500 shadow-[0_0_10px_rgba(245,158,11,0.5)]') : 'bg-blue-100'}`} />
                    ))}
                  </div>
                  
                  <p className="text-xs sm:text-sm text-slate-900/40 font-medium">
                    Hitting 3 strikes automatically triggers a system restriction (Full Ban).
                  </p>
                  
                  <button 
                    onClick={issueStrike}
                    className="w-full bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/50 text-amber-600 font-black text-sm sm:text-base uppercase tracking-wider py-3 px-4 rounded-xl active:scale-[0.98] transition-all flex items-center justify-center gap-2"
                  >
                    <span className="text-lg">⚠️</span> Issue +1 Strike
                  </button>
                </div>
              </div>

              {/* RESTRICTION TOGGLES & 2. SHADOW BAN */}
              <div className="bg-white border border-[#cfe0f5] rounded-2xl p-4 sm:p-5 space-y-4">
                <h4 className="text-sm sm:text-base font-black text-slate-900/60 uppercase tracking-widest flex items-center gap-2">
                  🚫 Restriction Toggles
                </h4>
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
                        className={`p-3.5 sm:p-4 rounded-xl border text-center transition-all flex flex-col items-center justify-center min-w-0 active:scale-[0.95] ${isActive ? (toggle.key === 'shadowBan' ? 'bg-indigo-900/40 border-indigo-500 text-blue-700 font-black shadow-[0_0_15px_rgba(99,102,241,0.2)]' : 'bg-red-600/30 border-red-500 text-slate-900 font-black') : 'bg-[#f0f7ff] border-[#cfe0f5] text-slate-900/60 font-medium hover:bg-blue-50'}`}
                      >
                        <span className="text-sm sm:text-base font-bold truncate w-full mb-1.5">{toggle.label}</span>
                        <span className={`text-[11px] sm:text-xs px-2.5 py-1 rounded-full font-black uppercase tracking-wider ${isActive ? (toggle.key === 'shadowBan' ? 'bg-indigo-500 text-white' : 'bg-red-500 text-white') : 'bg-blue-100 text-slate-900/40'}`}>
                          {isActive ? 'ON' : 'OFF'}
                        </span>
                      </button>
                    );
                  })}
                </div>
                {banStates.shadowBan && (
                  <motion.p initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} className="text-xs sm:text-sm text-blue-700/80 font-medium bg-indigo-900/20 border border-indigo-500/20 p-3 rounded-xl mt-3">
                    Ghost Restrict Active: User can post normally, but their content is globally hidden from other users.
                  </motion.p>
                )}
              </div>

              {/* 7. DIRECT SYSTEM SCREEN NOTICE */}
              <div className="bg-white border border-cyan-500/30 rounded-2xl p-4 sm:p-5 space-y-4 relative overflow-hidden">
                <div className="absolute top-0 right-0 w-32 h-32 bg-cyan-500/10 rounded-full blur-3xl -mr-10 -mt-10 pointer-events-none" />
                <h4 className="text-sm sm:text-base font-black text-cyan-600 uppercase tracking-widest flex items-center gap-2 relative z-10">
                  ✉️ Send Direct System Notice Alert
                </h4>
                <p className="text-xs sm:text-sm text-slate-900/50 relative z-10">
                  This notice will pop up natively on the user's active viewport and lock their screen until they acknowledge it.
                </p>
                <div className="space-y-3 relative z-10">
                  <textarea
                    value={systemNotice}
                    onChange={(e) => setSystemNotice(e.target.value)}
                    placeholder="e.g., Please avoid using bad words..."
                    className="w-full bg-[#f0f7ff] border border-[#cfe0f5] focus:border-cyan-500/50 rounded-xl px-4 py-3.5 text-sm sm:text-base text-slate-900 placeholder-slate-400/20 outline-none min-h-[100px] resize-y"
                  />
                  <button onClick={injectAlert} className="w-full bg-cyan-500 hover:bg-cyan-600 text-[#f0f7ff] font-black text-sm sm:text-base uppercase tracking-wider py-3.5 rounded-xl active:scale-[0.98] transition-all">
                    Inject Alert Now
                  </button>
                </div>
              </div>

              {/* WALLET & STAT DRIVERS */}
              <div className="bg-white border border-[#cfe0f5] rounded-2xl p-4 sm:p-5 space-y-5">
                <h4 className="text-sm sm:text-base font-black text-slate-900/60 uppercase tracking-widest flex items-center gap-2">
                  💰 Wallet & Stat Drivers
                </h4>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {[
                    { label: '👍 Plusses', val: plusses, set: setPlusses, dbField: 'plusses' },
                    { label: '🪙 Gold Coins', val: goldCoins, set: setGoldCoins, dbField: 'goldenCoins' },
                    { label: '🔘 Silver Coins', val: silverCoins, set: setSilverCoins, dbField: 'silverPoints' },
                    { label: '💵 Taka Balance', val: takaBalance, set: setTakaBalance, dbField: 'balance_taka' },
                  ].map((inputItem) => (
                    <div key={inputItem.label} className="flex flex-col gap-2">
                      <label className="text-xs sm:text-sm font-bold text-slate-900/60 uppercase tracking-wider">{inputItem.label}</label>
                      <div className="flex gap-2">
                        <input
                          type="number"
                          value={inputItem.val}
                          onChange={(e) => inputItem.set(e.target.value)}
                          className="flex-1 bg-[#f0f7ff] border border-[#cfe0f5] rounded-xl px-4 py-3 text-base text-slate-900 font-mono outline-none"
                        />
                        <button onClick={() => handleAdminUpdate({ [inputItem.dbField]: Number(inputItem.val) })} className="bg-blue-600 hover:bg-blue-700 active:scale-95 text-white font-black text-sm uppercase tracking-wider px-5 rounded-xl shrink-0 transition-all">
                          Set
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* 🌟 GROUP 1: GENERAL & VIP TIERS */}
              <div className="bg-white border border-[#cfe0f5] rounded-2xl p-4 sm:p-5 space-y-4">
                <h4 className="text-sm sm:text-base font-black text-slate-900/60 uppercase tracking-widest flex items-center gap-2">
                  👥 General & VIP Tiers
                </h4>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                  {[
                    { id: 'starter', label: 'Starter' },
                    { id: 'user', label: 'User' },
                    { id: 'trusted_member', label: 'Trusted Member' },
                    { id: 'veteran_member', label: 'Veteran Member' },
                    { id: 'premium', label: 'Premium' },
                    { id: 'elite_vip', label: 'Elite VIP' }
                  ].map((role) => (
                    <button
                      key={role.id}
                      onClick={() => handleAdminUpdate({ user_role: role.id })}
                      className={`min-h-[44px] py-2.5 px-3 rounded-xl text-sm font-black uppercase tracking-wider transition-all border ${
                        selectedRole === role.id 
                          ? 'bg-blue-100 text-slate-900 border-white/30 shadow-inner' 
                          : 'bg-[#f0f7ff] text-slate-900/40 border-[#cfe0f5] hover:bg-blue-50'
                      }`}
                    >
                      {role.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* 🛡️ GROUP 2: MODERATION TEAM */}
              <div className="bg-white border border-indigo-500/20 rounded-2xl p-4 sm:p-5 space-y-4 shadow-[0_0_20px_rgba(79,70,229,0.05)]">
                <h4 className="text-sm sm:text-base font-black text-blue-600 uppercase tracking-widest flex items-center gap-2">
                  🛡️ Moderation Team
                </h4>
                <div className="grid grid-cols-2 gap-2.5">
                  {[
                    { id: 'junior_moderator', label: '🟢 Jr. Moderator' },
                    { id: 'moderator', label: '🔵 Moderator' },
                    { id: 'senior_moderator', label: '🟡 Sr. Moderator' },
                    { id: 'head_moderator', label: '🔥 Head Moderator' },
                    { id: 'admin', label: '👑 Admin' }
                  ].map((role) => (
                    <button
                      key={role.id}
                      onClick={() => handleAdminUpdate({ user_role: role.id })}
                      className={`min-h-[44px] py-2.5 px-3 rounded-xl text-sm font-black uppercase tracking-wider transition-all border ${
                        selectedRole === role.id 
                          ? 'bg-indigo-600/20 text-blue-700 border-indigo-500/50 shadow-[0_0_15px_rgba(99,102,241,0.3)]' 
                          : 'bg-[#f0f7ff] text-blue-700/40 border-indigo-500/10 hover:border-indigo-500/30'
                      }`}
                    >
                      {role.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* ⚡ GROUP 3: FUNCTIONAL STAFF */}
              <div className="bg-white border border-amber-500/20 rounded-2xl p-4 sm:p-5 space-y-4 shadow-[0_0_20px_rgba(245,158,11,0.05)]">
                <h4 className="text-sm sm:text-base font-black text-amber-600 uppercase tracking-widest flex items-center gap-2">
                  ⚡ Functional Staff
                </h4>
                <div className="grid grid-cols-2 gap-2.5">
                  {[
                    { id: 'content_creator', label: '✍️ Content Creator' },
                    { id: 'event_organizer', label: '🏏 Event Organizer' },
                    { id: 'support_staff', label: '🛠️ Support Staff' },
                    { id: 'system_bot', label: '🤖 System Bot' }
                  ].map((role) => (
                    <button
                      key={role.id}
                      onClick={() => handleAdminUpdate({ user_role: role.id })}
                      className={`min-h-[44px] py-2.5 px-3 rounded-xl text-sm font-black uppercase tracking-wider transition-all border ${
                        selectedRole === role.id 
                          ? 'bg-amber-600/20 text-amber-700 border-amber-500/50 shadow-[0_0_15px_rgba(245,158,11,0.3)]' 
                          : 'bg-[#f0f7ff] text-amber-700/40 border-amber-500/10 hover:border-amber-500/30'
                      }`}
                    >
                      {role.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* 🎮 GROUP 4: GAMIFIED BADGES */}
              <div className="bg-white border border-emerald-500/20 rounded-2xl p-4 sm:p-5 space-y-4 shadow-[0_0_20px_rgba(16,185,129,0.05)]">
                <h4 className="text-sm sm:text-base font-black text-emerald-600 uppercase tracking-widest flex items-center gap-2">
                  🎮 Gamified Badges
                </h4>
                <div className="grid grid-cols-2 gap-2.5">
                  {[
                    { id: 'prediction_master', label: '🔮 Prediction Master' },
                    { id: 'league_champion', label: '🥇 League Champion' },
                    { id: 'shout_king', label: '💥 Shout King' },
                    { id: 'night_owl', label: '🌙 Night Owl' },
                    { id: 'coin_tycoon', label: '💎 Coin Tycoon' },
                    { id: 'verified_merchant', label: '🛡️ Verified Merchant' }
                  ].map((badge) => {
                    const isActive = badges.includes(badge.id);
                    return (
                      <button
                        key={badge.id}
                        onClick={() => handleToggleBadge(badge.id)}
                        className={`min-h-[44px] py-2.5 px-3 rounded-xl text-sm font-black transition-all border flex flex-col items-center justify-center gap-1 ${
                          isActive 
                            ? 'bg-emerald-600/20 text-emerald-600 border-emerald-500/50 shadow-[0_0_10px_rgba(16,185,129,0.2)]' 
                            : 'bg-[#f0f7ff] text-slate-900/40 border-[#cfe0f5] hover:border-emerald-500/30 hover:text-emerald-600/60'
                        }`}
                      >
                        <span>{badge.label}</span>
                        <span className={`text-[10px] sm:text-xs uppercase tracking-widest px-2 py-0.5 rounded-full ${isActive ? 'bg-emerald-500 text-[#f0f7ff]' : 'bg-blue-100'}`}>
                          {isActive ? 'ENABLED' : 'DISABLED'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </motion.div>
          )}

          {/* =========================================
              AUDIT LOG TAB
          ========================================= */}
          {activeTab === 'audit' && (
            <motion.div 
              key="audit"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              transition={{ duration: 0.2 }}
              className="bg-white border border-[#cfe0f5] rounded-2xl p-4 sm:p-5 space-y-4"
            >
              <div className="flex items-center justify-between">
                <h4 className="text-sm sm:text-base font-black text-slate-900/60 uppercase tracking-widest flex items-center gap-2">
                  📋 Administrative Audit Log
                </h4>
                <span className="text-xs bg-blue-50 text-slate-900/40 px-3 py-1 rounded-full font-bold">
                  {auditLogs.length} Events Logged
                </span>
              </div>

              {auditLogs.length === 0 ? (
                <div className="bg-white border border-[#cfe0f5] rounded-xl p-8 text-center">
                  <p className="text-slate-900/40 font-bold text-sm sm:text-base">No administrative actions have been logged for this user.</p>
                </div>
              ) : (
                <div className="space-y-3">
                  {auditLogs.map((log) => (
                    <div key={log.id} className="bg-white border border-[#cfe0f5] rounded-xl p-4 flex flex-col gap-2">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-[#cfe0f5] pb-2">
                        <p className="text-sm sm:text-base font-black text-slate-900">
                          {log.action}
                        </p>
                        <p className="text-[11px] sm:text-xs font-bold text-slate-900/40 bg-blue-50 px-2 py-1 rounded w-fit">
                          {new Date(log.timestamp).toLocaleString()}
                        </p>
                      </div>
                      <div>
                        <p className="text-xs sm:text-sm font-bold text-slate-900/60 uppercase tracking-wider mb-1">Moderator Reason</p>
                        <p className="text-sm text-slate-900/90 font-medium italic border-l-2 border-amber-500/50 pl-3">
                          "{log.details}"
                        </p>
                      </div>
                      <div className="flex items-center gap-2 mt-1">
                        <span className="w-5 h-5 rounded-full bg-blue-500/20 text-blue-600 flex items-center justify-center text-[10px] font-black">
                          {log.deletedByName ? log.deletedByName.charAt(0) : 'S'}
                        </span>
                        <p className="text-xs font-bold text-slate-900/40">Action taken by: {log.deletedByName || 'System'}</p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>

      </div>
    </div>
  );
};

export default AdminUserManagement;
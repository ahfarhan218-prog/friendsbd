import React, { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { APP_DRAWER_DATA } from '../constants';
import { triggerToast } from '../components/NotificationToast';
import { mongoService, API_BASE, getAuthHeaders } from '../services/mongoService';
import { shoutNotifApi } from '../services/siteFeatures';
import { countOnline, isUserOnline } from '../services/presence';
import { NumberSkeleton } from '../components/LoadingSkeleton';
import { QUIZ_SYSTEM_HIDDEN } from '../utils/quizVisibility';

const Apps: React.FC = () => {
  const navigate = useNavigate();
  const [searchQuery, setSearchQuery] = useState('');
  const [activeCategory, setActiveCategory] = useState<string>('all');
  const [unreadNotifs, setUnreadNotifs] = useState(0);
  const [unreadMsgs, setUnreadMsgs] = useState(0);
  const [onlineUsers, setOnlineUsers] = useState<number>(0);
  const [totalUsers, setTotalUsers] = useState<number>(0);
  const [forumCount, setForumCount] = useState<number>(0);
  const [quizCount, setQuizCount] = useState<number>(0);
  // Most Loved tile badge: how many people are on this week's reaction
  // leaderboard (real count from GET /shouts/leaderboard/reactions).
  const [lovedCount, setLovedCount] = useState<number>(0);
  const [onlineFriendsCount, setOnlineFriendsCount] = useState<number>(0);
  const [followingCount, setFollowingCount] = useState<number>(0);
  // Zero-flash fix: header Online/Members are skeleton until the
  // first counts fetch settles; a real 0 shows only after that.
  const [countsLoaded, setCountsLoaded] = useState(false);

  // Define valid routes configured in App.tsx
  const currentUserId = useCallback(() => {
    try { return JSON.parse(localStorage.getItem('user_session') || '{}').id; } catch { return null; }
  }, [])();

  useEffect(() => {
    const uid = currentUserId;
    if (!uid) return;
    const unsub = mongoService.listenUserNotifications(uid, (notifs) => {
      setUnreadNotifs(notifs.filter(n => !n.isRead && n.type !== 'MESSAGE').length);
      setUnreadMsgs(notifs.filter(n => !n.isRead && n.type === 'MESSAGE').length);
    });
    return () => unsub();
  }, [currentUserId]);

  // AUDIT-B: the old fetch called GET /users with NO auth header, but
  // that route requires authenticateToken (H-7) — it always 401'd, so
  // Members/Online stayed 0, and the raw `isOnline` flag it counted is
  // stale-prone. Use the same source as Layout/Home/Members:
  // mongoService.getUsers() (authenticated) + the live socket set from
  // GET /users/online, counted through the shared presence rule.
  // The per-tile counts below come from the same sources the Forum and
  // Quiz pages read — the old hardcoded badges ('2K' Forums, '6' Quiz
  // Area) were invented numbers, not data.
  useEffect(() => {
    // Instant paint from the safe site cache (sanitized public users),
    // then the fresh fetch below replaces the counts.
    const cachedUsers = mongoService.peekCachedUsers();
    if (cachedUsers && cachedUsers.length) {
      setTotalUsers(cachedUsers.length);
      setOnlineUsers(countOnline(cachedUsers, Date.now(), new Set()));
      setCountsLoaded(true);
    }
    const fetchCounts = async () => {
      try {
        const [users, socketIds] = await Promise.all([mongoService.getUsers(), mongoService.getOnlineUserIds()]);
        const list = Array.isArray(users) ? users : [];
        const now = Date.now();
        const socketSet = new Set(socketIds);
        setTotalUsers(list.length);
        setOnlineUsers(countOnline(list, now, socketSet));
        let followingIds: string[] = [];
        try { followingIds = JSON.parse(localStorage.getItem('user_session') || '{}').following || []; } catch {}
        setFollowingCount(followingIds.length);
        const followingSet = new Set(followingIds.map(String));
        setOnlineFriendsCount(list.filter((u: any) => followingSet.has(String(u.id)) && isUserOnline(u, now, socketSet)).length);
      } catch {} finally { setCountsLoaded(true); }
      try {
        const tRes = await fetch(`${API_BASE}/forum/threads`);
        if (tRes.ok) { const t = await tRes.json(); setForumCount(Array.isArray(t) ? t.length : 0); }
      } catch {}
      try {
        if (!QUIZ_SYSTEM_HIDDEN) {
        const qRes = await fetch(`${API_BASE}/quizzes`, { headers: getAuthHeaders() });
        if (qRes.ok) { const q = await qRes.json(); setQuizCount(Array.isArray(q) ? q.length : 0); }
        }
      } catch {}
      try {
        const loved = await shoutNotifApi.reactionLeaderboard('week');
        setLovedCount(Array.isArray(loved) ? loved.length : 0);
      } catch {}
    };
    fetchCounts();
    const interval = setInterval(fetchCounts, 30000);
    return () => clearInterval(interval);
  }, []);

  const VALID_ROUTES = new Set([
    'tournament',
    'coin-game',
    'silver-game',
    'lotto',
    'colorball',
    'monster-catcher',
    'district-conquest',
    // Magic Mystery Castle (2026-12-23): daily game at /magic-mystery-castle.
    'magic-mystery-castle',
    // Profile Design 2026-12-07: was 'profile/me' — no such route exists;
    // the tile showed "User not found". AppRoute.MY_PROFILE is now
    // 'profile', so the entry must match it here.
    'profile',
    'inbox',
    'conference',
    'notifications',
    'friends',
    'requests',
    'forum',
    'timeline',
    'shouts',
    'smiley',
    'ranks',
    'most-loved',
    'ap-leaderboard',
    'rewards',
    'missions',
    // Re-added 2026-12-06: real quizzes exist now (RP Reward System, PR #61).
    ...(QUIZ_SYSTEM_HIDDEN ? [] : ['quiz']),
    'manual-quiz',
    'tournament-announcement',
    'winners',
    // Audit C (2026-12-05): 'premium' REMOVED — there is no /premium route
    // in App.tsx, so it would 404. Do NOT re-add it: the old
    // pages/Premium.tsx self-granted isPremium in localStorage on its
    // simulated purchase (same class of problem as Elite, FIX-18), so
    // it must stay unrouted until the purchase flow is a real verified
    // one. WALLET AUDIT F3 (2026-12-10): Premium.tsx was DELETED.
    // Subscribe (2026-12-09): the real server-verified flow lives at
    // /subscribe now. 2026-12-24 swap: Reveal packs are on /subscribe,
    // the Elite pack is in the Shop (/premium redirects to /shop).
    'subscribe',
    // Elite Tools (Phase 1, 2026-12-09): /elite-tools route in App.tsx.
    'elite-tools',
    // Top Member (2026-12-13): full User-Rank list at /top-members.
    // The tile id was 'top_member' and not in this set, so it only
    // showed the "under active development" toast.
    'top-members',
    // Achievements (2026-12-14): full list at /achievements.
    'achievements',
    // Templates (2026-12-10): standalone Template Shop page, /templates.
    'templates',
    'shop',
    'staff',
    'support',
    'rules',
    'reminders',
    'bb-dashboard',
    'bb-editor',
    'bb-guide',
    'cricket-system-testing',
    'cricket-2',
    'marketplace',
    'inventory',
    'stats',
    'blog',
    'clan',
    'calendar',
    'groups',
    'gallery',
    'stories',
    // 47 site features — new pages
    'saved',
    'rooms',
    'memories',
    'gifts',
    'spin',
    'scheduled',
    'duels',
    // WALLET AUDIT M8 (2026-12-10), updated 2026-12-13: 'convert'
    // routes to the standalone /converter page via handleAppClick.
    'convert',
    // Verified (2026-12-13): Blue/Gold tick page at /verified.
    'verified'
    // FIX-04: 'live-tv' removed 2026-12-04 — hidden until working streams
    // are secured (172/181 dead). Route /live-tv still exists for direct
    // access with the 9 verified channels.
  ]);

  const handleAppClick = (appId: string, name: string) => {
    // WALLET AUDIT M8 (2026-12-10), updated 2026-12-13: conversion
    // now has its own page — the tile opens /converter instead of the
    // "under active development" toast. 'convert' is in VALID_ROUTES
    // so the tile is treated as live; only its destination is
    // remapped here.
    if (appId === 'convert') {
      navigate('/converter');
      return;
    }
    if (VALID_ROUTES.has(appId)) {
      navigate(`/${appId}`);
    } else {
      triggerToast({
        id: 'upcoming-' + appId,
        senderId: 'system',
        senderName: 'FriendsBD',
        senderAvatar: 'https://i.pravatar.cc/100?img=12',
        type: 'SYSTEM',
        message: `✨ The "${name}" portal is currently under active development and will launch in the next update!`,
        timestamp: Date.now(),
        isRead: false
      } as any);
    }
  };

  // Staff Panel tile: staff only (admin/moderator). BB Guide tile is for
  // every member (Rules section inside is staff-only, server-stripped). Hidden completely
  // for everyone else — no tile, no count. (UX only; /staff route and
  // the T-STAFF API enforce the DB role server-side.)
  const isStaffUser = (() => {
    try { const r = JSON.parse(localStorage.getItem('user_session') || '{}').role; return r === 'admin' || r === 'moderator'; } catch { return false; }
  })();
  const drawerData = isStaffUser ? APP_DRAWER_DATA
    : APP_DRAWER_DATA.map(section => ({ ...section, apps: section.apps.filter(app => app.id !== 'staff') }));

  // Totals for the header stats (computed from the visible app list).
  const totalApps = drawerData.reduce((n, s) => n + s.apps.length, 0);

  // Category filter + real-time search. Both apply together: a section is
  // shown only when it is the active category (or All) and has at least one
  // app matching the search query (app name or section name).
  const filteredSections = drawerData
    .filter((section) => activeCategory === 'all' || section.id === activeCategory)
    .map((section) => {
      const matchingApps = section.apps.filter(
        (app) =>
          app.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
          section.name.toLowerCase().includes(searchQuery.toLowerCase())
      );
      return { ...section, apps: matchingApps };
    })
    .filter((section) => section.apps.length > 0);

  const visibleApps = filteredSections.reduce((n, s) => n + s.apps.length, 0);

  const clearFilters = () => {
    setSearchQuery('');
    setActiveCategory('all');
  };

  return (
    <div className="min-h-screen bg-[#f0f7ff] font-inter pb-4 sm:pb-24 overflow-x-hidden">
      <style>{`
        @keyframes pulse-dot { 0%,100%{opacity:1} 50%{opacity:0.4} }
        .ac-card { background:#ffffff; border:1px solid #cfe0f5; border-radius:20px; }
        .ac-app-tile { transition: transform .2s ease, box-shadow .2s ease, border-color .2s ease; }
        .ac-app-tile:hover { transform: translateY(-3px); box-shadow: 0 10px 24px rgba(37, 99, 235, 0.14); }
        .animate-fade-in {
          animation: fadeIn 0.5s cubic-bezier(0.4, 0, 0.2, 1) forwards;
        }
        @keyframes fadeIn {
          from { opacity: 0; transform: translateY(15px); }
          to { opacity: 1; transform: translateY(0); }
        }
      `}</style>

      <div className="max-w-6xl mx-auto px-4 sm:px-6 pt-5 space-y-4">
        {/* Header — clean white card (replaces the old gradient title) */}
        <header className="ac-card p-5 sm:p-6">
          <div className="flex items-start gap-4">
            <button
              onClick={() => navigate('/home')}
              className="p-2 bg-blue-50 border border-[#cfe0f5] rounded-full text-[#1e3a8a] active:scale-90 transition-transform shrink-0"
              aria-label="Back to Home"
            >
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 19l-7-7m0 0l7-7m-7 7h18" /></svg>
            </button>
            <div className="min-w-0 flex-1">
              <p className="text-[11px] font-black uppercase tracking-[0.2em] text-[#2563eb]">FriendsBD · All apps</p>
              <div className="flex items-center gap-2 flex-wrap mt-1">
                <h2 className="text-xl sm:text-3xl font-black text-[#1e3a8a] tracking-tight">Apps Center</h2>
                <span className="text-[10px] font-black uppercase tracking-widest text-emerald-600 bg-emerald-500/10 border border-emerald-500/20 px-2 py-0.5 rounded-full flex items-center gap-1">
                  <span className="w-1.5 h-1.5 bg-emerald-500 rounded-full" style={{ animation: 'pulse-dot 2s infinite' }} /> Live
                </span>
              </div>
              <p className="text-xs sm:text-sm text-slate-500 font-medium mt-1 leading-relaxed">
                Browse and launch all community modules, interactive games, and social tools.
              </p>
            </div>
          </div>

          {/* Stats row */}
          <div className="flex items-stretch divide-x divide-[#cfe0f5] mt-5 -mb-1">
            <div className="flex-1 text-center px-2">
              <p className="text-lg sm:text-xl font-black text-[#1e3a8a] tabular-nums">{totalApps}</p>
              <p className="text-[10px] sm:text-xs font-bold uppercase tracking-wider text-slate-500">Apps</p>
            </div>
            <div className="flex-1 text-center px-2">
              <p className="text-lg sm:text-xl font-black text-[#1e3a8a] tabular-nums">{drawerData.length}</p>
              <p className="text-[10px] sm:text-xs font-bold uppercase tracking-wider text-slate-500">Categories</p>
            </div>
            <div className="flex-1 text-center px-2">
              <p className="text-lg sm:text-xl font-black text-emerald-600 tabular-nums">{countsLoaded ? onlineUsers : <NumberSkeleton className="h-5 w-10" label="Loading online count" />}</p>
              <p className="text-[10px] sm:text-xs font-bold uppercase tracking-wider text-slate-500">Online now</p>
            </div>
            <div className="flex-1 text-center px-2">
              <p className="text-lg sm:text-xl font-black text-[#1e3a8a] tabular-nums">{countsLoaded ? totalUsers : <NumberSkeleton className="h-5 w-12" label="Loading members count" />}</p>
              <p className="text-[10px] sm:text-xs font-bold uppercase tracking-wider text-slate-500">Members</p>
            </div>
          </div>
        </header>

        {/* Sticky search + category filter bar */}
        <div className="sticky top-0 z-30 ac-card p-3 space-y-3 shadow-sm">
          <div className="group flex items-center gap-3 bg-white border border-[#cfe0f5] focus-within:border-[#2563eb] rounded-xl px-4 transition-all">
            <svg className="w-5 h-5 shrink-0 text-slate-500 group-focus-within:text-[#2563eb] transition-colors" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" /></svg>
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search apps or categories..."
              className="flex-1 min-w-0 bg-transparent py-3 text-sm text-slate-900 font-medium outline-none placeholder:text-slate-500"
            />
            {searchQuery && (
              <button
                onClick={() => setSearchQuery('')}
                className="shrink-0 flex items-center text-slate-500 hover:text-slate-900 text-xs font-black uppercase tracking-widest transition-colors"
              >
                ✕ Clear
              </button>
            )}
          </div>

          {/* Category filters */}
          <div className="flex gap-1.5 overflow-x-auto pb-0.5 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            <button
              onClick={() => setActiveCategory('all')}
              className={`flex items-center gap-1.5 py-2 px-3 rounded-xl text-xs font-black uppercase tracking-wider whitespace-nowrap transition-all shrink-0 ${
                activeCategory === 'all'
                  ? 'bg-[#2563eb] text-white shadow-md shadow-blue-900/20'
                  : 'text-slate-500 hover:text-[#1e3a8a] hover:bg-blue-50 border border-[#cfe0f5]'
              }`}
            >
              <span>✨</span> All
              <span className={`text-[10px] font-black px-1.5 py-0.5 rounded-full ${activeCategory === 'all' ? 'bg-white/20 text-white' : 'bg-blue-50 text-[#2563eb]'}`}>{totalApps}</span>
            </button>
            {drawerData.map((section) => {
              const isActive = activeCategory === section.id;
              return (
                <button
                  key={section.id}
                  onClick={() => setActiveCategory(section.id)}
                  className={`flex items-center gap-1.5 py-2 px-3 rounded-xl text-xs font-black uppercase tracking-wider whitespace-nowrap transition-all shrink-0 ${
                    isActive
                      ? 'bg-[#2563eb] text-white shadow-md shadow-blue-900/20'
                      : 'text-slate-500 hover:text-[#1e3a8a] hover:bg-blue-50 border border-[#cfe0f5]'
                  }`}
                >
                  <span>{section.icon || '✨'}</span> {section.name}
                  <span className={`text-[10px] font-black px-1.5 py-0.5 rounded-full ${isActive ? 'bg-white/20 text-white' : 'bg-blue-50 text-[#2563eb]'}`}>{section.apps.length}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Categories / Grid Lists */}
        {filteredSections.length === 0 ? (
          <div className="ac-card p-4 sm:p-12 text-center space-y-3 max-w-md mx-auto animate-fade-in">
            <span className="text-5xl block">🔍</span>
            <h4 className="font-black text-sm text-[#1e3a8a]">No Apps Match Your Search</h4>
            <p className="text-xs sm:text-sm text-slate-500 font-medium leading-relaxed max-w-xs mx-auto">
              We couldn&apos;t find any tools matching &quot;{searchQuery}&quot;
              {activeCategory !== 'all' ? ` in ${drawerData.find((s) => s.id === activeCategory)?.name || 'this category'}` : ''}.
              Try double-checking your spelling.
            </p>
            <button
              onClick={clearFilters}
              className="mt-1 bg-[#2563eb] hover:bg-blue-700 text-white text-xs font-black uppercase tracking-wider px-4 py-2.5 rounded-xl transition-colors"
            >
              Clear search &amp; filters
            </button>
          </div>
        ) : (
          <div className="space-y-5">
            {filteredSections.map((section) => (
              <section
                key={section.id}
                className="ac-card p-4 sm:p-5 animate-fade-in"
              >
                {/* Category Header */}
                <div className="flex items-center justify-between gap-3 pb-4 border-b border-[#cfe0f5]">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-11 h-11 rounded-2xl bg-blue-50 border border-[#cfe0f5] flex items-center justify-center text-2xl shrink-0">
                      {section.icon || '✨'}
                    </div>
                    <div className="min-w-0">
                      <h3 className="font-black text-base text-[#1e3a8a] tracking-tight truncate">{section.name}</h3>
                      <p className="text-[11px] sm:text-xs text-slate-500 font-medium truncate">{section.desc}</p>
                    </div>
                  </div>
                  <span className="text-xs font-black text-[#2563eb] bg-blue-50 border border-[#cfe0f5] px-3 py-1 rounded-full whitespace-nowrap shrink-0">
                    {section.apps.length} {section.apps.length === 1 ? 'App' : 'Apps'}
                  </span>
                </div>

                {/* Apps Grid Layout */}
                <div className="grid grid-cols-4 sm:grid-cols-6 lg:grid-cols-8 gap-x-2 gap-y-5 sm:gap-x-3 pt-5">
                  {section.apps.map((app) => (
                    <button
                      key={app.id}
                      onClick={() => handleAppClick(app.id, app.name)}
                      className="ac-app-tile flex flex-col items-center group/app active:scale-95 select-none cursor-pointer outline-none rounded-2xl py-2"
                    >
                      <div className="relative">
                        <div className={`${app.color} w-14 h-14 sm:w-16 sm:h-16 rounded-[1.25rem] flex items-center justify-center text-3xl shadow-sm border transition-all duration-300 group-hover/app:scale-110 group-hover/app:shadow-md`}>
                          <span className="drop-shadow-sm select-none">{app.icon}</span>
                        </div>

                        {/* Pill Badge (real data overrides mock) */}
                        {(() => {
                          const badgeMap: Record<string, string> = {
                            'inbox': `${unreadMsgs}`,
                            'notifications': `${unreadNotifs}`,
                            'conference': `${onlineUsers}`,
                            // AUDIT-B: real online-friends count (following
                            // ids that are online under the shared presence
                            // rule) — the old `min(following, onlineUsers)`
                            // was a guess, not a count of online friends.
                            'friends': `${onlineFriendsCount}/${followingCount}`,
                            // AUDIT-B: real counts from the Forum / Quiz
                            // sources (fetched above) — replaces the
                            // hardcoded '2K' / '6' badges in constants.tsx.
                            'forum': `${forumCount}`,
                            'quiz': `${quizCount}`,
                            // Most Loved: real count of people on this
                            // week's reaction leaderboard (fetched above);
                            // '0' hides the badge when nobody reacted yet.
                            'most-loved': `${lovedCount}`,
                            // AUDIT-B: no real source exists for these
                            // badges ('18' Winners, '10' Staff were
                            // hardcoded in constants.tsx), so '0' hides
                            // them instead of inventing a number.
                            'winners': '0',
                            'staff': '0',
                          };
                          const realBadge = badgeMap[app.id];
                          const showBadge = realBadge !== undefined ? (realBadge !== '0' && realBadge !== '0/0') : !!(app as any).badge;
                          if (!showBadge) return null;
                          return (
                            <span className="absolute -top-2 -right-2 bg-gradient-to-r from-rose-500 to-blue-500 text-white text-[10px] sm:text-xs font-black px-1.5 py-0.5 rounded-full border border-rose-400 shadow-md z-10 whitespace-nowrap">
                              {realBadge !== undefined ? realBadge : (app as any).badge}
                            </span>
                          );
                        })()}
                      </div>

                      <span className="text-[11px] sm:text-xs font-bold text-slate-600 mt-2.5 text-center leading-tight w-full px-1 group-hover/app:text-[#2563eb] transition-colors duration-300">
                        {app.name}
                      </span>
                    </button>
                  ))}
                </div>
              </section>
            ))}

            {/* Footer */}
            <p className="text-center text-[11px] font-bold uppercase tracking-widest text-slate-500 pb-2">
              Showing {visibleApps} of {totalApps} apps · Updates live
            </p>
          </div>
        )}
      </div>
    </div>
  );
};

export default Apps;

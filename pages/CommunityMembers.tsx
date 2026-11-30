import React, { useState, useEffect } from 'react';
import { useNavigate, useSearchParams, Link } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { User } from '../types';
import { mongoService } from '../services/mongoService';
import { isUserOnline, lastSeenLabel } from '../services/presence';
import { connectSocket, getSocket } from '../services/socketService';

const FILTERS = [
  { id: 'all', label: 'All', icon: '👥' },
  { id: 'online', label: 'Online', icon: '🟢' },
  { id: 'male', label: 'Male', icon: '♂️' },
  { id: 'female', label: 'Female', icon: '♀️' },
  { id: 'staff', label: 'Staff', icon: '🛡️' },
  { id: 'premium', label: 'Premium', icon: '👑' },
];

// ── Online status ────────────────────────────────────────────────────────────
// ONE shared rule (services/presence.ts) used by every filter, the Online
// Now section and the card badges on this page, so All / Online / Male /
// Female / Staff / Premium can never disagree with each other:
//   • Ghost-mode users are never online.
//   • A user whose socket is currently connected to the server (the live
//     set from GET /users/online, refreshed every 5s below and updated
//     instantly by 'user:online' events) IS online.
//   • Otherwise: stored isOnline must be true AND lastActiveTime within
//     5 minutes. A missing/invalid/old timestamp means OFFLINE.
// Fixed 2026-12-01 — offline people showed as online. The old rule used a
// 30-minute window, treated a MISSING lastActiveTime as online (seeded
// admin `shahriar` had isOnline=true and no lastActiveTime at all, so he
// showed online forever), and mongoService captured Date.now() once at
// subscribe time, so nobody ever aged out while the page stayed open.
// The stored isOnline flag itself is stale-prone (no logout endpoint;
// a Render restart wipes the in-memory socket map but leaves DB flags
// true), so it is never trusted on its own.
const PRESENCE_HEARTBEAT_MS = 60 * 1000;

// ── Online categories ────────────────────────────────────────────────────────
// The categories that already exist on this page (the filter tabs): Staff
// (admin / moderator), Premium, and everyone else (Members).
type OnlineCategory = 'staff' | 'premium' | 'members';
const CATEGORY_META: { id: OnlineCategory; label: string; icon: string }[] = [
  { id: 'staff', label: 'Staff', icon: '🛡️' },
  { id: 'premium', label: 'Premium', icon: '👑' },
  { id: 'members', label: 'Members', icon: '👥' },
];

const categoryOf = (u: User): OnlineCategory => {
  if (u.role === 'admin' || u.role === 'moderator') return 'staff';
  if (u.isPremium) return 'premium';
  return 'members';
};

const groupOnlineByCategory = (online: User[]): Record<OnlineCategory, User[]> => {
  const groups: Record<OnlineCategory, User[]> = { staff: [], premium: [], members: [] };
  [...online]
    .sort((a, b) => (b.lastActiveTime || 0) - (a.lastActiveTime || 0))
    .forEach(u => { groups[categoryOf(u)].push(u); });
  return groups;
};

// ── Member card (shared by the flat grid and the grouped online view) ───────
// This is the one card design used everywhere on this page: avatar, name,
// @username, status / role badges, Lv / XP / country, Message button.
// The "Online Now" section and the Online filter render these same cards —
// not the small chips that were used before — so online members always look
// exactly like the cards in the grid below.
const MemberCard: React.FC<{ u: User; isOnline: boolean; timeTick: number; activeUser: User | null; navigate: (to: string) => void }> = ({ u, isOnline, timeTick, activeUser, navigate }) => (
  <motion.div layout initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.95 }} transition={{ duration: 0.2 }}
    className="mb-card p-5 flex flex-col items-center gap-3 text-center">
    <div className="relative shrink-0">
      <img src={u.avatar || `https://picsum.photos/seed/${u.id}/100`} className="w-16 h-16 rounded-full object-cover border-2 border-[#cfe0f5] mx-auto" alt=""
        onError={e => { (e.target as HTMLImageElement).src = `https://picsum.photos/seed/${u.id}/100`; }} />
      <span className={`absolute -bottom-0.5 -right-0.5 w-3.5 h-3.5 border-2 border-[#ffffff] rounded-full ${isOnline ? 'bg-emerald-400' : 'bg-gray-500'}`}
        style={isOnline ? { animation: 'pulse-dot 2s infinite' } : {}} />
    </div>

    <div className="min-w-0">
      <div className="flex items-center justify-center gap-1.5 flex-wrap">
        <Link to={u.id === activeUser?.id ? '/profile' : `/profile/${u.username}`} className="hover:underline">
          <span className="text-sm font-black text-slate-900 truncate max-w-[160px] block">{u.name}</span>
        </Link>
        {u.isVerified && <span className="text-blue-600 text-xs">✓</span>}
      </div>
      <p className="text-xs text-slate-900/40 font-medium mt-0.5">@{u.username}</p>
    </div>

    <div className="flex flex-wrap gap-1.5 justify-center">
      {isOnline && (
        <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-600 border border-emerald-500/20">
          🟢 {lastSeenLabel(u, timeTick) ?? 'Active now'}
        </span>
      )}
      {!isOnline && (
        <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-gray-500/10 text-gray-400 border border-gray-500/20">
          ⚫ Offline{lastSeenLabel(u, timeTick) ? ` · ${lastSeenLabel(u, timeTick)}` : ''}
        </span>
      )}
      {u.role === 'admin' && <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-red-500/10 text-red-600 border border-red-500/20">🛡️ Admin</span>}
      {u.role === 'moderator' && <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-blue-500/10 text-blue-600 border border-blue-500/20">⚖️ Mod</span>}
      {u.isPremium && <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-600 border border-amber-500/20">👑 Premium</span>}
      {(u.id === 'bot_chatgirl' || u.username === 'chatgirl' || u.userId === 1) && (
        <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-blue-500/10 text-blue-600 border border-blue-500/20">🤖 Bot</span>
      )}
      {u.gender && (u.gender.toLowerCase() === 'male' || u.gender.toLowerCase() === 'female') && (
        <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-blue-50 text-slate-900/40 border border-[#cfe0f5]">
          {u.gender.toLowerCase() === 'male' ? '♂️' : '♀️'}
        </span>
      )}
    </div>

    <div className="flex items-center justify-center gap-3 text-xs text-slate-900/40 font-medium">
      <span>Lv.{u.level || 1}</span>
      <span>•</span>
      <span>{u.points || 0} XP</span>
      <span>•</span>
      <span>{u.fromCountry ? (u.fromCountry.toLowerCase() === 'bangladesh' ? '🇧🇩' : u.fromCountry.toLowerCase() === 'india' ? '🇮🇳' : '🌍') : '🌍'}</span>
    </div>

    <button onClick={() => navigate(`/chat?userId=${u.id}`)}
      className="w-full bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white font-black py-2.5 rounded-xl transition-all text-sm text-center shadow-lg shadow-blue-900/20 active:scale-[0.98]">
      💬 Message
    </button>
  </motion.div>
);

const CommunityMembers: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialFilter = searchParams.get('filter') || 'all';

  const [users, setUsers] = useState<User[]>([]);
  const [filter, setFilter] = useState<string>(initialFilter);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeUser, setActiveUser] = useState<User | null>(null);
  const [timeTick, setTimeTick] = useState(Date.now());
  // Live socket-connected user ids (server truth, GET /users/online +
  // 'user:online' events). Passed to the shared isUserOnline() rule so a
  // currently-connected user shows online even if their stored
  // lastActiveTime is a moment stale — and so a disconnected user drops
  // off the moment the server says so.
  const [socketOnlineIds, setSocketOnlineIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    const timer = setInterval(() => setTimeTick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    const saved = localStorage.getItem('user_session');
    if (saved) { try { setActiveUser(JSON.parse(saved)); } catch (e) { console.error(e); } }
    const unsub = mongoService.listenUsers(list => setUsers(list));
    return () => unsub();
  }, []);

  // ── Live presence: socket 'user:online' events ───────────────────────────
  // The server broadcasts { userId, online } to the 'users' room whenever a
  // socket connects/disconnects. Events only maintain the live socket set
  // below — they must NOT stamp a fresh lastActiveTime onto the user
  // object (the old code did that, which resurrected offline users).
  // The authoritative snapshot comes from polling GET /users/online
  // every 5s, so a missed event can never leave a ghost "online" behind.
  useEffect(() => {
    if (!activeUser?.id) return;
    let socket: ReturnType<typeof getSocket> = null;
    try {
      connectSocket(activeUser.id);
      socket = getSocket();
    } catch (e) { console.warn('[Members] socket connect failed, polling fallback active:', e); }
    if (!socket) return;
    const onPresence = (data: { userId: string; online: boolean }) => {
      if (!data || !data.userId) return;
      setSocketOnlineIds(prev => {
        const next = new Set(prev);
        if (data.online) next.add(String(data.userId));
        else next.delete(String(data.userId));
        return next;
      });
    };
    socket.on('user:online', onPresence);
    return () => { socket?.off('user:online', onPresence); };
  }, [activeUser?.id]);

  // Authoritative live-socket snapshot, polled every 5s (same cadence as
  // the /users poll). Replaces the whole set each time, so the list can
  // only contain users whose socket is connected RIGHT NOW.
  useEffect(() => {
    let cancelled = false;
    const fetchOnlineIds = () => {
      mongoService.getOnlineUserIds()
        .then(ids => { if (!cancelled) setSocketOnlineIds(new Set(ids.map(String))); })
        .catch(() => {});
    };
    fetchOnlineIds();
    const id = setInterval(fetchOnlineIds, 5000);
    return () => { cancelled = true; clearInterval(id); };
  }, []);

  // ── Own presence heartbeat (same as Home) ────────────────────────────────
  // While this page is open, keep the viewer online: without this, leaving
  // Home marks the viewer offline, so nobody viewing /members would ever
  // show up as online in their own list.
  useEffect(() => {
    if (!activeUser?.id) return;
    const presenceUserId = activeUser.id;
    const updatePresence = () => {
      let isOnline = true;
      try {
        const sess = localStorage.getItem('user_session');
        if (sess) isOnline = !JSON.parse(sess).ghostMode;
      } catch (_) {}
      mongoService.updateUser(presenceUserId, { isOnline, lastActiveTime: Date.now() }).catch(() => {});
    };
    updatePresence();
    const presenceInterval = setInterval(updatePresence, PRESENCE_HEARTBEAT_MS);
    const markOffline = () => {
      mongoService.updateUser(presenceUserId, { isOnline: false }).catch(() => {});
    };
    window.addEventListener('beforeunload', markOffline);
    return () => {
      window.removeEventListener('beforeunload', markOffline);
      clearInterval(presenceInterval);
      markOffline();
    };
  }, [activeUser?.id]);

  useEffect(() => { setSearchParams({ filter }); }, [filter]);
  useEffect(() => { const q = searchParams.get('filter'); if (q && q !== filter) setFilter(q); }, [searchParams]);

  // The one online predicate for this page — shared rule + live socket
  // set. Every filter below (All / Online / Male / Female / Staff /
  // Premium), the Online Now section and the card badges use it, so
  // they can never disagree about who is online.
  const online = (u: User): boolean => isUserOnline(u, timeTick, socketOnlineIds);
  const onlineUsers = users.filter(online);
  const onlineByCategory = groupOnlineByCategory(onlineUsers);

  const filteredUsers = users.filter(u => {
    if (filter === 'online' && !online(u)) return false;
    if (filter === 'male') {
      const g = (u.gender || '').toLowerCase();
      if (g !== 'male' && g !== '♂️') return false;
    }
    if (filter === 'female') {
      const g = (u.gender || '').toLowerCase();
      if (g !== 'female' && g !== '♀️' && g !== 'girl' && g !== 'woman') return false;
    }
    if (filter === 'staff' && u.role !== 'admin' && u.role !== 'moderator') return false;
    if (filter === 'premium' && !u.isPremium) return false;
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      return u.name?.toLowerCase().includes(q) || u.username?.toLowerCase().includes(q);
    }
    return true;
  });

  // The Online filter shows the same live list, grouped by category,
  // using the same full member cards as the grid.
  const onlineFilteredByCategory = filter === 'online'
    ? groupOnlineByCategory(filteredUsers.filter(online))
    : null;

  // All view: online members first (most recently active first), then
  // offline members — so the top of the grid is always who is online now.
  const sortedFilteredUsers = [...filteredUsers].sort((a, b) => {
    if (filter === 'all') {
      const aOn = online(a) ? 1 : 0;
      const bOn = online(b) ? 1 : 0;
      if (bOn !== aOn) return bOn - aOn;
      if (aOn) return (b.lastActiveTime || 0) - (a.lastActiveTime || 0);
    }
    if (filter === 'online') return (b.lastActiveTime || 0) - (a.lastActiveTime || 0);
    return (a.userId || 0) - (b.userId || 0);
  });

  return (
    <div className="min-h-screen bg-gradient-to-b from-[#f0f7ff] via-[#f0f7ff] to-[#f0f7ff] pb-24 font-inter overflow-x-hidden">
      <style>{`
        @keyframes pulse-dot { 0%,100%{opacity:1} 50%{opacity:0.4} }
        .mb-card { background:#ffffff; border:1px solid rgba(37, 99, 235,0.06); border-radius:20px; transition:all .3s; }
        .mb-card:hover { border-color:rgba(37, 99, 235,0.15); }
        .mb-input { background:rgba(22,27,34,0.8); border:1px solid #cfe0f5; border-radius:12px; padding:10px 14px; color:#fff; font-size:0.85rem; outline:none; transition:all .3s; }
        .mb-input:focus { border-color:#93c5fd; }
        .custom-scrollbar::-webkit-scrollbar { width: 3px; }
        .custom-scrollbar::-webkit-scrollbar-track { background: transparent; }
        .custom-scrollbar::-webkit-scrollbar-thumb { background: #cfe0f5; border-radius: 10px; }
      `}</style>

      {/* Header */}
      <header className="bg-gradient-to-r from-blue-700 via-blue-600 to-blue-600 text-white p-4 sm:p-6 pb-16 sm:pb-20 rounded-b-[2rem] sm:rounded-b-[3rem] shadow-lg shadow-blue-900/30">
        <div className="flex items-center gap-4">
          <button onClick={() => navigate('/home')} className="p-2 bg-blue-100 rounded-full active:scale-90 transition-transform backdrop-blur-sm">
            <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 19l-7-7m0 0l7-7m-7 7h18"/></svg>
          </button>
          <div>
            <h2 className="text-2xl font-black italic">Community Members 👥</h2>
            <p className="text-xs sm:text-sm opacity-70 font-bold uppercase tracking-wider">
              <span className="text-emerald-300">🟢 {onlineUsers.length} online now</span>
              {' · '}{filteredUsers.length} members
            </p>
          </div>
        </div>
      </header>

      <div className="px-4 -mt-16 flex flex-col gap-4 max-w-4xl mx-auto relative z-20">
        {/* Search */}
        <div className="mb-card p-1 flex items-center px-4 gap-3">
          <svg className="w-5 h-5 text-slate-900/40 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
          </svg>
          <input type="text" placeholder="Search members..." value={searchQuery} onChange={e => setSearchQuery(e.target.value)}
            className="w-full bg-transparent border-none text-sm text-slate-900/80 placeholder-slate-400/20 py-3 outline-none font-medium" />
          {searchQuery && (
            <button onClick={() => setSearchQuery('')} className="text-slate-900/40 hover:text-slate-900 transition-colors text-sm font-black">✕</button>
          )}
        </div>

        {/* Filter Tabs */}
        <div className="mb-card p-1.5 flex flex-wrap gap-1">
          {FILTERS.map(f => {
            const isActive = filter === f.id;
            const count = f.id === 'online' ? onlineUsers.length : null;
            return (
              <button key={f.id} onClick={() => setFilter(f.id)}
                className={`flex items-center gap-1.5 py-2.5 px-3 sm:px-4 rounded-xl text-xs sm:text-sm font-black uppercase tracking-wider transition-all ${
                  isActive
                    ? 'bg-gradient-to-r from-blue-600 to-blue-600 text-white shadow-lg shadow-blue-900/40 scale-105'
                    : 'text-slate-900/40 hover:text-slate-900/80 hover:bg-blue-50'
                }`}>
                <span>{f.icon}</span>
                <span className="hidden sm:inline">{f.label}</span>
                {count !== null && (
                  <span className={`text-xs font-black px-1.5 py-0.5 rounded-full ${isActive ? 'bg-blue-100' : 'bg-emerald-500/20 text-emerald-600'}`}>
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Online Now — live, category-wise, same full member cards as the grid */}
        <div className="mb-card p-4 sm:p-5">
          <div className="flex items-center justify-between gap-2 mb-3">
            <div className="flex items-center gap-2">
              <span className="w-2.5 h-2.5 bg-emerald-400 rounded-full shrink-0" style={{ animation: 'pulse-dot 2s infinite' }} />
              <h3 className="text-sm font-black text-slate-900 uppercase tracking-wider">Online Now</h3>
              <span className="text-xs font-black px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-600 border border-emerald-500/20">{onlineUsers.length}</span>
            </div>
            <span className="text-[10px] font-black uppercase tracking-widest text-emerald-600">● Live</span>
          </div>
          {onlineUsers.length > 0 ? (
            <div className="flex flex-col gap-4">
              {CATEGORY_META.map(cat => {
                const list = onlineByCategory[cat.id];
                if (list.length === 0) return null;
                return (
                  <div key={cat.id}>
                    <div className="flex items-center gap-2 mb-2 px-1">
                      <span className="w-2 h-2 bg-emerald-400 rounded-full" style={{ animation: 'pulse-dot 2s infinite' }} />
                      <h3 className="text-sm font-black text-slate-900 uppercase tracking-wider">{cat.icon} {cat.label} Online</h3>
                      <span className="text-xs font-black px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-600 border border-emerald-500/20">{list.length}</span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {list.map(u => <MemberCard key={u.id} u={u} isOnline={true} timeTick={timeTick} activeUser={activeUser} navigate={navigate} />)}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="text-xs font-bold text-slate-900/40 py-2">No one is online right now — check back in a moment.</p>
          )}
        </div>

        {/* Member Cards */}
        {onlineFilteredByCategory ? (
          // Online filter: the same live list, grouped by category.
          <div className="flex flex-col gap-4">
            {onlineUsers.length === 0 ? (
              <div className="py-20 text-center mb-card p-8">
                <span className="text-5xl block mb-4">🟢</span>
                <p className="text-sm font-black text-slate-900/40 uppercase tracking-widest">No members online</p>
                <p className="text-xs text-slate-900/10 font-bold mt-1">Try another filter or search query</p>
              </div>
            ) : (
              CATEGORY_META.map(cat => {
                const list = onlineFilteredByCategory[cat.id];
                if (list.length === 0) return null;
                return (
                  <div key={cat.id}>
                    <div className="flex items-center gap-2 mb-2 px-1">
                      <span className="w-2 h-2 bg-emerald-400 rounded-full" style={{ animation: 'pulse-dot 2s infinite' }} />
                      <h3 className="text-sm font-black text-slate-900 uppercase tracking-wider">{cat.icon} {cat.label} Online</h3>
                      <span className="text-xs font-black px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-600 border border-emerald-500/20">{list.length}</span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {list.map(u => <MemberCard key={u.id} u={u} isOnline={true} timeTick={timeTick} activeUser={activeUser} navigate={navigate} />)}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <AnimatePresence mode="popLayout">
              {sortedFilteredUsers.length > 0 ? (
                sortedFilteredUsers.map(u => (
                  <MemberCard key={u.id} u={u} isOnline={online(u)} timeTick={timeTick} activeUser={activeUser} navigate={navigate} />
                ))
              ) : (
                <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="col-span-full py-20 text-center mb-card p-8">
                  <span className="text-5xl block mb-4">👥</span>
                  <p className="text-sm font-black text-slate-900/40 uppercase tracking-widest">No members found</p>
                  <p className="text-xs text-slate-900/10 font-bold mt-1">Try another filter or search query</p>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        )}
      </div>
    </div>
  );
};

export default CommunityMembers;

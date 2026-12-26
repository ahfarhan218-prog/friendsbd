import { avatarSrc, defaultAvatarUrl } from '../utils/defaultAvatar';
import React, { useState, useEffect } from 'react';
import { useNavigate, useSearchParams, Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import { User } from '../types';
import { mongoService } from '../services/mongoService';
import { isUserOnline, isBotUser, lastSeenLabel, presenceState } from '../services/presence';
import { isStaffUser, isPremiumActive } from '../services/membership';
// Elite Tools (Phase 2): animated nickname on the members list.
import { EliteName } from '../components/EliteIdentity';
// Fake-ID detection (2026-12-09): NEW badge for accounts under 7 days old.
import NewBadge from '../components/NewBadge';
import { connectSocket, getSocket } from '../services/socketService';
import { suggestionsApi, blocksApi, sfErr, Suggestion, BlockEntry } from '../services/siteFeatures';
import { triggerToast } from '../components/NotificationToast';
import { xpBadgeName } from '../utils/xpBadge';
import { isMaleGender, isFemaleGender } from '../utils/gender';

// ── Members page — redesigned 2026-12-01 ────────────────────────────────────
// A polished, standard member directory in the app's light-blue identity
// (bg #f0f7ff, primary #2563eb, navy #1e3a8a, white cards, border #cfe0f5).
// Everything that worked is kept: search, filters (All / Online / Male /
// Female / Staff / Premium), grouped category-wise (Staff /
// Premium / Members), full member cards, live socket + 5s poll + 60s
// heartbeat, ghost mode.
// Filters are ONLINE-ONLY (2026-12-01): every filter tab and the search
// run over the online-users list only — offline members never appear in
// any filter result, in the All grid, or in search results. Lists are
// ordered most-recently-active first (bots first).
// What changed is the presentation: a NEW clean white header (2026-12-01,
// replacing the old full-bleed navy gradient banner — the user asked for
// a fresh header concept while the member cards stay EXACTLY the same),
// a sticky search + filter bar, grouped section headers with counts, a
// wider 3-column card grid, clear online/offline states, and proper
// empty states with a reset action.
// PLAN 1 VERIFIED 2026-12-01: every list and list-count on this page is
// online-only (filteredUsers, filterCounts, footer). The ONE
// leak found was the header "Premium" tile, which counted ALL premium
// members (offline included) — it now counts online premium only. The
// "Total members" tile is the site-wide total, labelled as such, and is
// NOT a list count. PR #10 was otherwise correct; the user most likely
// saw the pre-PR#10 build (PR #10 merged 20:15:53 UTC, complaint at
// ~20:19 UTC, before Vercel had redeployed + browser cache).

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
//   • Bot accounts (Chatgirl) are ALWAYS online — an explicit product
//     rule for bots only (isBotUser), with no faked timestamp/heartbeat.
//   • Ghost mode hides only the visited page; presence is real.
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
const CATEGORY_META: { id: OnlineCategory; label: string; icon: string; hint: string }[] = [
  { id: 'staff', label: 'Staff', icon: '🛡️', hint: 'Admins & moderators' },
  { id: 'premium', label: 'Premium', icon: '👑', hint: 'Premium members' },
  { id: 'members', label: 'Members', icon: '👥', hint: 'Community members' },
];

// Members list pagination (2026-12-10): max 10 users per page.
const PAGE_SIZE = 10;

const categoryOf = (u: User): OnlineCategory => {
  if (isStaffUser(u)) return 'staff';
  if (isPremiumActive(u)) return 'premium';
  return 'members';
};

// Online members, most recently active first — bots first, since the
// assistant bot is always online and is the first person to talk to.
const sortOnline = (a: User, b: User): number => {
  const aBot = isBotUser(a) ? 1 : 0;
  const bBot = isBotUser(b) ? 1 : 0;
  if (bBot !== aBot) return bBot - aBot;
  return (b.lastActiveTime || 0) - (a.lastActiveTime || 0);
};

const groupOnlineByCategory = (online: User[]): Record<OnlineCategory, User[]> => {
  const groups: Record<OnlineCategory, User[]> = { staff: [], premium: [], members: [] };
  [...online].sort(sortOnline).forEach(u => { groups[categoryOf(u)].push(u); });
  return groups;
};

// FIX 2026-12-05 — audit: the "Online Now" section above the member
// list rendered the SAME online members a second time (System Admin,
// Chatgirl appeared twice on the page). It is deleted; the member list
// below is now the SINGLE render site, always grouped by category, so
// each online member appears exactly once.

// ── Member card ──────────────────────────────────────────────────────────────
// The one card design used everywhere on this page: avatar with a status
// ring, name, @username, status / role badges, Badge / XP / country, Message
// button. The single member list renders these cards, grouped by
// category, so each online member appears exactly once.
const MemberCard: React.FC<{ u: User; isOnline: boolean; timeTick: number; activeUser: User | null; navigate: (to: string) => void; blockKind?: 'mute' | 'block' | null; onToggleBlock?: (userId: string, kind: 'mute' | 'block') => void }> = ({ u, isOnline, timeTick, activeUser, navigate, blockKind, onToggleBlock }) => {
  const bot = isBotUser(u);
  const seen = lastSeenLabel(u, timeTick);
  const presence = presenceState(u, timeTick);
  const isSelf = u.id === activeUser?.id;
  return (
    <motion.div layout initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, scale: 0.97 }} transition={{ duration: 0.2 }}
      className="bg-white border border-[#dbeafe] rounded-none sm:rounded-3xl p-5 flex flex-col gap-4 w-full shadow-sm shadow-blue-900/5 hover:shadow-xl hover:shadow-blue-900/10 hover:-translate-y-1 hover:border-[#93c5fd] transition-all duration-300">
      {/* Centered circular avatar (2026-12-10 mobile fix, approved
          preview): pic in a circle at the top center, everything else
          below it, centered. PC keeps the same centered card. */}
      <div className="flex flex-col items-center text-center w-full">
        <div className="relative shrink-0">
          <img src={avatarSrc(u.avatar, u.gender)}
            className={`w-[88px] h-[88px] rounded-full object-cover ring-2 ring-offset-2 ring-offset-white ${presence === 'online' ? 'ring-emerald-400' : presence === 'idle' ? 'ring-amber-400' : 'ring-slate-200'}`} alt=""
            onError={e => { (e.target as HTMLImageElement).src = defaultAvatarUrl(u.gender); }} />
          <span className={`absolute -bottom-1 -right-1 w-4 h-4 border-2 border-white rounded-full ${presence === 'online' ? 'bg-emerald-500' : presence === 'idle' ? 'bg-amber-400' : 'bg-red-500'}`}
            style={presence === 'online' ? { animation: 'pulse-dot 2s infinite' } : {}} />
        </div>
        <div className="min-w-0 w-full mt-3">
          <div className="flex items-center justify-center gap-1.5 flex-wrap">
            <Link to={u.id === activeUser?.id ? '/profile' : `/profile/${u.username}`} className="hover:underline min-w-0">
              {/* Elite Tools (Phase 2): Elite names glow + use their shop
                  name colour. The 👑 Premium chip below already marks
                  Elite members, so no extra badge is added here. */}
              <span className="text-[15px] font-extrabold text-slate-900 truncate block"><EliteName user={u} name={u.name} className="text-[15px] font-extrabold" /></span>
            </Link>
            <NewBadge createdAt={u.createdAt} />
          </div>
          <p className="text-xs text-slate-500 font-medium mt-0.5 truncate">@{u.username}</p>
          <div className="mt-2">
            {presence !== 'offline' ? (
              <span className={`inline-flex items-center gap-1.5 text-[11px] font-bold px-2.5 py-1 rounded-full border ${presence === 'idle' ? 'bg-amber-50 text-amber-700 border-amber-200' : 'bg-emerald-50 text-emerald-700 border-emerald-200'}`}>
                <span className={`w-1.5 h-1.5 rounded-full ${presence === 'idle' ? 'bg-amber-400' : 'bg-emerald-500'}`} style={presence === 'online' ? { animation: 'pulse-dot 2s infinite' } : {}} />
                {bot ? 'Always online' : presence === 'idle' ? `🟡 Idle${seen ? ` · ${seen}` : ''}` : 'Online now'}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-[11px] font-bold px-2.5 py-1 rounded-full bg-slate-100 text-slate-500 border border-slate-200">
                <span className="w-1.5 h-1.5 bg-slate-400 rounded-full" />
                Offline{seen ? ` · ${seen}` : ''}
              </span>
            )}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap justify-center gap-1.5">
        {u.role === 'admin' && <span className="text-[11px] font-bold px-2 py-1 rounded-full bg-red-50 text-red-600 border border-red-100">🛡️ Admin</span>}
        {u.role === 'moderator' && <span className="text-[11px] font-bold px-2 py-1 rounded-full bg-blue-50 text-blue-600 border border-blue-100">⚖️ Mod</span>}
        {isPremiumActive(u) && <span className="text-[11px] font-bold px-2 py-1 rounded-full bg-amber-50 text-amber-700 border border-amber-100">👑 Premium</span>}
        {bot && (
          <span className="text-[11px] font-bold px-2 py-1 rounded-full bg-indigo-50 text-indigo-600 border border-indigo-100">🤖 Bot</span>
        )}
        {u.gender && (u.gender.toLowerCase() === 'male' || u.gender.toLowerCase() === 'female') && (
          <span className="text-[11px] font-bold px-2 py-1 rounded-full bg-slate-50 text-slate-500 border border-slate-200">
            {u.gender.toLowerCase() === 'male' ? '♂️ Male' : '♀️ Female'}
          </span>
        )}
      </div>

      <div className="flex items-center gap-2 text-xs text-slate-500 font-semibold bg-[#f0f7ff] rounded-xl px-3 py-2.5">
        <span className="text-slate-900">{xpBadgeName(u.points)}</span>
        <span className="text-slate-300">|</span>
        <span>{u.points || 0} XP</span>
        <span className="text-slate-300">|</span>
        <span className="truncate">{u.fromCountry ? (u.fromCountry.toLowerCase() === 'bangladesh' ? '🇧🇩 Bangladesh' : u.fromCountry.toLowerCase() === 'india' ? '🇮🇳 India' : `🌍 ${u.fromCountry}`) : '🌍 —'}</span>
      </div>

      <button onClick={() => navigate(`/inbox?userId=${u.id}`)}
        className="w-full bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white font-bold py-2.5 rounded-xl transition-all text-sm text-center shadow-md shadow-blue-600/25 active:scale-[0.98]">
        💬 Message
      </button>

      {/* Mute / Block (47 site features) — not shown on your own card. */}
      {!isSelf && onToggleBlock && (
        <div className="flex gap-2">
          <button onClick={() => onToggleBlock(u.id, 'mute')}
            className={`flex-1 py-2 min-h-[44px] rounded-xl text-xs font-black uppercase tracking-wider transition-all ${blockKind === 'mute' ? 'bg-slate-600 text-white' : 'bg-white text-slate-500 border border-[#cfe0f5] hover:bg-blue-50'}`}>
            {blockKind === 'mute' ? '🔇 Muted' : '🔇 Mute'}
          </button>
          <button onClick={() => onToggleBlock(u.id, 'block')}
            className={`flex-1 py-2 min-h-[44px] rounded-xl text-xs font-black uppercase tracking-wider transition-all ${blockKind === 'block' ? 'bg-rose-600 text-white' : 'bg-white text-rose-600 border border-rose-200 hover:bg-rose-50'}`}>
            {blockKind === 'block' ? '🚫 Blocked' : '🚫 Block'}
          </button>
        </div>
      )}
    </motion.div>
  );
};

// ── Section header (member-list category groups) ───────────────────────
const GroupHeader: React.FC<{ icon: string; label: string; hint: string; count: number }> = ({ icon, label, hint, count }) => (
  <div className="flex items-center gap-2.5 px-1">
    <span className="w-8 h-8 rounded-xl bg-emerald-50 border border-emerald-100 flex items-center justify-center text-sm shrink-0">{icon}</span>
    <div className="min-w-0 flex-1">
      <h3 className="text-sm font-extrabold text-slate-900 leading-tight">{label} <span className="text-slate-400 font-semibold">· {hint}</span></h3>
    </div>
    <span className="text-[11px] font-extrabold px-2 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-100 shrink-0">
      {count} online
    </span>
  </div>
);

const CommunityMembers: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialFilter = searchParams.get('filter') || 'all';

  const [users, setUsers] = useState<User[]>([]);
  const [filter, setFilter] = useState<string>(initialFilter);
  const [searchQuery, setSearchQuery] = useState('');
  const [page, setPage] = useState(1);
  const [activeUser, setActiveUser] = useState<User | null>(null);
  const [timeTick, setTimeTick] = useState(Date.now());
  // ── 47 site features: friend suggestions + mute/block state ──
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [blocks, setBlocks] = useState<Record<string, 'mute' | 'block'>>({});

  useEffect(() => {
    suggestionsApi.friends().then(s => setSuggestions(Array.isArray(s) ? s : [])).catch(() => {});
    blocksApi.mine().then(list => {
      const map: Record<string, 'mute' | 'block'> = {};
      (Array.isArray(list) ? list : []).forEach((b: BlockEntry) => { map[b.targetUserId] = b.kind; });
      setBlocks(map);
    }).catch(() => {});
  }, []);

  const toggleBlock = async (userId: string, kind: 'mute' | 'block') => {
    try {
      if (blocks[userId] === kind) {
        await blocksApi.remove(userId);
        setBlocks(prev => { const next = { ...prev }; delete next[userId]; return next; });
      } else {
        await blocksApi.add(userId, kind);
        setBlocks(prev => ({ ...prev, [userId]: kind }));
        triggerToast({ id: 'block-' + Date.now(), senderId: 'system', senderName: 'Members', senderAvatar: '', type: 'SYSTEM', message: kind === 'block' ? 'User blocked.' : 'User muted.', timestamp: Date.now(), isRead: false } as any);
      }
    } catch (e: any) {
      triggerToast({ id: 'block-fail-' + Date.now(), senderId: 'system', senderName: 'Members', senderAvatar: '', type: 'SYSTEM', message: sfErr(e), timestamp: Date.now(), isRead: false } as any);
    }
  };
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
  // FIX-11: via mongoService.heartbeat (POST /users/:id/heartbeat). The
  // old updateUser PATCH of { isOnline, lastActiveTime } was silently
  // dropped by the PATCH allow-list (C-3 / H-9), so this heartbeat did
  // nothing and the viewer never counted as online here.
  useEffect(() => {
    if (!activeUser?.id) return;
    const presenceUserId = activeUser.id;
    const updatePresence = () => {
      mongoService.heartbeat(presenceUserId);
    };
    updatePresence();
    const presenceInterval = setInterval(updatePresence, PRESENCE_HEARTBEAT_MS);
    const markOffline = () => {
      mongoService.markOffline(presenceUserId);
    };
    window.addEventListener('beforeunload', markOffline);
    return () => {
      window.removeEventListener('beforeunload', markOffline);
      clearInterval(presenceInterval);
      // Internal navigation is not offline: do not truncate presence
      // or District income when leaving Members for another page.
    };
  }, [activeUser?.id]);

  useEffect(() => { setSearchParams({ filter }); }, [filter]);
  useEffect(() => { const q = searchParams.get('filter'); if (q && q !== filter) setFilter(q); }, [searchParams]);
  // Pagination resets to page 1 whenever the filter or search changes.
  useEffect(() => { setPage(1); }, [filter, searchQuery]);

  // The one online predicate for this page — shared rule + live socket
  // set. Every filter below (All / Online / Male / Female / Staff /
  // Premium) and the card badges use it, so they can never disagree
  // about who is online.
  const online = (u: User): boolean => isUserOnline(u, timeTick, socketOnlineIds);
  // Defensive dedupe (2026-12-10): the users subscription can hand back
  // the same user object twice after a reconnect; without this the same
  // member renders twice. First occurrence wins.
  const uniqueUsers = [...new Map(users.map(u => [u.id, u])).values()];
  const onlineUsers = uniqueUsers.filter(online);
  // ONLINE-ONLY: the header Premium tile must count premium members who
  // are online right now — counting all premium members (offline
  // included) was the one remaining all-members number on this page.
  const premiumOnlineCount = onlineUsers.filter(u => isPremiumActive(u)).length;

  // ── Online-only filters (2026-12-01) ─────────────────────────────────────
  // Every filter and the search run over ONLINE users only — offline users
  // never appear in any filter result, in the All grid, or in search.
  // (Previously the base list was ALL users and only the Online tab
  // filtered by presence, so Male / Female / Staff / Premium / All showed
  // offline members too.)
  const isMale = (u: User): boolean => isMaleGender(u.gender);
  const isFemale = (u: User): boolean => isFemaleGender(u.gender);
  const isStaff = (u: User): boolean => isStaffUser(u);

  const matchesFilter = (u: User, f: string): boolean => {
    if (f === 'online') return online(u);
    if (f === 'male') return isMale(u);
    if (f === 'female') return isFemale(u);
    if (f === 'staff') return isStaff(u);
    if (f === 'premium') return isPremiumActive(u);
    return true;
  };

  // Per-tab counts, all counted over online users only (ignoring search —
  // the search narrows the list shown, not the tab counts).
  const filterCounts: Record<string, number> = {
    all: onlineUsers.length,
    online: onlineUsers.length,
    male: onlineUsers.filter(isMale).length,
    female: onlineUsers.filter(isFemale).length,
    staff: onlineUsers.filter(isStaff).length,
    premium: onlineUsers.filter(u => isPremiumActive(u)).length,
  };

  const filteredUsers = onlineUsers.filter(u => {
    const q = searchQuery.trim().toLowerCase();
    const matchesSearch = !q || u.name?.toLowerCase().includes(q) || u.username?.toLowerCase().includes(q);
    return matchesSearch && matchesFilter(u, filter);
  });

  // Pagination (2026-12-10): the flat filtered list is sliced to one
  // page of at most PAGE_SIZE users, then grouped by category for
  // display — so a page never shows more than 10 cards. Section
  // headers count the members of that category on this page.
  const totalPages = Math.max(1, Math.ceil(filteredUsers.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageStart = filteredUsers.length === 0 ? 0 : (safePage - 1) * PAGE_SIZE + 1;
  const pageEnd = Math.min(filteredUsers.length, safePage * PAGE_SIZE);
  const pageUsers = filteredUsers.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);
  const pagedByCategory = groupOnlineByCategory(pageUsers);

  const resetAll = () => { setSearchQuery(''); setFilter('all'); setPage(1); };

  return (
    <div className="min-h-screen bg-[#f0f7ff] pb-4 sm:pb-24 font-inter overflow-x-hidden">
      <style>{`
        @keyframes pulse-dot { 0%,100%{opacity:1} 50%{opacity:0.35} }
        .no-scrollbar::-webkit-scrollbar { display: none; }
        .no-scrollbar { -ms-overflow-style: none; scrollbar-width: none; }
      `}</style>

      {/* ── Header ─────────────────────────────────────────────────────── */}
      {/* NEW header (2026-12-01) — a clean white header card, NOT the old
          full-bleed navy gradient banner with glass stat tiles. The user
          asked for a fresh header concept; the member cards below are
          EXACTLY unchanged. The header states the page rule in plain
          words: only online members are shown here. */}
      <header className="bg-white border-b border-[#dbeafe]">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 pt-5 pb-5">
          <div className="flex items-start gap-3">
            <button onClick={() => navigate('/home')} aria-label="Back to home"
              className="mt-0.5 p-2.5 bg-[#f0f7ff] hover:bg-[#dbeafe] text-[#1e3a8a] rounded-full active:scale-90 transition-all shrink-0">
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M10 19l-7-7m0 0l7-7m-7 7h18" /></svg>
            </button>
            <div className="min-w-0 flex-1">
              <p className="text-[11px] font-extrabold uppercase tracking-[0.2em] text-[#2563eb]">FriendsBD · Live directory</p>
              <h1 className="text-2xl sm:text-4xl font-black tracking-tight mt-1 text-[#1e3a8a]">Community Members</h1>
              <p className="text-sm text-slate-500 font-medium mt-1.5">
                Only members online right now are shown here — offline members are hidden.
              </p>
            </div>
            <span className="hidden sm:inline-flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-widest bg-emerald-50 border border-emerald-200 text-emerald-700 px-3 py-1.5 rounded-full shrink-0">
              <span className="w-2 h-2 bg-emerald-500 rounded-full" style={{ animation: 'pulse-dot 1.6s infinite' }} />
              Live
            </span>
          </div>

          {/* Live stats — Online now and Premium online count ONLINE members
              only. Total members is the site-wide total, labelled as such,
              and is not a list count. */}
          <div className="grid grid-cols-3 gap-3 mt-5 pt-5 border-t border-[#f0f7ff]">
            <div>
              <p className="text-[10px] sm:text-[11px] font-extrabold uppercase tracking-widest text-emerald-600">🟢 Online now</p>
              <p className="text-xl sm:text-3xl font-black leading-tight mt-0.5 text-slate-900">{onlineUsers.length}</p>
              <p className="text-[11px] font-semibold text-slate-400">right now</p>
            </div>
            <div className="border-l border-[#f0f7ff] pl-3 sm:pl-4">
              <p className="text-[10px] sm:text-[11px] font-extrabold uppercase tracking-widest text-[#2563eb]">👥 Total members</p>
              <p className="text-xl sm:text-3xl font-black leading-tight mt-0.5 text-slate-900">{uniqueUsers.length}</p>
              <p className="text-[11px] font-semibold text-slate-400">site-wide total</p>
            </div>
            <div className="border-l border-[#f0f7ff] pl-3 sm:pl-4">
              <p className="text-[10px] sm:text-[11px] font-extrabold uppercase tracking-widest text-amber-600">👑 Premium online</p>
              <p className="text-xl sm:text-3xl font-black leading-tight mt-0.5 text-slate-900">{premiumOnlineCount}</p>
              <p className="text-[11px] font-semibold text-slate-400">online now</p>
            </div>
          </div>
        </div>
      </header>

      <div className="px-4 sm:px-6 max-w-6xl mx-auto relative z-20 flex flex-col gap-5 mt-5">

        {/* ── Sticky search + filters ──────────────────────────────────── */}
        <div className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border border-[#dbeafe] rounded-2xl shadow-lg shadow-blue-900/10 p-2.5 flex flex-col gap-2.5">
          <div className="flex items-center gap-3 px-2">
            <svg className="w-5 h-5 text-slate-400 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
            </svg>
            <input type="text" placeholder="Search members by name or @username…" value={searchQuery} onChange={e => setSearchQuery(e.target.value)}
              className="w-full bg-transparent border-none text-sm text-slate-900 placeholder-slate-400 py-1.5 outline-none font-medium" />
            {searchQuery && (
              <button onClick={() => setSearchQuery('')} className="text-slate-400 hover:text-slate-900 transition-colors text-sm font-black shrink-0 px-1">✕</button>
            )}
          </div>
          <div className="flex gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
            {FILTERS.map(f => {
              const isActive = filter === f.id;
              const count = filterCounts[f.id] ?? null;
              return (
                <button key={f.id} onClick={() => setFilter(f.id)}
                  className={`flex items-center gap-1.5 py-2 px-3.5 rounded-xl text-xs font-extrabold uppercase tracking-wide transition-all whitespace-nowrap shrink-0 ${
                    isActive
                      ? 'bg-[#2563eb] text-white shadow-md shadow-blue-600/30'
                      : 'text-slate-500 hover:text-slate-900 hover:bg-[#f0f7ff] border border-transparent hover:border-[#dbeafe]'
                  }`}>
                  <span>{f.icon}</span>
                  <span>{f.label}</span>
                  {count !== null && (
                    <span className={`text-[11px] font-extrabold px-1.5 py-0.5 rounded-full ${isActive ? 'bg-white/20 text-white' : f.id === 'online' ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-500'}`}>
                      {count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* ── Friend suggestions (47 site features) ─────────────────────── */}
        {suggestions.length > 0 && (
          <section className="bg-white border border-[#dbeafe] rounded-3xl shadow-sm p-4 sm:p-5">
            <h2 className="text-base font-extrabold text-slate-900">👥 People You May Know</h2>
            <p className="text-sm text-slate-500 font-medium mt-0.5">Based on mutual friends, clans and games.</p>
            <div className="flex gap-2.5 overflow-x-auto pb-1 mt-3 no-scrollbar">
              {suggestions.map(s => (
                <button key={s.userId} onClick={() => navigate(`/profile/${s.username}`)} className="w-28 p-3 text-center shrink-0 bg-[#f0f7ff] border border-[#dbeafe] hover:border-blue-300 rounded-2xl min-w-0">
                  <img src={avatarSrc(s.avatar, s.gender)} alt="" className="w-11 h-11 rounded-full mx-auto border-2 border-blue-200 object-cover" />
                  <p className="text-xs sm:text-sm font-bold text-slate-900 truncate mt-1.5">{s.name || s.username}</p>
                  <p className="text-[11px] text-slate-500 truncate">@{s.username}</p>
                  <p className="text-[11px] font-bold text-blue-700 bg-blue-50 border border-blue-100 rounded-full px-2 py-0.5 mt-1.5 truncate">{s.reason}</p>
                </button>
              ))}
            </div>
          </section>
        )}

        {/* ── Member list ──────────────────────────────────────────────── */}
        <section>
          <div className="flex items-center justify-between gap-3 px-1 mb-3">
            <h2 className="text-base font-extrabold text-slate-900">
              {filter === 'online' ? 'All Online Members' : filter === 'all' ? 'All Online Members' : `${FILTERS.find(f => f.id === filter)?.label ?? ''} Online`}
              <span className="text-slate-400 font-bold"> · {filteredUsers.length}</span>
            </h2>
            <span className="text-[11px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-100 px-2.5 py-1 rounded-full whitespace-nowrap">
              🟢 Online only
            </span>
          </div>

          {filteredUsers.length === 0 ? (
            // Single empty state for the whole page: nobody online at
            // all, or this filter/search matches nobody online.
            <div className="py-8 sm:py-16 text-center bg-white border border-[#dbeafe] rounded-3xl shadow-sm">
              <span className="text-5xl block mb-4">{onlineUsers.length === 0 ? '🟢' : '🔍'}</span>
              <p className="text-base font-extrabold text-slate-900">{onlineUsers.length === 0 ? 'No members online' : 'No online members found'}</p>
              <p className="text-sm text-slate-500 font-medium mt-1">
                {onlineUsers.length === 0
                  ? 'Try another filter, or check back in a moment.'
                  : searchQuery
                    ? `No online members match "${searchQuery}". Try a different search or filter.`
                    : 'No online members match this filter right now. Try a different search or filter.'}
              </p>
              <button onClick={resetAll} className="mt-5 px-5 py-2.5 rounded-xl bg-[#2563eb] text-white text-sm font-bold shadow-md shadow-blue-600/25 active:scale-[0.98] transition-all">{onlineUsers.length === 0 ? 'Show all members' : 'Clear search & filters'}</button>
            </div>
          ) : (
            // THE single render site for member cards on this page:
            // filteredUsers grouped by category (Staff / Premium /
            // Members). Each online user object is rendered exactly once.
            // MOBILE FULL-WIDTH CARDS (2026-12-09): below sm each member
            // card spans the full viewport width, one per row, scrolling
            // down. The groups wrapper breaks out of the page's px-4 with
            // -mx-4, the category box drops its padding / border /
            // background on mobile (sm: restores them), and the card loses
            // its rounding below sm.
            // MOBILE FIX (2026-12-10): the list is a flex column below
            // sm — structurally one card per row, it cannot become
            // 2-column — and the grid only at sm+ (2/3-column grid
            // exactly as before). The card is the centered-circle
            // design from the approved preview.
            // PAGINATION (2026-12-10): at most PAGE_SIZE users per page.
            // Data, filters and actions are unchanged.
            <div className="flex flex-col gap-6 -mx-4 sm:mx-0">
              {CATEGORY_META.map(cat => {
                const list = pagedByCategory[cat.id];
                if (list.length === 0) return null;
                return (
                  <div key={cat.id} className="bg-transparent sm:bg-white border-0 sm:border border-[#dbeafe] rounded-none sm:rounded-3xl shadow-none sm:shadow-sm shadow-blue-900/5 p-0 sm:p-5">
                    <div className="mb-4 px-4 sm:px-0"><GroupHeader icon={cat.icon} label={`${cat.label} Online`} hint={cat.hint} count={list.length} /></div>
                    <div className="flex flex-col sm:grid sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                      {list.map(u => <MemberCard key={u.id} u={u} isOnline={true} timeTick={timeTick} activeUser={activeUser} navigate={navigate} blockKind={blocks[u.id] || null} onToggleBlock={toggleBlock} />)}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
          {filteredUsers.length > 0 && (
            <>
              {totalPages > 1 && (
                <div className="flex items-center justify-center gap-1.5 mt-5 flex-wrap">
                  <button onClick={() => setPage(p => Math.max(1, p - 1))} disabled={safePage === 1}
                    className="px-3 py-2 rounded-xl text-xs font-extrabold bg-white text-slate-600 border border-[#cfe0f5] hover:bg-blue-50 disabled:opacity-40 disabled:hover:bg-white transition-all">
                    ← Prev
                  </button>
                  {Array.from({ length: totalPages }, (_, i) => i + 1).map(n => (
                    <button key={n} onClick={() => setPage(n)}
                      className={`min-w-[36px] px-3 py-2 rounded-xl text-xs font-extrabold transition-all ${n === safePage ? 'bg-[#2563eb] text-white shadow-md shadow-blue-600/30' : 'bg-white text-slate-600 border border-[#cfe0f5] hover:bg-blue-50'}`}>
                      {n}
                    </button>
                  ))}
                  <button onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={safePage === totalPages}
                    className="px-3 py-2 rounded-xl text-xs font-extrabold bg-white text-slate-600 border border-[#cfe0f5] hover:bg-blue-50 disabled:opacity-40 disabled:hover:bg-white transition-all">
                    Next →
                  </button>
                </div>
              )}
              <p className="text-center text-[11px] font-semibold text-slate-400 mt-5">
                Showing {pageStart}–{pageEnd} of {filteredUsers.length} online members · Page {safePage} of {totalPages} · Updates live every 5 seconds
              </p>
            </>
          )}
        </section>
      </div>
    </div>
  );
};

export default CommunityMembers;

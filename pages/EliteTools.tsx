import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { mongoService, API_BASE, getAuthHeaders } from '../services/mongoService';
import { isPremiumActive } from '../services/membership';
import { shopApi, ShopItem } from '../services/siteFeatures';
import { triggerToast } from '../components/NotificationToast';
import Avatar from '../components/Avatar';
import { ProfileAvatarFrame } from '../components/ProfileAvatarFrame';

// ── Elite Member Tools (Phase 1: FOUNDATION) ─────────────────────────────
// The single source of truth for Elite tools: the 11 existing benefits
// (Subscribe's 8 + /elite-upgrade's 3 privileges, unified here) wired to
// real server data, plus the 20 new tools as clearly-marked coming-soon
// cards that Phases 2–4 fill in.
//
// Server is the source of truth: this page only DISPLAYS server state.
// It never grants Elite, never computes rewards, and never writes
// localStorage except mirroring a server-confirmed profile change into
// the session cache (the same pattern Profile.tsx uses).
//
// Honest-state notes (verified against server/routes, 2026-12-09):
// - Double AP is NOT live server-side: POST /users/:id/claim-coin grants
//   a flat +10 AP (Golden) / +5 AP (Silver, Color) to everyone. The card
//   says so and marks it Phase 3 — it must not be faked as working.
// - Forum edit is author-or-moderator server-side (forum.js), not an
//   Elite-only power. The card says exactly that.
// - Custom status / nickname colour are display-only here; their editors
//   land in Phase 2 (status) and the Shop already sells name colours.
// - Ghost Mode / Hidden Visits turn-ON is server-gated to Elite-or-staff
//   in PATCH /users/:id (this phase); turning them OFF is always allowed.

type Category = 'coin' | 'profile' | 'community' | 'rewards' | 'privacy';
type ToolKind = 'existing' | 'new';

interface ToolDef {
  id: string;
  icon: string;
  name: string;
  desc: string;
  cat: Category;
  kind: ToolKind;
}

const CATEGORIES: { id: string; label: string }[] = [
  { id: 'all', label: 'All (31)' },
  { id: 'existing', label: 'Live now (11)' },
  { id: 'new', label: 'Coming soon (20)' },
  { id: 'coin', label: '🪙 Coin & Games' },
  { id: 'profile', label: '🎨 Profile & Style' },
  { id: 'community', label: '💬 Community' },
  { id: 'rewards', label: '🎁 Rewards' },
  { id: 'privacy', label: '🛡️ Privacy & Support' },
];

const CAT_LABELS: Record<Category, string> = {
  coin: 'Coin & Games',
  profile: 'Profile & Style',
  community: 'Community',
  rewards: 'Rewards',
  privacy: 'Privacy & Support',
};

// The 11 existing benefits — names/descs match Subscribe.tsx + EliteUpgradeDashboard.
const EXISTING_TOOLS: ToolDef[] = [
  { id: 'radar', icon: '📡', name: 'Golden Coin Next-Drop Radar', desc: 'See exactly when the next Golden Coin will drop.', cat: 'coin', kind: 'existing' },
  { id: 'countdown', icon: '⏱️', name: 'Coin Timer Countdown', desc: 'A live countdown so you never miss a drop.', cat: 'coin', kind: 'existing' },
  { id: 'badge', icon: '👑', name: 'Premium Badge', desc: 'An exclusive crown badge displayed on your profile.', cat: 'profile', kind: 'existing' },
  { id: 'leaderboard', icon: '🏆', name: 'Priority in Leaderboard', desc: 'Your rank stands out on the leaderboard.', cat: 'rewards', kind: 'existing' },
  { id: 'double-ap', icon: '⚡', name: 'Double AP on Coin Grabs', desc: 'Earn twice the AP every time you grab a coin.', cat: 'coin', kind: 'existing' },
  { id: 'frame', icon: '🖼️', name: 'Premium Avatar Frame', desc: 'A golden frame around your avatar.', cat: 'profile', kind: 'existing' },
  { id: 'status', icon: '✏️', name: 'Custom Status', desc: 'Set your own status text on your profile.', cat: 'profile', kind: 'existing' },
  { id: 'ghost', icon: '👻', name: 'Ghost Mode & Hidden Visits', desc: 'Appear offline while browsing and visit profiles anonymously.', cat: 'privacy', kind: 'existing' },
  { id: 'forum-edit', icon: '📝', name: 'Edit Topics, Posts & Shouts', desc: 'Edit your forum topics, posts and shouts after posting.', cat: 'community', kind: 'existing' },
  { id: 'smiley', icon: '😀', name: 'Upload Custom Smilies', desc: 'Upload your own smileys and use them in shouts and chat.', cat: 'community', kind: 'existing' },
  { id: 'nickname-color', icon: '🎨', name: 'Nickname Color', desc: 'Change your nickname colour.', cat: 'profile', kind: 'existing' },
];

// The 20 new tools — names/descs from the approved elite-member-tools
// preview. Coming soon only: never presented as working.
const NEW_TOOLS: ToolDef[] = [
  { id: 'elite-shout-style', icon: '💛', name: 'Elite-Only Shout Style', desc: 'Elite shouts stand out with a gold border and crown.', cat: 'profile', kind: 'new' },
  { id: 'elite-lounge', icon: '🛋️', name: 'Elite Lounge', desc: 'A private chat room only for Elite members.', cat: 'community', kind: 'new' },
  { id: 'monthly-gift', icon: '🎁', name: 'Monthly Elite Gift', desc: 'A free gift every month — coins, RP or a special smiley.', cat: 'rewards', kind: 'new' },
  { id: 'elite-quiz', icon: '❓', name: 'Elite-Only Quiz', desc: 'Quizzes only for Elite members, with bigger RP prizes.', cat: 'coin', kind: 'new' },
  { id: 'profile-theme', icon: '🌈', name: 'Profile Theme', desc: 'Exclusive Elite profile colours and themes.', cat: 'profile', kind: 'new' },
  { id: 'extra-grabs', icon: '🪙', name: 'Extra Daily Grabs (7/day)', desc: 'Free members grab 5 coins a day; Elite members will grab 7.', cat: 'coin', kind: 'new' },
  { id: 'frame-shop', icon: '🛒', name: 'Avatar Frame Shop', desc: 'More frames for Elite members, bought with RP.', cat: 'profile', kind: 'new' },
  { id: 'early-access', icon: '🚀', name: 'Early Access', desc: 'Try new features and games before everyone else.', cat: 'rewards', kind: 'new' },
  { id: 'elite-leaderboard', icon: '🥇', name: 'Elite Leaderboard & Hall of Fame', desc: 'A separate Elite ranking with a Hall of Fame.', cat: 'rewards', kind: 'new' },
  { id: 'animated-nickname', icon: '✨', name: 'Animated Nickname', desc: 'Your name glows in every list.', cat: 'profile', kind: 'new' },
  { id: 'elite-duels', icon: '⚔️', name: 'Elite Duel Arena', desc: 'Duels only for Elite members, with bigger prizes.', cat: 'coin', kind: 'new' },
  { id: 'bigger-inbox', icon: '📬', name: 'Bigger Inbox & Storage', desc: 'Higher inbox limits and more photo uploads.', cat: 'privacy', kind: 'new' },
  { id: 'animated-cover', icon: '🎬', name: 'Animated Cover', desc: 'Video or animated covers for your profile.', cat: 'profile', kind: 'new' },
  { id: 'elite-smileys', icon: '😎', name: 'Elite Smiley Pack', desc: 'A special smiley set only for Elite members.', cat: 'community', kind: 'new' },
  { id: 'double-bonus', icon: '🎡', name: 'Double Daily Bonus & Spin', desc: 'Double daily bonus and spin rewards.', cat: 'coin', kind: 'new' },
  { id: 'badge-everywhere', icon: '🏅', name: 'Elite Badge Everywhere', desc: 'An Elite mark next to your name on comments, reactions and shouts.', cat: 'profile', kind: 'new' },
  { id: 'priority-mod', icon: '🛡️', name: 'Priority Mod Queue', desc: 'Reports and appeals from Elite members are reviewed first.', cat: 'privacy', kind: 'new' },
  { id: 'shop-discount', icon: '🛍️', name: 'Shop Discount 10%', desc: '10% off everything in the Shop for Elite members.', cat: 'rewards', kind: 'new' },
  { id: 'visitor-insights', icon: '👀', name: 'Profile Visitor Insights', desc: 'See who visited your profile.', cat: 'privacy', kind: 'new' },
  { id: 'anniversary', icon: '🎂', name: 'Elite Anniversary Reward', desc: 'A special badge and gift on your first Elite anniversary.', cat: 'rewards', kind: 'new' },
];

const ALL_TOOLS: ToolDef[] = [...EXISTING_TOOLS, ...NEW_TOOLS];

// Real server values (claim-coin, server/routes/users.js): flat AP per grab.
const AP_GOLDEN = 10;
const AP_SILVER_COLOR = 5;
// Real server value (claim-coin DAILY_GOLDEN_LIMIT / DAILY_COIN_LIMIT).
const DAILY_GRAB_LIMIT = 5;

// ── Dhaka time helpers (coin windows are Dhaka, UTC+6, no DST) ────────────
function getDhakaNow(): Date {
  const now = new Date();
  const utc = now.getTime() + now.getTimezoneOffset() * 60000;
  return new Date(utc + 6 * 3600 * 1000);
}

// Next 5:00 PM Dhaka opening, as an epoch. Dhaka wall fields are the UTC
// fields of the shifted date, so 5 PM Dhaka = 11:00 UTC on the same date.
function nextDropAtFivePm(dhaka: Date): number {
  let target = Date.UTC(dhaka.getUTCFullYear(), dhaka.getUTCMonth(), dhaka.getUTCDate(), 11, 0, 0);
  if (target <= Date.now()) target += 24 * 3600 * 1000;
  return target;
}

function formatCountdown(ms: number): string {
  if (ms <= 0) return '00:00:00';
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(h)}:${pad(m)}:${pad(sec)}`;
}

function formatDate(ms: number): string {
  return new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

function prettifyId(id: string): string {
  return String(id).replace(/[_-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

function toast(message: string) {
  triggerToast({
    id: 'elite-tools-' + Date.now(),
    senderId: 'system',
    senderName: 'FriendsBD',
    senderAvatar: '',
    type: 'SYSTEM',
    message,
    timestamp: Date.now(),
    isRead: false,
  });
}

const EliteTools: React.FC = () => {
  const navigate = useNavigate();
  const [sessionUser, setSessionUser] = useState<any>(() => {
    try {
      const saved = localStorage.getItem('user_session');
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  });
  const [profile, setProfile] = useState<any>(null);
  const [profileError, setProfileError] = useState(false);
  const [gameState, setGameState] = useState<any>(null);
  const [myRank, setMyRank] = useState<{ rank: number; points: number } | null>(null);
  const [catalog, setCatalog] = useState<ShopItem[]>([]);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');
  const [now, setNow] = useState(() => Date.now());
  const [savingGhost, setSavingGhost] = useState(false);

  const userId: string | null = sessionUser?.id || null;
  // Fresh server profile wins; the session cache is only a fallback while
  // it loads (or if the fetch fails) — never a source of Elite grants.
  const me: any = profile || sessionUser;
  const isElite = isPremiumActive(me);
  const premiumExpiry: number | null = typeof me?.premiumExpiry === 'number' && me.premiumExpiry > 0 ? me.premiumExpiry : null;
  const daysLeft = premiumExpiry ? Math.max(0, Math.ceil((premiumExpiry - now) / (24 * 3600 * 1000))) : null;
  const ghostMode = !!me?.ghostMode;
  const hiddenVisit = !!me?.hiddenVisit;
  const customStatus: string = typeof me?.customStatus === 'string' ? me.customStatus : '';
  const equippedFrame: string = me?.activeCosmetics?.frame || '';
  const nicknameColorId: string = me?.activeCosmetics?.nameColor || '';

  const fetchGameState = useCallback(async () => {
    try {
      const res = await fetch(`${API_BASE}/games/golden_coin`, { headers: { ...getAuthHeaders() } });
      if (!res.ok) return;
      setGameState(await res.json());
    } catch {
      // Best-effort: the radar shows "unavailable" instead of breaking the page.
    }
  }, []);

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    mongoService.getUser(userId).then((u) => {
      if (!cancelled && u) setProfile(u);
      else if (!cancelled) setProfileError(true);
    }).catch(() => { if (!cancelled) setProfileError(true); });
    mongoService.getLeaderboard('alltime').then((r) => {
      if (cancelled) return;
      const mine = (r?.users || []).find((u: any) => u.id === userId);
      if (mine) setMyRank({ rank: mine.rank, points: mine.points });
    }).catch(() => {});
    shopApi.catalog().then((items) => { if (!cancelled) setCatalog(Array.isArray(items) ? items : []); }).catch(() => {});
    fetchGameState();
    return () => { cancelled = true; };
  }, [userId, fetchGameState]);

  // Live radar refresh (same 30s cadence the coin pages poll on).
  useEffect(() => {
    const t = setInterval(fetchGameState, 30000);
    return () => clearInterval(t);
  }, [fetchGameState]);

  // 1s countdown tick.
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  // Next drop target: the server's scheduled nextSpawnTime when it is in
  // the future, otherwise the next 5:00 PM Dhaka window opening (the same
  // fallback GoldenCoinGame uses in its closed state).
  const dropTarget: number | null = useMemo(() => {
    if (gameState?.active) return null;
    if (gameState?.nextSpawnTime && Number(gameState.nextSpawnTime) > Date.now()) {
      return Number(gameState.nextSpawnTime);
    }
    return nextDropAtFivePm(getDhakaNow());
  }, [gameState, now]);

  const cosmeticName = useCallback((id: string): string => {
    if (!id || id === 'none') return '';
    const found = catalog.find((c) => c.id === id);
    return found ? found.name : prettifyId(id);
  }, [catalog]);

  const handleGhostToggle = useCallback(async (field: 'ghostMode' | 'hiddenVisit', value: boolean) => {
    if (!userId || savingGhost) return;
    if (!isElite) {
      navigate('/subscribe');
      return;
    }
    setSavingGhost(true);
    const ok = await mongoService.updateUser(userId, { [field]: value } as any);
    setSavingGhost(false);
    if (!ok) {
      // updateUser returns false when the server refused (e.g. the Elite
      // gate in PATCH /users/:id) — never pretend the toggle landed.
      toast('Could not save that setting. Please try again.');
      return;
    }
    setProfile((p: any) => (p ? { ...p, [field]: value } : p));
    setSessionUser((s: any) => {
      if (!s) return s;
      const next = { ...s, [field]: value };
      try { localStorage.setItem('user_session', JSON.stringify(next)); } catch {}
      return next;
    });
    toast(value ? (field === 'ghostMode' ? 'Ghost Mode is ON — you appear offline.' : 'Hidden Visits is ON.') : (field === 'ghostMode' ? 'Ghost Mode is OFF — you appear online.' : 'Hidden Visits is OFF.'));
  }, [userId, savingGhost, isElite, navigate]);

  const filteredTools = useMemo(() => {
    const q = search.trim().toLowerCase();
    return ALL_TOOLS.filter((t) => {
      const okFilter = filter === 'all'
        || (filter === 'existing' && t.kind === 'existing')
        || (filter === 'new' && t.kind === 'new')
        || t.cat === filter;
      const okSearch = !q || (t.name + ' ' + t.desc + ' ' + CAT_LABELS[t.cat]).toLowerCase().includes(q);
      return okFilter && okSearch;
    });
  }, [search, filter]);

  const countdownText = dropTarget ? formatCountdown(dropTarget - now) : '--:--:--';
  const nextDropLabel = gameState?.active
    ? 'A Golden Coin is live right now'
    : dropTarget
      ? `Next drop: ${new Date(dropTarget).toLocaleString('en-GB', { weekday: 'long', hour: 'numeric', minute: '2-digit' })} BDT`
      : 'Next drop time unavailable';

  // ── Per-tool live state (existing 11) ────────────────────────────────────
  const renderExistingBody = (tool: ToolDef) => {
    switch (tool.id) {
      case 'radar':
        if (!isElite) {
          return (
            <>
              <p className="text-sm text-slate-500 leading-relaxed flex-1">Elite members see the exact next Golden Coin drop before it happens.</p>
              <button onClick={() => navigate('/subscribe')} className="pf-btn pf-btn-primary w-full">Subscribe to unlock</button>
            </>
          );
        }
        return (
          <>
            <p className="text-sm font-bold text-slate-700 flex-1">
              {gameState === null ? 'Radar unavailable right now — check your connection.' : gameState.active ? '🟢 LIVE NOW — a Golden Coin is on the board. Go grab it!' : `📡 ${nextDropLabel}`}
            </p>
            <button onClick={() => navigate('/coin-game')} className="pf-btn pf-btn-primary w-full">Open Golden Coin</button>
          </>
        );
      case 'countdown':
        if (!isElite) {
          return (
            <>
              <p className="text-sm text-slate-500 leading-relaxed flex-1">A live countdown to the next drop, only for Elite members.</p>
              <button onClick={() => navigate('/subscribe')} className="pf-btn pf-btn-primary w-full">Subscribe to unlock</button>
            </>
          );
        }
        return (
          <>
            <p className="text-3xl font-black text-amber-600 tabular-nums tracking-wider flex-1">{gameState?.active ? 'LIVE NOW' : countdownText}</p>
            <p className="text-xs font-bold text-slate-500">{nextDropLabel} · Drops daily 5:00 PM – 12:00 AM BDT</p>
            <button onClick={() => navigate('/coin-game')} className="pf-btn pf-btn-primary w-full">Open Golden Coin</button>
          </>
        );
      case 'badge':
        return (
          <>
            <p className="text-sm text-slate-600 leading-relaxed flex-1">
              {isElite
                ? `👑 Elite Active${daysLeft !== null ? ` · ${daysLeft} day${daysLeft === 1 ? '' : 's'} left (until ${premiumExpiry ? formatDate(premiumExpiry) : ''})` : ' · no expiry date on file'}. Your crown badge shows on your profile.`
                : 'You are not Elite yet — no crown badge on your profile.'}
            </p>
            <button onClick={() => navigate(isElite ? '/profile' : '/subscribe')} className="pf-btn pf-btn-primary w-full">{isElite ? 'View my profile' : 'Subscribe to unlock'}</button>
          </>
        );
      case 'leaderboard':
        if (!isElite) {
          return (
            <>
              <p className="text-sm text-slate-500 leading-relaxed flex-1">Elite members get their leaderboard rank highlighted in gold.</p>
              <button onClick={() => navigate('/subscribe')} className="pf-btn pf-btn-primary w-full">Subscribe to unlock</button>
            </>
          );
        }
        return (
          <>
            <p className="text-sm font-bold text-slate-700 flex-1">
              {myRank ? `You are #${myRank.rank} on the all-time board with ${myRank.points.toLocaleString()} points — highlighted in gold.` : 'Your leaderboard rank is loading…'}
            </p>
            <button onClick={() => navigate('/ranks')} className="pf-btn pf-btn-primary w-full">View leaderboard</button>
          </>
        );
      case 'double-ap':
        return (
          <>
            <p className="text-sm text-slate-600 leading-relaxed flex-1">
              {`Today the server grants +${AP_GOLDEN} AP per Golden grab and +${AP_SILVER_COLOR} AP per Silver / Color grab to everyone. `}
              <span className="font-bold text-amber-700">Double AP for Elite is not live yet — it lands with the Phase 3 economy work.</span>
            </p>
            <button onClick={() => navigate('/coin-game')} className="pf-btn pf-btn-primary w-full">Open coin games</button>
          </>
        );
      case 'frame':
        return (
          <>
            <div className="flex items-center gap-3 flex-1">
              <ProfileAvatarFrame frame={equippedFrame || null}>
                <Avatar src={me?.avatar} name={me?.name || me?.username || 'You'} className="w-12 h-12 rounded-full object-cover" />
              </ProfileAvatarFrame>
              <p className="text-sm text-slate-600 leading-relaxed">
                {equippedFrame && equippedFrame !== 'none' ? `Equipped frame: ${cosmeticName(equippedFrame)}.` : 'No frame equipped yet.'}
              </p>
            </div>
            <button onClick={() => navigate('/rp/cosmetics')} className="pf-btn pf-btn-primary w-full">Choose a frame</button>
          </>
        );
      case 'status':
        return (
          <>
            <p className="text-sm text-slate-600 leading-relaxed flex-1">
              {customStatus ? `Your status: “${customStatus}”` : 'No custom status set yet.'}
              {' '}The inline editor lands in Phase 2 — you can set it in Settings today.
            </p>
            <button onClick={() => navigate('/settings')} className="pf-btn pf-btn-primary w-full">Edit in Settings</button>
          </>
        );
      case 'ghost':
        if (!isElite) {
          return (
            <>
              <p className="text-sm text-slate-500 leading-relaxed flex-1">Appear offline while browsing and visit profiles anonymously — Elite only.</p>
              <button onClick={() => navigate('/subscribe')} className="pf-btn pf-btn-primary w-full">Subscribe to unlock</button>
            </>
          );
        }
        return (
          <>
            <div className="space-y-2 flex-1">
              {([
                { key: 'ghostMode', label: '👻 Ghost Mode', desc: 'Appear offline to others', value: ghostMode },
                { key: 'hiddenVisit', label: '🕵️ Hidden Visits', desc: 'Visit profiles anonymously', value: hiddenVisit },
              ] as const).map((t) => (
                <div key={t.key} className="flex items-center justify-between gap-3 p-2 rounded-xl bg-[#eff6ff]">
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-slate-700">{t.label}</p>
                    <p className="text-xs text-slate-500">{t.desc}</p>
                  </div>
                  <button
                    disabled={savingGhost}
                    aria-label={t.label}
                    aria-pressed={t.value}
                    onClick={() => handleGhostToggle(t.key, !t.value)}
                    className="shrink-0 w-12 h-7 rounded-full relative transition-colors disabled:opacity-50"
                    style={{ background: t.value ? '#2563eb' : '#cfe0f5' }}
                  >
                    <span className="absolute top-0.5 w-6 h-6 bg-white rounded-full shadow transition-all" style={{ left: t.value ? '22px' : '2px' }} />
                  </button>
                </div>
              ))}
            </div>
            <p className="text-xs text-slate-500">Saved on the server right away — presence and visitor lists honour it.</p>
          </>
        );
      case 'forum-edit':
        return (
          <>
            <p className="text-sm text-slate-600 leading-relaxed flex-1">
              You can edit your own topics, posts and shouts — the server allows the author or a moderator to edit. Elite adds no extra edit power today.
            </p>
            <div className="flex gap-2">
              <button onClick={() => navigate('/forum')} className="pf-btn pf-btn-primary flex-1">Open forum</button>
              <button onClick={() => navigate('/shouts')} className="pf-btn pf-btn-ghost flex-1">My shouts</button>
            </div>
          </>
        );
      case 'smiley':
        if (!isElite) {
          return (
            <>
              <p className="text-sm text-slate-500 leading-relaxed flex-1">Smiley upload is server-gated to Admin, Moderator and active Elite members.</p>
              <button onClick={() => navigate('/subscribe')} className="pf-btn pf-btn-primary w-full">Subscribe to unlock</button>
            </>
          );
        }
        return (
          <>
            <p className="text-sm text-slate-600 leading-relaxed flex-1">Upload unlocked — your uploads go live after an admin approves them.</p>
            <button onClick={() => navigate('/smiley')} className="pf-btn pf-btn-primary w-full">Upload a smiley</button>
          </>
        );
      case 'nickname-color':
        return (
          <>
            <p className="text-sm text-slate-600 leading-relaxed flex-1">
              {nicknameColorId && nicknameColorId !== 'none'
                ? `Your nickname colour: ${cosmeticName(nicknameColorId)}.`
                : 'Your nickname uses the default colour.'}
              {' '}Name colours live in the Shop today; the full picker lands in Phase 2.
            </p>
            <button onClick={() => navigate('/shop')} className="pf-btn pf-btn-primary w-full">Browse name colours</button>
          </>
        );
      default:
        return null;
    }
  };

  return (
    <div className="min-h-screen bg-[#f0f7ff] text-slate-900 pb-4 sm:pb-28 font-inter w-full overflow-x-hidden">
      {/* pf-btn is a per-page class in this codebase (Profile.tsx, Blog.tsx)
          — each page that uses it defines it in its own style block. */}
      <style>{`
        .pf-btn { padding:8px 20px; border-radius:12px; font-weight:700; font-size:0.75rem; border:none; cursor:pointer; transition:all .3s; min-height:40px; }
        .pf-btn-primary { background:#2563eb; color:#fff; }
        .pf-btn-primary:hover { transform:translateY(-1px); background:#1d4ed8; box-shadow:0 8px 25px rgba(37,99,235,0.3); }
        .pf-btn-ghost { background:#eff6ff; color:#1d4ed8; border:1px solid #dbeafe; }
        .pf-btn-ghost:hover { background:#dbeafe; }
      `}</style>
      <div className="max-w-5xl mx-auto px-3 sm:px-4 pt-4 sm:pt-6 space-y-4">
        <button onClick={() => navigate('/home')} className="text-sm font-bold text-blue-600 hover:text-blue-800">← Back to Home</button>

        {/* Header — from the preview: gold Elite hero + live status */}
        <div className="rounded-3xl overflow-hidden text-white border border-[#2b4a8f] shadow-sm" style={{ background: 'radial-gradient(700px 260px at 90% -50%, rgba(245,179,1,.6), transparent 60%), linear-gradient(120deg, #081638, #0b1e4b 55%, #173a7d)' }}>
          <div className="p-5 sm:p-7">
            <h1 className="text-2xl sm:text-4xl font-black tracking-tight">👑 Elite <span className="text-amber-300">Member Tools</span></h1>
            <p className="text-sm sm:text-base text-blue-100 mt-2 max-w-2xl">Every Elite tool on one page — the 11 live benefits plus the 20 new tools coming next.</p>
            <div className="flex flex-wrap gap-2 mt-4 items-center">
              {profile === null && !profileError ? (
                <span className="text-xs font-bold px-3 py-1.5 rounded-full bg-white/10 border border-white/30">Loading your Elite status…</span>
              ) : isElite ? (
                <>
                  <span className="text-xs font-black px-3 py-1.5 rounded-full bg-emerald-500/20 border border-emerald-300 text-emerald-100">● ELITE ACTIVE</span>
                  {daysLeft !== null && <span className="text-xs font-bold px-3 py-1.5 rounded-full bg-white/10 border border-white/30">{daysLeft} day{daysLeft === 1 ? '' : 's'} left</span>}
                </>
              ) : (
                <>
                  <span className="text-xs font-black px-3 py-1.5 rounded-full bg-white/10 border border-white/30">NOT ELITE YET</span>
                  <button onClick={() => navigate('/subscribe')} className="text-xs font-black px-3 py-1.5 rounded-full bg-amber-400 text-amber-900 hover:bg-amber-300">Subscribe — 30 days ৳50 or 20 RP</button>
                </>
              )}
              {(me?.userId !== undefined && me?.userId !== null) && (
                <span className="text-xs font-bold px-3 py-1.5 rounded-full bg-white/10 border border-white/30">{me?.name || me?.username || 'You'} · User #{me.userId}</span>
              )}
            </div>
            {profileError && (
              <p className="text-xs font-bold text-amber-200 mt-3">Could not refresh your Elite status — showing your last saved data.</p>
            )}
          </div>
        </div>

        {/* Stats strip — real numbers only: 5 grabs/day is the live server limit */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {[
            { value: '31', label: 'Total tools' },
            { value: '11', label: 'Live now' },
            { value: '20', label: 'Coming soon' },
            { value: `${DAILY_GRAB_LIMIT}/day`, label: 'Coin grabs today' },
          ].map((s) => (
            <div key={s.label} className="bg-white border border-[#cfe0f5] rounded-2xl p-4 text-center shadow-sm">
              <p className="text-2xl font-black text-[#1e3a8a]">{s.value}</p>
              <p className="text-xs font-bold text-slate-500 uppercase tracking-wider mt-0.5">{s.label}</p>
            </div>
          ))}
        </div>

        {/* Radar banner — live for Elite, locked otherwise (same data as GoldenCoinGame) */}
        <div className="rounded-2xl p-5 flex flex-wrap items-center gap-4 text-amber-100 shadow-sm" style={{ background: 'linear-gradient(120deg, #2a1a05, #57360a)' }}>
          <div className="w-[84px] h-[84px] rounded-full shrink-0 grid place-items-center text-4xl" style={{ background: 'radial-gradient(circle at 35% 30%, #ffe9a8, #f5b301 55%, #b45309)', border: '4px dashed rgba(255,233,168,.7)' }}>🪙</div>
          <div className="flex-1 min-w-[200px]">
            <h2 className="text-lg sm:text-xl font-black text-white">📡 Golden Coin Radar</h2>
            {isElite ? (
              <p className="text-sm font-bold text-amber-200 mt-1">{gameState === null ? 'Radar unavailable right now.' : gameState.active ? 'A Golden Coin is LIVE right now — go grab it!' : nextDropLabel}</p>
            ) : (
              <p className="text-sm font-bold text-amber-200 mt-1">Elite members see the exact next drop before it happens. Subscribe to unlock the live radar.</p>
            )}
          </div>
          {isElite ? (
            <div className="text-center">
              <p className="text-2xl sm:text-3xl font-black text-white tabular-nums tracking-wider">{gameState?.active ? 'LIVE NOW' : countdownText}</p>
              <p className="text-[11px] font-black tracking-widest text-amber-300">NEXT DROP COUNTDOWN</p>
            </div>
          ) : (
            <button onClick={() => navigate('/subscribe')} className="font-black text-sm px-5 py-3 rounded-xl bg-amber-400 text-amber-900 hover:bg-amber-300 shrink-0">Subscribe to unlock</button>
          )}
        </div>

        {/* Search + category filter (from the preview) */}
        <div>
          <h2 className="text-xl sm:text-2xl font-black text-[#1e3a8a]">All Elite Tools <span className="text-slate-500 text-base font-bold">({filteredTools.length} showing)</span></h2>
          <p className="text-sm text-slate-500 mt-1">Search or filter by category. <span className="font-black text-amber-700">COMING SOON</span> = the 20 new tools Phases 2–4 build next.</p>
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="🔍 Search tools… e.g. lounge, gift, ghost"
            aria-label="Search Elite tools"
            className="w-full bg-white border border-[#cfe0f5] rounded-2xl px-4 py-3 text-sm mt-3 shadow-sm focus:outline-none focus:border-blue-500"
          />
          <div className="flex flex-wrap gap-2 mt-3">
            {CATEGORIES.map((c) => (
              <button
                key={c.id}
                onClick={() => setFilter(c.id)}
                className={`px-4 py-2 rounded-full text-sm font-bold border min-h-[42px] ${filter === c.id ? 'bg-[#1e3a8a] text-white border-[#1e3a8a]' : 'bg-white text-[#1e3a8a] border-[#cfe0f5]'}`}
              >
                {c.label}
              </button>
            ))}
          </div>
        </div>

        {/* Tool grid */}
        {filteredTools.length === 0 ? (
          <p className="text-center text-slate-500 font-bold py-10 bg-white border border-[#cfe0f5] rounded-2xl">😕 No tool matches that search — try another word.</p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {filteredTools.map((tool) => (
              <article key={tool.id} className={`bg-white border rounded-2xl p-4 shadow-sm flex flex-col gap-2 ${tool.kind === 'new' ? 'border-amber-300 bg-gradient-to-b from-amber-50/60 to-white' : 'border-[#cfe0f5]'}`}>
                <div className="flex items-start gap-3">
                  <div className={`w-[52px] h-[52px] rounded-2xl shrink-0 grid place-items-center text-2xl ${tool.kind === 'new' ? 'bg-amber-100' : 'bg-blue-50'}`}>{tool.icon}</div>
                  <div className="min-w-0">
                    <span className={`text-[10px] font-black tracking-widest px-2 py-0.5 rounded-full ${tool.kind === 'new' ? 'bg-amber-400 text-amber-900' : 'bg-blue-100 text-[#1e3a8a]'}`}>
                      {tool.kind === 'new' ? '✨ COMING SOON' : 'EXISTING'}
                    </span>
                    <h3 className="font-black text-[#1e3a8a] leading-snug mt-1">{tool.name}</h3>
                  </div>
                </div>
                {tool.kind === 'existing' ? (
                  renderExistingBody(tool)
                ) : (
                  <>
                    <p className="text-sm text-slate-500 leading-relaxed flex-1">{tool.desc}</p>
                    {!isElite ? (
                      <button onClick={() => navigate('/subscribe')} className="pf-btn w-full bg-amber-100 border border-amber-300 text-amber-800 hover:bg-amber-200">Subscribe to unlock</button>
                    ) : (
                      <button disabled className="pf-btn w-full bg-slate-100 border border-slate-200 text-slate-500 cursor-not-allowed">Coming soon</button>
                    )}
                  </>
                )}
                <span className="text-[11px] font-black text-blue-600 uppercase tracking-wider">{CAT_LABELS[tool.cat]}</span>
              </article>
            ))}
          </div>
        )}

        {/* Subscribe strip for non-Elite — real prices, same as Subscribe */}
        {!isElite && (
          <div className="bg-white border border-amber-300 rounded-2xl p-5 shadow-sm">
            <h2 className="text-lg font-black text-[#1e3a8a]">Get Elite to unlock these tools</h2>
            <p className="text-sm text-slate-500 mt-1">30 days — ৳50 or 20 RP · 60 days — ৳80 or 35 RP · 90 days — ৳100 or 50 RP. Pay with Taka wallet or Reputation Points.</p>
            <button onClick={() => navigate('/subscribe')} className="mt-3 font-black text-sm px-5 py-3 rounded-xl bg-amber-400 text-amber-900 hover:bg-amber-300">See Elite plans →</button>
          </div>
        )}
      </div>
    </div>
  );
};

export default EliteTools;

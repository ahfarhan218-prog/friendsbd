import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { mongoService, API_BASE, getAuthHeaders } from '../services/mongoService';
import { isPremiumActive } from '../services/membership';
import { shopApi, ShopItem, visitorsApi, eliteApi, profileApi, Visitor, EliteStatus, roomsApi, leaderboardApi, smileysApi, EliteLeaderboard, EliteSmileyPackEntry } from '../services/siteFeatures';
import { useFeatureFlag } from '../services/featureFlags';
import { EliteName, EliteBadge, PROFILE_THEMES, PROFILE_THEME_IDS, ProfileThemeId, isVideoCoverUrl } from '../components/EliteIdentity';
import { triggerToast } from '../components/NotificationToast';
// Templates now live on their own page (/templates, 2026-12-10) —
// this page links to it instead of embedding the shop.
import Avatar from '../components/Avatar';
import { ProfileAvatarFrame } from '../components/ProfileAvatarFrame';
import { formatSerialUserId } from '../utils/serialUserId';
import { hasRevealOf } from '../components/RevealRadar';

// ── Elite Member Tools (Phase 4: SOCIAL) ─────────────────────────────
// Phase 4 makes the SOCIAL tools live: the Elite Lounge (private
// Elite-only room), Elite-only quizzes (1st 200 / 2nd 140 / 3rd 100 RP
// via the existing RP pool), the Elite Duel Arena (double prizes:
// +40 RP + 20 golden), the Elite-only shout style (gold border +
// crown), the Elite smiley pack (10 codes), the Elite leaderboard +
// Hall of Fame, priority mod queue, and early-access feature flags
// (the Lounge itself ships behind the 'elite-lounge' flag). All 31
// tools are live now — Bigger Inbox & Storage included (Group D):
// the server lists the latest 200 conversations for active Elite
// (50 for everyone else) and allows 50 uploads/day for Elite
// (20 for everyone else), both from the live DB Elite check.
//
// Server is the source of truth: this page only DISPLAYS server state.
// It never grants Elite, never computes rewards, and never writes
// localStorage except mirroring a server-confirmed profile change into
// the session cache (the same pattern Profile.tsx uses).
//
// Honest-state notes (verified against server/routes, 2026-12-09):
// - Double AP IS live server-side (Phase 3): POST /users/:id/claim-coin
//   grants +20 AP (Golden) / +10 AP (Silver, Color) to active Elite,
//   +10 / +5 to everyone else. The card shows the live values.
// - Extra grabs IS live server-side (Phase 3): the claim-coin daily
//   limit is 7 for active Elite, 5 for everyone else, enforced on every
//   claim from the claimant's server doc. The coin pages render 7 pips
//   for Elite from the fresh server profile.
// - Forum edit is author-or-moderator server-side (forum.js), not an
//   Elite-only power. The card says exactly that.
// - Custom status stays settable from Settings for every member
//   (pre-existing behaviour); the inline editor HERE is the Elite
//   showcase — non-Elite see it locked and are pointed to Settings.
// - Name colours: owned colours equip for everyone via the Shop flow;
//   active Elite may also equip any shop name colour free (server
//   rule in POST /users/me/name-color). Frames equip only when owned.
// - Animated covers are real uploaded videos (mp4/webm, max 5 MB)
//   through POST /api/upload — the same pipeline as photos.
// - Shop discount IS live server-side (Phase 3): POST /shop/buy charges
//   active Elite 90% of the list price (rounded to the nearest whole
//   unit); GET /shop/catalog returns each item's discountedCost for the
//   caller. The Shop UI never computes a price itself.
// - Monthly gift / anniversary: POST /api/elite/monthly-gift
//   (+5 Golden Coins + 50 RP, once per Dhaka calendar month) and
//   POST /api/elite/anniversary (+10 Golden Coins + 100 RP + the
//   elite_anniversary badge, once at 1 year of continuous Elite tenure)
//   are atomic server-side grants — re-claims get 409, non-Elite 403.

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


const CAT_LABELS: Record<Category, string> = {
  coin: 'Coin & Games',
  profile: 'Profile & Style',
  community: 'Community',
  rewards: 'Rewards',
  privacy: 'Privacy & Support',
};

// The 11 existing benefits — names/descs match Subscribe.tsx + EliteUpgradeDashboard.
const EXISTING_TOOLS: ToolDef[] = [
  { id: 'radar', icon: '📡', name: 'Coin & Ball Next-Drop Radar', desc: 'Reveal Pack: see exactly when the next Golden, Silver and Color drop will happen.', cat: 'coin', kind: 'existing' },
  { id: 'countdown', icon: '⏱️', name: 'Coin Timer Countdown', desc: 'A live countdown so you never miss a drop.', cat: 'coin', kind: 'existing' },
  { id: 'badge', icon: '👑', name: 'Premium Badge', desc: 'An exclusive crown badge displayed on your profile.', cat: 'profile', kind: 'existing' },
  { id: 'leaderboard', icon: '🏆', name: 'Priority in Leaderboard', desc: 'Your rank stands out on the leaderboard.', cat: 'rewards', kind: 'existing' },
  { id: 'double-ap', icon: '⚡', name: 'Double AP on Coin Grabs', desc: 'Earn twice the AP every time you grab a coin.', cat: 'coin', kind: 'existing' },
  { id: 'frame', icon: '🖼️', name: 'Premium Avatar Frame', desc: 'A golden frame around your avatar.', cat: 'profile', kind: 'existing' },
  { id: 'status', icon: '✏️', name: 'Custom Status', desc: 'Set your own status text on your profile.', cat: 'profile', kind: 'existing' },
  { id: 'ghost', icon: '👻', name: 'Ghost Mode & Hidden Visits', desc: 'Hide which page you are visiting (online status still shows) and visit profiles anonymously.', cat: 'privacy', kind: 'existing' },
  { id: 'forum-edit', icon: '📝', name: 'Edit Topics, Posts & Shouts', desc: 'Edit your forum topics, posts and shouts after posting.', cat: 'community', kind: 'existing' },
  { id: 'smiley', icon: '😀', name: 'Upload Custom Smilies', desc: 'Upload your own smileys and use them in shouts and chat.', cat: 'community', kind: 'existing' },
  { id: 'nickname-color', icon: '🎨', name: 'Nickname Color', desc: 'Change your nickname colour.', cat: 'profile', kind: 'existing' },
  // Phase 2 (IDENTITY): the five identity tools, now live.
  { id: 'profile-theme', icon: '🌈', name: 'Profile Theme', desc: 'Exclusive Elite profile colours and themes.', cat: 'profile', kind: 'existing' },
  { id: 'animated-nickname', icon: '✨', name: 'Animated Nickname', desc: 'Your name glows in every list.', cat: 'profile', kind: 'existing' },
  { id: 'animated-cover', icon: '🎬', name: 'Animated Cover', desc: 'Video or animated covers for your profile.', cat: 'profile', kind: 'existing' },
  { id: 'badge-everywhere', icon: '🏅', name: 'Elite Badge Everywhere', desc: 'An Elite mark next to your name on comments, reactions and shouts.', cat: 'profile', kind: 'existing' },
  { id: 'visitor-insights', icon: '👀', name: 'Profile Visitor Insights', desc: 'See who visited your profile.', cat: 'privacy', kind: 'existing' },
  // Phase 3 (ECONOMY): the six economy tools, now live.
  { id: 'extra-grabs', icon: '🪙', name: 'Extra Daily Grabs (7/day)', desc: 'Free members grab 5 coins a day; Elite members grab 7.', cat: 'coin', kind: 'existing' },
  { id: 'double-bonus', icon: '🎡', name: 'Double Daily Bonus & Spin', desc: 'Double daily bonus and spin rewards.', cat: 'coin', kind: 'existing' },
  { id: 'frame-shop', icon: '🛒', name: 'Avatar Frame Shop', desc: 'More frames for Elite members, bought with RP.', cat: 'profile', kind: 'existing' },
  { id: 'monthly-gift', icon: '🎁', name: 'Monthly Elite Gift', desc: 'A free gift every month — coins, RP or a special smiley.', cat: 'rewards', kind: 'existing' },
  { id: 'shop-discount', icon: '🛍️', name: 'Shop Discount 10%', desc: '10% off everything in the Shop for Elite members.', cat: 'rewards', kind: 'existing' },
  { id: 'anniversary', icon: '🎂', name: 'Elite Anniversary Reward', desc: 'A special badge and gift on your first Elite anniversary.', cat: 'rewards', kind: 'existing' },
  // Phase 4 (SOCIAL): the eight social tools, now live.
  { id: 'elite-shout-style', icon: '💛', name: 'Elite-Only Shout Style', desc: 'Elite shouts stand out with a gold border and crown.', cat: 'profile', kind: 'existing' },
  { id: 'elite-lounge', icon: '🛋️', name: 'Elite Lounge', desc: 'A private chat room only for Elite members.', cat: 'community', kind: 'existing' },
  { id: 'elite-quiz', icon: '❓', name: 'Elite-Only Quiz', desc: 'Quizzes only for Elite members, with bigger RP prizes.', cat: 'coin', kind: 'existing' },
  { id: 'early-access', icon: '🚀', name: 'Early Access', desc: 'Try new features and games before everyone else.', cat: 'rewards', kind: 'existing' },
  { id: 'elite-leaderboard', icon: '🥇', name: 'Elite Leaderboard & Hall of Fame', desc: 'A separate Elite ranking with a Hall of Fame.', cat: 'rewards', kind: 'existing' },
  { id: 'elite-duels', icon: '⚔️', name: 'Elite Duel Arena', desc: 'Duels only for Elite members, with bigger prizes.', cat: 'coin', kind: 'existing' },
  { id: 'elite-smileys', icon: '😎', name: 'Elite Smiley Pack', desc: 'A special smiley set only for Elite members.', cat: 'community', kind: 'existing' },
  { id: 'priority-mod', icon: '🛡️', name: 'Priority Mod Queue', desc: 'Reports and appeals from Elite members are reviewed first.', cat: 'privacy', kind: 'existing' },
  // Group D: real server limits — 200 conversations (vs 50) in the
  // inbox list and 50 uploads/day (vs 20), Elite checked in the DB.
  { id: 'bigger-inbox', icon: '📬', name: 'Bigger Inbox & Storage', desc: 'Inbox shows your latest 200 conversations (vs 50) and 50 uploads a day (vs 20).', cat: 'privacy', kind: 'existing' },
];

// Bigger Inbox & Storage is live (Group D) and sits in EXISTING_TOOLS
// above; nothing is coming soon right now.
const NEW_TOOLS: ToolDef[] = [];

const ALL_TOOLS: ToolDef[] = [...EXISTING_TOOLS, ...NEW_TOOLS];

// Filter chips — every count is derived from the lists above.
const CATEGORIES: { id: string; label: string }[] = [
  { id: 'all', label: `All (${ALL_TOOLS.length})` },
  { id: 'existing', label: `Live now (${EXISTING_TOOLS.length})` },
  { id: 'new', label: `Coming soon (${NEW_TOOLS.length})` },
  { id: 'coin', label: '🪙 Coin & Games' },
  { id: 'profile', label: '🎨 Profile & Style' },
  { id: 'community', label: '💬 Community' },
  { id: 'rewards', label: '🎁 Rewards' },
  { id: 'privacy', label: '🛡️ Privacy & Support' },
];

// Real server values (claim-coin, server/routes/users.js): AP per grab.
// Free members get the base award; active Elite get double (Phase 3).
const AP_GOLDEN = 10;
const AP_SILVER_COLOR = 5;
const AP_GOLDEN_ELITE = 20;
const AP_SILVER_COLOR_ELITE = 10;
// Real server values (claim-coin daily limit): 5 for free members,
// 7 for active Elite (Phase 3).
const DAILY_GRAB_LIMIT_FREE = 5;
const DAILY_GRAB_LIMIT_ELITE = 7;

// Phase 2: custom status is plain text, at most 80 characters, no HTML —
// mirrors server/utils/validation.js CUSTOM_STATUS_MAX_LENGTH.
const CUSTOM_STATUS_MAX = 80;
// Animated cover videos go through POST /api/upload (max 5 MB).
const MAX_COVER_VIDEO_BYTES = 5 * 1024 * 1024;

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
  const [ownedCosmetics, setOwnedCosmetics] = useState<string[]>([]);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');
  const [now, setNow] = useState(() => Date.now());
  const [savingGhost, setSavingGhost] = useState(false);
  // Phase 2 identity editors.
  const [statusDraft, setStatusDraft] = useState('');
  const [savingStatus, setSavingStatus] = useState(false);
  const [savingColor, setSavingColor] = useState(false);
  const [savingFrame, setSavingFrame] = useState(false);
  const [savingTheme, setSavingTheme] = useState(false);
  const [coverVideoUploading, setCoverVideoUploading] = useState(false);
  const [visitors, setVisitors] = useState<Visitor[]>([]);
  const [visitorsLoading, setVisitorsLoading] = useState(false);
  const [visitorsLocked, setVisitorsLocked] = useState(false);
  // Phase 3 economy state (GET /api/elite/status — server decides all
  // of it; the page only displays it and POSTs the two claim calls).
  const [eliteStatus, setEliteStatus] = useState<EliteStatus | null>(null);
  const [claimingGift, setClaimingGift] = useState(false);
  const [claimingAnniversary, setClaimingAnniversary] = useState(false);
  // Phase 4 social state (server data only; the page never computes it).
  const [eliteBoard, setEliteBoard] = useState<EliteLeaderboard | null>(null);
  const [eliteBoardLoaded, setEliteBoardLoaded] = useState(false);
  const [elitePack, setElitePack] = useState<EliteSmileyPackEntry[]>([]);
  const [enteringLounge, setEnteringLounge] = useState(false);
  // Early-access flag for the Elite Lounge itself (null = still loading).
  const loungeFlag = useFeatureFlag('elite-lounge');
  const coverVideoInputRef = React.useRef<HTMLInputElement>(null);

  const userId: string | null = sessionUser?.id || null;
  // Fresh server profile wins; the session cache is only a fallback while
  // it loads (or if the fetch fails) — never a source of Elite grants.
  const me: any = profile || sessionUser;
  const isElite = isPremiumActive(me);
  // Reveal Pack: Elite alone no longer reveals the drop time — an
  // active Golden Single Pack or Combo Pack is required (the server
  // strips nextSpawnTime without it).
  const hasReveal = hasRevealOf(me, 'golden_coin');
  const premiumExpiry: number | null = typeof me?.premiumExpiry === 'number' && me.premiumExpiry > 0 ? me.premiumExpiry : null;
  const daysLeft = premiumExpiry ? Math.max(0, Math.ceil((premiumExpiry - now) / (24 * 3600 * 1000))) : null;
  const ghostMode = !!me?.ghostMode;
  const hiddenVisit = !!me?.hiddenVisit;
  const customStatus: string = typeof me?.customStatus === 'string' ? me.customStatus : '';
  const equippedFrame: string = me?.activeCosmetics?.frame || '';
  const nicknameColorId: string = me?.activeCosmetics?.nameColor || '';
  const profileTheme: ProfileThemeId = (PROFILE_THEMES as Record<string, unknown>)[me?.profileTheme] ? (me.profileTheme as ProfileThemeId) : 'default';
  const coverType: string = typeof me?.coverType === 'string' ? me.coverType : 'image';
  const hasVideoCover = isElite && coverType === 'video' && isVideoCoverUrl(me?.coverPhoto);
  const nameColors = catalog.filter((c) => c.kind === 'nameColor');
  const ownedFrames = catalog.filter((c) => c.kind === 'frame' && ownedCosmetics.includes(c.id));
  const eliteFrames = catalog.filter((c) => c.kind === 'frame' && (c as any).eliteOnly);
  const dailyGrabLimit = isElite ? DAILY_GRAB_LIMIT_ELITE : DAILY_GRAB_LIMIT_FREE;
  const monthlyGift = eliteStatus?.monthlyGift || null;
  const anniversary = eliteStatus?.anniversary || null;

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
    eliteApi.status().then((s) => { if (!cancelled) setEliteStatus(s); }).catch(() => {});
    shopApi.mine().then((m) => {
      if (cancelled) return;
      const owned = Array.isArray((m as any)?.cosmetics) ? (m as any).cosmetics : (Array.isArray((m as any)?.owned) ? (m as any).owned : []);
      setOwnedCosmetics(owned);
    }).catch(() => {});
    fetchGameState();
    return () => { cancelled = true; };
  }, [userId, fetchGameState]);

  // Keep the status draft in sync with the server value until edited.
  useEffect(() => { setStatusDraft(customStatus); }, [customStatus]);

  // Visitor insights load only for active Elite (the server 403s the
  // list for everyone else — a locked card, never an error toast).
  useEffect(() => {
    if (!userId || !isElite) { setVisitors([]); setVisitorsLocked(!isElite); return; }
    let cancelled = false;
    setVisitorsLoading(true);
    setVisitorsLocked(false);
    visitorsApi.mine().then((v) => { if (!cancelled) setVisitors(Array.isArray(v) ? v : []); })
      .catch((e: any) => { if (!cancelled && e?.status === 403) setVisitorsLocked(true); })
      .finally(() => { if (!cancelled) setVisitorsLoading(false); });
    return () => { cancelled = true; };
  }, [userId, isElite]);

  // Phase 4 — Elite leaderboard + Elite smiley pack load only for
  // active Elite (the server returns only Elite rows / 403s the pack
  // for everyone else — a locked card, never an error toast).
  useEffect(() => {
    if (!userId || !isElite) { setEliteBoard(null); setEliteBoardLoaded(true); setElitePack([]); return; }
    let cancelled = false;
    setEliteBoardLoaded(false);
    leaderboardApi.elite()
      .then((b) => { if (!cancelled) setEliteBoard(b); })
      .catch(() => {})
      .finally(() => { if (!cancelled) setEliteBoardLoaded(true); });
    smileysApi.elitePack()
      .then((p) => { if (!cancelled && Array.isArray(p?.smileys)) setElitePack(p.smileys); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [userId, isElite]);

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
    if (!hasReveal || gameState?.active) return null;
    if (gameState?.nextSpawnTime && Number(gameState.nextSpawnTime) > Date.now()) {
      return Number(gameState.nextSpawnTime);
    }
    return null;
  }, [gameState, now, hasReveal]);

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
    toast(value ? (field === 'ghostMode' ? 'Ghost Mode is ON — your current page is hidden.' : 'Hidden Visits is ON.') : (field === 'ghostMode' ? 'Ghost Mode is OFF.' : 'Hidden Visits is OFF.'));
  }, [userId, savingGhost, isElite, navigate]);

  // Mirror a server-confirmed profile change into the page state and
  // the session cache (Profile.tsx pattern) — never a source of grants.
  const mirrorProfileChange = useCallback((patch: any) => {
    setProfile((p: any) => (p ? { ...p, ...patch } : p));
    setSessionUser((s: any) => {
      if (!s) return s;
      const next = { ...s, ...patch };
      try { localStorage.setItem('user_session', JSON.stringify(next)); } catch {}
      return next;
    });
  }, []);

  // Phase 2 — custom status (PATCH /users/:id; server validates ≤80
  // plain-text chars, no HTML). Editor is Elite-only on this page.
  const handleSaveStatus = useCallback(async () => {
    if (!userId || savingStatus || !isElite) return;
    const next = statusDraft.trim();
    if (next.length > CUSTOM_STATUS_MAX || /[<>]/.test(next)) {
      toast(`Status must be plain text of at most ${CUSTOM_STATUS_MAX} characters (no HTML).`);
      return;
    }
    setSavingStatus(true);
    const ok = await mongoService.updateUser(userId, { customStatus: next } as any);
    setSavingStatus(false);
    if (!ok) { toast('Could not save your status. Please try again.'); return; }
    mirrorProfileChange({ customStatus: next });
    toast('Custom status saved.');
  }, [userId, savingStatus, isElite, statusDraft, mirrorProfileChange]);

  // Phase 2 — nickname colour (POST /users/me/name-color; the server
  // checks the id is a real shop name colour and that you own it — or
  // are active Elite, for whom it is free).
  const handleNameColor = useCallback(async (colorId: string) => {
    if (!userId || savingColor) return;
    setSavingColor(true);
    try {
      const res = await eliteApi.setNameColor(colorId);
      mirrorProfileChange({ activeCosmetics: { ...(me?.activeCosmetics || {}), ...(res?.activeCosmetics || {}), nameColor: colorId === 'default' ? '' : colorId } });
      toast(colorId === 'default' ? 'Nickname colour cleared.' : 'Nickname colour equipped.');
    } catch (e: any) {
      toast(e?.message || 'Could not equip that nickname colour.');
    } finally {
      setSavingColor(false);
    }
  }, [userId, savingColor, me?.activeCosmetics, mirrorProfileChange]);

  // Phase 2 — avatar frame (existing POST /shop/activate flow: equips
  // an item you OWN; the server 403s anything unowned).
  const handleFrameEquip = useCallback(async (frameId: string) => {
    if (!userId || savingFrame) return;
    setSavingFrame(true);
    try {
      const res = await shopApi.activate(frameId);
      mirrorProfileChange({ activeCosmetics: { ...(me?.activeCosmetics || {}), ...(res?.activeCosmetics || {}), frame: frameId } });
      toast('Frame equipped.');
    } catch (e: any) {
      toast(e?.message || 'Could not equip that frame.');
    } finally {
      setSavingFrame(false);
    }
  }, [userId, savingFrame, me?.activeCosmetics, mirrorProfileChange]);

  // Phase 2 — profile theme (PATCH /users/me/profile-theme; Elite-only,
  // fixed set — the server 403s non-Elite and 400s unknown ids).
  const handleTheme = useCallback(async (themeId: ProfileThemeId) => {
    if (!userId || savingTheme || !isElite) return;
    setSavingTheme(true);
    try {
      const res = await eliteApi.setProfileTheme(themeId);
      mirrorProfileChange({ profileTheme: res?.profileTheme || themeId });
      toast(`Profile theme: ${PROFILE_THEMES[themeId].label}.`);
    } catch (e: any) {
      toast(e?.message || 'Could not set that theme.');
    } finally {
      setSavingTheme(false);
    }
  }, [userId, savingTheme, isElite, mirrorProfileChange]);

  // Phase 2 — animated cover: a short video (mp4/webm, max 5 MB) via
  // POST /api/upload, then PATCH /me/profile {coverPhoto, coverType}.
  // The server 403s non-Elite and 400s non-video URLs.
  const handleCoverVideoChange = useCallback(async (file: File | undefined) => {
    if (!file || !userId || coverVideoUploading || !isElite) return;
    const isVideoType = file.type === 'video/mp4' || file.type === 'video/webm' || /\.mp4$/i.test(file.name) || /\.webm$/i.test(file.name);
    if (!isVideoType) { toast('Animated covers need an mp4 or webm video.'); return; }
    if (file.size > MAX_COVER_VIDEO_BYTES) { toast('Video cover must be at most 5 MB.'); return; }
    setCoverVideoUploading(true);
    try {
      const url = await eliteApi.uploadCoverVideo(file);
      await profileApi.updateMe({ coverPhoto: url, coverType: 'video' });
      mirrorProfileChange({ coverPhoto: url, coverType: 'video' });
      toast('Animated cover is live on your profile.');
    } catch (e: any) {
      toast(e?.message || 'Could not set the animated cover.');
    } finally {
      setCoverVideoUploading(false);
      if (coverVideoInputRef.current) coverVideoInputRef.current.value = '';
    }
  }, [userId, coverVideoUploading, isElite, mirrorProfileChange]);

  const handleRemoveAnimatedCover = useCallback(async () => {
    if (!userId || coverVideoUploading || !isElite) return;
    setCoverVideoUploading(true);
    try {
      await profileApi.updateMe({ coverType: 'image' });
      mirrorProfileChange({ coverType: 'image' });
      toast('Animated cover removed — your static cover is back.');
    } catch (e: any) {
      toast(e?.message || 'Could not remove the animated cover.');
    } finally {
      setCoverVideoUploading(false);
    }
  }, [userId, coverVideoUploading, isElite, mirrorProfileChange]);

  // Phase 3 — monthly Elite gift (POST /api/elite/monthly-gift). The
  // server grants atomically (+5 Golden Coins + 50 RP) or answers 409
  // (already claimed this month) / 403 (not Elite) — this page only
  // shows the answer and refreshes the server state.
  const handleClaimMonthlyGift = useCallback(async () => {
    if (!userId || claimingGift || !isElite) return;
    setClaimingGift(true);
    try {
      const res = await eliteApi.claimMonthlyGift();
      // WALLET AUDIT F8 (2026-12-10): no hardcoded fallback gift —
      // the old `{ goldenCoins: 5, reputation_points: 50 }` default
      // made the toast announce invented numbers when the server
      // response had no gift. Toast only what the server returned.
      const g = res?.gift;
      toast(g
        ? `Monthly Elite gift claimed: +${g.goldenCoins} Golden Coins, +${g.reputation_points} RP!`
        : 'Monthly Elite gift claimed!');
      const s = await eliteApi.status().catch(() => null);
      if (s) setEliteStatus(s);
    } catch (e: any) {
      toast(e?.message || 'Could not claim your monthly gift.');
    } finally {
      setClaimingGift(false);
    }
  }, [userId, claimingGift, isElite]);

  // Phase 3 — Elite anniversary reward (POST /api/elite/anniversary).
  // Same pattern: the server grants atomically (+10 Golden Coins,
  // +100 RP, elite_anniversary badge) or answers 409 / 403.
  const handleClaimAnniversary = useCallback(async () => {
    if (!userId || claimingAnniversary || !isElite) return;
    setClaimingAnniversary(true);
    try {
      const res = await eliteApi.claimAnniversary();
      // WALLET AUDIT F8 (2026-12-10): same as the monthly gift — no
      // hardcoded { 10, 100 } fallback; toast only the server gift.
      const g = res?.gift;
      toast(g
        ? `Happy Elite anniversary! +${g.goldenCoins} Golden Coins, +${g.reputation_points} RP and the Elite Anniversary badge are yours.`
        : 'Happy Elite anniversary! Your reward has been claimed.');
      const s = await eliteApi.status().catch(() => null);
      if (s) setEliteStatus(s);
    } catch (e: any) {
      toast(e?.message || 'Could not claim your anniversary reward.');
    } finally {
      setClaimingAnniversary(false);
    }
  }, [userId, claimingAnniversary, isElite]);

  // Phase 4 — enter the Elite Lounge (GET /api/rooms/elite-lounge
  // finds-or-creates the room server-side, Elite-only and behind the
  // 'elite-lounge' early-access flag; a 403 here means the flag is
  // off or Elite has lapsed — the room view itself re-checks).
  const handleEnterLounge = useCallback(async () => {
    if (!userId || enteringLounge || !isElite) return;
    setEnteringLounge(true);
    try {
      await roomsApi.eliteLounge();
      navigate('/rooms/elite_lounge');
    } catch (e: any) {
      toast(e?.message || 'Could not open the Elite Lounge.');
    } finally {
      setEnteringLounge(false);
    }
  }, [userId, enteringLounge, isElite, navigate]);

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

  // ── Per-tool live state (Phase 4: SOCIAL) ────────────────────────────
  // The eight social tools. Every number here comes from the server;
  // non-Elite visitors get the subscribe prompt, never the live data.
  const renderSocialBody = (tool: ToolDef) => {
    switch (tool.id) {
      case 'elite-lounge': {
        if (!isElite) {
          return (
            <>
              <p className="text-sm text-slate-500 leading-relaxed flex-1">A private chat room only for Elite members — non-Elite members cannot join, read or post in it.</p>
              <button onClick={() => navigate('/subscribe')} className="pf-btn pf-btn-primary w-full">Subscribe to unlock</button>
            </>
          );
        }
        if (loungeFlag === false) {
          return (
            <>
              <p className="text-sm text-slate-600 leading-relaxed flex-1">🛋️ <span className="font-black text-amber-700">The Lounge is rolling out.</span> Its early-access flag is off right now — check back soon.</p>
              <button disabled className="pf-btn w-full bg-slate-100 border border-slate-200 text-slate-500 cursor-not-allowed">Opening soon</button>
            </>
          );
        }
        return (
          <>
            <p className="text-sm text-slate-600 leading-relaxed flex-1">🛋️ <span className="font-black text-amber-700">Your private room is open.</span> Only active Elite members are inside — the server checks every join, read and post.</p>
            <button disabled={enteringLounge} onClick={handleEnterLounge} className="pf-btn pf-btn-primary w-full disabled:opacity-50">
              {enteringLounge ? 'Opening…' : 'Enter Elite Lounge'}
            </button>
          </>
        );
      }
      case 'elite-quiz': {
        if (!isElite) {
          return (
            <>
              <p className="text-sm text-slate-500 leading-relaxed flex-1">Elite-only quizzes with bigger RP prizes — non-Elite members cannot see them, join them or see the answers.</p>
              <button onClick={() => navigate('/subscribe')} className="pf-btn pf-btn-primary w-full">Subscribe to unlock</button>
            </>
          );
        }
        return (
          <>
            <p className="text-sm text-slate-600 leading-relaxed flex-1">
              ❓ <span className="font-black text-amber-700">Elite quizzes pay double RP:</span> 1st 200 RP · 2nd 140 RP · 3rd 100 RP (normal quizzes pay 100 / 70 / 50). Awarded through the normal RP approval flow when the quiz closes.
            </p>
            <button onClick={() => navigate('/quiz')} className="pf-btn pf-btn-primary w-full">Open quizzes</button>
          </>
        );
      }
      case 'elite-duels': {
        if (!isElite) {
          return (
            <>
              <p className="text-sm text-slate-500 leading-relaxed flex-1">Duels only for Elite members, with bigger prizes — both duelists must be Elite.</p>
              <button onClick={() => navigate('/subscribe')} className="pf-btn pf-btn-primary w-full">Subscribe to unlock</button>
            </>
          );
        }
        return (
          <>
            <p className="text-sm text-slate-600 leading-relaxed flex-1">
              ⚔️ <span className="font-black text-amber-700">Elite duels pay double:</span> the winner gets +40 RP + 20 golden (normal duels pay +20 RP + 10 golden). Challenge an Elite friend from their profile or inbox and tick “Elite arena”.
            </p>
            <button onClick={() => navigate('/duels')} className="pf-btn pf-btn-primary w-full">Open duel arena</button>
          </>
        );
      }
      case 'elite-shout-style': {
        if (!isElite) {
          return (
            <>
              <p className="text-sm text-slate-500 leading-relaxed flex-1">Elite shouts stand out with a gold border and crown in the feed.</p>
              <button onClick={() => navigate('/subscribe')} className="pf-btn pf-btn-primary w-full">Subscribe to unlock</button>
            </>
          );
        }
        return (
          <>
            <p className="text-sm text-slate-600 leading-relaxed flex-1">💛 <span className="font-black text-amber-700">Your gold shouts are live.</span> Turn “Elite style” on in the Home composer before posting — the server only stores the gold style for active Elite authors.</p>
            <button onClick={() => navigate('/home')} className="pf-btn pf-btn-primary w-full">Post a gold shout</button>
          </>
        );
      }
      case 'elite-smileys': {
        if (!isElite) {
          return (
            <>
              <p className="text-sm text-slate-500 leading-relaxed flex-1">A special smiley set only for Elite members — it never appears in the picker for anyone else.</p>
              <button onClick={() => navigate('/subscribe')} className="pf-btn pf-btn-primary w-full">Subscribe to unlock</button>
            </>
          );
        }
        return (
          <>
            {elitePack.length === 0 ? (
              <p className="text-sm text-slate-500 flex-1">Loading your Elite smiley pack…</p>
            ) : (
              <div className="flex flex-wrap gap-1.5 flex-1">
                {elitePack.map((s) => (
                  <span key={s.code} className="text-xs font-black px-2 py-1 rounded-full bg-amber-100 border border-amber-300 text-amber-800">:{s.code}:</span>
                ))}
              </div>
            )}
            <p className="text-xs text-slate-500">Use them from the smiley picker — a 👑 Elite tab appears for you in every composer. The server refuses them for non-Elite users.</p>
            <button onClick={() => navigate('/smiley')} className="pf-btn pf-btn-primary w-full">Open smiley picker</button>
          </>
        );
      }
      case 'elite-leaderboard': {
        if (!isElite) {
          return (
            <>
              <p className="text-sm text-slate-500 leading-relaxed flex-1">A separate Elite ranking with a Hall of Fame — active Elite members only.</p>
              <button onClick={() => navigate('/subscribe')} className="pf-btn pf-btn-primary w-full">Subscribe to unlock</button>
            </>
          );
        }
        const top = (eliteBoard?.users || []).slice(0, 5);
        const champions = eliteBoard?.hallOfFame?.champions || [];
        const veterans = eliteBoard?.hallOfFame?.veterans || [];
        return (
          <>
            {!eliteBoardLoaded ? (
              <p className="text-sm text-slate-500 flex-1">Loading the Elite board…</p>
            ) : top.length === 0 ? (
              <p className="text-sm text-slate-500 flex-1">No Elite members on the board yet — be the first.</p>
            ) : (
              <div className="space-y-1.5 flex-1">
                {top.map((u) => (
                  <div key={u.id} className="flex items-center justify-between gap-2 p-2 rounded-xl bg-[#eff6ff]">
                    <span className="text-sm font-bold text-slate-700 min-w-0 truncate">#{u.rank} {u.name || u.username || 'Member'}</span>
                    <span className="text-xs font-black text-blue-700 shrink-0">{(u.points || 0).toLocaleString()} pts</span>
                  </div>
                ))}
                {champions.length > 0 && (
                  <p className="text-xs text-slate-500 pt-1">🏆 Hall of Fame: {champions.map((c) => c.name || c.username).join(', ')}{veterans.length > 0 ? ` · 🎖️ ${veterans.length} anniversary veteran${veterans.length === 1 ? '' : 's'}` : ''}</p>
                )}
              </div>
            )}
            <button onClick={() => navigate('/ranks?section=elite')} className="pf-btn pf-btn-primary w-full">View full Elite board</button>
          </>
        );
      }
      case 'early-access': {
        if (!isElite) {
          return (
            <>
              <p className="text-sm text-slate-500 leading-relaxed flex-1">Try new features and games before everyone else — Elite members get them first.</p>
              <button onClick={() => navigate('/subscribe')} className="pf-btn pf-btn-primary w-full">Subscribe to unlock</button>
            </>
          );
        }
        return (
          <>
            <p className="text-sm text-slate-600 leading-relaxed flex-1">
              {loungeFlag === null
                ? '🚀 Checking which early-access features are open for you…'
                : loungeFlag
                  ? <>🚀 <span className="font-black text-amber-700">Early access is live for you:</span> the Elite Lounge is open to Elite members before everyone else. New features appear here first.</>
                  : '🚀 No early-access feature is open right now — the next one appears here first for Elite members.'}
            </p>
            <button disabled={!loungeFlag} onClick={handleEnterLounge} className="pf-btn pf-btn-primary w-full disabled:opacity-50">
              {loungeFlag ? 'Enter Elite Lounge' : 'No early access open'}
            </button>
          </>
        );
      }
      case 'priority-mod': {
        if (!isElite) {
          return (
            <>
              <p className="text-sm text-slate-500 leading-relaxed flex-1">Reports and appeals from Elite members are reviewed first by moderators.</p>
              <button onClick={() => navigate('/subscribe')} className="pf-btn pf-btn-primary w-full">Subscribe to unlock</button>
            </>
          );
        }
        return (
          <>
            <p className="text-sm text-slate-600 leading-relaxed flex-1">🛡️ <span className="font-black text-amber-700">Your reports and appeals are 👑 Elite priority.</span> The server flags them priority and sorts them first in the moderation queue — moderators see them before every other item. The flag is set by the server from your Elite status; it cannot be set — or faked — in a report.</p>
            <p className="text-xs text-slate-500">File a report from any shout, post or profile — your Elite priority travels with it.</p>
          </>
        );
      }
      default:
        return null;
    }
  };

  // ── Per-tool live state (existing 11) ────────────────────────────────────
  const renderExistingBody = (tool: ToolDef) => {
    const socialBody = renderSocialBody(tool);
    if (socialBody !== null) return socialBody;
    switch (tool.id) {
      case 'radar':
        if (isElite && !hasReveal) {
          return (
            <>
              <p className="text-sm text-slate-500 leading-relaxed flex-1">Subscribe to a Golden Single Pack (Plusses) or the Combo Pack (RP) to see the exact next Golden drop.</p>
              <button onClick={() => navigate('/shop')} className="pf-btn pf-btn-primary w-full">Subscribe Reveal Pack</button>
            </>
          );
        }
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
        if (isElite && !hasReveal) {
          return (
            <>
              <p className="text-sm text-slate-500 leading-relaxed flex-1">A live countdown to the next drop, with a Golden Single or Combo Reveal Pack.</p>
              <button onClick={() => navigate('/shop')} className="pf-btn pf-btn-primary w-full">Subscribe Reveal Pack</button>
            </>
          );
        }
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
              {isElite ? (
                <>⚡ <span className="font-black text-amber-700">LIVE — double AP for you:</span> +{AP_GOLDEN_ELITE} AP per Golden grab and +{AP_SILVER_COLOR_ELITE} AP per Silver / Color grab. The server awards it on every claim.</>
              ) : (
                <>Free members earn +{AP_GOLDEN} AP per Golden grab and +{AP_SILVER_COLOR} AP per Silver / Color grab. <span className="font-black text-amber-700">Elite members earn double: +{AP_GOLDEN_ELITE} / +{AP_SILVER_COLOR_ELITE} AP.</span></>
              )}
            </p>
            <button onClick={() => navigate('/coin-game')} className="pf-btn pf-btn-primary w-full">Open coin games</button>
          </>
        );
      case 'extra-grabs':
        return (
          <>
            <p className="text-sm text-slate-600 leading-relaxed flex-1">
              {isElite ? (
                <>🪙 <span className="font-black text-amber-700">LIVE — you grab {DAILY_GRAB_LIMIT_ELITE} coins a day.</span> The server enforces your 7/day limit on every claim; the coin pages show 7 pips for you.</>
              ) : (
                <>You grab {DAILY_GRAB_LIMIT_FREE} coins a day. <span className="font-black text-amber-700">Elite members grab {DAILY_GRAB_LIMIT_ELITE} a day</span> — the server enforces it on every claim.</>
              )}
            </p>
            <button onClick={() => navigate(isElite ? '/coin-game' : '/subscribe')} className="pf-btn pf-btn-primary w-full">{isElite ? 'Open coin games' : 'Subscribe to unlock'}</button>
          </>
        );
      case 'double-bonus':
        return (
          <>
            <p className="text-sm text-slate-600 leading-relaxed flex-1">
              {isElite ? (
                <>🎡 <span className="font-black text-amber-700">LIVE — your spins pay double:</span> +20 silver, +100 points, +10 golden or a 1000-point jackpot (the cosmetic frame stays one frame). The server doubles the prize on every spin.</>
              ) : (
                <>Spins pay +10 silver, +50 points, +5 golden or a 500-point jackpot. <span className="font-black text-amber-700">Elite members get double numeric prizes (×2) on every spin.</span></>
              )}
            </p>
            <button onClick={() => navigate(isElite ? '/spin' : '/subscribe')} className="pf-btn pf-btn-primary w-full">{isElite ? 'Spin the wheel' : 'Subscribe to unlock'}</button>
          </>
        );
      case 'shop-discount':
        return (
          <>
            <p className="text-sm text-slate-600 leading-relaxed flex-1">
              {isElite ? (
                <>🛍️ <span className="font-black text-amber-700">LIVE — 10% off everything in the Shop for you.</span> The server charges 90% of the list price on every purchase (rounded to the nearest whole unit); the Shop already shows your discounted prices.</>
              ) : (
                <>Elite members save 10% on everything in the Shop — the server charges 90% of the list price on every purchase.</>
              )}
            </p>
            <button onClick={() => navigate(isElite ? '/shop' : '/subscribe')} className="pf-btn pf-btn-primary w-full">{isElite ? 'Open the Shop' : 'Subscribe to unlock'}</button>
          </>
        );
      case 'frame-shop': {
        const eliteFrameItems = eliteFrames;
        return (
          <>
            {eliteFrameItems.length > 0 ? (
              <div className="space-y-1.5 flex-1">
                {eliteFrameItems.map((f) => (
                  <div key={f.id} className="flex items-center justify-between gap-2 p-2 rounded-xl bg-[#eff6ff]">
                    <span className="text-sm font-bold text-slate-700 min-w-0 truncate">{f.name}</span>
                    <span className="text-xs font-black text-blue-700 shrink-0">
                      {ownedCosmetics.includes(f.id) ? '✓ Owned' : `${f.cost} RP${isElite && typeof f.discountedCost === 'number' && f.discountedCost < f.cost ? ` → ${f.discountedCost} RP` : ''}`}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-sm text-slate-500 leading-relaxed flex-1">The Elite frame shop is loading…</p>
            )}
            <p className="text-xs text-slate-500">
              {isElite ? 'Elite-only frames, bought with RP in the Shop (your 10% Elite discount applies). Equip them from the Premium Avatar Frame card or the Shop.' : 'Three Elite-only frames — Crown (400 RP), Phoenix (600 RP), Diamond (1000 RP) — for active Elite members.'}
            </p>
            <button onClick={() => navigate(isElite ? '/shop' : '/subscribe')} className="pf-btn pf-btn-primary w-full">{isElite ? 'Open the frame shop' : 'Subscribe to unlock'}</button>
          </>
        );
      }
      case 'monthly-gift':
        if (!isElite) {
          return (
            <>
              <p className="text-sm text-slate-500 leading-relaxed flex-1">Elite members claim a free gift every month: +5 Golden Coins and +50 RP, once per calendar month.</p>
              <button onClick={() => navigate('/subscribe')} className="pf-btn pf-btn-primary w-full">Subscribe to unlock</button>
            </>
          );
        }
        if (monthlyGift?.claimed) {
          return (
            <>
              <p className="text-sm text-slate-600 leading-relaxed flex-1">🎁 <span className="font-black text-emerald-700">Claimed for {monthlyGift.month}.</span> Your next monthly gift (+5 Golden Coins, +50 RP) is available next month.</p>
              <button disabled className="pf-btn w-full bg-emerald-100 border border-emerald-300 text-emerald-800 cursor-not-allowed">Claimed this month ✓</button>
            </>
          );
        }
        return (
          <>
            <p className="text-sm text-slate-600 leading-relaxed flex-1">🎁 <span className="font-black text-amber-700">Your gift for {monthlyGift?.month || 'this month'} is ready:</span> +5 Golden Coins and +50 RP, once per month. The server grants it atomically — it can never be claimed twice.</p>
            <button disabled={claimingGift} onClick={handleClaimMonthlyGift} className="pf-btn pf-btn-primary w-full disabled:opacity-50">
              {claimingGift ? 'Claiming…' : 'Claim my monthly gift'}
            </button>
          </>
        );
      case 'anniversary': {
        if (!isElite) {
          return (
            <>
              <p className="text-sm text-slate-500 leading-relaxed flex-1">One year of continuous Elite earns a special badge and a gift: +10 Golden Coins, +100 RP and the Elite Anniversary badge.</p>
              <button onClick={() => navigate('/subscribe')} className="pf-btn pf-btn-primary w-full">Subscribe to unlock</button>
            </>
          );
        }
        if (anniversary?.claimed) {
          return (
            <>
              <p className="text-sm text-slate-600 leading-relaxed flex-1">🎂 <span className="font-black text-emerald-700">Anniversary reward claimed.</span> Your Elite Anniversary badge is on your profile, with +10 Golden Coins and +100 RP already granted.</p>
              <button onClick={() => navigate('/profile')} className="pf-btn pf-btn-primary w-full">View my profile</button>
            </>
          );
        }
        if (anniversary?.eligible) {
          return (
            <>
              <p className="text-sm text-slate-600 leading-relaxed flex-1">🎂 <span className="font-black text-amber-700">Your 1-year Elite anniversary is here!</span> Claim +10 Golden Coins, +100 RP and the Elite Anniversary badge.</p>
              <button disabled={claimingAnniversary} onClick={handleClaimAnniversary} className="pf-btn pf-btn-primary w-full disabled:opacity-50">
                {claimingAnniversary ? 'Claiming…' : 'Claim my anniversary reward'}
              </button>
            </>
          );
        }
        const nextDate = anniversary?.anniversaryAt ? formatDate(anniversary.anniversaryAt) : null;
        return (
          <>
            <p className="text-sm text-slate-600 leading-relaxed flex-1">
              {nextDate ? <>🎂 Your Elite anniversary arrives on <span className="font-black text-slate-800">{nextDate}</span> — one year of continuous Elite earns +10 Golden Coins, +100 RP and the Elite Anniversary badge.</> : '🎂 Your Elite anniversary is counted from your first Elite upgrade — one year of continuous Elite earns +10 Golden Coins, +100 RP and the Elite Anniversary badge.'}
            </p>
            <button onClick={() => navigate('/profile')} className="pf-btn pf-btn-primary w-full">View my profile</button>
          </>
        );
      }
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
            {ownedFrames.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {ownedFrames.map((f) => (
                  <button
                    key={f.id}
                    disabled={savingFrame || equippedFrame === f.id}
                    onClick={() => handleFrameEquip(f.id)}
                    className={`px-3 py-2 rounded-xl text-xs font-black border min-h-[36px] disabled:opacity-50 ${equippedFrame === f.id ? 'bg-amber-100 border-amber-300 text-amber-800' : 'bg-white border-[#cfe0f5] text-[#1e3a8a] hover:bg-blue-50'}`}
                  >
                    {equippedFrame === f.id ? `✓ ${f.name}` : f.name}
                  </button>
                ))}
              </div>
            ) : (
              <p className="text-xs text-slate-500">You do not own a frame yet — buy one in the Shop or the RP Cosmetics page, then equip it here.</p>
            )}
            <button onClick={() => navigate('/rp/cosmetics')} className="pf-btn pf-btn-primary w-full">Choose a frame</button>
          </>
        );
      case 'status':
        if (!isElite) {
          return (
            <>
              <p className="text-sm text-slate-500 leading-relaxed flex-1">
                {customStatus ? `Your status: “${customStatus}”` : 'Elite members edit their status right here.'}
                {' '}You can also set a status in Settings today.
              </p>
              <button onClick={() => navigate('/subscribe')} className="pf-btn pf-btn-primary w-full">Subscribe to unlock</button>
            </>
          );
        }
        return (
          <>
            <input
              type="text"
              value={statusDraft}
              maxLength={CUSTOM_STATUS_MAX}
              onChange={(e) => setStatusDraft(e.target.value)}
              placeholder="Your custom status…"
              aria-label="Custom status"
              className="w-full bg-white border border-[#cfe0f5] rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:border-blue-500"
            />
            <p className="text-xs text-slate-500 flex-1">Plain text, up to {CUSTOM_STATUS_MAX} characters, no HTML. Saved on the server and shown on your profile.</p>
            <button disabled={savingStatus || statusDraft.trim() === customStatus} onClick={handleSaveStatus} className="pf-btn pf-btn-primary w-full disabled:opacity-50">
              {savingStatus ? 'Saving…' : 'Save status'}
            </button>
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
                { key: 'ghostMode', label: '👻 Ghost Mode', desc: 'Hide which page you are visiting — online/offline/idle still shows', value: ghostMode },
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
      case 'nickname-color': {
        const options = [{ id: 'default', name: 'Default', cost: 0, costCurrency: 'points' as const }, ...nameColors];
        return (
          <>
            <div className="flex items-center gap-2 flex-1 min-w-0">
              <span className="text-sm text-slate-600">Preview:</span>
              <EliteName user={me} name={me?.name || me?.username || 'You'} showBadge={isElite} className="text-base font-black truncate" />
            </div>
            <div className="flex flex-wrap gap-2">
              {options.map((opt) => {
                const isCurrent = (opt.id === 'default' ? '' : opt.id) === (nicknameColorId || '');
                const owns = opt.id === 'default' || ownedCosmetics.includes(opt.id);
                const canEquip = owns || isElite;
                return (
                  <button
                    key={opt.id}
                    disabled={savingColor || isCurrent || !canEquip}
                    onClick={() => handleNameColor(opt.id)}
                    title={canEquip ? `Equip ${opt.name}` : `Buy ${opt.name} in the Shop (${opt.cost} ${opt.costCurrency === 'points' ? 'points' : 'RP'})`}
                    className={`px-3 py-2 rounded-xl text-xs font-black border min-h-[36px] disabled:opacity-50 ${isCurrent ? 'bg-amber-100 border-amber-300 text-amber-800' : 'bg-white border-[#cfe0f5] text-[#1e3a8a] hover:bg-blue-50'}`}
                  >
                    {isCurrent ? `✓ ${opt.name}` : canEquip ? opt.name : `${opt.name} · 🔒 ${opt.cost} ${opt.costCurrency === 'points' ? 'pts' : 'RP'}`}
                  </button>
                );
              })}
            </div>
            <p className="text-xs text-slate-500">
              {isElite
                ? 'Elite members equip any name colour free — everyone else equips colours they own from the Shop.'
                : 'Equip a colour you own, or subscribe to Elite to use any name colour free.'}
            </p>
            <button onClick={() => navigate('/shop')} className="pf-btn pf-btn-primary w-full">Browse name colours</button>
          </>
        );
      }
      case 'profile-theme':
        if (!isElite) {
          return (
            <>
              <p className="text-sm text-slate-500 leading-relaxed flex-1">Exclusive Elite profile colours — your profile header and accents in Ocean, Midnight, Sunset or Royal.</p>
              <button onClick={() => navigate('/subscribe')} className="pf-btn pf-btn-primary w-full">Subscribe to unlock</button>
            </>
          );
        }
        return (
          <>
            <div className="flex flex-wrap gap-2 flex-1">
              {PROFILE_THEME_IDS.map((tid) => {
                const t = PROFILE_THEMES[tid];
                const isCurrent = profileTheme === tid;
                return (
                  <button
                    key={tid}
                    disabled={savingTheme || isCurrent}
                    onClick={() => handleTheme(tid)}
                    title={`${t.label} — ${t.desc}`}
                    className={`flex-1 min-w-[84px] rounded-xl border-2 overflow-hidden disabled:opacity-60 ${isCurrent ? 'border-amber-400 ring-2 ring-amber-200' : 'border-[#cfe0f5] hover:border-blue-300'}`}
                  >
                    <span className="block h-8" style={{ background: t.gradient }} />
                    <span className="block px-2 py-1.5 text-xs font-black text-slate-700">{isCurrent ? `✓ ${t.label}` : t.label}</span>
                  </button>
                );
              })}
            </div>
            <p className="text-xs text-slate-500">Saved on the server — your profile renders this theme while your Elite is active.</p>
            <button onClick={() => navigate('/profile')} className="pf-btn pf-btn-primary w-full">View my profile</button>
          </>
        );
      case 'animated-nickname':
        if (!isElite) {
          return (
            <>
              <p className="text-sm text-slate-500 leading-relaxed flex-1">Elite names glow in the leaderboard, the members list, shouts, comments and reactions.</p>
              <button onClick={() => navigate('/subscribe')} className="pf-btn pf-btn-primary w-full">Subscribe to unlock</button>
            </>
          );
        }
        return (
          <>
            <div className="flex items-center gap-2 flex-1 min-w-0 bg-[#eff6ff] rounded-xl px-3 py-2.5">
              <span className="text-sm text-slate-500 shrink-0">Live preview:</span>
              <EliteName user={me} name={me?.name || me?.username || 'You'} showBadge className="text-base font-black truncate" />
            </div>
            <p className="text-xs text-slate-500">Your name glows everywhere it appears — leaderboard, members, shouts, comments and reactions. The glow pauses if you prefer reduced motion.</p>
            <button onClick={() => navigate('/ranks')} className="pf-btn pf-btn-primary w-full">See it on the leaderboard</button>
          </>
        );
      case 'animated-cover':
        if (!isElite) {
          return (
            <>
              <p className="text-sm text-slate-500 leading-relaxed flex-1">Set a short video as your profile cover — mp4 or webm, up to 5 MB. Elite only.</p>
              <button onClick={() => navigate('/subscribe')} className="pf-btn pf-btn-primary w-full">Subscribe to unlock</button>
            </>
          );
        }
        return (
          <>
            <input
              type="file"
              accept="video/mp4,video/webm"
              ref={coverVideoInputRef}
              onChange={(e) => handleCoverVideoChange(e.target.files?.[0])}
              hidden
            />
            <p className="text-sm text-slate-600 leading-relaxed flex-1">
              {hasVideoCover ? '🎬 Your animated video cover is live on your profile.' : 'No animated cover yet — your static cover / slideshow shows instead.'}
            </p>
            <div className="flex gap-2">
              <button disabled={coverVideoUploading} onClick={() => coverVideoInputRef.current?.click()} className="pf-btn pf-btn-primary flex-1 disabled:opacity-50">
                {coverVideoUploading ? 'Uploading…' : hasVideoCover ? 'Change video cover' : 'Upload video cover'}
              </button>
              {hasVideoCover && (
                <button disabled={coverVideoUploading} onClick={handleRemoveAnimatedCover} className="pf-btn pf-btn-ghost flex-1 disabled:opacity-50">Remove</button>
              )}
            </div>
            <p className="text-xs text-slate-500">mp4 or webm, max 5 MB, uploaded through the same checked pipeline as photos.</p>
          </>
        );
      case 'badge-everywhere':
        if (!isElite) {
          return (
            <>
              <p className="text-sm text-slate-500 leading-relaxed flex-1">Your crown badge shows next to your name on shouts, comments and reactions — not just your profile.</p>
              <button onClick={() => navigate('/subscribe')} className="pf-btn pf-btn-primary w-full">Subscribe to unlock</button>
            </>
          );
        }
        return (
          <>
            <div className="flex items-center gap-2 flex-1 min-w-0 bg-[#eff6ff] rounded-xl px-3 py-2.5">
              <span className="text-sm text-slate-500 shrink-0">How you appear:</span>
              <EliteName user={me} name={me?.name || me?.username || 'You'} showBadge className="text-base font-black truncate" />
            </div>
            <p className="text-xs text-slate-500">The crown is live on your shouts, your replies and the who-reacted list — it only ever shows while your Elite is active.</p>
            <button onClick={() => navigate('/shouts')} className="pf-btn pf-btn-primary w-full">See my shouts</button>
          </>
        );
      case 'visitor-insights':
        if (!isElite || visitorsLocked) {
          return (
            <>
              <p className="text-sm text-slate-500 leading-relaxed flex-1">See who visited your profile. Ghost-mode visits are never recorded, and visitors are only ever shown to you.</p>
              <button onClick={() => navigate('/subscribe')} className="pf-btn pf-btn-primary w-full">Subscribe to unlock</button>
            </>
          );
        }
        return (
          <>
            {visitorsLoading ? (
              <p className="text-sm text-slate-500 flex-1">Loading recent visitors…</p>
            ) : visitors.length === 0 ? (
              <p className="text-sm text-slate-500 flex-1">No one has visited your profile yet.</p>
            ) : (
              <div className="space-y-2 flex-1 max-h-48 overflow-y-auto pr-1">
                {visitors.slice(0, 8).map((v) => (
                  <div key={`${v.userId}-${v.visitedAt}`} className="flex items-center gap-2.5 p-2 rounded-xl bg-[#eff6ff]">
                    <Avatar src={v.avatar} name={v.username} className="w-8 h-8 rounded-lg object-cover border border-blue-100 shrink-0" />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-bold text-slate-700 truncate">{v.username}</p>
                      <p className="text-xs text-slate-500">{v.visitedAt ? new Date(v.visitedAt).toLocaleString() : ''}</p>
                    </div>
                  </div>
                ))}
              </div>
            )}
            <p className="text-xs text-slate-500">Only you can see this list. Ghost-mode visits are never recorded.</p>
            <button onClick={() => navigate('/profile')} className="pf-btn pf-btn-primary w-full">View full list on my profile</button>
          </>
        );
      case 'bigger-inbox':
        if (!isElite) {
          return (
            <>
              <p className="text-sm text-slate-500 leading-relaxed flex-1">Your inbox lists your latest 50 conversations and you can upload 20 files a day. Elite raises both: 200 conversations and 50 uploads a day.</p>
              <button onClick={() => navigate('/subscribe')} className="pf-btn pf-btn-primary w-full">Subscribe to unlock</button>
            </>
          );
        }
        return (
          <>
            <p className="text-sm text-slate-600 leading-relaxed flex-1">
              <span className="font-black text-amber-700">👑 LIVE for you:</span> your inbox lists your latest <b>200 conversations</b> (standard 50) and you can upload <b>50 files a day</b> (standard 20). The server checks your Elite status on every request.
            </p>
            <button onClick={() => navigate('/inbox')} className="pf-btn pf-btn-primary w-full">Open Inbox</button>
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
            <p className="text-sm sm:text-base text-blue-100 mt-2 max-w-2xl">Every Elite tool on one page — 30 live tools plus the 1 new tool still coming next.</p>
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
                <span className="text-xs font-bold px-3 py-1.5 rounded-full bg-white/10 border border-white/30">{me?.name || me?.username || 'You'} · User {formatSerialUserId(me.userId)}</span>
              )}
            </div>
            {profileError && (
              <p className="text-xs font-bold text-amber-200 mt-3">Could not refresh your Elite status — showing your last saved data.</p>
            )}
          </div>
        </div>

        {/* Stats strip — real numbers only: the grab limit is the viewer's own (5/day free, 7/day Elite) */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {[
            { value: String(ALL_TOOLS.length), label: 'Total tools' },
            { value: String(EXISTING_TOOLS.length), label: 'Live now' },
            { value: String(NEW_TOOLS.length), label: 'Coming soon' },
            { value: `${dailyGrabLimit}/day`, label: 'Coin grabs today' },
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
            {hasReveal ? (
              <p className="text-sm font-bold text-amber-200 mt-1">{gameState === null ? 'Radar unavailable right now.' : gameState.active ? 'A Golden Coin is LIVE right now — go grab it!' : nextDropLabel}</p>
            ) : (
              <p className="text-sm font-bold text-amber-200 mt-1">{isElite ? 'Subscribe to a Golden Single Pack (Plusses) or the Combo Pack (RP) to see the exact next Golden drop.' : 'Elite members with a Reveal Pack see the exact next drop before it happens.'}</p>
            )}
          </div>
          {hasReveal ? (
            <div className="text-center">
              <p className="text-2xl sm:text-3xl font-black text-white tabular-nums tracking-wider">{gameState?.active ? 'LIVE NOW' : countdownText}</p>
              <p className="text-[11px] font-black tracking-widest text-amber-300">NEXT DROP COUNTDOWN</p>
            </div>
          ) : (
            <button onClick={() => navigate(isElite ? '/shop' : '/subscribe')} className="font-black text-sm px-5 py-3 rounded-xl bg-amber-400 text-amber-900 hover:bg-amber-300 shrink-0">{isElite ? 'Subscribe Reveal Pack' : 'Subscribe to unlock'}</button>
          )}
        </div>

        {/* Templates — the full shop moved to its own page (/templates,
            2026-12-10). Same Elite-only catalog: sidebar, mobile nav,
            home and profile card, bought with RP or GC for 30 days. */}
        <div className="bg-white border border-[#cfe0f5] rounded-2xl shadow-sm overflow-hidden">
          <div className="p-4 sm:p-5 flex flex-wrap items-center gap-4">
            <div className="w-[52px] h-[52px] rounded-2xl shrink-0 grid place-items-center text-2xl bg-blue-50">🎨</div>
            <div className="flex-1 min-w-[200px]">
              <h2 className="font-black text-[#1e3a8a] text-lg">Templates</h2>
              <p className="text-sm text-slate-500 leading-relaxed">Redesign your sidebar, mobile nav and home. Elite-only — buy a category with RP or GC and switch freely for 30 days.</p>
            </div>
            <button onClick={() => navigate('/templates')} className="font-black text-sm px-5 py-3 rounded-xl bg-[#2563eb] text-white hover:bg-[#1d4ed8] shrink-0 min-h-[48px]">Open Templates →</button>
          </div>
        </div>

        {/* Search + category filter (from the preview) */}
        <div>
          <h2 className="text-xl sm:text-2xl font-black text-[#1e3a8a]">All Elite Tools <span className="text-slate-500 text-base font-bold">({filteredTools.length} showing)</span></h2>
          <p className="text-sm text-slate-500 mt-1">Search or filter by category. Every tool listed here is live on the server.</p>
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

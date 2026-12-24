import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { triggerToast } from '../components/NotificationToast';
import { API_BASE, getAuthHeaders, mongoService } from '../services/mongoService';
import { shopApi, sfErr, ShopItem, sessionUser } from '../services/siteFeatures';
import { isPremiumActive } from '../services/membership';
import { formatAp } from '../utils/formatNumber';

// Profile Shop — server-backed cosmetics catalog (GET /shop/catalog).
// Buy deducts server-side (atomic, 409 when insufficient/already owned);
// Activate applies the cosmetic (frame / badge color / name color /
// theme / shout style). Nothing is granted or computed client-side.
// The old page sold a hardcoded local list and deducted points with a
// client PATCH (silently dropped by the server allow-list) — replaced.
const KIND_META: Record<string, { label: string; icon: string }> = {
  frame: { label: 'Avatar Frames', icon: '🖼️' },
  badgeColor: { label: 'Badge Colors', icon: '🎖️' },
  nameColor: { label: 'Name Colors', icon: '🎨' },
  theme: { label: 'Profile Themes', icon: '🌈' },
  shoutStyle: { label: 'Shout Styles', icon: '💬' },
};

// Coin & Ball Reveal (2026-12-24): Elite-only next-drop countdowns.
// Combo Pack (all 3 games) in RP: 3d = 5, 5d = 7, 7d = 10.
// Single Pack (one game) in Plusses: 3d = 30, 5d = 45, 7d = 60.
// Mirrors server REVEAL_PLANS / SINGLE_REVEAL_PLANS; Gold Tick
// holders pay 50% off (ceil), computed server-side.
type RevealPlan = {
  id: string; pack: 'combo' | 'golden' | 'silver' | 'color';
  cost: number; days: number; label: string; badge: string;
  currency: 'reputation_points' | 'plusses'; currencyLabel: 'RP' | 'Plusses';
  covers: string;
};
const COMBO_PLANS: RevealPlan[] = [
  { id: 'combo-3', pack: 'combo', cost: 5, days: 3, label: 'Combo Pack 3 Days', badge: 'Budget', currency: 'reputation_points', currencyLabel: 'RP', covers: 'Golden + Silver + Color' },
  { id: 'combo-5', pack: 'combo', cost: 7, days: 5, label: 'Combo Pack 5 Days', badge: 'Popular', currency: 'reputation_points', currencyLabel: 'RP', covers: 'Golden + Silver + Color' },
  { id: 'combo-7', pack: 'combo', cost: 10, days: 7, label: 'Combo Pack 7 Days', badge: 'Best Value', currency: 'reputation_points', currencyLabel: 'RP', covers: 'Golden + Silver + Color' },
];
const SINGLE_GAMES = [
  { pack: 'golden' as const, gameId: 'golden_coin', icon: '🪙', label: 'Golden Coin', field: 'goldenRevealUntil' },
  { pack: 'silver' as const, gameId: 'silver_coin', icon: '🥈', label: 'Silver Coin', field: 'silverRevealUntil' },
  { pack: 'color' as const, gameId: 'color_ball', icon: '🎨', label: 'Color Ball', field: 'colorRevealUntil' },
];
const SINGLE_PLANS: RevealPlan[] = SINGLE_GAMES.flatMap((g) =>
  [{ days: 3, cost: 30 }, { days: 5, cost: 45 }, { days: 7, cost: 60 }].map((d) => ({
    id: `${g.pack}-${d.days}`, pack: g.pack, cost: d.cost, days: d.days,
    label: `${g.label} ${d.days} Days`, badge: 'Single',
    currency: 'plusses' as const, currencyLabel: 'Plusses' as const,
    covers: `${g.icon} ${g.label} only`,
  })),
);
const revealUntilOf = (u: any, field?: string) =>
  field
    ? Math.max(Number(u?.ballRevealUntil) || 0, Number(u?.[field]) || 0)
    : Math.max(Number(u?.ballRevealUntil) || 0, ...SINGLE_GAMES.map((g) => Number(u?.[g.field]) || 0));
const hasGoldTickOf = (u: any) => u?.verifiedBought?.type === 'gold' && Number(u?.verifiedBought?.expiresAt) > Date.now();
const planPriceOf = (cost: number, u: any) => (hasGoldTickOf(u) ? Math.max(1, Math.ceil(cost / 2)) : cost);

const Shop: React.FC = () => {
  const navigate = useNavigate();
  const [activeUser, setActiveUser] = useState<any>(null);
  const [catalog, setCatalog] = useState<ShopItem[]>([]);
  const [owned, setOwned] = useState<string[]>([]);
  const [activeCosmetics, setActiveCosmetics] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [category, setCategory] = useState('all');
  const [search, setSearch] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [isSubscribing, setIsSubscribing] = useState<string | null>(null);
  const [plusses, setPlusses] = useState(0);
  const [now, setNow] = useState(Date.now());

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const [cat, mine] = await Promise.all([shopApi.catalog(), shopApi.mine()]);
      setCatalog(Array.isArray(cat) ? cat : []);
      setOwned(Array.isArray((mine as any)?.cosmetics) ? (mine as any).cosmetics : (Array.isArray((mine as any)?.owned) ? (mine as any).owned : []));
      setActiveCosmetics((mine as any)?.activeCosmetics || {});
    } catch (e: any) {
      setError(sfErr(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const saved = localStorage.getItem('user_session');
    let uid: string | null = null;
    if (saved) {
      try {
        const u = JSON.parse(saved);
        setActiveUser(u);
        setPlusses(u.plusses || 0);
        uid = u.id || null;
      } catch { /* corrupt session — server record below still loads */ }
    }
    load();
    const t = setInterval(() => setNow(Date.now()), 1000);
    // WALLET AUDIT E17 (2026-12-10): header balances used to come
    // only from the login-frozen user_session, so points/RP earned
    // elsewhere showed stale here. Mirror the Wallet page's FIX-06
    // pattern — subscribe to the live server record on mount.
    let unsub: (() => void) | undefined;
    if (uid) {
      unsub = mongoService.listenUser(uid, (u) => {
        if (!u) return;
        setActiveUser(u);
        setPlusses(u.plusses || 0);
      });
    }
    return () => { clearInterval(t); unsub?.(); };
  }, []);

  // WALLET AUDIT E17: refresh balances from the live server record
  // after a purchase, not from the frozen login session.
  const refreshSession = async () => {
    const saved = localStorage.getItem('user_session');
    let uid: string | null = null;
    if (saved) {
      try { uid = JSON.parse(saved)?.id || null; } catch { /* ignore */ }
    }
    if (!uid) return;
    try {
      const u = await mongoService.getUser(uid);
      if (u) {
        setActiveUser(u);
        setPlusses(u.plusses || 0);
      }
    } catch { /* keep the last known balances on failure */ }
  };

  const handleSubscribe = async (plan: RevealPlan) => {
    if (!activeUser?.id) {
      triggerToast({ id: 'sub-no-auth-' + Date.now(), senderId: 'system', senderName: 'System', senderAvatar: '', type: 'SYSTEM', message: 'Please log in to subscribe.', timestamp: Date.now(), isRead: false } as any);
      return;
    }
    setIsSubscribing(plan.id);
    try {
      const res = await fetch(`${API_BASE}/users/${activeUser.id}/subscribe-reveal`, {
        method: 'POST',
        headers: { ...getAuthHeaders(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ pack: plan.pack, days: plan.days }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to subscribe');

      const session = JSON.parse(localStorage.getItem('user_session') || '{}');
      session.reputation_points = data.newRp;
      session.plusses = data.newPlusses;
      session.ballRevealUntil = data.ballRevealUntil;
      session.goldenRevealUntil = data.goldenRevealUntil;
      session.silverRevealUntil = data.silverRevealUntil;
      session.colorRevealUntil = data.colorRevealUntil;
      localStorage.setItem('user_session', JSON.stringify(session));
      window.dispatchEvent(new Event('storage'));
      refreshSession();

      triggerToast({ id: 'sub-success-' + Date.now(), senderId: 'shop', senderName: 'Gift Shop', senderAvatar: 'https://i.pravatar.cc/100?img=12', type: 'REWARD', message: data.message, timestamp: Date.now(), isRead: false } as any);
    } catch (err: any) {
      triggerToast({ id: 'sub-fail-' + Date.now(), senderId: 'system', senderName: 'Shop Manager', senderAvatar: '', type: 'SYSTEM', message: err.message || 'Subscription failed.', timestamp: Date.now(), isRead: false } as any);
    } finally { setIsSubscribing(null); }
  };

  const handleBuy = async (item: ShopItem, payWith?: 'ap') => {
    setBusyId(item.id);
    try {
      const res: any = await shopApi.buy(item.id, payWith);
      setOwned(prev => [...prev, item.id]);
      // Server returns the new balance — sync the session from it.
      if (res && typeof res === 'object') {
        const s = JSON.parse(localStorage.getItem('user_session') || '{}');
        if (typeof res.points === 'number') s.points = res.points;
        if (typeof res.reputation_points === 'number') s.reputation_points = res.reputation_points;
        if (typeof res.goldenCoins === 'number') s.goldenCoins = res.goldenCoins;
        if (typeof res.ap === 'number') s.ap = res.ap;
        if (typeof res.balance_ap === 'number') s.balance_ap = res.balance_ap;
        localStorage.setItem('user_session', JSON.stringify(s));
        setActiveUser(s);
        window.dispatchEvent(new Event('storage'));
      }
      const paidLabel = res?.payWith === 'ap' ? 'AP' : item.costCurrency === 'reputation_points' ? 'RP' : 'pts';
      const discountNote = res?.discountApplied ? (res?.goldDiscountApplied ? ' (Gold Tick 50% off)' : ' (Elite 10% off)') : '';
      const paidNote = typeof res?.paid === 'number'
        ? ` Paid ${res.paid} ${paidLabel}${discountNote}.${typeof res?.balance === 'number' ? ` Balance: ${paidLabel === 'AP' ? formatAp(res.balance) : res.balance} ${paidLabel}.` : ''}`
        : '';
      triggerToast({ id: 'shop-success-' + Date.now(), senderId: 'shop', senderName: 'Profile Shop', senderAvatar: '', type: 'REWARD', message: `Purchased ${item.name}!${paidNote}`, timestamp: Date.now(), isRead: false } as any);
    } catch (e: any) {
      triggerToast({ id: 'shop-fail-' + Date.now(), senderId: 'system', senderName: 'Shop Manager', senderAvatar: '', type: 'SYSTEM', message: sfErr(e), timestamp: Date.now(), isRead: false } as any);
    } finally { setBusyId(null); }
  };

  const handleActivate = async (item: ShopItem) => {
    setBusyId(item.id);
    try {
      await shopApi.activate(item.id);
      setActiveCosmetics(prev => ({ ...prev, [item.kind]: item.id }));
      const s = JSON.parse(localStorage.getItem('user_session') || '{}');
      s.activeCosmetics = { ...(s.activeCosmetics || {}), [item.kind]: item.id };
      localStorage.setItem('user_session', JSON.stringify(s));
      setActiveUser(s);
      window.dispatchEvent(new Event('storage'));
      triggerToast({ id: 'shop-act-' + Date.now(), senderId: 'shop', senderName: 'Profile Shop', senderAvatar: '', type: 'SYSTEM', message: `${item.name} activated!`, timestamp: Date.now(), isRead: false } as any);
    } catch (e: any) {
      triggerToast({ id: 'shop-act-fail-' + Date.now(), senderId: 'system', senderName: 'Shop Manager', senderAvatar: '', type: 'SYSTEM', message: sfErr(e), timestamp: Date.now(), isRead: false } as any);
    } finally { setBusyId(null); }
  };

  const formatDuration = (ms: number) => {
    if (ms <= 0) return null;
    const d = Math.floor(ms / 86400000);
    const h = Math.floor((ms % 86400000) / 3600000);
    const m = Math.floor((ms % 3600000) / 60000);
    const s = Math.floor((ms % 60000) / 1000);
    return `${d}d ${h.toString().padStart(2, '0')}h ${m.toString().padStart(2, '0')}m ${s.toString().padStart(2, '0')}s`;
  };

  const kinds = Array.from(new Set(catalog.map(i => i.kind)));
  const filtered = catalog.filter(item => {
    const matchCat = category === 'all' || item.kind === category;
    const matchSearch = !search || item.name.toLowerCase().includes(search.toLowerCase());
    return matchCat && matchSearch;
  });
  const isOwned = (item: ShopItem) => owned.includes(item.id);
  const isActive = (item: ShopItem) => activeCosmetics[item.kind] === item.id;
  // Phase 3 (Elite economy): the price shown is the server's
  // `discountedCost` (10% off for active Elite) — never computed here.
  // `cost` stays the list price, shown struck through when discounted.
  const isElite = isPremiumActive(activeUser);
  const payPrice = (item: ShopItem) => typeof item.discountedCost === 'number' ? item.discountedCost : item.cost;
  const costLabel = (item: ShopItem) => item.costCurrency === 'reputation_points' ? `${payPrice(item)} RP` : `${payPrice(item)} pts`;
  const listLabel = (item: ShopItem) => item.costCurrency === 'reputation_points' ? `${item.cost} RP` : `${item.cost} pts`;
  // AP price option (server's discountedApCost — same Gold/Elite rule).
  const payApPrice = (item: ShopItem) => typeof item.discountedApCost === 'number' ? item.discountedApCost : item.apCost;
  const apLabel = (item: ShopItem) => typeof payApPrice(item) === 'number' ? `${payApPrice(item)} AP` : '';
  const discountLabel = (item: ShopItem) => item.goldDiscount ? 'Gold Tick −50%' : 'Elite −10%';

  const renderRevealPlan = (plan: RevealPlan) => {
    const price = planPriceOf(plan.cost, activeUser);
    const balance = Number(activeUser?.[plan.currency]) || 0;
    const canAfford = balance >= price;
    return (
      <div key={plan.id} className={`relative rounded-2xl border p-5 transition-all ${canAfford ? 'bg-white border-[#cfe0f5] hover:border-amber-300' : 'bg-white border-[#cfe0f5] opacity-60'}`}>
        <span className="absolute -top-2.5 right-4 text-[10px] font-black uppercase tracking-widest bg-amber-700 text-white px-3 py-1 rounded-full shadow-lg">{plan.badge}</span>
        <div className="space-y-3">
          <div>
            <h3 className="font-black text-sm text-slate-900">{plan.label}</h3>
            <p className="text-xs text-slate-500 font-medium">{plan.days} Days · {plan.covers}</p>
          </div>
          <div className="text-2xl font-black text-amber-700">{price.toLocaleString()} <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">{plan.currencyLabel}</span>{price < plan.cost && <span className="text-xs font-bold text-emerald-700 ml-2"><span className="line-through text-slate-400">{plan.cost}</span> Gold Tick 50% off</span>}</div>
          <button onClick={() => (isElite ? handleSubscribe(plan) : navigate('/subscribe'))} disabled={isSubscribing !== null || (isElite && !canAfford)}
            className="w-full bg-[#2563eb] hover:bg-blue-700 text-white text-xs font-black py-3 min-h-[44px] rounded-xl transition-all active:scale-95 shadow-md disabled:opacity-50 flex items-center justify-center gap-2">
            {isSubscribing === plan.id ? (
              <div className="w-3.5 h-3.5 border-2 border-[#cfe0f5] border-t-white rounded-full animate-spin" />
            ) : (
              <>{isElite ? `🔔 Subscribe · ${price} ${plan.currencyLabel}` : '👑 Elite Only — Get Elite'}</>
            )}
          </button>
          {isElite && !canAfford && <p className="text-[11px] font-bold text-red-600">Need {price} {plan.currencyLabel} · Balance {balance} {plan.currencyLabel}</p>}
        </div>
      </div>
    );
  };

  return (
    <div className="min-h-screen bg-[#f0f7ff] pb-4 sm:pb-24 overflow-x-hidden">
      <style>{`
        @keyframes shimmer { 0%{background-position:-200%} 100%{background-position:200%} }
        .shop-card { background:#ffffff; border:1px solid #cfe0f5; border-radius:20px; box-shadow:0 1px 3px rgba(30,58,138,0.06); transition:all .3s; }
        .shop-card:hover { border-color:#2563eb; transform:translateY(-2px); box-shadow:0 6px 16px rgba(37,99,235,0.12); }
        .cat-pill { padding:8px 16px; border-radius:12px; font-size:0.75rem; font-weight:700; text-transform:uppercase; letter-spacing:0.1em; white-space:nowrap; transition:all .3s; cursor:pointer; border:none; outline:none; min-height:44px; }
        .cat-pill-active { background:#2563eb; color:#fff; box-shadow:0 4px 15px rgba(37, 99, 235,0.3); }
        .cat-pill-inactive { background:rgba(37, 99, 235,0.05); color:#334155; }
        .cat-pill-inactive:hover { background:rgba(37, 99, 235,0.1); color:#1e3a8a; }
        .no-scrollbar::-webkit-scrollbar { display:none; }
        .no-scrollbar { -ms-overflow-style:none; scrollbar-width:none; }
      `}</style>

      {/* HEADER */}
      <header className="sticky top-0 z-30 bg-[#f0f7ff]/90 backdrop-blur-xl border-b border-[#cfe0f5] p-4 sm:p-6">
        <div className="max-w-6xl mx-auto flex items-center justify-between flex-wrap gap-3">
          <div className="flex items-center gap-4">
            <button onClick={() => navigate(-1)} className="p-2.5 bg-blue-50 rounded-xl hover:bg-blue-100 active:scale-90 transition-all border border-[#cfe0f5]" aria-label="Back">
              <svg width="20" height="20" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M10 19l-7-7m0 0l7-7m-7 7h18" /></svg>
            </button>
            <div>
              <h1 className="text-lg font-black text-[#1e3a8a] tracking-tight flex items-center gap-2">
                🛍️ Profile Shop
                <span className="text-xs font-bold text-blue-600 bg-blue-500/10 px-2 py-0.5 rounded-full border border-blue-500/20">{catalog.length} items</span>
              </h1>
              <p className="text-xs text-slate-500 font-medium">Frames, colors, themes & shout styles — buy once, activate anytime</p>
            </div>
          </div>
          <div className="bg-blue-50 border border-[#cfe0f5] px-4 py-2.5 rounded-2xl flex items-center gap-3">
            <span className="text-xs text-slate-500 font-bold uppercase tracking-wider">Balance</span>
            <span className="text-base font-black text-amber-700">{(activeUser?.points ?? 0).toLocaleString()} pts</span>
            <span className="text-base font-black text-blue-700">{(activeUser?.reputation_points ?? 0).toLocaleString()} RP</span>
            <span className="text-base font-black text-emerald-700">{formatAp(activeUser?.ap ?? activeUser?.balance_ap ?? 0)} AP</span>
          </div>
        </div>
      </header>

      <div className="max-w-6xl mx-auto px-4 sm:px-6 mt-6 space-y-6">
        {/* COIN & BALL REVEAL SUBSCRIPTIONS (Elite-only, server-backed) */}
        <div className="relative overflow-hidden rounded-[2rem] bg-white border border-amber-200 p-5 sm:p-7 shadow-sm">
          <div className="absolute -top-16 -right-16 w-48 h-48 bg-amber-100 rounded-full blur-3xl pointer-events-none" />
          <div className="absolute -bottom-16 -left-16 w-48 h-48 bg-blue-100 rounded-full blur-3xl pointer-events-none" />

          <div className="relative z-10 space-y-6">
            <div className="flex items-start justify-between flex-wrap gap-3">
              <div className="space-y-1">
                <h2 className="text-base font-black text-amber-700 tracking-tight flex items-center gap-2">
                  📡 Coin & Ball Reveal Packs
                </h2>
                <p className="text-xs text-slate-600 leading-relaxed max-w-xl">
                  Elite-only exact next-drop countdown. Combo Pack (RP) covers all three — 🪙 Golden Coin, 🥈 Silver Coin and 🎨 Color Ball. Or pick a Single Pack (Plusses) for one game only.
                </p>
              </div>
              <div className="flex gap-2 shrink-0 flex-wrap">
                <div className="bg-blue-50 border border-amber-200 px-4 py-2 rounded-2xl flex items-center gap-2">
                  <span className="text-xs text-slate-500 font-bold uppercase tracking-wider">RP Balance</span>
                  <span className="text-base font-black text-amber-700">{(activeUser?.reputation_points || 0).toLocaleString()}</span>
                </div>
                <div className="bg-blue-50 border border-amber-200 px-4 py-2 rounded-2xl flex items-center gap-2">
                  <span className="text-xs text-slate-500 font-bold uppercase tracking-wider">Plusses Balance</span>
                  <span className="text-base font-black text-amber-700">{(activeUser?.plusses || 0).toLocaleString()}</span>
                </div>
              </div>
            </div>

            {!isElite && (
              <div className="bg-amber-50 rounded-xl border border-amber-200 p-3 flex items-center gap-2">
                <span className="text-lg">👑</span>
                <p className="text-xs font-bold text-amber-800">Elite only — non-Elite members cannot subscribe. Get Elite first, then pick a Combo or Single pack.</p>
              </div>
            )}

            {SINGLE_GAMES.some((g) => revealUntilOf(activeUser, g.field) > now) && (
              <div className="bg-emerald-50 rounded-xl border border-emerald-200 p-4 space-y-2">
                <p className="text-sm font-black text-emerald-700">✅ Active Reveal</p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {SINGLE_GAMES.map((g) => {
                    const until = revealUntilOf(activeUser, g.field);
                    return (
                      <div key={g.gameId} className="bg-white/70 rounded-lg border border-emerald-100 px-3 py-2 flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-slate-700">{g.icon} {g.label}</span>
                        <span className="text-xs font-black text-emerald-700 tabular-nums">{until > now ? formatDuration(until - now) : 'Not active'}</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="space-y-3">
              <h3 className="text-sm font-black text-slate-900">🎁 Combo Pack <span className="text-xs font-bold text-slate-500">· all 3 games · pay with RP</span></h3>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                {COMBO_PLANS.map(renderRevealPlan)}
              </div>
            </div>

            <div className="space-y-4">
              <h3 className="text-sm font-black text-slate-900">🎯 Single Packs <span className="text-xs font-bold text-slate-500">· one game · pay with Plusses</span></h3>
              {SINGLE_GAMES.map((g) => (
                <div key={g.gameId} className="space-y-2">
                  <p className="text-xs font-black uppercase tracking-widest text-slate-500">{g.icon} {g.label} Single</p>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    {SINGLE_PLANS.filter((plan) => plan.pack === g.pack).map(renderRevealPlan)}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* ELITE DISCOUNT — Phase 3: prices below already include your
            10% Elite discount (the server's discountedCost per item). */}
        {isElite && (
          <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 flex items-center gap-3">
            <span className="text-2xl">👑</span>
            <p className="text-sm font-bold text-amber-800">Elite discount active — you save 10% on everything in this shop, AP prices included. Prices below already show your discounted price.</p>
          </div>
        )}

        {/* SEARCH + CATEGORIES */}
        <div className="space-y-3">
          <div className="relative">
            <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-500 text-sm">🔍</span>
            <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search items..." className="w-full bg-white border border-[#cfe0f5] rounded-2xl py-3 pl-10 pr-4 text-sm text-slate-800 outline-none focus:border-[#2563eb] transition-all placeholder:text-slate-500" />
            {search && <button onClick={() => setSearch('')} className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-800 text-xs font-bold">✕</button>}
          </div>
          <div className="flex gap-2 overflow-x-auto no-scrollbar pb-1">
            <button onClick={() => setCategory('all')} className={`cat-pill ${category === 'all' ? 'cat-pill-active' : 'cat-pill-inactive'}`}>📦 All Items</button>
            {kinds.map(k => (
              <button key={k} onClick={() => setCategory(k)} className={`cat-pill ${category === k ? 'cat-pill-active' : 'cat-pill-inactive'}`}>
                {KIND_META[k]?.icon || '✨'} {KIND_META[k]?.label || k}
              </button>
            ))}
          </div>
        </div>

        {/* CATALOG */}
        {loading ? (
          <div className="shop-card p-12 text-center">
            <div className="w-8 h-8 mx-auto border-2 border-blue-500/30 border-t-blue-500 rounded-full animate-spin" />
            <p className="text-sm font-black text-slate-500 uppercase tracking-widest mt-3">Loading shop…</p>
          </div>
        ) : error ? (
          <div className="shop-card p-6 text-center">
            <p className="text-sm font-bold text-red-600">{error}</p>
            <button onClick={load} className="mt-3 bg-[#2563eb] text-white font-bold text-sm px-6 py-2.5 min-h-[44px] rounded-xl">Retry</button>
          </div>
        ) : filtered.length === 0 ? (
          <div className="shop-card p-12 text-center">
            <div className="text-5xl mb-4 opacity-30">🔍</div>
            <p className="text-sm font-black text-slate-500 uppercase tracking-widest">No items found</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3">
            {filtered.map(item => (
              <div key={item.id} className="shop-card p-3.5 flex flex-col items-center text-center group">
                <div className="w-14 h-14 rounded-2xl bg-blue-50 border border-[#cfe0f5] flex items-center justify-center text-3xl mb-3 group-hover:scale-110 group-hover:border-blue-500/30 transition-all">
                  {KIND_META[item.kind]?.icon || '✨'}
                </div>
                <span className="text-[10px] font-black text-blue-700 uppercase tracking-widest mb-1">{KIND_META[item.kind]?.label || item.kind}</span>
                <h4 className="font-black text-sm text-slate-900 leading-tight mb-0.5">{item.name}</h4>
                {item.preview && <p className="text-[11px] text-slate-500 font-medium leading-tight mb-2 line-clamp-2">{item.preview}</p>}
                {/* Phase 3: Elite-only items are locked for non-Elite; the
                    discounted price (server's discountedCost) shows with
                    the list price struck through. */}
                {item.eliteOnly && (
                  <span className="text-[10px] font-black uppercase tracking-widest px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-300 mb-2">👑 Elite only</span>
                )}
                {(payPrice(item) < item.cost || (typeof payApPrice(item) === 'number' && typeof item.apCost === 'number' && payApPrice(item)! < item.apCost)) && (
                  <p className="text-[11px] font-bold text-slate-500 mb-1">
                    {payPrice(item) < item.cost && <span className="line-through">{listLabel(item)}</span>}
                    {typeof payApPrice(item) === 'number' && typeof item.apCost === 'number' && payApPrice(item)! < item.apCost && <span className="line-through ml-1">{item.apCost} AP</span>}
                    <span className="text-emerald-700 ml-1">{discountLabel(item)}</span>
                  </p>
                )}
                {isOwned(item) ? (
                  isActive(item) ? (
                    <span className="w-full bg-emerald-500/10 text-emerald-700 text-xs font-black py-2.5 rounded-xl mt-auto border border-emerald-200">✓ Active</span>
                  ) : (
                    <button onClick={() => handleActivate(item)} disabled={busyId === item.id}
                      className="w-full bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black py-2.5 min-h-[44px] rounded-xl transition-all active:scale-95 shadow-md disabled:opacity-50 mt-auto">
                      {busyId === item.id ? '…' : 'Activate'}
                    </button>
                  )
                ) : item.eliteOnly && !isElite ? (
                  <button onClick={() => navigate('/subscribe')} disabled={busyId !== null}
                    className="w-full bg-amber-100 hover:bg-amber-200 text-amber-800 text-xs font-black py-2.5 min-h-[44px] rounded-xl transition-all active:scale-95 border border-amber-300 disabled:opacity-50 flex items-center justify-center gap-1.5 mt-auto">
                    🔒 Elite only · {costLabel(item)}{apLabel(item) ? ` / ${apLabel(item)}` : ''}
                  </button>
                ) : (
                  <div className="w-full mt-auto space-y-1.5">
                    <button onClick={() => handleBuy(item)} disabled={busyId !== null}
                      className="w-full bg-[#2563eb] hover:bg-blue-700 text-white text-xs font-black py-2.5 min-h-[44px] rounded-xl transition-all active:scale-95 shadow-md shadow-blue-600/20 disabled:opacity-50 flex items-center justify-center gap-1.5">
                      {busyId === item.id ? (
                        <div className="w-3 h-3 border-2 border-[#cfe0f5] border-t-white rounded-full animate-spin" />
                      ) : (
                        <>🪙 {costLabel(item)}</>
                      )}
                    </button>
                    {apLabel(item) && (
                      <button onClick={() => handleBuy(item, 'ap')} disabled={busyId !== null}
                        className="w-full bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-300 text-xs font-black py-2.5 min-h-[44px] rounded-xl transition-all active:scale-95 disabled:opacity-50 flex items-center justify-center gap-1.5">
                        ⚡ {apLabel(item)}
                      </button>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {owned.length > 0 && (
          <p className="text-center text-sm text-slate-500 font-bold">You own {owned.length} item{owned.length === 1 ? '' : 's'} — activate them from here or your profile.</p>
        )}
      </div>
    </div>
  );
};

export default Shop;

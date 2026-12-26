import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { triggerToast } from '../components/NotificationToast';
import { mongoService } from '../services/mongoService';
import ElitePack from '../components/ElitePack';
import { shopApi, sfErr, ShopItem } from '../services/siteFeatures';
import { isPremiumActive } from '../services/membership';
import { formatAp } from '../utils/formatNumber';
import { SupportLink } from '../components/SupportLink';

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

// Coin & Ball Reveal Packs moved to the Subscribe page and the
// Elite membership pack moved here (2026-12-24 swap) — see
// components/RevealPacks.tsx and components/ElitePack.tsx.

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
        uid = u.id || null;
      } catch { /* corrupt session — server record below still loads */ }
    }
    load();
    // WALLET AUDIT E17 (2026-12-10): header balances used to come
    // only from the login-frozen user_session, so points/RP earned
    // elsewhere showed stale here. Mirror the Wallet page's FIX-06
    // pattern — subscribe to the live server record on mount.
    let unsub: (() => void) | undefined;
    if (uid) {
      unsub = mongoService.listenUser(uid, (u) => {
        if (!u) return;
        setActiveUser(u);
      });
    }
    return () => { unsub?.(); };
  }, []);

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
              <p className="text-xs text-slate-500 font-medium">Elite pack, frames, colors, themes & shout styles</p>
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
        {/* ELITE MEMBERSHIP PACK (moved from Subscribe page, 2026-12-24 swap).
            Reveal Packs are on the Subscribe page now. */}
        <ElitePack user={activeUser} onUserUpdate={setActiveUser} />

        <button onClick={() => navigate('/subscribe')} className="w-full bg-white border border-amber-300 text-amber-800 text-sm font-black py-3 min-h-[44px] rounded-2xl hover:bg-amber-50 transition-all">📡 Coin & Ball Reveal Packs — Subscribe page →</button>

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
            <div className="mt-3 flex flex-wrap justify-center gap-2">
              <button onClick={load} className="bg-[#2563eb] text-white font-bold text-sm px-6 py-2.5 min-h-[44px] rounded-xl">Retry</button>
              <SupportLink label="Payment Support" category="Payment" subject="Shop problem" />
            </div>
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
                  <button onClick={() => document.getElementById('elite-pack')?.scrollIntoView({ behavior: 'smooth', block: 'start' })} disabled={busyId !== null}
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

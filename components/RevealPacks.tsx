import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { triggerToast } from './NotificationToast';
import { API_BASE, getAuthHeaders, mongoService } from '../services/mongoService';
import { isPremiumActive } from '../services/membership';

// Coin & Ball Reveal (2026-12-24): Elite-only next-drop countdowns.
// Moved from Profile Shop to the Subscribe page (2026-12-24 swap):
// the Elite membership pack now lives in the Shop, Reveal packs live
// here. Combo Pack (all 3 games) in RP: 3d = 5, 5d = 7, 7d = 10.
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

const formatExpiryDate = (ts: number) =>
  new Date(ts).toLocaleString('en-GB', { timeZone: 'Asia/Dhaka', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

const formatDuration = (ms: number) => {
  if (ms <= 0) return null;
  const d = Math.floor(ms / 86400000);
  const h = Math.floor((ms % 86400000) / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  return `${d}d ${h.toString().padStart(2, '0')}h ${m.toString().padStart(2, '0')}m ${s.toString().padStart(2, '0')}s`;
};

const RevealPacks: React.FC<{ user: any; onUserUpdate?: (u: any) => void }> = ({ user: activeUser, onUserUpdate }) => {
  const navigate = useNavigate();
  const [isSubscribing, setIsSubscribing] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  const isElite = isPremiumActive(activeUser);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const refreshSession = async () => {
    const saved = localStorage.getItem('user_session');
    let uid: string | null = null;
    if (saved) {
      try { uid = JSON.parse(saved)?.id || null; } catch { /* ignore */ }
    }
    if (!uid) return;
    try {
      const u = await mongoService.getUser(uid);
      if (u) onUserUpdate?.(u);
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
      onUserUpdate?.({ ...activeUser, ...session });
      refreshSession();

      triggerToast({ id: 'sub-success-' + Date.now(), senderId: 'shop', senderName: 'Gift Shop', senderAvatar: 'https://i.pravatar.cc/100?img=12', type: 'REWARD', message: data.message, timestamp: Date.now(), isRead: false } as any);
    } catch (err: any) {
      triggerToast({ id: 'sub-fail-' + Date.now(), senderId: 'system', senderName: 'Shop Manager', senderAvatar: '', type: 'SYSTEM', message: err.message || 'Subscription failed.', timestamp: Date.now(), isRead: false } as any);
    } finally { setIsSubscribing(null); }
  };

  const renderRevealPlan = (plan: RevealPlan) => {
    const price = planPriceOf(plan.cost, activeUser);
    const balance = Number(activeUser?.[plan.currency]) || 0;
    const canAfford = balance >= price;
    // Active Reveal blocks any overlapping pack until expiry
    // (server 409 REVEAL_ACTIVE is the authority; this mirrors it):
    // Combo is blocked by any active game, a Single only by its own.
    const coveredFields = plan.pack === 'combo' ? SINGLE_GAMES.map((g) => g.field) : [SINGLE_GAMES.find((g) => g.pack === plan.pack)!.field];
    const blockedUntil = Math.max(0, ...coveredFields.map((f) => revealUntilOf(activeUser, f)));
    const isBlocked = blockedUntil > now;
    return (
      <div key={plan.id} className={`relative rounded-2xl border p-5 transition-all ${isBlocked ? 'bg-emerald-50/60 border-emerald-300' : canAfford ? 'bg-white border-[#cfe0f5] hover:border-amber-300' : 'bg-white border-[#cfe0f5] opacity-60'}`}>
        <span className="absolute -top-2.5 right-4 text-[10px] font-black uppercase tracking-widest bg-amber-700 text-white px-3 py-1 rounded-full shadow-lg">{plan.badge}</span>
        <div className="space-y-3">
          <div>
            <h3 className="font-black text-sm text-slate-900">{plan.label}</h3>
            <p className="text-xs text-slate-500 font-medium">{plan.days} Days · {plan.covers}</p>
          </div>
          <div className="text-2xl font-black text-amber-700">{price.toLocaleString()} <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">{plan.currencyLabel}</span>{price < plan.cost && <span className="text-xs font-bold text-emerald-700 ml-2"><span className="line-through text-slate-400">{plan.cost}</span> Gold Tick 50% off</span>}</div>
          <button onClick={() => (isElite ? handleSubscribe(plan) : navigate('/shop'))} disabled={isSubscribing !== null || isBlocked || (isElite && !canAfford)}
            className="w-full bg-[#2563eb] hover:bg-blue-700 text-white text-xs font-black py-3 min-h-[44px] rounded-xl transition-all active:scale-95 shadow-md disabled:opacity-50 flex items-center justify-center gap-2">
            {isSubscribing === plan.id ? (
              <div className="w-3.5 h-3.5 border-2 border-[#cfe0f5] border-t-white rounded-full animate-spin" />
            ) : (
              <>{isBlocked ? `✅ Active until ${formatExpiryDate(blockedUntil)}` : isElite ? `🔔 Subscribe · ${price} ${plan.currencyLabel}` : '👑 Elite Only — Get Elite'}</>
            )}
          </button>
          {isBlocked
            ? <p className="text-[11px] font-bold text-emerald-700">Already active — you can buy again after {formatExpiryDate(blockedUntil)}.</p>
            : isElite && !canAfford && <p className="text-[11px] font-bold text-red-600">Need {price} {plan.currencyLabel} · Balance {balance} {plan.currencyLabel}</p>}
        </div>
      </div>
    );
  };

  return (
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
            <p className="text-xs font-bold text-amber-800">Elite only — non-Elite members cannot subscribe. Get Elite first from the Shop, then pick a Combo or Single pack.</p>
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
  );
};

export default RevealPacks;

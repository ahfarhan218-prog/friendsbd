import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { API_BASE, getAuthHeaders } from '../services/mongoService';
import { triggerToast } from '../components/NotificationToast';

// Server price table (server/routes/elite.js) — the client only sends
// `days`; the cost is looked up and debited on the server. These tiers
// mirror the server table exactly. Do NOT use the old Premium.tsx plans
// (7 days ৳10 / 30 days ৳30) — they do not match the server.
const RP_TIERS = [
  { days: 30, cost: 20 },
  { days: 60, cost: 35 },
  { days: 90, cost: 50 },
];

const TAKA_TIERS = [
  { days: 30, cost: 50 },
  { days: 60, cost: 80 },
  { days: 90, cost: 100 },
];

const BENEFITS = [
  { icon: '📡', title: 'Golden Coin next-drop radar', desc: 'See exactly when the next Golden Coin will drop.' },
  { icon: '⏱️', title: 'Coin timer countdown', desc: 'A live countdown so you never miss a drop.' },
  { icon: '👑', title: 'Premium badge on profile', desc: 'An exclusive crown badge displayed on your profile.' },
  { icon: '🏆', title: 'Priority in leaderboard', desc: 'Your rank stands out on the leaderboard.' },
  { icon: '⚡', title: 'Double AP on coin grabs', desc: 'Earn twice the AP every time you grab a coin.' },
  { icon: '🖼️', title: 'Exclusive premium avatar frame', desc: 'A golden frame around your avatar.' },
  { icon: '✏️', title: 'Custom status', desc: 'Set your own status text on your profile.' },
  { icon: '👻', title: 'Ghost Mode & Hidden Visits', desc: 'Appear offline while browsing and visit profiles anonymously.' },
];

const DAY_MS = 24 * 60 * 60 * 1000;

const Subscribe: React.FC = () => {
  const navigate = useNavigate();
  const [user, setUser] = useState<any>(() => {
    try {
      const saved = localStorage.getItem('user_session');
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  });
  const [selectedPlan, setSelectedPlan] = useState<number>(1);
  const [method, setMethod] = useState<'taka' | 'rp'>('taka');
  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<{ days: number; expiry: number } | null>(null);
  const [refreshing, setRefreshing] = useState(true);

  // Refresh the user record from the server (GET /auth/me returns the
  // sanitized user with server-computed isPremium). The session copy in
  // localStorage can be stale, so balances and expiry come from here.
  useEffect(() => {
    let cancelled = false;
    const refreshUser = async () => {
      try {
        const token = localStorage.getItem('auth_token');
        if (!token) return;
        const res = await fetch(`${API_BASE}/auth/me`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok) return;
        const me = await res.json();
        if (cancelled || !me || typeof me !== 'object') return;
        setUser(me);
      } catch {
        // Keep the localStorage session copy on any failure.
      } finally {
        if (!cancelled) setRefreshing(false);
      }
    };
    refreshUser();
    return () => {
      cancelled = true;
    };
  }, []);

  const takaBalance = typeof user?.balance_taka === 'number'
    ? user.balance_taka
    : (typeof user?.taka_balance === 'number' ? user.taka_balance : 0);
  const rpBalance = typeof user?.reputation_points === 'number' ? user.reputation_points : 0;

  const expiryMs = (() => {
    const raw = user?.premiumExpiry ?? user?.elite_active_until;
    if (typeof raw === 'number') return raw;
    if (raw) {
      const t = new Date(raw as any).getTime();
      return Number.isFinite(t) ? t : 0;
    }
    return 0;
  })();
  const isActive = expiryMs > Date.now();
  const daysLeft = isActive ? Math.max(0, Math.ceil((expiryMs - Date.now()) / DAY_MS)) : 0;

  const formatExpiry = (ts: number) =>
    new Date(ts).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });

  const plan = TAKA_TIERS[selectedPlan];
  const rpCost = RP_TIERS[selectedPlan].cost;
  const takaCost = TAKA_TIERS[selectedPlan].cost;
  const takaShort = takaBalance < takaCost;
  const rpShort = rpBalance < rpCost;

  const handlePurchase = async () => {
    if (!user) {
      navigate('/login');
      return;
    }
    if (processing) return;
    setError(null);
    setSuccess(null);

    if (method === 'taka' && takaShort) {
      setError(`Insufficient Taka balance. This plan costs ৳${takaCost} but you have ৳${takaBalance}. Add funds to your wallet first.`);
      return;
    }
    if (method === 'rp' && rpShort) {
      setError(`Insufficient Reputation Points. This plan costs ${rpCost} RP but you only have ${rpBalance} RP.`);
      return;
    }

    setProcessing(true);
    try {
      // Real server purchase only. The server looks up the price for
      // `days`, debits the balance atomically (400 when insufficient),
      // extends premiumExpiry from the later of now / current expiry and
      // sets isPremium. The client never grants premium itself: no
      // localStorage self-grant, no client-side fallback — a failed call
      // means no purchase.
      const endpoint = method === 'taka' ? '/elite/upgrade-via-wallet' : '/elite/upgrade-via-rp';
      const res = await fetch(`${API_BASE}${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        body: JSON.stringify({ days: plan.days }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error || 'Purchase failed. Please try again.');
      }
      const newExpiry = typeof data?.eliteExpiry === 'number' ? data.eliteExpiry : 0;
      // Update the displayed state from the SERVER response only.
      setUser((prev: any) => ({
        ...prev,
        balance_taka: typeof data?.newTaka === 'number' ? data.newTaka : prev?.balance_taka,
        taka_balance: typeof data?.newTaka === 'number' ? data.newTaka : prev?.taka_balance,
        reputation_points: typeof data?.newRp === 'number' ? data.newRp : prev?.reputation_points,
        premiumExpiry: newExpiry || prev?.premiumExpiry,
        elite_active_until: newExpiry || prev?.elite_active_until,
        isPremium: true,
      }));
      if (newExpiry) {
        setSuccess({ days: plan.days, expiry: newExpiry });
      }
      triggerToast({
        id: 'subscribe-success-' + Date.now(),
        senderId: 'system',
        senderName: 'Elite Service',
        senderAvatar: 'https://i.pravatar.cc/100?img=12',
        type: 'REWARD',
        message: `Welcome to FriendsBD Elite! Your ${plan.days}-day membership is active.`,
        timestamp: Date.now(),
        isRead: false,
      } as any);
    } catch (e: any) {
      setError(e?.message || 'Purchase failed. Please try again.');
    } finally {
      setProcessing(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#f0f7ff] font-sans pb-4 sm:pb-20 pt-6 px-4 overflow-x-hidden">
      <div className="max-w-2xl mx-auto space-y-4 sm:space-y-6">
        {/* Header */}
        <div className="flex flex-wrap items-center gap-4">
          <button
            onClick={() => navigate(-1)}
            className="w-10 h-10 bg-blue-50 border border-[#cfe0f5] rounded-xl flex items-center justify-center text-slate-500 hover:bg-blue-100 hover:text-slate-900 transition-all"
          >
            ←
          </button>
          <div>
            <h1 className="text-xl sm:text-2xl font-black text-[#1e3a8a]">Subscribe</h1>
            <p className="text-xs sm:text-sm font-bold text-slate-600 uppercase tracking-[0.2em] mt-1">
              FriendsBD Elite Membership
            </p>
          </div>
        </div>

        {/* Current status */}
        <section className="bg-white border border-[#cfe0f5] rounded-3xl p-4 sm:p-6 shadow-md">
          <h2 className="text-sm font-black text-[#1e3a8a] uppercase tracking-[0.2em] mb-4 border-b border-[#cfe0f5] pb-2">
            Your Membership
          </h2>
          {refreshing && !user ? (
            <p className="text-sm font-bold text-slate-500">Loading your membership…</p>
          ) : isActive ? (
            <div className="flex flex-wrap items-center gap-4">
              <div className="text-3xl">👑</div>
              <div className="flex-1">
                <p className="text-sm font-black text-amber-700">Elite Active</p>
                <p className="text-sm text-slate-600 mt-0.5">
                  Expires {formatExpiry(expiryMs)} · {daysLeft} day{daysLeft !== 1 ? 's' : ''} left
                </p>
              </div>
              <span className="text-xs font-black uppercase tracking-widest text-emerald-700 bg-emerald-50 border border-emerald-200 px-3 py-1.5 rounded-full">
                Elite
              </span>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-4">
              <div className="text-3xl">🆓</div>
              <div className="flex-1">
                <p className="text-sm font-black text-slate-900">Free Plan</p>
                <p className="text-sm text-slate-600 mt-0.5">
                  You are on the free plan. Subscribe to unlock Elite benefits.
                </p>
              </div>
              <span className="text-xs font-black uppercase tracking-widest text-slate-500 bg-slate-100 border border-slate-200 px-3 py-1.5 rounded-full">
                Free
              </span>
            </div>
          )}
          {success && (
            <div className="mt-4 bg-green-50 border border-green-200 rounded-2xl p-4 text-center">
              <p className="text-sm font-black text-green-700">🎉 Elite Activated!</p>
              <p className="text-sm text-slate-600 mt-1">
                Your {success.days}-day membership is active until {formatExpiry(success.expiry)}.
              </p>
            </div>
          )}
        </section>

        {/* Balances */}
        <section className="grid grid-cols-2 gap-4">
          <div className="bg-white border border-[#cfe0f5] rounded-3xl p-4 shadow-md text-center">
            <span className="text-lg block mb-1">💵</span>
            <p className="text-xs font-bold text-slate-500 uppercase tracking-widest">Wallet Balance</p>
            <p className="font-black text-lg text-slate-900 mt-1">৳{takaBalance}</p>
          </div>
          <div className="bg-white border border-[#cfe0f5] rounded-3xl p-4 shadow-md text-center">
            <span className="text-lg block mb-1">🏅</span>
            <p className="text-xs font-bold text-slate-500 uppercase tracking-widest">Reputation Points</p>
            <p className="font-black text-lg text-slate-900 mt-1">{rpBalance} RP</p>
          </div>
        </section>

        {/* Plans */}
        <section className="bg-white border border-[#cfe0f5] rounded-3xl p-4 sm:p-6 shadow-md">
          <h2 className="text-sm font-black text-[#1e3a8a] uppercase tracking-[0.2em] mb-4 border-b border-[#cfe0f5] pb-2">
            Choose Your Plan
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {TAKA_TIERS.map((tier, idx) => (
              <button
                key={tier.days}
                onClick={() => setSelectedPlan(idx)}
                className={`relative border-2 rounded-2xl p-4 text-center transition-all ${
                  selectedPlan === idx
                    ? 'bg-[#2563eb]/5 border-[#2563eb]'
                    : 'border-[#cfe0f5] hover:border-slate-400'
                }`}
              >
                {idx === 2 && (
                  <span className="absolute -top-2.5 left-1/2 -translate-x-1/2 text-[10px] font-black uppercase tracking-widest bg-amber-500 text-white px-3 py-0.5 rounded-full shadow">
                    Best Value
                  </span>
                )}
                <p className="text-base font-black text-slate-900">{tier.days} Days</p>
                <p className="text-sm font-black text-[#2563eb] mt-1">৳{tier.cost}</p>
                <p className="text-xs font-bold text-slate-500 mt-0.5">or {RP_TIERS[idx].cost} RP</p>
              </button>
            ))}
          </div>

          {/* Payment method */}
          <div className="mt-6">
            <h3 className="text-xs font-black uppercase tracking-widest text-slate-500 mb-3">Pay With</h3>
            <div className="grid grid-cols-2 gap-3">
              <button
                onClick={() => setMethod('taka')}
                className={`border-2 rounded-2xl p-3 text-center transition-all ${
                  method === 'taka'
                    ? 'bg-[#2563eb]/5 border-[#2563eb]'
                    : 'border-[#cfe0f5] hover:border-slate-400'
                }`}
              >
                <p className="text-sm font-black text-slate-900">💵 Wallet Taka</p>
                <p className="text-xs font-bold text-slate-500 mt-0.5">Balance: ৳{takaBalance}</p>
              </button>
              <button
                onClick={() => setMethod('rp')}
                className={`border-2 rounded-2xl p-3 text-center transition-all ${
                  method === 'rp'
                    ? 'bg-[#2563eb]/5 border-[#2563eb]'
                    : 'border-[#cfe0f5] hover:border-slate-400'
                }`}
              >
                <p className="text-sm font-black text-slate-900">🏅 Reputation Points</p>
                <p className="text-xs font-bold text-slate-500 mt-0.5">Balance: {rpBalance} RP</p>
              </button>
            </div>
          </div>

          {error && (
            <div className="mt-4 bg-red-50 border border-red-200 rounded-2xl p-4">
              <p className="text-sm font-bold text-red-700">{error}</p>
              {method === 'taka' && takaShort && (
                <button
                  onClick={() => navigate('/wallet')}
                  className="mt-3 w-full bg-[#2563eb] hover:bg-blue-700 text-white text-sm font-black py-3 rounded-xl transition-all"
                >
                  Add Funds in Wallet
                </button>
              )}
            </div>
          )}
          {method === 'taka' && takaShort && !error && (
            <div className="mt-4 bg-amber-50 border border-amber-200 rounded-2xl p-4">
              <p className="text-sm font-bold text-amber-800">
                Your Taka balance (৳{takaBalance}) is less than this plan (৳{takaCost}). Add funds to your wallet first.
              </p>
              <p className="text-xs text-slate-600 mt-1">
                Deposit with bKash, Nagad or Rocket (minimum ৳10). Deposits are credited after admin approval.
              </p>
              <button
                onClick={() => navigate('/wallet')}
                className="mt-3 w-full bg-[#2563eb] hover:bg-blue-700 text-white text-sm font-black py-3 rounded-xl transition-all"
              >
                Add Funds in Wallet
              </button>
            </div>
          )}

          <button
            onClick={handlePurchase}
            disabled={processing || (method === 'taka' ? takaShort : rpShort)}
            className="mt-6 w-full bg-[#2563eb] hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed text-white font-black py-4 rounded-2xl shadow-md transition-all uppercase tracking-wider text-sm"
          >
            {processing
              ? 'Processing…'
              : method === 'taka'
                ? takaShort
                  ? 'Insufficient Wallet Balance'
                  : `Subscribe for ৳${takaCost} — ${plan.days} Days`
                : rpShort
                  ? 'Insufficient RP'
                  : `Subscribe for ${rpCost} RP — ${plan.days} Days`}
          </button>
          <p className="text-xs text-slate-500 text-center font-medium mt-3">
            Payment is verified on the server. Prices are fixed on the server — renewing extends your membership from its current expiry date.
          </p>
        </section>

        {/* Benefits */}
        <section className="bg-white border border-[#cfe0f5] rounded-3xl p-4 sm:p-6 shadow-md">
          <h2 className="text-sm font-black text-[#1e3a8a] uppercase tracking-[0.2em] mb-4 border-b border-[#cfe0f5] pb-2">
            Elite Benefits
          </h2>
          <div className="space-y-3">
            {BENEFITS.map((b) => (
              <div key={b.title} className="flex flex-wrap gap-3 items-start">
                <div className="w-9 h-9 rounded-xl bg-blue-50 border border-[#cfe0f5] flex items-center justify-center text-base shrink-0">
                  {b.icon}
                </div>
                <div>
                  <p className="text-sm font-black text-slate-900">{b.title}</p>
                  <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">{b.desc}</p>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* FAQ */}
        <section className="bg-white border border-[#cfe0f5] rounded-3xl p-4 sm:p-6 shadow-md">
          <h2 className="text-sm font-black text-[#1e3a8a] uppercase tracking-[0.2em] mb-4 border-b border-[#cfe0f5] pb-2">
            Frequently Asked
          </h2>
          <div className="space-y-3">
            <div>
              <p className="text-sm font-black text-slate-900">When does my membership start?</p>
              <p className="text-xs text-slate-500 mt-1 leading-relaxed">Immediately after purchase. If you already have Elite, your plan extends from your current expiry date.</p>
            </div>
            <div>
              <p className="text-sm font-black text-slate-900">What happens when it expires?</p>
              <p className="text-xs text-slate-500 mt-1 leading-relaxed">The radar and Elite tools are hidden and you return to the free experience. Your coins and AP remain.</p>
            </div>
            <div>
              <p className="text-sm font-black text-slate-900">How do I add Taka to my wallet?</p>
              <p className="text-xs text-slate-500 mt-1 leading-relaxed">Open Wallet, deposit with bKash, Nagad or Rocket (minimum ৳10). An admin approves the deposit, then the balance is credited.</p>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
};

export default Subscribe;

import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { spinApi, sfErr, sessionUser } from '../services/siteFeatures';
import { mongoService } from '../services/mongoService';
import { triggerToast } from '../components/NotificationToast';
import { GameClosedPage, formatCountdownMs, formatDhakaDateTime, msUntilDhakaMidnight } from '../components/GameClosedCard';

// Lucky spin — 20 silver per spin, server-side weighted random prize.
// The wheel is pure CSS (conic-gradient + a rotating pointer); the
// result comes ONLY from the server response, never from the wheel angle.
const SEGMENTS = [
  { label: '+10 silver', color: '#2563eb' },
  { label: '+50 points', color: '#1e3a8a' },
  { label: '+5 golden', color: '#f59e0b' },
  { label: 'Cosmetic', color: '#7c3aed' },
  { label: 'Jackpot!', color: '#dc2626' },
  { label: '+10 silver', color: '#2563eb' },
];

const LuckySpin: React.FC = () => {
  const navigate = useNavigate();
  const me = sessionUser();
  const [spinning, setSpinning] = useState(false);
  const [rotation, setRotation] = useState(0);
  const [result, setResult] = useState<string | null>(null);
  const [eliteDoubled, setEliteDoubled] = useState(false);
  const [spinsToday, setSpinsToday] = useState(0);
  const [spinsLeft, setSpinsLeft] = useState<number | null>(null);
  const [resetAt, setResetAt] = useState<number | null>(null);
  const [statusLoaded, setStatusLoaded] = useState(false);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    spinApi.status()
      .then((s) => {
        setSpinsToday(s.spinsToday || 0);
        setSpinsLeft(typeof s.spinsLeft === 'number' ? s.spinsLeft : null);
        setResetAt(s.resetAt || null);
      })
      .catch(() => {})
      .finally(() => setStatusLoaded(true));
    return () => clearInterval(t);
  }, []);

  const handleSpin = async () => {
    if (spinning) return;
    setSpinning(true);
    setResult(null);
    setEliteDoubled(false);
    // Wheel animation (visual only — the prize is decided server-side).
    const target = rotation + 720 + Math.floor(Math.random() * 360);
    setRotation(target);
    try {
      // The response is { success, prize: { type, label, amount },
      // eliteMultiplier, isElite, spinsToday, spinsLeft, balances } —
      // the label already carries the Elite-doubled amount (Phase 3:
      // active Elite get x2 numeric prizes, server-side).
      const resp: any = await spinApi.spin();
      setSpinsToday(resp?.spinsToday ?? spinsToday + 1);
      if (typeof resp?.spinsLeft === 'number') setSpinsLeft(resp.spinsLeft);
      const prize = resp?.prize || {};
      const label = typeof prize.label === 'string' ? prize.label : 'You won a prize!';
      setResult(label);
      setEliteDoubled(resp?.eliteMultiplier === 2);
      // Refresh session balances from the server's canonical user record.
      if (me?.id) {
        const fresh = await mongoService.getUser(me.id);
        if (fresh) {
          localStorage.setItem('user_session', JSON.stringify({ ...me, ...fresh }));
          window.dispatchEvent(new Event('storage'));
        }
      }
    } catch (e: any) {
      if (e?.status === 409 || /daily spin limit/i.test(sfErr(e))) {
        setSpinsToday(10);
        setSpinsLeft(0);
        setResetAt(Date.now() + msUntilDhakaMidnight(Date.now()));
        setStatusLoaded(true);
      }
      triggerToast({ id: 'spin-fail-' + Date.now(), senderId: 'system', senderName: 'Lucky Spin', senderAvatar: '', type: 'SYSTEM', message: sfErr(e), timestamp: Date.now(), isRead: false } as any);
    } finally {
      // Let the wheel finish its CSS transition before re-enabling.
      setTimeout(() => setSpinning(false), 1800);
    }
  };

  const wheelBg = `conic-gradient(${SEGMENTS.map((s, i) => `${s.color} ${(i / SEGMENTS.length) * 360}deg ${((i + 1) / SEGMENTS.length) * 360}deg`).join(', ')})`;

  const dailyLimitReached = statusLoaded && (spinsToday >= 10 || spinsLeft === 0);
  if (dailyLimitReached) {
    const resetMs = resetAt && resetAt > now ? resetAt - now : msUntilDhakaMidnight(now);
    const resetTime = now + resetMs;
    return (
      <GameClosedPage
        icon="🎡"
        name="Lucky Spin"
        pill="Daily Limit"
        tone="waiting"
        meta={<>Today's limit reached ({Math.min(spinsToday, 10)}/10).{result ? <><br />Last prize: {result}</> : null}<br />Resets {formatDhakaDateTime(resetTime)}</>}
        countdownLabel="Resets in"
        countdown={formatCountdownMs(resetMs)}
        actionLabel="Back to Apps"
        actionTo="/apps"
      />
    );
  }

  return (
    <div className="min-h-screen bg-[#f0f7ff] pb-24 overflow-x-hidden">
      <header className="bg-gradient-to-br from-[#1e3a8a] via-[#2563eb] to-[#1d4ed8] text-white p-4 sm:p-6 pb-16 rounded-b-[2rem] shadow-lg shadow-blue-900/30">
        <div className="max-w-3xl mx-auto flex items-center gap-3">
          <button onClick={() => navigate(-1)} className="p-2.5 bg-white/15 rounded-xl hover:bg-white/25 active:scale-90 transition-all border border-white/20 shrink-0" aria-label="Back">
            <svg width="20" height="20" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M10 19l-7-7m0 0l7-7m-7 7h18" /></svg>
          </button>
          <div>
            <h1 className="text-xl font-black tracking-tight">🎡 Lucky Spin</h1>
            <p className="text-xs text-blue-100 font-medium">20 silver per spin · max 10 spins a day · Silver: 🔘 {me?.silverPoints ?? 0}</p>
          </div>
        </div>
      </header>

      <div className="max-w-3xl mx-auto px-4 sm:px-6 -mt-6">
        <div className="bg-white rounded-2xl border border-[#cfe0f5] p-6 text-center shadow-sm">
          <div className="relative w-64 h-64 mx-auto">
            <div
              className="w-full h-full rounded-full border-8 border-white shadow-xl transition-transform duration-[1800ms] ease-out"
              style={{ background: wheelBg, transform: `rotate(${rotation}deg)` }}
            />
            <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
              <div className="w-16 h-16 bg-white rounded-full border-4 border-[#2563eb] flex items-center justify-center text-2xl shadow-lg">🎡</div>
            </div>
            <div className="absolute -top-1 left-1/2 -translate-x-1/2 text-2xl">▼</div>
          </div>

          <div className="flex flex-wrap justify-center gap-2 mt-5">
            {SEGMENTS.filter((s, i, a) => a.findIndex(x => x.label === s.label) === i).map(s => (
              <span key={s.label} className="text-xs font-black px-2.5 py-1 rounded-full border" style={{ color: s.color, borderColor: s.color + '55', background: s.color + '11' }}>{s.label}</span>
            ))}
          </div>

          <button onClick={handleSpin} disabled={spinning}
            className="mt-6 w-full sm:w-auto px-10 py-3.5 min-h-[44px] bg-[#2563eb] text-white font-black text-base rounded-2xl shadow-lg shadow-blue-900/30 disabled:opacity-50">
            {spinning ? 'Spinning…' : 'SPIN · 20 silver'}
          </button>

          {result && (
            <div className="mt-5 bg-emerald-50 border border-emerald-200 rounded-2xl p-4">
              <p className="text-2xl mb-1">🎉</p>
              <p className="text-base font-black text-emerald-700">{result}</p>
              {eliteDoubled && (
                <p className="text-sm font-black text-amber-700 mt-1">👑 Elite ×2 reward applied — your prize was doubled!</p>
              )}
              <p className="text-sm text-slate-500 mt-1">Spins this session: {spinsToday} / 10 daily max</p>
            </div>
          )}
          <p className="text-xs text-slate-500 mt-4">Prizes are drawn server-side: 60% +10 silver, 25% +50 points, 10% +5 golden, 4% random cosmetic frame, 1% jackpot 500 points. Active Elite members get double numeric prizes (×2).</p>
        </div>
      </div>
    </div>
  );
};

export default LuckySpin;

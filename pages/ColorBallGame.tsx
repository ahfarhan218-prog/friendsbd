import React, { useState, useEffect } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import { gameService } from '../services/gameService';
import { triggerToast } from '../components/NotificationToast';
import { mongoService } from '../services/mongoService';
import { isPremiumActive } from '../services/membership';
import { checkMissionCompletion } from '../utils/missions';
import { CoinArena, SchedulePill, InitialAvatar } from '../components/CoinArena';
import RevealRadar, { hasRevealOf } from '../components/RevealRadar';
import { GameClosedPage, formatCountdownMs, formatDhakaDateTime, msUntilDhakaMidnight } from '../components/GameClosedCard';

// Phase 3 (Elite economy): the daily grab limit is the viewer's own —
// 7/day for active Elite, 5/day for everyone else — read from the fresh
// SERVER profile (isPremiumActive), never from a client constant. The
// server enforces the same limit on every claim; this only renders the
// "Today's Grabs" pips and the count.
const DAILY_LIMIT_FREE = 5;
const DAILY_LIMIT_ELITE = 7;

const getDhakaDate = (): Date => {
  const now = new Date();
  const utc = now.getTime() + now.getTimezoneOffset() * 60000;
  return new Date(utc + 3600000 * 6);
};

// Relative "Claimed … ago" label from a claim timestamp.
const formatClaimedAgo = (timestamp?: number): string => {
  if (!timestamp) return 'Claimed just now';
  const diffMs = Date.now() - timestamp;
  if (diffMs < 60 * 1000) return 'Claimed just now';
  const mins = Math.floor(diffMs / 60000);
  if (mins < 60) return `Claimed ${mins} minute${mins === 1 ? '' : 's'} ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `Claimed ${hours} hour${hours === 1 ? '' : 's'} ago`;
  const days = Math.floor(hours / 24);
  return `Claimed ${days} day${days === 1 ? '' : 's'} ago`;
};

const ColorBallGame: React.FC = () => {
  const navigate = useNavigate();
  const [isActive, setIsActive] = useState(false);
  const [isClaiming, setIsClaiming] = useState(false);
  const [winners, setWinners] = useState<any[]>([]);
  const [currentUser, setCurrentUser] = useState<any>(null);
  const [now, setNow] = useState(new Date());
  const [dailyLimit, setDailyLimit] = useState(DAILY_LIMIT_FREE);
  const [todayCount, setTodayCount] = useState(0);
  // AUDIT-D: window state, refreshed every second like GoldenCoinGame.
  // The old code computed `isGameTime` once per render with no timer,
  // so it went stale — and the `isActive` branch below took priority
  // over the closed branch anyway, so a live ball showed
  // "BALL DETECTED!" + a live COLLECT button after 12 AM.
  const [isOpen, setIsOpen] = useState(() => {
    const h = getDhakaDate().getHours();
    return h >= 17 && h < 24;
  });
  const [forceExpiresAt, setForceExpiresAt] = useState<number | null>(null);
  const [isElite, setIsElite] = useState(false);
  const [hasReveal, setHasReveal] = useState(false);
  const [nextSpawn, setNextSpawn] = useState<number | null>(null);

  const nextOpeningLabel = () => {
    const bdNow = getDhakaDate();
    const next = new Date(bdNow);
    if (bdNow.getHours() >= 17) next.setDate(next.getDate() + 1);
    next.setHours(17, 0, 0, 0);
    const day = next.getDate() === bdNow.getDate() ? 'Today' : 'Tomorrow';
    return `Next opening: ${day}, 5:00 PM BDT (${next.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'short' })})`;
  };

  // Countdown to the next 5:00 PM BDT opening (closed state).
  // `now` ticks every second, so the countdown stays live.
  const nextOpeningCountdown = (() => {
    const bd = new Date(now.getTime() + now.getTimezoneOffset() * 60000 + 3600000 * 6);
    const target = new Date(bd);
    if (bd.getHours() >= 17) target.setDate(target.getDate() + 1);
    target.setHours(17, 0, 0, 0);
    const diffMs = target.getTime() - bd.getTime();
    if (diffMs <= 0) return '00:00:00';
    const h = Math.floor(diffMs / 3600000);
    const m = Math.floor((diffMs % 3600000) / 60000);
    const s = Math.floor((diffMs % 60000) / 1000);
    return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  })();

  // Wallet audit F6/#11: winners come from the server
  // (GET /api/games/winners?type=color) with the REAL apAwarded per
  // claim — never the per-browser localStorage logs, never a hardcoded
  // ×5. The full 20 are kept so the "Recent AP" stat sums real awards.
  const loadWinners = async () => {
    const rows = await gameService.fetchWinners('color');
    setWinners(rows);
  };

  useEffect(() => {
    try {
      const saved = localStorage.getItem('user_session');
      if (saved) {
        const u = JSON.parse(saved);
        setCurrentUser(u);
        checkMissionCompletion(u, 'play_game').catch(() => {});
        setDailyLimit(isPremiumActive(u) ? DAILY_LIMIT_ELITE : DAILY_LIMIT_FREE);
        setIsElite(isPremiumActive(u));
        setHasReveal(hasRevealOf(u, 'color_ball'));
        // Fresh server profile wins for the limit + today's count (an
        // expired Elite falls back to 5; the counter resets daily
        // server-side, so a stale lastDailyReset means 0 today).
        if (u.id) {
          mongoService.getUser(u.id).then((fresh) => {
            if (!fresh) return;
            setDailyLimit(isPremiumActive(fresh) ? DAILY_LIMIT_ELITE : DAILY_LIMIT_FREE);
            setIsElite(isPremiumActive(fresh));
            setHasReveal(hasRevealOf(fresh, 'color_ball'));
            const bd = getDhakaDate();
            const bdKey = `${bd.getFullYear()}-${String(bd.getMonth() + 1).padStart(2, '0')}-${String(bd.getDate()).padStart(2, '0')}`;
            setTodayCount(fresh.lastDailyReset === bdKey ? (fresh.dailyColorBalls || 0) : 0);
          }).catch(() => {});
        }
      }
    } catch (e) {}

    gameService.initSpawner();
    setIsActive(gameService.checkActiveCoin('color'));
    setForceExpiresAt(gameService.getForceExpiresAt('color'));
    loadWinners();

    // Re-check the window every second so the page flips to closed at
    // midnight on its own (same pattern as GoldenCoinGame).
    const clock = setInterval(() => {
      const h = getDhakaDate().getHours();
      setIsOpen(h >= 17 && h < 24);
      setNow(new Date());
      setNextSpawn(gameService.getNextSpawnTime('color'));
    }, 1000);
    setNextSpawn(gameService.getNextSpawnTime('color'));

    const onDrop = (e: any) => { if (e.detail.type === 'color') { setIsActive(true); setForceExpiresAt(e.detail.forceOpen && Number(e.detail.forceExpiresAt) > Date.now() ? Number(e.detail.forceExpiresAt) : null); } };
    const onClaim = () => {
      setIsActive(false);
      setForceExpiresAt(null);
      loadWinners();
      // AUDIT-B4: a ball was just claimed server-side — re-check the play_game
      // mission now (the mount-time check runs before any claim exists, so it
      // can never verify). This event also fires for other users' claims, but
      // the server verifies the caller's own claim record, so an unverified
      // call is silent and the toast fires only on confirmation.
      try {
        const saved = localStorage.getItem('user_session');
        if (saved) checkMissionCompletion(JSON.parse(saved), 'play_game').catch(() => {});
      } catch (e) {}
    };
    const onStateUpdated = (e: any) => { if (e.detail?.type === 'color') { setIsActive(e.detail.active); setForceExpiresAt(e.detail.active && e.detail.forceOpen && Number(e.detail.forceExpiresAt) > Date.now() ? Number(e.detail.forceExpiresAt) : null); } };

    window.addEventListener('coin-dropped', onDrop);
    window.addEventListener('color-claimed', onClaim);
    window.addEventListener('coin-state-updated', onStateUpdated);

    return () => {
      clearInterval(clock);
      window.removeEventListener('coin-dropped', onDrop);
      window.removeEventListener('color-claimed', onClaim);
      window.removeEventListener('coin-state-updated', onStateUpdated);
    };
  }, []);

  const eventOpen = isOpen || (isActive && !!forceExpiresAt && forceExpiresAt > Date.now());

  const handleGrab = async () => {
    if (isClaiming || !isActive) return;
    // AUDIT-D: refuse outside 5 PM–12 AM BDT, same as Golden Coin.
    // (The server also rejects the claim and expires live balls.)
    if (!eventOpen) {
      triggerToast({
        id: 'color-closed-' + Date.now(), senderId: 'system', senderName: 'System',
        senderAvatar: 'https://picsum.photos/seed/sys/100', type: 'SYSTEM',
        message: 'Event closed — Color Balls drop daily 5:00 PM to 12:00 AM BDT.',
        timestamp: Date.now(), isRead: false
      });
      return;
    }
    setIsClaiming(true);
    if (!currentUser) { setIsClaiming(false); return; }
    const claimer = currentUser;
    const result = await gameService.claimColorBall(claimer.id, claimer.username || claimer.name, claimer.avatar);
    if (result.success) {
      // Today's count + limit come from the server claim response.
      if (typeof result.dailyCount === 'number') setTodayCount(result.dailyCount);
      if (typeof result.dailyGrabLimit === 'number') setDailyLimit(result.dailyGrabLimit);
      triggerToast({
        id: 'color-win-' + Date.now(), senderId: 'system', senderName: 'System',
        senderAvatar: 'https://picsum.photos/seed/sys/100', type: 'REWARD',
        message: result.msg, timestamp: Date.now(), isRead: false
      });

      mongoService.addActivity({
        id: 'act_' + Date.now(),
        time: new Date().toLocaleTimeString([], { hour12: true, hour: '2-digit', minute: '2-digit' }),
        username: claimer.username || claimer.name,
        msg: `grabbed a Color Ball!`,
        timestamp: Date.now(),
        link: `/colorball`
      });
    } else {
      // Sync the pips from the failed claim too (a daily-limit 429
      // carries the real count/limit), and show the clean friendly
      // message as a toast like the other coin games — never a raw
      // alert() with technical text.
      if (typeof result.dailyCount === 'number') setTodayCount(result.dailyCount);
      if (typeof result.dailyGrabLimit === 'number') setDailyLimit(result.dailyGrabLimit);
      triggerToast({
        id: 'color-fail-' + Date.now(), senderId: 'system', senderName: 'System',
        senderAvatar: 'https://picsum.photos/seed/sys/100', type: 'SYSTEM',
        message: result.msg || 'Color Ball claim failed — no ball was added.', timestamp: Date.now(), isRead: false
      });
    }
    setIsClaiming(false);
    setIsActive(false);
  };

  if (!eventOpen || todayCount >= dailyLimit) {
    const limitReached = eventOpen && todayCount >= dailyLimit;
    const resetMs = msUntilDhakaMidnight(now.getTime());
    return (
      <GameClosedPage
        icon="🌈"
        iconClassName="bg-gradient-to-br from-[#fecdd3] via-[#fde68a] to-[#93c5fd]"
        name="Color Ball"
        pill={limitReached ? 'Daily Limit' : 'Closed'}
        tone={limitReached ? 'waiting' : 'closed'}
        meta={limitReached
          ? <>Daily 5:00 PM – 12:00 AM BDT<br />Today's limit reached ({todayCount}/{dailyLimit}). Resets {formatDhakaDateTime(now.getTime() + resetMs)}</>
          : <>Daily 5:00 PM – 12:00 AM BDT<br />{nextOpeningLabel()}</>}
        countdownLabel={limitReached ? 'Resets in' : 'Opens in'}
        countdown={limitReached ? formatCountdownMs(resetMs) : nextOpeningCountdown}
        actionLabel="View Leaderboard"
        actionTo="/color-ball-leaderboard"
      />
    );
  }

  return (
    <div className="min-h-screen bg-[#f0f7ff] pb-4 sm:pb-32 overflow-x-hidden">
      <style>{`
        @keyframes float { 0%,100%{transform:translateY(0)} 50%{transform:translateY(-10px)} }
        @keyframes shimmer { 0%{background-position:-200%} 100%{background-position:200%} }
        @keyframes pulse-glow { 0%,100%{box-shadow:0 0 20px rgba(37, 99, 235,0.3)} 50%{box-shadow:0 0 40px rgba(37, 99, 235,0.6)} }
        .color-card { background:#ffffff; border:1px solid #cfe0f5; border-radius:24px; backdrop-filter:blur(12px); transition:all .3s; }
        .color-card:hover { border-color:rgba(37, 99, 235,0.3); }
      `}</style>

      {/* HEADER — dark purple arena, as in the preview (the old light blue
          wash never looked like the preview's dark purple arena). */}
      <header className="relative bg-gradient-to-b from-[#1b1440] via-[#251a56] to-[#120b33] pt-6 sm:pt-12 pb-16 sm:pb-28 px-3 sm:px-6 overflow-hidden shrink-0">
        <div className="absolute top-0 left-1/4 w-96 h-96 bg-rose-400/10 rounded-full blur-[100px] pointer-events-none" />
        <div className="absolute bottom-0 right-1/4 w-72 h-72 bg-violet-400/10 rounded-full blur-[80px] pointer-events-none" />
        <div className="absolute top-10 right-1/3 w-56 h-56 bg-amber-400/10 rounded-full blur-[90px] pointer-events-none" />

        <div className="relative z-10 flex justify-between items-center mb-8 max-w-4xl mx-auto">
          <button onClick={() => navigate('/apps')} className="p-3 bg-white/10 rounded-2xl active:scale-90 border border-white/15 hover:bg-white/20 transition-all">
            <svg className="w-6 h-6 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M15 19l-7-7 7-7"/></svg>
          </button>
          <div className="text-center">
            <h2 className="text-xl sm:text-3xl font-black uppercase tracking-tighter italic text-white">Color Ball</h2>
            <p className="text-sm font-black uppercase tracking-widest text-violet-300">Nightly Canvas Event</p>
          </div>
          <Link to="/color-ball-leaderboard" className="p-3 bg-white/10 rounded-2xl active:scale-90 border border-white/15 hover:bg-white/20 transition-all group">
            <span className="text-sm font-black text-violet-300">🏆</span>
          </Link>
        </div>

        <div className="relative z-10 flex w-full flex-col items-center max-w-lg mx-auto">
          <SchedulePill label="Daily 5:00 PM – 12:00 AM BDT" />
          {/* AUDIT-D: the closed branch must come FIRST. The old order
              (`isActive` first) let a live ball show "BALL DETECTED!"
              + a live COLLECT button after 12 AM. */}
          {!eventOpen ? (
            <CoinArena game="color" state="closed" title="Studio Closed" sub={nextOpeningLabel()} countdown={nextOpeningCountdown}>
              <button type="button" className="ca-grab" disabled>
                Opens 5:00 PM BDT
              </button>
            </CoinArena>
          ) : isActive ? (
            <CoinArena game="color" state="live" title="BALL DETECTED!" sub="Tap to claim your color">
              <button type="button" onClick={handleGrab} disabled={isClaiming} className="ca-grab">
                {isClaiming ? 'Collecting...' : 'Collect Ball Now'}
              </button>
            </CoinArena>
          ) : (
            <CoinArena game="color" state="waiting" title="Awaiting Color…" sub="A new ball drops every 10–15 minutes.">
              <RevealRadar variant="arena"
                gameLabel="Color Ball" icon="🎨"
                eventOpen={eventOpen} isActive={isActive} nextSpawn={nextSpawn}
                isElite={isElite} hasReveal={hasReveal}
                dropText="Drops every 10–15 min"
              />
              <div className="relative z-10 flex flex-wrap justify-center gap-1.5 mt-4">
                {[1, 2, 3].map(i => <motion.div key={i} animate={{ opacity: [0.2, 1, 0.2], scale: [0.8, 1.2, 0.8] }} transition={{ repeat: Infinity, duration: 1.5, delay: i * 0.3 }} className="w-2 h-2 bg-blue-400 rounded-full shadow-[0_0_8px_#f43f5e]" />)}
              </div>
            </CoinArena>
          )}
        </div>
      </header>

      <div className="px-4 -mt-4 space-y-3 relative z-10 max-w-lg mx-auto">
        {/* TODAY'S GRABS — Phase 3: pip count is the viewer's own daily
            limit (7 for active Elite, 5 otherwise) from the server
            profile; filled pips are today's server-confirmed grabs. */}
        <div className="color-card p-4 text-center">
          <p className="text-xs font-black uppercase tracking-[0.25em] text-blue-700 mb-2">Today's Grabs</p>
          <div className="flex flex-wrap items-center justify-center gap-2 mb-2">
            {Array.from({ length: dailyLimit }).map((_, i) => (
              <div
                key={i}
                className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-black border-2 ${
                  i < todayCount
                    ? 'bg-blue-500 border-blue-400 text-white shadow-[0_0_12px_rgba(37,99,235,0.5)]'
                    : 'bg-blue-50 border-[#cfe0f5] text-slate-400'
                }`}
              >
                {i < todayCount ? '🎨' : '○'}
              </div>
            ))}
          </div>
          <p className="text-xs font-black uppercase tracking-widest text-slate-500">
            {todayCount >= dailyLimit ? '⛔ Daily Limit Reached' : `${dailyLimit - todayCount} grab${dailyLimit - todayCount !== 1 ? 's' : ''} remaining today`}
          </p>
        </div>


        {/* STATS ROW — Rank is hidden: no server rank exists for Color Ball
            (the old literal "#—" was a placeholder, never a real value). */}
        <div className="grid grid-cols-2 gap-2">
          {[
            { icon: '🎨', label: 'My Balls', value: currentUser?.colorBalls || 0, color: 'from-blue-50 to-blue-50 border-[#cfe0f5]' },
            // "Recent AP" sums the REAL apAwarded of the last 20 server
            // claims (Elite pays double) — the old ×5 on per-browser
            // logs was wrong for Elite and counted only this browser.
            { icon: '⚡', label: 'Recent AP', value: `+${winners.reduce((s, w) => s + (typeof w.apAwarded === 'number' ? w.apAwarded : 0), 0)}`, color: 'from-blue-50 to-blue-50 border-[#cfe0f5]' },
          ].map(s => (
            <div key={s.label} className={`bg-gradient-to-br ${s.color} border rounded-2xl p-3 text-center`}>
              <span className="text-lg block mb-0.5">{s.icon}</span>
              <p className="text-sm sm:text-lg font-black text-slate-900">{s.value}</p>
              <p className="text-xs text-slate-500 font-bold uppercase tracking-wider">{s.label}</p>
            </div>
          ))}
        </div>

        {/* RECENT WINNERS */}
        <div className="color-card p-4 sm:p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h4 className="text-sm font-black text-slate-900 uppercase tracking-wider flex items-center gap-2">
              <span className="w-1.5 h-1.5 rounded-full bg-blue-500 animate-pulse" />
              Recent Painters
            </h4>
            <span className="text-xs font-bold text-slate-500 bg-blue-50 px-2 py-1 rounded-full">{winners.length} claims</span>
          </div>
          <div className="space-y-2">
            {winners.length > 0 ? winners.slice(0, 5).map((w, idx) => (
              <motion.div
                key={idx} initial={{ opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: idx * 0.05 }}
                className="flex items-center justify-between p-3 bg-blue-50 border border-[#cfe0f5] rounded-2xl hover:bg-blue-100 hover:border-blue-500/30 transition-all group"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <InitialAvatar name={w.username || 'Someone'} className="group-hover:scale-105 transition-transform" />
                  <div className="min-w-0">
                    <p className="text-sm font-black text-slate-900 group-hover:text-blue-700 transition-colors truncate">
                      {w.userId === currentUser?.id ? 'You' : w.username}
                    </p>
                    <p className="text-xs font-bold text-slate-500">{formatClaimedAgo(w.createdAt)}</p>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="text-xs font-black text-blue-600 bg-blue-500/10 border border-blue-500/20 px-2 py-1 rounded-lg">🎨+1</span>
                  {typeof w.apAwarded === 'number' && (
                    <span className="text-xs font-black text-amber-700 bg-amber-500/10 border border-amber-500/20 px-2 py-1 rounded-lg">+{w.apAwarded} AP</span>
                  )}
                </div>
              </motion.div>
            )) : (
              <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="text-center py-10">
                <div className="text-4xl mb-3 opacity-30">🎨</div>
                <p className="text-sm font-black text-slate-500 uppercase tracking-widest">No recent activity</p>
              </motion.div>
            )}
          </div>
        </div>

        {/* PROTOCOL NOTE */}
        <div className="color-card p-4 sm:p-6 text-center relative overflow-hidden">
          <div className="absolute -bottom-10 -right-10 w-48 h-48 bg-blue-600/10 rounded-full blur-3xl pointer-events-none" />
          <div className="absolute -top-10 -left-10 w-32 h-32 bg-blue-600/10 rounded-full blur-3xl pointer-events-none" />
          <div className="relative z-10">
            <p className="text-xs font-black text-blue-700 uppercase tracking-[0.3em] mb-3 drop-shadow-md">Protocol Note</p>
            <p className="text-sm font-medium text-slate-600 leading-relaxed">
              Color balls spawn randomly every <span className="text-blue-700 font-bold">10-15 minutes</span> between{' '}
              <span className="text-rose-600 font-bold">5:00 PM — 12:00 AM</span>.
              Be quick to expand your canvas!
            </p>
          </div>
          <Link to="/color-ball-leaderboard" className="mt-4 inline-flex items-center gap-2 px-4 py-2.5 bg-gradient-to-r from-[#2563eb] to-[#1e3a8a] text-white font-black text-sm rounded-xl uppercase tracking-wider hover:scale-105 transition-all shadow-lg shadow-blue-900/30">
            🏆 View Leaderboard
          </Link>
        </div>
      </div>
    </div>
  );
};

export default ColorBallGame;

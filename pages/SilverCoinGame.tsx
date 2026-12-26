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

const SilverCoinGame: React.FC = () => {
  const navigate = useNavigate();
  const [isActive, setIsActive] = useState(false);
  const [isClaiming, setIsClaiming] = useState(false);
  const [winners, setWinners] = useState<any[]>([]);
  const [currentUser, setCurrentUser] = useState<any>(null);
  const [now, setNow] = useState(new Date());
  const [dailyLimit, setDailyLimit] = useState(DAILY_LIMIT_FREE);
  const [todayCount, setTodayCount] = useState(0);
  const [forceExpiresAt, setForceExpiresAt] = useState<number | null>(null);
  const [isElite, setIsElite] = useState(false);
  const [hasReveal, setHasReveal] = useState(false);
  const [nextSpawn, setNextSpawn] = useState<number | null>(null);

  const bdNow = getDhakaDate();
  const hours = bdNow.getHours();
  const isGameTime = (hours >= 10 && hours < 15) || (isActive && !!forceExpiresAt && forceExpiresAt > Date.now());

  // Wallet audit F6/#11: winners come from the server
  // (GET /api/games/winners?type=silver) with the REAL apAwarded per
  // claim — never the per-browser localStorage logs, never a hardcoded
  // AP chip. One row = one claimed coin.
  const loadWinners = async () => {
    const rows = await gameService.fetchWinners('silver');
    setWinners(rows.slice(0, 5));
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
        setHasReveal(hasRevealOf(u, 'silver_coin'));
        // Fresh server profile wins for the limit + today's count (an
        // expired Elite falls back to 5; the counter resets daily
        // server-side, so a stale lastDailyReset means 0 today).
        if (u.id) {
          mongoService.getUser(u.id).then((fresh) => {
            if (!fresh) return;
            setDailyLimit(isPremiumActive(fresh) ? DAILY_LIMIT_ELITE : DAILY_LIMIT_FREE);
            setIsElite(isPremiumActive(fresh));
            setHasReveal(hasRevealOf(fresh, 'silver_coin'));
            const bd = getDhakaDate();
            const bdKey = `${bd.getFullYear()}-${String(bd.getMonth() + 1).padStart(2, '0')}-${String(bd.getDate()).padStart(2, '0')}`;
            setTodayCount(fresh.lastDailyReset === bdKey ? (fresh.dailySilverPoints || 0) : 0);
          }).catch(() => {});
        }
      }
    } catch (e) {}

    gameService.initSpawner();
    setIsActive(gameService.checkActiveCoin('silver'));
    setForceExpiresAt(gameService.getForceExpiresAt('silver'));
    loadWinners();

    // Tick every second so the closed-state countdown stays live.
    const clock = setInterval(() => { setNow(new Date()); setNextSpawn(gameService.getNextSpawnTime('silver')); }, 1000);
    setNextSpawn(gameService.getNextSpawnTime('silver'));

    const onDrop = (e: any) => { if (e.detail.type === 'silver') { setIsActive(true); setForceExpiresAt(e.detail.forceOpen && Number(e.detail.forceExpiresAt) > Date.now() ? Number(e.detail.forceExpiresAt) : null); } };
    const onClaim = () => {
      setIsActive(false);
      setForceExpiresAt(null);
      loadWinners();
      // AUDIT-B4: a coin was just claimed server-side — re-check the play_game
      // mission now (the mount-time check runs before any claim exists, so it
      // can never verify). This event also fires for other users' claims, but
      // the server verifies the caller's own claim record, so an unverified
      // call is silent and the toast fires only on confirmation.
      try {
        const saved = localStorage.getItem('user_session');
        if (saved) checkMissionCompletion(JSON.parse(saved), 'play_game').catch(() => {});
      } catch (e) {}
    };
    const onStateUpdated = (e: any) => { if (e.detail?.type === 'silver') { setIsActive(e.detail.active); setForceExpiresAt(e.detail.active && e.detail.forceOpen && Number(e.detail.forceExpiresAt) > Date.now() ? Number(e.detail.forceExpiresAt) : null); } };

    window.addEventListener('coin-dropped', onDrop);
    window.addEventListener('silver-claimed', onClaim);
    window.addEventListener('coin-state-updated', onStateUpdated);

    return () => {
      clearInterval(clock);
      window.removeEventListener('coin-dropped', onDrop);
      window.removeEventListener('silver-claimed', onClaim);
      window.removeEventListener('coin-state-updated', onStateUpdated);
    };
  }, []);

  const handleGrab = async () => {
    if (isClaiming || !isActive) return;
    setIsClaiming(true);
    if (!currentUser) { setIsClaiming(false); return; }
    const claimer = currentUser;
    const result = await gameService.claimSilverCoin(claimer.id, claimer.username || claimer.name, claimer.avatar);
    if (result.success) {
      // Today's count + limit come from the server claim response.
      if (typeof result.dailyCount === 'number') setTodayCount(result.dailyCount);
      if (typeof result.dailyGrabLimit === 'number') setDailyLimit(result.dailyGrabLimit);
      triggerToast({
        id: 'silver-win-' + Date.now(), senderId: 'system', senderName: 'System',
        senderAvatar: 'https://picsum.photos/seed/sys/100', type: 'REWARD',
        message: result.msg, timestamp: Date.now(), isRead: false
      });

      mongoService.addActivity({
        id: 'act_' + Date.now(),
        time: new Date().toLocaleTimeString([], { hour12: true, hour: '2-digit', minute: '2-digit' }),
        username: claimer.username || claimer.name,
        msg: `grabbed a Silver Coin!`,
        timestamp: Date.now(),
        link: `/silver-game`
      });
    } else {
      // Sync the pips from the failed claim too (a daily-limit 429
      // carries the real count/limit), then say what happened: the old
      // code showed nothing, so a failed grab looked exactly like a
      // grab whose +1 never landed.
      if (typeof result.dailyCount === 'number') setTodayCount(result.dailyCount);
      if (typeof result.dailyGrabLimit === 'number') setDailyLimit(result.dailyGrabLimit);
      triggerToast({
        id: 'silver-fail-' + Date.now(), senderId: 'system', senderName: 'System',
        senderAvatar: 'https://picsum.photos/seed/sys/100', type: 'REWARD',
        message: result.msg || 'Silver claim failed — no coin was added.', timestamp: Date.now(), isRead: false
      });
    }
    setIsClaiming(false);
    setIsActive(false);
  };

  // Countdown to the next 10:00 AM BDT opening (closed state).
  // `now` ticks every second, so the countdown stays live.
  const nextOpening = (() => {
    const bd = new Date(now.getTime() + now.getTimezoneOffset() * 60000 + 3600000 * 6);
    const target = new Date(bd);
    if (bd.getHours() >= 10) target.setDate(target.getDate() + 1);
    target.setHours(10, 0, 0, 0);
    const diffMs = target.getTime() - bd.getTime();
    if (diffMs <= 0) return '00:00:00';
    const h = Math.floor(diffMs / 3600000);
    const m = Math.floor((diffMs % 3600000) / 60000);
    const s = Math.floor((diffMs % 60000) / 1000);
    return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  })();
  const nextOpeningDay = (() => {
    const bd = new Date(now.getTime() + now.getTimezoneOffset() * 60000 + 3600000 * 6);
    return bd.getHours() >= 10 ? 'Tomorrow' : 'Today';
  })();

  if (!isGameTime || todayCount >= dailyLimit) {
    const limitReached = isGameTime && todayCount >= dailyLimit;
    const resetMs = msUntilDhakaMidnight(now.getTime());
    return (
      <GameClosedPage
        icon="🪙"
        iconClassName="bg-gradient-to-br from-[#f1f5f9] to-[#cbd5e1]"
        name="Silver Rush"
        pill={limitReached ? 'Daily Limit' : 'Closed'}
        tone={limitReached ? 'waiting' : 'closed'}
        meta={limitReached
          ? <>Daily 10:00 AM – 3:00 PM BDT<br />Today's limit reached ({todayCount}/{dailyLimit}). Resets {formatDhakaDateTime(now.getTime() + resetMs)}</>
          : <>Daily 10:00 AM – 3:00 PM BDT<br />Next opening: {nextOpeningDay}, 10:00 AM BDT</>}
        countdownLabel={limitReached ? 'Resets in' : 'Opens in'}
        countdown={limitReached ? formatCountdownMs(resetMs) : nextOpening}
        actionLabel="View Leaderboard"
        actionTo="/silver-leaderboard"
      />
    );
  }

  return (
    <div className="min-h-screen bg-transparent font-inter pb-4 sm:pb-32 overflow-x-hidden">
      {/* HEADER SECTION — dark icy-cyan arena, as in the preview (the old
          light cyan header never looked like the preview's dark arena). */}
      <header className="relative bg-gradient-to-b from-[#0b2233] via-[#0f2f47] to-[#0a1826] border-b border-cyan-500/20 pt-6 pb-16 sm:pt-12 sm:pb-24 px-3 sm:px-6 rounded-b-[4rem] shadow-xl overflow-hidden shrink-0">
        <div className="absolute top-0 left-0 p-32 bg-cyan-400/20 rounded-full blur-3xl -ml-16 -mt-16 pointer-events-none" />
        <div className="absolute bottom-0 right-0 p-24 bg-sky-400/20 rounded-full blur-2xl -mr-16 pointer-events-none" />
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-72 h-72 bg-white/60 rounded-full blur-3xl pointer-events-none" />

        <div className="relative z-10 flex justify-between items-center mb-4 sm:mb-8">
           <button onClick={() => navigate('/apps')} className="p-3 bg-white/10 rounded-2xl active:scale-90 border border-white/15 hover:bg-white/20 transition-colors">
              <svg className="w-6 h-6 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M15 19l-7-7 7-7"/></svg>
           </button>
           <div className="text-center">
             <h2 className="text-xl sm:text-2xl font-black uppercase tracking-tighter italic text-cyan-300">Silver Rush</h2>
             <p className="text-sm font-black uppercase tracking-widest text-slate-400">High Frequency Event</p>
           </div>
           <Link to="/silver-leaderboard" className="p-3 bg-white/10 text-cyan-300 rounded-2xl active:scale-90 border border-white/15 hover:bg-white/20 transition-all shadow-lg">
              <span className="text-sm font-black">🥈</span>
           </Link>
        </div>

        <div className="relative z-10 flex flex-col items-center">
            <SchedulePill label="Daily 10:00 AM – 3:00 PM BDT" />
            {isActive ? (
              <CoinArena game="silver" state="live" title="SILVER DETECTED!" sub="Collect fast — silver runs out quickly.">
                <button type="button" onClick={handleGrab} disabled={isClaiming} className="ca-grab">
                  {isClaiming ? 'Collecting...' : 'Collect Silver Now'}
                </button>
              </CoinArena>
            ) : isGameTime ? (
              <CoinArena game="silver" state="waiting" title="Scanning…" sub="Scanning local nodes…">
                <RevealRadar variant="arena"
                  gameLabel="Silver Coin" icon="🥈"
                  eventOpen={isGameTime} isActive={isActive} nextSpawn={nextSpawn}
                  isElite={isElite} hasReveal={hasReveal}
                  dropText="Drops every 10–15 min"
                />
                <div className="relative z-10 flex flex-wrap justify-center gap-1.5 mt-4">
                  {[1, 2, 3].map(i => <motion.div key={i} animate={{ opacity: [0.2, 1, 0.2] }} transition={{ repeat: Infinity, duration: 1.5, delay: i * 0.2 }} className="w-1.5 h-1.5 bg-cyan-400 rounded-full shadow-[0_0_5px_#22d3ee]" />)}
                </div>
              </CoinArena>
            ) : (
              <CoinArena game="silver" state="closed" title="Game Closed" sub={`Next opening: ${nextOpeningDay}, 10:00 AM BDT`} countdown={nextOpening}>
                <button type="button" className="ca-grab" disabled>
                  Opens 10:00 AM BDT
                </button>
              </CoinArena>
            )}
        </div>
      </header>

      <div className="px-4 -mt-4 space-y-3 relative z-10 max-w-lg mx-auto">
         {/* TODAY'S GRABS — Phase 3: pip count is the viewer's own daily
             limit (7 for active Elite, 5 otherwise) from the server
             profile; filled pips are today's server-confirmed grabs. */}
         <div className="bg-white/90 backdrop-blur-xl p-4 rounded-[2rem] shadow-xl border border-cyan-200 text-center">
           <p className="text-xs font-black uppercase tracking-[0.25em] text-cyan-700 mb-2">Today's Grabs</p>
           <div className="flex flex-wrap items-center justify-center gap-2 mb-2">
             {Array.from({ length: dailyLimit }).map((_, i) => (
               <div
                 key={i}
                 className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-black border-2 ${
                   i < todayCount
                     ? 'bg-cyan-400 border-cyan-300 text-white shadow-[0_0_12px_rgba(34,211,238,0.6)]'
                     : 'bg-cyan-50 border-cyan-200 text-slate-400'
                 }`}
               >
                 {i < todayCount ? '🥈' : '○'}
               </div>
             ))}
           </div>
           <p className="text-xs font-black uppercase tracking-widest text-slate-500">
             {todayCount >= dailyLimit ? '⛔ Daily Limit Reached' : `${dailyLimit - todayCount} grab${dailyLimit - todayCount !== 1 ? 's' : ''} remaining today`}
           </p>
         </div>


         {/* RECENT WINNERS */}
         <div className="bg-white/90 backdrop-blur-xl p-4 sm:p-8 rounded-[3rem] shadow-xl border border-cyan-200 space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-black text-slate-900 uppercase tracking-tighter italic mb-2">Recent Silver Hunters</h4>
              <span className="text-xs font-bold text-slate-500 bg-cyan-50 px-2 py-1 rounded-full">{winners.length} claims</span>
            </div>
            <div className="space-y-3">
               {winners.length > 0 ? winners.map((w, idx) => (
                  <div key={idx} className="flex items-center justify-between p-3 bg-cyan-50/60 border border-cyan-100 rounded-2xl hover:bg-cyan-50 hover:border-cyan-400/30 transition-all group">
                     <div className="flex flex-wrap items-center gap-3 min-w-0">
                        <InitialAvatar name={w.username || 'Someone'} className="group-hover:scale-105 transition-transform" />
                        <div className="min-w-0">
                           <p className="text-sm font-black text-slate-900 group-hover:text-cyan-700 transition-colors truncate">
                             {w.userId === currentUser?.id ? 'You' : w.username}
                           </p>
                           <p className="text-xs font-bold text-slate-500">
                              {formatClaimedAgo(w.createdAt)}
                           </p>
                        </div>
                     </div>
                     <div className="flex flex-col items-end gap-1 shrink-0">
                        <span className="text-xs sm:text-sm font-black text-cyan-700 bg-cyan-500/10 border border-cyan-500/20 px-2 py-0.5 rounded-lg shadow-[0_0_10px_rgba(34,211,238,0.1)]">+1 Coin</span>
                        {typeof w.apAwarded === 'number' && (
                          <span className="text-sm font-black text-blue-600 bg-blue-500/10 border border-blue-500/20 px-2 py-0.5 rounded-lg">+{w.apAwarded} AP</span>
                        )}
                     </div>
                  </div>
               )) : (
                  <p className="text-xs sm:text-sm text-center text-slate-500 uppercase font-black py-3 sm:py-6">No recent activity</p>
               )}
            </div>
         </div>

         {/* PROTOCOL NOTE */}
         <div className="bg-white rounded-[2.5rem] p-4 sm:p-8 text-center relative overflow-hidden shadow-2xl border border-[#cfe0f5]">
            <div className="absolute -top-10 -left-10 w-48 h-48 bg-cyan-500/10 rounded-full blur-3xl pointer-events-none" />
            <div className="relative z-10">
               <p className="text-xs sm:text-sm font-black text-cyan-700 uppercase tracking-[0.3em] mb-3 drop-shadow-md">Protocol Note</p>
               <p className="text-sm font-medium text-slate-600 leading-relaxed">
                  Silver coins spawn randomly every <span className="text-slate-900 font-bold">10-15 minutes</span> between <span className="text-cyan-700 font-bold">10:00 AM and 3:00 PM</span>. They are common, but highly competitive.
                  Maintain low latency for optimal performance.
               </p>
               <Link to="/silver-leaderboard" className="mt-4 inline-flex items-center gap-2 px-4 py-2.5 bg-gradient-to-r from-cyan-500 to-sky-600 text-white font-black text-sm rounded-xl uppercase tracking-wider hover:scale-105 transition-all shadow-lg shadow-cyan-900/30">
                 View Leaderboard
               </Link>
            </div>
         </div>
      </div>
    </div>
  );
};

export default SilverCoinGame;

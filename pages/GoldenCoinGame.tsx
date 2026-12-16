import React, { useState, useEffect } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import { gameService } from '../services/gameService';
import { triggerToast } from '../components/NotificationToast';
import { mongoService } from '../services/mongoService';
import { isPremiumActive } from '../services/membership';
import { checkMissionCompletion } from '../utils/missions';
import { unlockAchievement } from '../utils/achievements';
import { CoinArena, SchedulePill, InitialAvatar } from '../components/CoinArena';

// Phase 3 (Elite economy): the daily grab limit is the viewer's own —
// 7/day for active Elite, 5/day for everyone else — read from the fresh
// SERVER profile (isPremiumActive), never from a client constant. The
// server enforces the same limit on every claim; this only renders the
// pips and the UX guard.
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

const GoldenCoinGame: React.FC = () => {
  const navigate = useNavigate();
  const [isActive, setIsActive] = useState(false);
  const [isClaiming, setIsClaiming] = useState(false);
  const [serverTime, setServerTime] = useState(new Date());
  const [status, setStatus] = useState<'IDLE' | 'SEARCHING'>('IDLE');
  const [isOpen, setIsOpen] = useState(false);
  const [forceExpiresAt, setForceExpiresAt] = useState<number | null>(null);
  const [nextSpawn, setNextSpawn] = useState<number | null>(null);
  const [isPremium, setIsPremium] = useState(false);
  const [hasReveal, setHasReveal] = useState(false);
  const [todayGrabs, setTodayGrabs] = useState(0);
  const [dailyLimit, setDailyLimit] = useState(DAILY_LIMIT_FREE);
  const [currentUser, setCurrentUser] = useState<any>(null);
  const [justGrabbed, setJustGrabbed] = useState(false);
  const [grabbers, setGrabbers] = useState<any[]>([]);
  // AP awarded by the last successful grab, from the server claim
  // response — the just-grabbed arena copy renders this, never a
  // hardcoded +10 (wrong for Elite, who get +20).
  const [lastApAwarded, setLastApAwarded] = useState<number | null>(null);

  const refreshTodayGrabs = (uid: string) => {
    const count = gameService.getTodayGrabCount(uid);
    setTodayGrabs(count);
  };

  // Last 5 grabbers — Wallet audit F6/#11: server-side winners list
  // (GET /api/games/winners?type=golden) with the REAL apAwarded per
  // claim, newest first. The old per-browser localStorage log showed
  // each visitor only their own browser's grabs.
  const loadGrabbers = async () => {
    const rows = await gameService.fetchWinners('golden');
    setGrabbers(rows.slice(0, 5));
  };

  useEffect(() => {
    let uid = '';
    try {
      const saved = localStorage.getItem('user_session');
      if (saved) {
        const u = JSON.parse(saved);
        setCurrentUser(u);
        uid = u.id || '';
        checkMissionCompletion(u, 'play_game').catch(() => {});
        setIsPremium(isPremiumActive(u));
        setDailyLimit(isPremiumActive(u) ? DAILY_LIMIT_ELITE : DAILY_LIMIT_FREE);
        setHasReveal(!!(u.goldenRevealUntil && u.goldenRevealUntil > Date.now()));
        refreshTodayGrabs(uid);
        // Fresh server profile wins over the session cache for the
        // Elite flag + grab limit (an expired Elite falls back to 5).
        if (uid) {
          mongoService.getUser(uid).then((fresh) => {
            if (!fresh) return;
            setIsPremium(isPremiumActive(fresh));
            setDailyLimit(isPremiumActive(fresh) ? DAILY_LIMIT_ELITE : DAILY_LIMIT_FREE);
          }).catch(() => {});
        }
      }
    } catch (e) {}

    loadGrabbers();

    const checkOpen = () => {
      const bdNow = getDhakaDate();
      const hours = bdNow.getHours();
      // Open from 5 PM (17) to midnight (< 24)
      setIsOpen(hours >= 17 && hours < 24);
    };
    checkOpen();

    // Start the simulated backend engine
    gameService.initSpawner();

    setIsActive(gameService.checkActiveCoin('gold'));
    setForceExpiresAt(gameService.getForceExpiresAt('gold'));

    // Update digital clock and radar
    const clock = setInterval(() => {
      setServerTime(new Date());
      checkOpen();
      setNextSpawn(gameService.getNextSpawnTime('gold'));
    }, 1000);

    // Socket Event Listeners (Simulated)
    const onDrop = (e: any) => {
      if (e.detail?.type === 'gold') {
        setIsActive(true);
        setForceExpiresAt(e.detail.forceOpen && Number(e.detail.forceExpiresAt) > Date.now() ? Number(e.detail.forceExpiresAt) : null);
        setStatus('IDLE');
      }
    };

    const onClaim = (e: any) => {
      setIsActive(false);
      setForceExpiresAt(null);
      // The claim log is written before this event fires, so the newest
      // grabber (including your own grab) is already in the list.
      loadGrabbers();
      const currentName = currentUser?.username || '';
      if (e.detail.username !== currentName) {
        triggerToast({
          id: 'claim-broadcast-' + Date.now(),
          senderId: 'system',
          senderName: 'System Broadcast',
          senderAvatar: 'https://picsum.photos/seed/sys/100',
          type: 'REWARD',
          message: `${e.detail.username} grabbed the Golden Coin! 🪙`,
          timestamp: Date.now(),
          isRead: false
        });
      }
    };

    const onStateUpdated = (e: any) => {
      if (e.detail?.type === 'gold') {
        setIsActive(e.detail.active);
        setForceExpiresAt(e.detail.active && e.detail.forceOpen && Number(e.detail.forceExpiresAt) > Date.now() ? Number(e.detail.forceExpiresAt) : null);
        if (e.detail.active) setStatus('IDLE');
      }
    };

    // Refresh daily grabs when storage changes (e.g. after claim)
    const onStorage = () => {
      const saved = localStorage.getItem('user_session');
      if (saved) {
        const u = JSON.parse(saved);
        refreshTodayGrabs(u.id || '');
        setIsPremium(isPremiumActive(u));
        setDailyLimit(isPremiumActive(u) ? DAILY_LIMIT_ELITE : DAILY_LIMIT_FREE);
        setHasReveal(!!(u.goldenRevealUntil && u.goldenRevealUntil > Date.now()));
      }
      loadGrabbers();
    };

    window.addEventListener('coin-dropped', onDrop);
    window.addEventListener('coin-claimed', onClaim);
    window.addEventListener('coin-state-updated', onStateUpdated);
    window.addEventListener('storage', onStorage);

    return () => {
      clearInterval(clock);
      window.removeEventListener('coin-dropped', onDrop);
      window.removeEventListener('coin-claimed', onClaim);
      window.removeEventListener('coin-state-updated', onStateUpdated);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const eventOpen = isOpen || (isActive && !!forceExpiresAt && forceExpiresAt > Date.now());

  const handleGrab = async () => {
    if (isClaiming || !isActive) return;
    // AUDIT-D: the event window ends at 12 AM BDT. A coin dropped just
    // before midnight stays `active` in the Game doc until it is claimed,
    // so without this guard the GRAB button stayed live at 00:46 AM.
    // The closed panel below hides the button, but the handler must also
    // refuse — never trust the UI alone (the server rejects it too).
    if (!eventOpen) {
      triggerToast({
        id: 'closed-' + Date.now(),
        senderId: 'system',
        senderName: 'System',
        senderAvatar: 'https://picsum.photos/seed/sys/100',
        type: 'SYSTEM',
        message: 'Event closed — Golden Coins drop daily 5:00 PM to 12:00 AM BDT.',
        timestamp: Date.now(),
        isRead: false
      });
      return;
    }
    if (todayGrabs >= dailyLimit) {
      triggerToast({
        id: 'limit-' + Date.now(),
        senderId: 'system',
        senderName: 'System',
        senderAvatar: 'https://picsum.photos/seed/sys/100',
        type: 'SYSTEM',
        message: `Daily limit reached! You've grabbed ${dailyLimit}/${dailyLimit} coins today.`,
        timestamp: Date.now(),
        isRead: false
      });
      return;
    }

    setIsClaiming(true);

    // Anti-Cheat: Simple bot delay check
    await new Promise(resolve => setTimeout(resolve, 800));

    if (!currentUser) { setIsClaiming(false); return; }
    const claimer = currentUser;
    const result = await gameService.claimCoin(claimer.id, claimer.username || claimer.name, claimer.avatar);

    if (result.success) {
      // AUDIT-B4: a coin was just claimed server-side — re-check the
      // play_game mission now (the mount-time check runs before any claim
      // exists, so it can never verify). The server confirms the claim
      // record before awarding; the toast fires only on confirmation.
      checkMissionCompletion(claimer, 'play_game').catch(() => {});
      unlockAchievement('first_win');
      if ((claimer.points || 0) >= 10000) {
        unlockAchievement('rich_kid');
      }
      // Update local daily grabs count
      if (result.dailyGrabs !== undefined) setTodayGrabs(result.dailyGrabs);
      if (typeof result.apAwarded === 'number') setLastApAwarded(result.apAwarded);

      setJustGrabbed(true);
      setTimeout(() => setJustGrabbed(false), 3000);

      // Fire success toast notification — the AP comes from the server
      // claim response (double for Elite), never hardcoded here.
      triggerToast({
        id: 'grab-success-' + Date.now(),
        senderId: 'system',
        senderName: 'Golden Coin',
        senderAvatar: 'https://picsum.photos/seed/goldcoin/100',
        type: 'REWARD',
        message: `🏆 You grabbed a Golden Coin! +1 Coin${typeof result.apAwarded === 'number' ? ` & +${result.apAwarded} AP` : ''} added to your profile.`,
        timestamp: Date.now(),
        isRead: false
      });

      mongoService.addActivity({
        id: 'act_' + Date.now(),
        time: new Date().toLocaleTimeString([], { hour12: true, hour: '2-digit', minute: '2-digit' }),
        username: claimer.username || claimer.name,
        msg: `grabbed a Golden Coin!`,
        timestamp: Date.now(),
        link: `/coin-game`
      });
    } else {
      if (result.dailyGrabs !== undefined) setTodayGrabs(result.dailyGrabs);
      triggerToast({
        id: 'grab-fail-' + Date.now(),
        senderId: 'system',
        senderName: 'System',
        senderAvatar: 'https://picsum.photos/seed/sys/100',
        type: 'SYSTEM',
        message: result.msg,
        timestamp: Date.now(),
        isRead: false
      });
    }

    setIsClaiming(false);
    setIsActive(false);
  };

  const startSearch = () => {
    setStatus('SEARCHING');
    setTimeout(() => {
      if (!isActive) setStatus('IDLE');
    }, 5000);
  };

  // Closed-state countdown + next-opening label, hoisted out of the JSX
  // (recomputed every render; the 1s clock tick keeps them live).
  const opensIn = (() => {
    const bdNow = getDhakaDate();
    const targetTime = new Date(bdNow);
    targetTime.setHours(17, 0, 0, 0); // 5:00 PM today
    const diffMs = targetTime.getTime() - bdNow.getTime();
    if (diffMs <= 0) return '00:00:00';
    const diffH = Math.floor(diffMs / 3600000);
    const diffM = Math.floor((diffMs % 3600000) / 60000);
    const diffS = Math.floor((diffMs % 60000) / 1000);
    return `${diffH.toString().padStart(2, '0')}:${diffM.toString().padStart(2, '0')}:${diffS.toString().padStart(2, '0')}`;
  })();
  // FIX-19: a countdown alone does not say WHEN the event opens. Always
  // show the next opening as a real date/time in BDT, so "EVENT CLOSED"
  // never looks broken.
  const nextOpeningLabel = (() => {
    const bdNow = getDhakaDate();
    const next = new Date(bdNow);
    if (bdNow.getHours() >= 17) next.setDate(next.getDate() + 1);
    next.setHours(17, 0, 0, 0);
    const day = next.getDate() === bdNow.getDate() ? 'Today' : 'Tomorrow';
    return `Next opening: ${day}, 5:00 PM BDT (${next.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'short' })})`;
  })();

  const remaining = dailyLimit - todayGrabs;
  const limitReached = todayGrabs >= dailyLimit;
  return (
    <div className="min-h-screen bg-transparent font-inter pb-4 sm:pb-32 overflow-x-hidden">
      {/* HEADER SECTION — dark golden arena */}
      <header className="relative bg-gradient-to-b from-[#0b1220] via-[#16213a] to-[#1e293b] border-b border-amber-500/20 pt-6 sm:pt-12 pb-16 sm:pb-24 px-3 sm:px-6 rounded-b-[4rem] shadow-xl overflow-hidden shrink-0">
        <div className="absolute top-0 right-0 p-32 bg-amber-500/20 rounded-full blur-3xl -mr-16 -mt-16 pointer-events-none" />
        <div className="absolute bottom-0 left-0 p-24 bg-yellow-500/10 rounded-full blur-2xl -ml-16 pointer-events-none" />
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-72 h-72 bg-amber-400/10 rounded-full blur-3xl pointer-events-none" />

        <div className="relative z-10 flex justify-between items-center mb-8">
           <button onClick={() => navigate('/apps')} className="p-3 bg-white/10 rounded-2xl active:scale-90 border border-white/15 hover:bg-white/20 transition-colors">
              <svg className="w-6 h-6 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M15 19l-7-7 7-7"/></svg>
           </button>
           <div className="text-center">
             <h2 className="text-xl sm:text-2xl font-black uppercase tracking-tighter italic text-amber-400">Golden Coin</h2>
             <p className="text-sm font-black uppercase tracking-widest text-slate-400">Real-Time Event Hub</p>
           </div>
           <Link to="/coin-leaderboard" className="p-3 bg-white/10 text-amber-400 rounded-2xl active:scale-90 border border-white/15 hover:bg-white/20 transition-all shadow-lg group relative">
              <span className="text-sm font-black">🏆</span>
              <span className="absolute -top-1 -right-1 w-2 h-2 bg-amber-400 rounded-full border border-transparent shadow-[0_0_10px_#fbbf24] animate-pulse"></span>
           </Link>
        </div>

        <div className="relative z-10 flex flex-col items-center">
           {/* AUDIT-D: the closed state must win over a live coin. The old
               condition `!isOpen && !isActive` let a coin dropped before
               midnight keep showing "COIN DETECTED!" + a live GRAB button
               at 00:46 AM, because the Game doc stays active until claimed.
               When the window is closed, the event is closed — period. */}
           <SchedulePill label="Daily 5:00 PM – 12:00 AM BDT" />
           {!eventOpen ? (
             <CoinArena
               game="gold"
               state="closed"
               title="EVENT CLOSED"
               sub={nextOpeningLabel}
               countdown={opensIn}
             >
               <button type="button" className="ca-grab" disabled>
                 Opens 5:00 PM BDT
               </button>
             </CoinArena>
           ) : limitReached ? (
             <CoinArena
               game="gold"
               state="waiting"
               title="LIMIT REACHED"
               sub="You've grabbed ${dailyLimit} coins today. Come back tomorrow for more!"
             >
               <p className="ca-sub" style={{ marginTop: 10 }}>Resets at 12:00 AM BDT</p>
             </CoinArena>
           ) : justGrabbed ? (
             <CoinArena
               game="gold"
               state="live"
               title="COIN GRABBED!"
               sub={lastApAwarded !== null ? `+1 Coin · +${lastApAwarded} AP added to your wallet` : '+1 Coin added to your wallet'}
             >
               {/* Celebration burst — top-level branch, NOT nested inside the
                  isActive branch: handleGrab sets isActive=false on a
                  successful grab, which would unmount a nested burst the
                  same instant it should appear. */}
               <div className="relative flex items-center justify-center py-2">
                 <motion.span animate={{ scale: [1, 2.2], opacity: [0.8, 0] }} transition={{ duration: 0.9, repeat: Infinity }} className="absolute w-20 h-20 rounded-full border-4 border-amber-400" />
                 <motion.span animate={{ scale: [1, 1.8], opacity: [0.6, 0] }} transition={{ duration: 0.9, repeat: Infinity, delay: 0.25 }} className="absolute w-20 h-20 rounded-full border-2 border-yellow-300" />
                 <span className="relative text-6xl drop-shadow-[0_0_20px_rgba(251,191,36,0.8)]">🎉</span>
               </div>
             </CoinArena>
           ) : isActive ? (
             <CoinArena
               game="gold"
               state="live"
               title="COIN DETECTED!"
               sub={`First user to grab wins 1 coin & ${isPremium ? 20 : 10} AP`}
               rewardChip={`First grab wins +1 Coin · +${isPremium ? 20 : 10} AP`}
             >
               <button type="button" onClick={handleGrab} disabled={isClaiming} className="ca-grab">
                 {isClaiming ? 'Grabbing...' : 'Grab Your Coin Now'}
               </button>
             </CoinArena>
           ) : (
             <CoinArena
               game="gold"
               state="waiting"
               title="Scanning…"
               sub={status === 'SEARCHING' ? 'Scanning community nodes...' : 'No coin available right now.'}
             >
               <button
                 type="button"
                 onClick={startSearch}
                 disabled={status === 'SEARCHING'}
                 className="relative z-10 mt-4 text-xs sm:text-sm font-black uppercase tracking-widest text-amber-300 border-b border-amber-400/50 pb-1 disabled:opacity-30 transition-all hover:text-amber-200 hover:border-amber-300"
               >
                 {status === 'SEARCHING' ? 'Searching...' : 'Search for coin'}
               </button>
             </CoinArena>
           )}
        </div>
      </header>

      <div className="px-5 -mt-6 space-y-3 sm:space-y-6 relative z-10 max-w-lg mx-auto">
         {/* TODAY'S GRABS — preview-style pips card below the arena, so
             today's progress is never hidden (open or closed). */}
         <div className="bg-white/90 backdrop-blur-xl p-4 sm:p-6 rounded-[2.5rem] shadow-xl border border-amber-200 space-y-3">
            <h4 className="text-sm font-black text-slate-900 uppercase tracking-wider flex items-center gap-2">
              <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse" />
              Today's Grabs
            </h4>
            <div className="flex flex-wrap items-center justify-center gap-2">
              {Array.from({ length: dailyLimit }).map((_, i) => (
                <motion.div
                  key={i}
                  initial={{ scale: 0.8 }}
                  animate={{ scale: i < todayGrabs ? 1 : 0.85 }}
                  className={`w-8 h-8 rounded-full flex items-center justify-center text-sm font-black border-2 transition-all ${
                    i < todayGrabs
                      ? 'bg-amber-400 border-amber-300 text-slate-900 shadow-[0_0_15px_rgba(251,191,36,0.6)]'
                      : 'bg-white/10 border-white/20 text-slate-400'
                  }`}
                >
                  {i < todayGrabs ? '🪙' : '○'}
                </motion.div>
              ))}
            </div>
            <p className="text-sm font-black uppercase tracking-widest text-slate-500 text-center">
              {limitReached ? '⛔ Daily Limit Reached' : `${remaining} grab${remaining !== 1 ? 's' : ''} remaining today`}
            </p>
         </div>

         {/* LAST 5 GRABBERS */}
         <div className="bg-white/90 backdrop-blur-xl p-4 sm:p-6 rounded-[2.5rem] shadow-xl border border-amber-200 space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-black text-slate-900 uppercase tracking-wider flex items-center gap-2">
                <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse" />
                Last 5 Grabbers
              </h4>
              <span className="text-xs font-bold text-slate-500 bg-amber-50 px-2 py-1 rounded-full">{grabbers.length} grabs</span>
            </div>
            <div className="space-y-2">
              {grabbers.length > 0 ? grabbers.map((g, idx) => (
                <motion.div
                  key={g.id || idx} initial={{ opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: idx * 0.05 }}
                  className="flex items-center justify-between p-3 bg-amber-50 border border-amber-200 rounded-2xl hover:bg-amber-100 hover:border-amber-400/40 transition-all group"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <InitialAvatar name={g.username || 'Someone'} className="group-hover:scale-105 transition-transform" />
                    <div className="min-w-0">
                      <p className="text-sm font-black text-slate-900 group-hover:text-amber-700 transition-colors truncate">
                        {g.userId === currentUser?.id ? 'You' : g.username}
                      </p>
                      <p className="text-xs font-bold text-slate-500">{formatClaimedAgo(g.createdAt)}</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-xs font-black text-amber-700 bg-amber-400/10 border border-amber-400/30 px-2 py-1 rounded-lg">🪙+1</span>
                    {typeof g.apAwarded === 'number' && (
                      <span className="text-xs font-black text-amber-700 bg-amber-400/10 border border-amber-400/30 px-2 py-1 rounded-lg">+{g.apAwarded} AP</span>
                    )}
                  </div>
                </motion.div>
              )) : (
                <div className="text-center py-8">
                  <div className="text-4xl mb-3 opacity-30">🪙</div>
                  <p className="text-sm font-black text-slate-500 uppercase tracking-widest">No grabs yet — be the first to grab a Golden Coin!</p>
                </div>
              )}
            </div>
         </div>

         {/* REVEAL RADAR — shown in every state, as in the preview. When the
             event is closed there is no live countdown, so everyone sees
             the locked teaser (blurred "07:••") instead of nothing. */}
         {(
           <div className="bg-white/80 backdrop-blur-xl p-4 sm:p-6 rounded-[2.5rem] shadow-xl border border-[#cfe0f5]">
              <h4 className="text-xs sm:text-sm font-black text-slate-500 uppercase tracking-widest mb-4 flex flex-wrap items-center gap-2">
                 <span className="text-lg drop-shadow-[0_0_10px_rgba(37, 99, 235,0.2)]">📡</span> {isPremium || hasReveal ? 'Live Countdown' : 'Coin Drop Radar'}
              </h4>
              {eventOpen && (isPremium || hasReveal) ? (
                 <div className="p-5 bg-amber-50 rounded-2xl border border-amber-300 shadow-[0_0_20px_rgba(251,191,36,0.15)] flex items-center justify-between">
                    <div>
                       <p className="text-xs sm:text-sm font-black uppercase text-amber-700/80 mb-1">Next Drop In</p>
                       <p className="text-xl sm:text-2xl font-black tracking-widest text-slate-900 drop-shadow-md">
                          {isActive ? (
                            <span className="text-amber-700 font-bold animate-pulse text-sm">COIN ACTIVE NOW!</span>
                          ) : nextSpawn && nextSpawn > Date.now() ? (() => {
                            const diff = Math.floor((nextSpawn - Date.now()) / 1000);
                            const m = Math.floor(diff / 60);
                            const s = diff % 60;
                            return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
                          })() : 'Calculating...'}
                        </p>
                        <p className="text-sm text-amber-700 mt-1">Drops every 13–18 min</p>
                    </div>
                    <div className="text-3xl animate-pulse drop-shadow-[0_0_15px_rgba(251,191,36,0.5)]">🎯</div>
                 </div>
              ) : (
                 <div className="p-5 bg-blue-50 rounded-2xl border border-[#cfe0f5] text-center space-y-3">
                    {/* Preview-style blurred countdown teaser: the timer is
                        visible but unreadable without Premium / Reveal. */}
                    <p className="text-2xl font-black tracking-widest text-slate-900 blur-[3.5px] select-none">07:••</p>
                    <p className="text-sm font-bold text-slate-500">Next drop countdown is visible to Premium / Reveal subscribers.</p>
                    <div className="flex flex-col sm:flex-row gap-2 justify-center">
                      <button onClick={() => navigate('/shop')} className="text-xs sm:text-sm font-black uppercase tracking-widest text-amber-700 bg-amber-500/10 px-5 py-2.5 rounded-xl hover:bg-amber-500/20 transition-colors border border-amber-500/30">
                         🎁 Subscribe w/ Plusses
                      </button>
                      <button onClick={() => navigate('/subscribe')} className="text-xs sm:text-sm font-black uppercase tracking-widest text-white bg-blue-600 px-5 py-2.5 rounded-xl hover:bg-blue-500 transition-colors shadow-[0_0_15px_rgba(37, 99, 235,0.4)] border border-blue-400">
                         👑 Get Premium
                      </button>
                    </div>
                 </div>
              )}
           </div>
         )}

         {/* HOW IT WORKS */}
         <div className="bg-white rounded-[3rem] p-4 sm:p-8 relative overflow-hidden shadow-2xl border border-[#cfe0f5]">
            <div className="absolute -top-10 -right-10 w-48 h-48 bg-amber-500/20 rounded-full blur-3xl pointer-events-none" />
            <div className="relative z-10 space-y-4">
               <h3 className="text-sm font-black uppercase tracking-[0.3em] text-amber-600 drop-shadow-md">How It Works</h3>
               <div className="space-y-4 pt-2">
                 {[
                   { icon: '⏰', text: 'Opens daily 5:00 PM – 12:00 AM BDT' },
                   { icon: '🎲', text: 'Coins drop randomly every 13–18 minutes' },
                   { icon: '🚀', text: `First user to tap GRAB wins +1 Coin & +${isPremium ? 20 : 10} AP${isPremium ? ' (Elite double AP)' : ''}` },
                   { icon: '🔒', text: `Max ${dailyLimit} grabs per user per day${isPremium ? ' (Elite: 7)' : ''}` },
                   { icon: '👑', text: 'Premium & Reveal subscribers see the countdown timer' },
                 ].map((item, i) => (
                   <div key={i} className="flex flex-wrap items-start gap-3">
                     <span className="text-lg shrink-0 drop-shadow-md">{item.icon}</span>
                     <p className="text-xs sm:text-sm text-slate-600 leading-relaxed font-medium">{item.text}</p>
                   </div>
                 ))}
               </div>
                <button
                  onClick={() => navigate('/shop')}
                  className="mt-4 w-full text-xs sm:text-sm font-black uppercase tracking-widest text-amber-700 hover:text-amber-700 transition-colors border border-amber-400/30 rounded-xl px-4 py-3 hover:bg-amber-400/10 shadow-[0_0_15px_rgba(251,191,36,0.1)]"
                >
                  🎁 Get Reveal Subscription — See Next Drop Time
                </button>
            </div>
         </div>
      </div>
    </div>
  );
};

export default GoldenCoinGame;

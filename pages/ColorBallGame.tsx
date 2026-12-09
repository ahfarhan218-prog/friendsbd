import React, { useState, useEffect } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { gameService } from '../services/gameService';
import { triggerToast } from '../components/NotificationToast';
import { mongoService } from '../services/mongoService';
import { isPremiumActive } from '../services/membership';
import { checkMissionCompletion } from '../utils/missions';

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

  const loadWinners = () => {
    const logs = JSON.parse(localStorage.getItem('friends_bd_color_logs') || '[]');
    setWinners(logs.slice(0, 5));
  };

  useEffect(() => {
    try {
      const saved = localStorage.getItem('user_session');
      if (saved) {
        const u = JSON.parse(saved);
        setCurrentUser(u);
        checkMissionCompletion(u, 'play_game').catch(() => {});
        setDailyLimit(isPremiumActive(u) ? DAILY_LIMIT_ELITE : DAILY_LIMIT_FREE);
        // Fresh server profile wins for the limit + today's count (an
        // expired Elite falls back to 5; the counter resets daily
        // server-side, so a stale lastDailyReset means 0 today).
        if (u.id) {
          mongoService.getUser(u.id).then((fresh) => {
            if (!fresh) return;
            setDailyLimit(isPremiumActive(fresh) ? DAILY_LIMIT_ELITE : DAILY_LIMIT_FREE);
            const bd = getDhakaDate();
            const bdKey = `${bd.getFullYear()}-${String(bd.getMonth() + 1).padStart(2, '0')}-${String(bd.getDate()).padStart(2, '0')}`;
            setTodayCount(fresh.lastDailyReset === bdKey ? (fresh.dailyColorBalls || 0) : 0);
          }).catch(() => {});
        }
      }
    } catch (e) {}

    gameService.initSpawner();
    setIsActive(gameService.checkActiveCoin('color'));
    loadWinners();

    // Re-check the window every second so the page flips to closed at
    // midnight on its own (same pattern as GoldenCoinGame).
    const clock = setInterval(() => {
      const h = getDhakaDate().getHours();
      setIsOpen(h >= 17 && h < 24);
      setNow(new Date());
    }, 1000);

    const onDrop = (e: any) => { if (e.detail.type === 'color') setIsActive(true); };
    const onClaim = () => {
      setIsActive(false);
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
    const onStateUpdated = (e: any) => { if (e.detail?.type === 'color') setIsActive(e.detail.active); };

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

  const handleGrab = async () => {
    if (isClaiming || !isActive) return;
    // AUDIT-D: refuse outside 5 PM–12 AM BDT, same as Golden Coin.
    // (The server also rejects the claim and expires live balls.)
    if (!isOpen) {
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
      alert(result.msg);
    }
    setIsClaiming(false);
    setIsActive(false);
  };

  return (
    <div className="min-h-screen bg-[#f0f7ff] pb-4 sm:pb-32 overflow-x-hidden">
      <style>{`
        @keyframes float { 0%,100%{transform:translateY(0)} 50%{transform:translateY(-10px)} }
        @keyframes shimmer { 0%{background-position:-200%} 100%{background-position:200%} }
        @keyframes pulse-glow { 0%,100%{box-shadow:0 0 20px rgba(37, 99, 235,0.3)} 50%{box-shadow:0 0 40px rgba(37, 99, 235,0.6)} }
        .color-card { background:#ffffff; border:1px solid #cfe0f5; border-radius:24px; backdrop-filter:blur(12px); transition:all .3s; }
        .color-card:hover { border-color:rgba(37, 99, 235,0.3); }
      `}</style>

      {/* HEADER — rainbow canvas */}
      <header className="relative pt-6 sm:pt-12 pb-16 sm:pb-28 px-3 sm:px-6 overflow-hidden shrink-0">
        <div className="absolute inset-0 bg-gradient-to-b from-blue-100/60 via-transparent to-transparent" />
        <div className="absolute top-0 left-1/4 w-96 h-96 bg-rose-400/10 rounded-full blur-[100px] pointer-events-none" />
        <div className="absolute bottom-0 right-1/4 w-72 h-72 bg-violet-400/10 rounded-full blur-[80px] pointer-events-none" />
        <div className="absolute top-10 right-1/3 w-56 h-56 bg-amber-400/10 rounded-full blur-[90px] pointer-events-none" />

        <div className="relative z-10 flex justify-between items-center mb-8 max-w-4xl mx-auto">
          <button onClick={() => navigate('/apps')} className="p-3 bg-blue-50 rounded-2xl active:scale-90 border border-[#cfe0f5] hover:bg-blue-100 hover:border-blue-500/30 transition-all">
            <svg className="w-6 h-6 text-slate-900" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M15 19l-7-7 7-7"/></svg>
          </button>
          <div className="text-center">
            <h2 className="text-xl sm:text-3xl font-black uppercase tracking-tighter italic text-[#1e3a8a]">Color Ball</h2>
            <p className="text-sm font-black uppercase tracking-widest text-blue-700">Nightly Canvas Event</p>
          </div>
          <Link to="/color-ball-leaderboard" className="p-3 bg-blue-50 rounded-2xl active:scale-90 border border-[#cfe0f5] hover:bg-blue-100 hover:border-blue-500/30 transition-all group">
            <span className="text-sm font-black text-blue-700 group-hover:text-blue-700">🏆</span>
          </Link>
        </div>

        <div className="relative z-10 flex flex-col items-center max-w-lg mx-auto">
          <div className="color-card p-4 sm:p-6 sm:p-8 w-full shadow-2xl shadow-blue-900/20 text-center border-blue-500/10">
            <AnimatePresence mode="wait">
              {/* AUDIT-D: the closed branch must come FIRST. The old order
                  (`isActive` first) let a live ball show "BALL DETECTED!"
                  + a live COLLECT button after 12 AM. */}
              {!isOpen ? (
                <motion.div key="closed" initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="py-3 sm:py-6 space-y-4">
                  <motion.div animate={{ rotate: [0, 5, -5, 0] }} transition={{ duration: 4, repeat: Infinity }} className="text-6xl mb-2 drop-shadow-[0_0_20px_rgba(37, 99, 235,0.2)]">🌜</motion.div>
                  <h3 className="text-xl sm:text-2xl font-black text-slate-900 italic tracking-tighter uppercase drop-shadow-[0_0_10px_rgba(37, 99, 235,0.1)]">Studio Closed</h3>
                  <div className="inline-block bg-blue-500/10 border border-blue-500/20 rounded-2xl px-4 py-2">
                    <p className="text-xs sm:text-sm font-bold text-blue-700 uppercase tracking-widest">Active 5:00 PM — 12:00 AM</p>
                  </div>
                  <div className="p-4 bg-blue-50 rounded-2xl border border-[#cfe0f5]">
                    <p className="text-xs sm:text-sm font-black uppercase tracking-widest text-blue-700 mb-1">Opens In</p>
                    <p className="text-xl sm:text-2xl font-black tracking-widest text-slate-900 drop-shadow-md">{nextOpeningCountdown}</p>
                    <p className="text-xs sm:text-sm font-bold text-slate-600 mt-2">{nextOpeningLabel()}</p>
                  </div>
                </motion.div>
              ) : isActive ? (
                <motion.div
                  key="active" initial={{ scale: 0.8, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.8, opacity: 0 }}
                  className="space-y-3 sm:space-y-6"
                >
                  {/* Glossy rainbow ball with orbiting mini balls */}
                  <div className="relative mx-auto w-28 h-28 flex items-center justify-center">
                    <motion.div
                      animate={{ rotate: 360 }} transition={{ duration: 6, repeat: Infinity, ease: 'linear' }}
                      className="absolute inset-0"
                    >
                      {[
                        { color: '#f43f5e', angle: 0 },
                        { color: '#f59e0b', angle: 120 },
                        { color: '#22c55e', angle: 240 },
                      ].map((b, i) => (
                        <span
                          key={i}
                          className="absolute w-3.5 h-3.5 rounded-full shadow-md"
                          style={{
                            background: b.color,
                            top: '50%',
                            left: '50%',
                            transform: `rotate(${b.angle}deg) translateX(52px) translate(-50%, -50%)`,
                          }}
                        />
                      ))}
                    </motion.div>
                    <motion.div
                      animate={{ y: [0, -8, 0], rotateZ: [0, 360] }} transition={{ duration: 4, repeat: Infinity, ease: 'easeInOut' }}
                      className="relative w-20 h-20 rounded-full"
                      style={{
                        background: 'conic-gradient(from 0deg, #f43f5e, #f59e0b, #22c55e, #06b6d4, #8b5cf6, #f43f5e)',
                        boxShadow: '0 0 30px rgba(139, 92, 246, 0.5), inset 0 0 0 4px rgba(255,255,255,0.4), inset -8px -10px 18px rgba(0,0,0,0.25)',
                      }}
                    >
                      <span className="absolute top-2 left-3 w-6 h-4 rounded-full bg-white/70 blur-[2px]" />
                    </motion.div>
                  </div>
                  <h3 className="text-xl sm:text-2xl font-black text-blue-700 italic tracking-tighter drop-shadow-[0_0_10px_rgba(37, 99, 235,0.5)]">BALL DETECTED!</h3>
                  <motion.div animate={{ scale: [1, 1.02, 1] }} transition={{ duration: 1.5, repeat: Infinity }} className="text-sm font-bold text-blue-700 uppercase tracking-widest">Tap to claim your color</motion.div>
                  <button
                    onClick={handleGrab} disabled={isClaiming}
                    className="w-full bg-gradient-to-r from-[#2563eb] to-[#1e3a8a] text-white font-black py-4 rounded-2xl shadow-[0_0_25px_rgba(37, 99, 235,0.4)] uppercase tracking-[0.2em] text-sm hover:scale-105 hover:shadow-[0_0_40px_rgba(37, 99, 235,0.6)] active:scale-95 transition-all relative overflow-hidden disabled:opacity-60 border border-blue-400/30"
                    style={{ animation: 'pulse-glow 2s ease-in-out infinite' }}
                  >
                    {isClaiming ? '🎨 COLLECTING...' : '🎨 COLLECT BALL NOW'}
                    <motion.div
                      animate={{ x: ['-100%', '200%'] }}
                      transition={{ duration: 1.5, repeat: Infinity }}
                      className="absolute inset-y-0 w-20 bg-blue-100 skew-x-12"
                    />
                  </button>
                </motion.div>
              ) : (
                // In-window and no ball live: waiting (the old `isGameTime`
                // branch — now unreachable as a separate case, since the
                // closed branch above already handled out-of-window).
                <motion.div key="waiting" initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="py-3 sm:py-6">
                  <div className="relative mx-auto w-24 h-24 flex items-center justify-center mb-2">
                    <motion.div
                      animate={{ rotate: 360 }} transition={{ duration: 8, repeat: Infinity, ease: 'linear' }}
                      className="absolute inset-0"
                    >
                      {[
                        { color: '#f43f5e', angle: 0 },
                        { color: '#f59e0b', angle: 120 },
                        { color: '#22c55e', angle: 240 },
                      ].map((b, i) => (
                        <span
                          key={i}
                          className="absolute w-3 h-3 rounded-full shadow opacity-70"
                          style={{
                            background: b.color,
                            top: '50%',
                            left: '50%',
                            transform: `rotate(${b.angle}deg) translateX(44px) translate(-50%, -50%)`,
                          }}
                        />
                      ))}
                    </motion.div>
                    <motion.div animate={{ y: [0, -8, 0] }} transition={{ duration: 2.5, repeat: Infinity }} className="relative w-14 h-14 rounded-full" style={{ background: 'conic-gradient(from 0deg, #f43f5e, #f59e0b, #22c55e, #06b6d4, #8b5cf6, #f43f5e)', boxShadow: '0 0 20px rgba(139, 92, 246, 0.4), inset 0 0 0 3px rgba(255,255,255,0.4)' }}>
                      <span className="absolute top-1.5 left-2 w-4 h-3 rounded-full bg-white/70 blur-[2px]" />
                    </motion.div>
                  </div>
                  <p className="text-lg font-black text-blue-700 uppercase tracking-widest">Awaiting inspiration...</p>
                  <div className="flex flex-wrap justify-center gap-1.5 mt-4">
                    {[1,2,3].map(i => <motion.div key={i} animate={{ opacity: [0.2, 1, 0.2], scale: [0.8, 1.2, 0.8] }} transition={{ repeat: Infinity, duration: 1.5, delay: i*0.3 }} className="w-2 h-2 bg-blue-400 rounded-full shadow-[0_0_8px_#f43f5e]" />)}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      </header>

      <div className="px-5 -mt-6 space-y-3 sm:space-y-6 relative z-10 max-w-lg mx-auto">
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

        {/* STATS ROW */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          {[
            { icon: '🎨', label: 'My Balls', value: currentUser?.colorBalls || 0, color: 'from-blue-50 to-blue-50 border-[#cfe0f5]' },
            { icon: '🏆', label: 'Rank', value: '#—', color: 'from-blue-50 to-blue-50 border-[#cfe0f5]' },
            { icon: '⚡', label: 'AP Earned', value: `+${winners.reduce((s,w)=>s+(w.pointsWon||0),0)*5}`, color: 'from-blue-50 to-blue-50 border-[#cfe0f5]' },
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
            {winners.length > 0 ? winners.map((w, idx) => (
              <motion.div
                key={idx} initial={{ opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: idx * 0.05 }}
                className="flex items-center justify-between p-3 bg-blue-50 border border-[#cfe0f5] rounded-2xl hover:bg-blue-100 hover:border-blue-500/30 transition-all group"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="relative shrink-0">
                    <img src={w.avatar} className="w-9 h-9 rounded-xl border border-[#cfe0f5] shadow-sm group-hover:scale-105 group-hover:border-blue-500/50 transition-transform object-cover" alt="" />
                    <div className="absolute -bottom-0.5 -right-0.5 w-3 h-3 bg-emerald-400 border-2 border-[#ffffff] rounded-full" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-black text-slate-900 group-hover:text-blue-700 transition-colors truncate">
                      {w.userId === currentUser?.id ? 'You' : w.username}
                    </p>
                    <p className="text-xs font-bold text-slate-500">{formatClaimedAgo(w.timestamp)}</p>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="text-xs font-black text-blue-600 bg-blue-500/10 border border-blue-500/20 px-2 py-1 rounded-lg">🎨+{w.pointsWon}</span>
                  <span className="text-xs font-black text-amber-700 bg-amber-500/10 border border-amber-500/20 px-2 py-1 rounded-lg">+5 AP</span>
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

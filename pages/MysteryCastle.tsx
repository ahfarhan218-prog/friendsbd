
import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { triggerToast } from '../components/NotificationToast';
import { mongoService, API_BASE, getAuthHeaders } from '../services/mongoService';
import { apTransactionService } from '../services/apTransactionService';

// Server-side daily limit (POST /api/games/castle/resolve enforces the
// same 5/day, Asia/Dhaka day, atomically).
const CASTLE_DAILY_LIMIT = 5;

const MysteryCastle: React.FC = () => {
  const navigate = useNavigate();
  const [activeUser, setActiveUser] = useState<any>(null);
  const [attempts, setAttempts] = useState(5);
  const [revealing, setRevealing] = useState<number | null>(null);
  const [result, setResult] = useState<'win' | 'lose' | 'trap' | null>(null);

  // Wallet audit F4/#14: attempts + balances come from the SERVER
  // only. The old code kept the attempt counter in localStorage
  // (castle_stats, UTC date, client-resettable) and granted +25 silver
  // / −5 points with local setState — none of it ever reached the
  // server. Attempts left are read from the fresh server profile
  // (castleAttempts + castleAttemptsDate, Dhaka day) on mount and from
  // every /castle/resolve response after that.
  useEffect(() => {
    try {
      const saved = localStorage.getItem('user_session');
      if (saved) {
        const u = JSON.parse(saved);
        setActiveUser(u);
        if (u?.id) {
          mongoService.getUser(u.id).then((fresh) => {
            if (!fresh) return;
            const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });
            const used = (fresh as any).castleAttemptsDate === today ? ((fresh as any).castleAttempts || 0) : 0;
            setAttempts(Math.max(0, CASTLE_DAILY_LIMIT - used));
          }).catch(() => {});
        }
      }
    } catch (e) {}
    // The local-only counter is retired: a stale castle_stats must
    // never override the server count again.
    try { localStorage.removeItem('castle_stats'); } catch (e) {}
  }, []);

  const handleDoorSelect = (index: number) => {
    if (attempts <= 0 || revealing !== null) return;

    setRevealing(index);
    const outcome = Math.random();
    const type = outcome > 0.7 ? 'win' : (outcome > 0.3 ? 'lose' : 'trap');

    // Resolve server-side FIRST: the server applies the fixed deltas
    // (win +25 silver, trap −5 points floored at 0, lose nothing),
    // enforces the 5/day cap atomically, and returns the new balances
    // + attemptsLeft. The reveal below only plays out a successful
    // resolve; a failed resolve (cap hit / server error) shows an
    // honest message and consumes no attempt.
    let serverData: { silverPoints: number; points: number; attemptsLeft: number } | null = null;
    let serverError: string | null = null;
    const resolvePromise = (async () => {
      try {
        const res = await fetch(`${API_BASE}/games/castle/resolve`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
          body: JSON.stringify({ outcome: type }),
        });
        const data = await res.json().catch(() => ({} as any));
        if (!res.ok) {
          serverError = data?.error || `Castle resolve failed (${res.status}).`;
          if (res.status === 429) {
            setAttempts(0);
            serverError = data?.error || 'Daily castle limit reached (5/day). Come back tomorrow!';
          }
          return;
        }
        serverData = {
          silverPoints: data.silverPoints,
          points: data.points,
          attemptsLeft: data.attemptsLeft,
        };
      } catch (e: any) {
        serverError = e?.message || 'Castle resolve failed.';
      }
    })();

    setTimeout(() => {
      void resolvePromise.then(() => {
        if (serverError || !serverData) {
          triggerToast({
            id: 'castle-fail-' + Date.now(), senderId: 'castle', senderName: 'Mystery Castle', senderAvatar: '',
            type: 'SYSTEM', message: serverError || 'Castle resolve failed — no attempt was used.', timestamp: Date.now(), isRead: false
          });
          setRevealing(null);
          return;
        }

        const data = serverData as { silverPoints: number; points: number; attemptsLeft: number };
        setResult(type);
        // Render ONLY the server-returned balances + attemptsLeft.
        setAttempts(typeof data.attemptsLeft === 'number' ? data.attemptsLeft : 0);
        if (activeUser) {
          const updated = { ...activeUser, silverPoints: data.silverPoints, points: data.points };
          setActiveUser(updated);
          localStorage.setItem('user_session', JSON.stringify(updated));
          window.dispatchEvent(new Event('storage'));
        }

        if (type === 'win') {
          // MCG_COMPLETED (+15 AP) is a real server-side AP rule
          // (POST /ap/adjust) — keep it, syncing from its server
          // newBalance, never from local math.
          if (activeUser?.id) {
            apTransactionService.adjustUserAP(activeUser.id, 'MCG_COMPLETED')
              .then(({ newBalance }) => {
                const saved = localStorage.getItem('user_session');
                if (saved) {
                  const parsed = JSON.parse(saved);
                  parsed.ap = newBalance;
                  parsed.balance_ap = newBalance;
                  localStorage.setItem('user_session', JSON.stringify(parsed));
                  setActiveUser(parsed);
                  window.dispatchEvent(new Event('storage'));
                }
              })
              .catch(e => console.warn(e));
          }

          triggerToast({
            id: 'castle-win', senderId: 'castle', senderName: 'Mystery Castle', senderAvatar: '',
            type: 'REWARD', message: 'TREASURE FOUND! +25 Silver Points! 🏺', timestamp: Date.now(), isRead: false
          });

          mongoService.addActivity({
            id: 'act_' + Date.now(),
            time: new Date().toLocaleTimeString([], { hour12: true, hour: '2-digit', minute: '2-digit' }),
            username: activeUser.username || activeUser.name,
            msg: `found treasure in Mystery Castle!`,
            timestamp: Date.now(),
            link: `/castle`
          });
        } else if (type === 'trap') {
          triggerToast({
            id: 'castle-trap', senderId: 'castle', senderName: 'Mystery Castle', senderAvatar: '',
            type: 'SYSTEM', message: 'IT WAS A TRAP! You lost 5 points! 💀', timestamp: Date.now(), isRead: false
          });
        }

        setTimeout(() => {
          setRevealing(null);
          setResult(null);
        }, 2000);
      });
    }, 1000);
  };

  return (
    <div className="min-h-screen bg-transparent font-inter pb-4 sm:pb-32 overflow-x-hidden">
      {/* HEADER SECTION */}
      <header className="relative bg-[#f0f7ff]/80 backdrop-blur-xl border-b border-[#cfe0f5] pt-6 pb-6 sm:pt-12 sm:pb-12 px-3 sm:px-6 rounded-b-[4rem] shadow-xl overflow-hidden shrink-0">
        <div className="absolute top-0 left-0 p-32 bg-blue-600/10 rounded-full blur-3xl -ml-16 -mt-16 pointer-events-none" />
        <div className="absolute bottom-0 right-0 p-24 bg-blue-500/10 rounded-full blur-2xl -mr-16 pointer-events-none" />
        
            <div className="relative z-10 flex justify-between items-center mb-4 flex-wrap gap-3">
           <button onClick={() => navigate('/apps')} className="p-3 bg-blue-50 rounded-2xl active:scale-90 border border-[#cfe0f5] hover:bg-blue-100 transition-colors">
              <svg className="w-6 h-6 text-slate-900" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M15 19l-7-7 7-7"/></svg>
           </button>
           <div className="text-center">
             <h2 className="text-xl sm:text-2xl font-black uppercase tracking-tighter italic text-[#1e3a8a]">Mystery Castle</h2>
             <p className="text-sm font-black uppercase tracking-widest text-slate-500">Daily Exploration Protocol</p>
           </div>
           <div className="w-12" />
        </div>
      </header>

      <div className="px-5 mt-4 space-y-6 sm:mt-8 sm:space-y-12 max-w-lg mx-auto">
         {/* ATTEMPTS CARD */}
         <div className="bg-white/80 backdrop-blur-xl border border-[#cfe0f5] p-4 sm:p-8 rounded-[3rem] text-center shadow-2xl relative overflow-hidden">
            <div className="absolute top-0 right-0 bg-blue-100 px-4 py-2 rounded-bl-3xl border-b border-l border-[#cfe0f5] text-sm font-black uppercase text-blue-700 tracking-widest shadow-[0_0_15px_rgba(99,102,241,0.2)]">Level 1: Outer Wall</div>
            
            <p className="text-xs sm:text-sm font-black text-slate-500 uppercase tracking-widest mb-3 mt-2">Attempts Remaining</p>
            <div className="flex flex-wrap items-center justify-center gap-2">
               <h3 className="text-5xl font-black text-slate-900 italic tracking-tighter drop-shadow-[0_0_15px_rgba(37, 99, 235,0.3)]">{attempts}</h3>
               <span className="text-xl font-black text-slate-600 self-end mb-2">/ 5</span>
            </div>
         </div>

         {/* DOORS */}
         <div className="grid grid-cols-1 sm:grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
            {[0, 1, 2].map(i => (
              <motion.button 
                key={i}
                whileHover={revealing === null && attempts > 0 ? { scale: 1.05, y: -5 } : {}}
                whileTap={revealing === null && attempts > 0 ? { scale: 0.95 } : {}}
                onClick={() => handleDoorSelect(i)}
                disabled={revealing !== null || attempts <= 0}
                className={`relative h-48 sm:h-64 rounded-t-[3rem] rounded-b-[1.5rem] border-x-4 border-t-4 transition-all duration-500 overflow-hidden group ${
                  revealing === i 
                    ? 'border-[#2563eb] shadow-[0_0_30px_rgba(37,99,235,0.5)] bg-blue-100 backdrop-blur-md' 
                    : 'border-[#cfe0f5] bg-white/60 hover:bg-white/90 hover:border-blue-300 backdrop-blur-sm'
                }`}
              >
                 <div className="absolute inset-0 flex flex-col items-center justify-center gap-6">
                    <span className="text-5xl grayscale opacity-30 group-hover:grayscale-0 group-hover:opacity-100 group-hover:drop-shadow-[0_0_15px_rgba(37, 99, 235,0.5)] transition-all duration-300 transform group-hover:scale-110">🚪</span>
                    <span className="text-xs sm:text-sm font-black text-slate-500 uppercase tracking-widest group-hover:text-blue-700 transition-colors">Door {i+1}</span>
                 </div>

                 <AnimatePresence>
                    {revealing === i && (
                      <motion.div 
                        initial={{ opacity: 0, scale: 0.8 }} 
                        animate={{ opacity: 1, scale: 1 }}
                        className={`absolute inset-0 flex flex-col items-center justify-center gap-3 z-20 ${
                          result === 'win' 
                            ? 'bg-amber-500/90 shadow-[inset_0_0_50px_rgba(251,191,36,0.6)] backdrop-blur-md' 
                            : (result === 'trap' ? 'bg-rose-600/90 shadow-[inset_0_0_50px_rgba(225,29,72,0.6)] backdrop-blur-md' : 'bg-white/90 backdrop-blur-md')
                        }`}
                      >
                         <motion.span 
                           className="text-5xl drop-shadow-[0_0_20px_rgba(37, 99, 235,0.5)]"
                           animate={result ? { scale: [1, 1.2, 1] } : { rotate: 360 }}
                           transition={result ? { duration: 0.5 } : { duration: 1, repeat: Infinity, ease: "linear" }}
                         >
                           {result === 'win' ? '🏺' : (result === 'trap' ? '💀' : (result === 'lose' ? '💨' : '⌛'))}
                         </motion.span>
                         {result && (
                           <span className={`text-xs sm:text-sm font-black uppercase tracking-widest ${result === 'trap' ? 'text-white' : 'text-slate-900'}`}>
                              {result === 'win' ? '+25 Silver' : (result === 'trap' ? '-5 Points' : 'Empty')}
                           </span>
                         )}
                      </motion.div>
                    )}
                 </AnimatePresence>
              </motion.button>
            ))}
         </div>

         {/* LEGEND */}
         <div className="bg-white border border-[#cfe0f5] p-4 sm:p-8 rounded-[3rem] text-center shadow-xl relative overflow-hidden">
            <div className="absolute -top-10 -left-10 w-48 h-48 bg-blue-600/10 rounded-full blur-3xl pointer-events-none" />
            <h4 className="text-xs sm:text-sm font-black text-blue-600 uppercase tracking-[0.2em] mb-4 relative z-10 drop-shadow-md">Legend of the Vault</h4>
            <p className="text-sm font-medium text-slate-600 leading-relaxed italic px-4 relative z-10">
               "Three doors stand between you and the ancient silver vaults. One holds <span className="text-amber-700 font-bold">fortune</span>, one holds wind, and one... a <span className="text-rose-600 font-bold">deadly trap</span> for the unwary."
            </p>
         </div>
      </div>
    </div>
  );
};

export default MysteryCastle;


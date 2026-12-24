import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { API_BASE } from '../services/mongoService';
import Avatar from '../components/Avatar';
import { QUIZ_SYSTEM_HIDDEN } from '../utils/quizVisibility';

// Winners Circle (Apps partial C): quiz / forum-topic / lotto tabs from
// the global GET /rewards/winners endpoint — approved placement
// rewards only for quiz/forum, real user avatars (initials fallback,
// never a stock photo), and no certificate data on this public list.
type WinnerSource = 'quiz' | 'forum' | 'lotto';

const TABS: { key: WinnerSource; label: string; icon: string; empty: string }[] = [
  ...(QUIZ_SYSTEM_HIDDEN ? [] : [{ key: 'quiz' as WinnerSource, label: 'Quiz', icon: '🧠', empty: 'No quiz winners yet' }]),
  { key: 'forum', label: 'Forum', icon: '💬', empty: 'No forum topic winners yet' },
  { key: 'lotto', label: 'Lotto', icon: '✨', empty: 'No lotto winners yet' },
];

const ordinal = (n: number) => (n === 1 ? '1st' : n === 2 ? '2nd' : n === 3 ? '3rd' : `${n}th`);

const Winners: React.FC = () => {
  const navigate = useNavigate();
  const [source, setSource] = useState<WinnerSource>(QUIZ_SYSTEM_HIDDEN ? 'forum' : 'quiz');
  const [winners, setWinners] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    fetch(`${API_BASE}/rewards/winners?source=${source}`)
      .then(async (r) => {
        const data = await r.json().catch(() => ({} as any));
        if (!r.ok) throw new Error(data?.error || 'Could not load winners.');
        return data;
      })
      .then((data) => { if (!cancelled) setWinners(Array.isArray(data?.winners) ? data.winners : []); })
      .catch((e) => { if (!cancelled) { setWinners([]); setError(e?.message || 'Could not load winners.'); } })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [source]);

  const activeTab = TABS.find((t) => t.key === source) || TABS[0];

  return (
    <div className="min-h-screen bg-[#f0f7ff] font-inter text-slate-900 pb-4 sm:pb-24 overflow-x-hidden">
      <header className="relative overflow-hidden bg-gradient-to-br from-[#1e3a8a] via-[#2563eb] to-[#1d4ed8] p-4 sm:p-6 pt-6 pb-12 sm:pt-12 sm:pb-24 text-center shadow-lg shadow-blue-900/30">
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_60%_0%,_#2563eb33,_transparent_70%)]" />
        <div className="absolute bottom-0 left-0 right-0 h-16 bg-gradient-to-t from-[#f0f7ff] to-transparent" />
        <div className="absolute top-8 right-4 w-32 h-32 bg-blue-600/10 rounded-full blur-3xl" />
        <div className="absolute bottom-12 left-8 w-24 h-24 bg-amber-500/5 rounded-full blur-2xl" />
        <button onClick={() => navigate(-1)} className="absolute left-6 top-12 p-3 bg-white/15 rounded-2xl border border-white/30 backdrop-blur-sm active:scale-90 hover:bg-white/25 transition-all z-10" aria-label="Back">
          <svg className="w-5 h-5 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M15 19l-7-7 7-7" /></svg>
        </button>
        <div className="relative z-10">
          <h1 className="text-sm font-black uppercase tracking-[0.5em] text-amber-400 mb-2">Hall of Fame</h1>
          <h2 className="text-4xl font-black italic tracking-tighter uppercase mb-2 text-white">Winners Circle</h2>
          <p className="text-xs sm:text-sm text-blue-100 font-bold tracking-widest uppercase">The elite of FriendsBD</p>
        </div>
      </header>

      <div className="px-5 max-w-3xl mx-auto">
        {/* Source tabs */}
        <div className="flex bg-white p-1.5 rounded-2xl shadow-lg border border-[#cfe0f5] -mt-6 relative z-20">
          {TABS.map((tab) => (
            <button
              key={tab.key}
              onClick={() => setSource(tab.key)}
              className={`flex-1 min-h-[44px] px-3 py-2.5 rounded-xl text-xs sm:text-sm font-black uppercase tracking-wider transition-all ${source === tab.key ? 'bg-gradient-to-r from-[#2563eb] to-[#1d4ed8] text-white shadow-md' : 'text-slate-600 hover:bg-slate-100 hover:text-blue-600'}`}
            >
              {tab.icon} {tab.label}
            </button>
          ))}
        </div>

        <div className="space-y-3 sm:space-y-6 mt-6">
          {loading && <p className="text-center text-xs sm:text-sm text-slate-500 font-black uppercase tracking-widest">Loading winners...</p>}
          {!loading && error && (
            <p className="text-center text-xs sm:text-sm text-red-600 font-black uppercase tracking-widest py-6">{error}</p>
          )}
          {!loading && !error && winners.length === 0 && (
            <p className="text-center text-xs sm:text-sm text-slate-500 font-black uppercase tracking-widest py-6 sm:py-12">{activeTab.empty}</p>
          )}
          {!loading && winners.map((w, i) => (
            <motion.div key={w.id || i} initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: Math.min(i, 10) * 0.05 }}
              className="bg-white border border-[#cfe0f5] p-4 sm:p-6 rounded-[3rem] flex flex-wrap items-center gap-6 relative group shadow-md hover:border-blue-500/30 transition-all">
              <div className="relative">
                <div className="absolute inset-0 bg-amber-500/10 rounded-[2rem] blur opacity-20 group-hover:opacity-40 transition-opacity" />
                <Avatar src={w.avatar} name={w.name || w.username} textClassName="text-2xl" className="w-20 h-20 rounded-[2.2rem] border-2 border-blue-500/30 relative z-10 object-cover" />
                {typeof w.position === 'number' && (
                  <div className="absolute -top-2 -right-2 min-w-8 h-8 px-1 bg-amber-500 rounded-full flex items-center justify-center text-slate-950 font-black text-sm z-20 shadow-xl">
                    {ordinal(w.position)}
                  </div>
                )}
              </div>
              <div className="flex-1 min-w-0">
                <h3 className="text-xl font-black tracking-tighter mb-1 text-[#1e3a8a] truncate">{w.name || w.username || 'Anonymous'}</h3>
                {w.username && <p className="text-xs font-bold text-blue-600 mb-1">@{w.username}</p>}
                <p className="text-sm font-black text-amber-700 uppercase tracking-widest mb-2 break-words">
                  {source === 'lotto' ? (w.prize || w.reason || 'Prize Won') : (w.title || w.reason || 'Winner')}
                </p>
                <div className="flex flex-wrap items-center gap-2 text-xs sm:text-sm font-bold text-slate-500">
                  {source !== 'lotto' && typeof w.position === 'number' && <span>{ordinal(w.position)} place</span>}
                  {w.rp > 0 && <span className="text-slate-900 font-black">+{w.rp} RP</span>}
                  {w.plusses > 0 && <span className="text-slate-900 font-black">+{w.plusses} Plusses</span>}
                  {w.created_at && <span>{new Date(w.created_at).toLocaleDateString('en-GB')}</span>}
                </div>
                {source !== 'lotto' && w.reason && w.title && (
                  <p className="text-xs text-slate-500 font-medium mt-1 break-words">{w.reason}</p>
                )}
              </div>
              <div className="text-3xl grayscale group-hover:grayscale-0 transition-all opacity-40 group-hover:opacity-100">🏆</div>
            </motion.div>
          ))}
        </div>
      </div>
    </div>
  );
};

export default Winners;

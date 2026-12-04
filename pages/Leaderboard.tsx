import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { mongoService, API_BASE } from '../services/mongoService';

const TABS = [
  { key: 'alltime', label: 'All Time', icon: '🏆' },
  { key: 'weekly', label: 'This Week', icon: '📅' },
  { key: 'daily', label: 'Today', icon: '☀️' },
];

const Leaderboard: React.FC = () => {
  const navigate = useNavigate();
  const [period, setPeriod] = useState<'alltime' | 'daily' | 'weekly'>('alltime');
  const [users, setUsers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const currentUserId = (() => {
    try { return JSON.parse(localStorage.getItem('user_session') || '{}').id; }
    catch { return null; }
  })();

  const fetchLeaderboard = async (p: string) => {
    setLoading(true);
    try {
      const r = await fetch(`${API_BASE}/leaderboard?period=${p}`);
      if (r.ok) { const d = await r.json(); setUsers(d.users || []); }
      else setUsers([]);
    } catch { setUsers([]); }
    finally { setLoading(false); }
  };

  useEffect(() => { fetchLeaderboard(period); }, [period]);

  const podium = users.slice(0, 3);
  const others = users.slice(3);

  const getPointsKey = () => {
    if (period === 'daily') return 'dailyPoints';
    if (period === 'weekly') return 'weeklyPoints';
    return 'points';
  };

  return (
    <div className="min-h-screen bg-gradient-to-b from-[#f0f7ff] via-[#f0f7ff] to-[#f0f7ff] pb-20 overflow-x-hidden">
      <style>{`
        @keyframes float { 0%,100%{transform:translateY(0)} 50%{transform:translateY(-6px)} }
        .lb-card { background:#ffffff; border:1px solid rgba(37, 99, 235,0.06); border-radius:20px; transition:all .3s; }
        .lb-card:hover { border-color:rgba(37, 99, 235,0.15); }
        .lb-input { background:rgba(22,27,34,0.8); border:1px solid #cfe0f5; border-radius:12px; padding:10px 14px; color:#fff; font-size:0.85rem; outline:none; transition:all .3s; }
        .lb-input:focus { border-color:#93c5fd; }
        .lb-btn { padding:8px 20px; border-radius:12px; font-weight:700; font-size:0.75rem; border:none; cursor:pointer; transition:all .3s; }
        .lb-btn-primary { background:linear-gradient(135deg,#2563eb,#2563eb); color:#fff; }
        .lb-btn-primary:hover { transform:translateY(-1px); box-shadow:0 8px 25px rgba(37, 99, 235,0.3); }
        .custom-scrollbar::-webkit-scrollbar { width: 3px; }
        .custom-scrollbar::-webkit-scrollbar-track { background: transparent; }
        .custom-scrollbar::-webkit-scrollbar-thumb { background: #cfe0f5; border-radius: 10px; }
      `}</style>

      {/* Header */}
      <header className="bg-gradient-to-r from-blue-700 via-blue-600 to-blue-600 text-white p-4 sm:p-6 pb-16 sm:pb-20 rounded-b-[2rem] sm:rounded-b-[3rem] shadow-lg shadow-blue-900/30">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div className="flex items-center gap-4">
            <button onClick={() => navigate(-1)} className="p-2 bg-blue-100 rounded-full active:scale-90 transition-transform backdrop-blur-sm">
              <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 19l-7-7m0 0l7-7m-7 7h18"/></svg>
            </button>
            <div>
              <h2 className="text-2xl font-black italic">Leaderboard 👑</h2>
              <p className="text-xs sm:text-sm opacity-70 font-bold uppercase tracking-wider">Top performers</p>
            </div>
          </div>
        </div>
      </header>

      <div className="px-4 -mt-16 flex flex-col gap-6 mb-24 max-w-4xl mx-auto">
        {/* Time Period Tabs */}
        <div className="lb-card p-1.5 flex gap-1">
          {TABS.map(tab => (
            <button
              key={tab.key}
              onClick={() => setPeriod(tab.key as any)}
              className={`flex-1 flex items-center justify-center gap-2 py-3 px-4 rounded-xl text-sm font-black uppercase tracking-wider transition-all ${
                period === tab.key
                  ? 'bg-gradient-to-r from-blue-600 to-blue-600 text-white shadow-lg shadow-blue-900/40 scale-105'
                  : 'text-slate-900/40 hover:text-slate-900/80 hover:bg-blue-50'
              }`}
            >
              <span>{tab.icon}</span>
              <span className="hidden sm:inline">{tab.label}</span>
            </button>
          ))}
        </div>

        {loading ? (
          <div className="flex items-center justify-center py-20">
            <div className="w-10 h-10 border-2 border-blue-500/30 border-t-blue-500 rounded-full animate-spin" />
          </div>
        ) : (
          <>
            {/* Top 3 Podium */}
            <div className="lb-card p-4 sm:p-6 flex flex-col items-center">
              <motion.div initial={{ scale: 0 }} animate={{ scale: 1 }} className="text-4xl mb-3">👑</motion.div>
              <p className="text-xs font-bold text-slate-900/40 uppercase tracking-widest mb-4">{period === 'daily' ? "Today's" : period === 'weekly' ? "This Week's" : 'All Time'} Champions</p>
              <div className="flex items-end justify-center gap-3 sm:gap-6 w-full min-h-[200px]">
                {/* 2nd */}
                {podium[1] && (
                  <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.1 }} className="flex flex-col items-center flex-1 max-w-[120px]">
                    <div className="relative mb-2">
                      <img src={podium[1].avatar} className="w-14 h-14 sm:w-16 sm:h-16 rounded-full border-2 border-blue-400/30 object-cover shadow-lg" alt="" />
                      <span className="absolute -top-2 -right-2 text-xl">🥈</span>
                    </div>
                    <div className="w-full bg-gradient-to-t from-blue-700/40 to-blue-500/20 rounded-t-3xl h-20 sm:h-24 flex flex-col items-center justify-center p-2 text-center border-t border-blue-500/20">
                      {/* FIX-08: rank comes from the server (competition ranking — ties share a rank), never from the podium position. */}
                      <p className="text-xs font-black uppercase text-blue-700">#{podium[1].rank ?? 2}</p>
                      <p className="text-xs font-bold text-slate-900 truncate w-full px-1">{podium[1].name?.split(' ')[0]}{podium[1].isBot ? ' 🤖' : ''}</p>
                      <p className="text-xs font-medium text-blue-700">{podium[1][getPointsKey()] || 0} pts</p>
                    </div>
                  </motion.div>
                )}
                {/* 1st */}
                {podium[0] && (
                  <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0 }} className="flex flex-col items-center flex-1 max-w-[140px]" style={{ animation: 'float 4s ease-in-out infinite' }}>
                    <div className="relative mb-2">
                      <img src={podium[0].avatar} className="w-16 h-16 sm:w-20 sm:h-20 rounded-full border-2 border-amber-400/50 object-cover shadow-xl shadow-amber-900/30" alt="" />
                      <span className="absolute -top-3 -right-2 text-2xl">👑</span>
                    </div>
                    <div className="w-full bg-gradient-to-t from-blue-600 to-blue-400/30 rounded-t-3xl h-28 sm:h-32 flex flex-col items-center justify-center p-2 text-center border-t border-blue-400/30 shadow-lg shadow-blue-900/20">
                      {/* FIX-08: server rank, not the podium slot — a tie at the top shows two #1s. */}
                      <p className="text-xs font-black uppercase text-amber-700">#{podium[0].rank ?? 1}</p>
                      <p className="text-xs sm:text-sm font-black text-slate-900 truncate w-full px-1">{podium[0].name?.split(' ')[0]}{podium[0].isBot ? ' 🤖' : ''}</p>
                      <p className="text-xs sm:text-sm font-bold text-amber-700">{podium[0][getPointsKey()] || 0} pts</p>
                    </div>
                  </motion.div>
                )}
                {/* 3rd */}
                {podium[2] && (
                  <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.2 }} className="flex flex-col items-center flex-1 max-w-[120px]">
                    <div className="relative mb-2">
                      <img src={podium[2].avatar} className="w-14 h-14 sm:w-16 sm:h-16 rounded-full border-2 border-blue-400/20 object-cover shadow-lg" alt="" />
                      <span className="absolute -top-2 -right-2 text-xl">🥉</span>
                    </div>
                    <div className="w-full bg-gradient-to-t from-blue-800/40 to-blue-600/20 rounded-t-3xl h-16 sm:h-20 flex flex-col items-center justify-center p-2 text-center border-t border-blue-500/10">
                      {/* FIX-08: server rank, not the podium slot. */}
                      <p className="text-xs font-black uppercase text-blue-600">#{podium[2].rank ?? 3}</p>
                      <p className="text-xs font-bold text-slate-900 truncate w-full px-1">{podium[2].name?.split(' ')[0]}{podium[2].isBot ? ' 🤖' : ''}</p>
                      <p className="text-xs font-medium text-blue-700">{podium[2][getPointsKey()] || 0} pts</p>
                    </div>
                  </motion.div>
                )}
              </div>
            </div>

            {/* Rankings List */}
            <div className="lb-card p-4">
              <div className="flex items-center gap-2 px-3 mb-1 text-blue-600 font-black uppercase text-xs tracking-widest">
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 7h8m0 0v8m0-8l-8 8-4-4-6 6"/></svg>
                Rankings ({users.length})
              </div>
              {/* FIX-08: competition ranking — equal points share a rank, the next rank is skipped. */}
              <p className="text-[11px] text-slate-900/40 font-medium px-3 mb-3">Ranked by points from the same source as Admin Users — every member included, bots too. Ties share a rank.</p>

              <div className="space-y-1.5 max-h-[500px] overflow-y-auto pr-1 custom-scrollbar">
                {others.length === 0 && users.length === 0 && (
                  <p className="text-center text-sm text-slate-900/40 py-8">No users found.</p>
                )}
                {others.map((rank, index) => {
                  // FIX-08: the rank is the server-computed competition rank — never index+4.
                  const displayRank = typeof rank.rank === 'number' ? rank.rank : index + 4;
                  const isSelf = rank.id === currentUserId;
                  const pts = rank[getPointsKey()] || 0;
                  return (
                    <motion.div
                      initial={{ opacity: 0, x: -10 }}
                      animate={{ opacity: 1, x: 0 }}
                      key={rank.id}
                      className={`flex items-center gap-3 p-3 rounded-2xl transition-all ${
                        isSelf
                          ? 'bg-blue-500/10 border border-blue-500/30 shadow-md'
                          : 'bg-white/50 border border-transparent hover:bg-white hover:border-[#cfe0f5]'
                      }`}
                    >
                      <div className={`w-7 h-7 rounded-full flex items-center justify-center font-black text-xs ${
                        displayRank <= 10 ? 'bg-blue-500/20 text-blue-600' : 'bg-[#cfe0f5]/50 text-slate-900/40'
                      }`}>
                        {displayRank}
                      </div>
                      <div className="flex items-center gap-3 flex-1 min-w-0">
                        <img src={rank.avatar} alt="" className="w-9 h-9 rounded-xl object-cover border border-[#cfe0f5] shrink-0"
                          onError={e => { (e.target as HTMLImageElement).src = `https://picsum.photos/seed/${rank.id}/100`; }} />
                        <div className="min-w-0">
                          <h4 className="font-bold text-sm text-slate-900 truncate">
                            {rank.name} {isSelf && <span className="text-blue-600 text-xs">(You)</span>}
                            {rank.isBot && <span className="ml-1 text-[10px] bg-blue-100 text-blue-700 px-1.5 py-0.5 rounded-full font-black">BOT</span>}
                            {rank.isVerified && <span className="ml-1 text-blue-600">✓</span>}
                          </h4>
                          <p className="text-xs text-slate-900/40 font-medium">Level {rank.level || 1}</p>
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <p className="text-sm font-black text-blue-700">{pts.toLocaleString()}</p>
                        <p className="text-xs text-slate-900/30">pts</p>
                      </div>
                    </motion.div>
                  );
                })}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
};

export default Leaderboard;

import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { User } from '../types';
import { mongoService } from '../services/mongoService';
import { formatAp } from '../utils/formatNumber';
import { dhakaDateKey, dhakaWeekKey } from '../utils/highlightsToday';
import { RankingPodium, RankingListRow, RankingOnlineChip, RankingRowData } from '../components/RankingBoard';

const APLeaderboard: React.FC = () => {
  const navigate = useNavigate();
  const [users, setUsers] = useState<User[]>([]);
  const [mode, setMode] = useState<'daily' | 'weekly' | 'total'>('total');
  
  const currentUserId = (() => {
    try { return JSON.parse(localStorage.getItem('user_session') || '{}').id; }
    catch { return null; }
  })();

  // Effective AP per tab (Apps partial C): daily is AP EARNED today
  // (todayAp, only when todayApDate is the current Dhaka day — the old
  // code ranked the spendable `ap` balance as "daily"), weekly is
  // weeklyAp only when lastWeeklyReset is the current Dhaka Monday,
  // total is lifetime totalAp. Stale counters read as 0, and only
  // members with a positive score are listed.
  const scoreOf = (u: User) => {
    if (mode === 'daily') return u.todayApDate === dhakaDateKey() ? (Number(u.todayAp) || 0) : 0;
    if (mode === 'weekly') return u.lastWeeklyReset === dhakaWeekKey() ? (Number(u.weeklyAp) || 0) : 0;
    return Number(u.totalAp) || 0;
  };

  useEffect(() => {
    const unsubscribe = mongoService.listenUsers((dbUsers) => {
      const sorted = [...dbUsers]
        .filter((u) => scoreOf(u) > 0)
        .sort((a, b) => scoreOf(b) - scoreOf(a));
      setUsers(sorted);
    });
    return () => unsubscribe();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  const getAPBadge = (ap: number) => {
     if (ap >= 1000) return { label: 'Oracle', bg: 'bg-gradient-to-r from-amber-400 via-yellow-500 to-orange-600', icon: '⚡', text: 'text-amber-900', border: 'border-yellow-300' };
     if (ap >= 500) return { label: 'Community Legend', bg: 'bg-gradient-to-r from-blue-500 to-blue-700', icon: '👑', text: 'text-slate-900', border: 'border-blue-400' };
     if (ap >= 200) return { label: 'Helpful Expert', bg: 'bg-gradient-to-r from-emerald-400 to-teal-500', icon: '🌟', text: 'text-slate-900', border: 'border-emerald-300' };
     if (ap >= 50) return { label: 'Rising Star', bg: 'bg-gradient-to-r from-blue-400 to-cyan-500', icon: '✨', text: 'text-slate-900', border: 'border-blue-300' };
     return null;
  };

  const getScore = (u: User) => formatAp(scoreOf(u));

  const rows: RankingRowData[] = users.map((u, i) => ({
    id: u.id, rank: i + 1, name: u.name, username: u.username, avatar: u.avatar,
    scoreLabel: `${getScore(u)} AP`, presenceUser: u, isMe: u.id === currentUserId,
    subLabel: getAPBadge(u.totalAp || 0)?.label,
    onClick: () => navigate(`/profile/${u.username}`),
  }));
  const remainingRows = rows.slice(3);

  return (
    <div className="min-h-screen bg-[#f0f7ff] overflow-x-hidden font-sans pb-4 sm:pb-24">
      <header className="relative bg-gradient-to-br from-[#1e3a8a] via-[#2563eb] to-[#1d4ed8] text-white p-4 pb-10 rounded-b-[2rem] shadow-lg overflow-hidden">
        <div className="relative z-10 flex flex-wrap items-center gap-x-3 gap-y-2">
          <button onClick={() => navigate(-1)} className="p-2 bg-white/15 hover:bg-white/25 rounded-full transition-all shrink-0" aria-label="Back">
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M15 19l-7-7 7-7"/></svg>
          </button>
          <div className="min-w-[180px] flex-1">
            <h2 className="text-lg sm:text-2xl font-black tracking-tight">AP Board ⚡</h2>
            <p className="text-[11px] sm:text-xs font-medium opacity-90">Top community contributors</p>
          </div>
          <RankingOnlineChip rows={rows} />
        </div>
      </header>

      <div className="px-3 sm:px-4 -mt-5 flex flex-col gap-3 max-w-4xl mx-auto relative z-20">
        <div className="flex bg-white p-1 rounded-2xl shadow-lg border border-[#cfe0f5] mx-auto w-full sm:w-auto">
          {(['daily', 'weekly', 'total'] as const).map(m => (
            <button key={m} onClick={() => setMode(m)}
              className={`flex-1 sm:flex-none px-4 sm:px-8 py-2 rounded-xl text-xs sm:text-sm font-bold uppercase tracking-wider transition-all ${mode === m ? 'bg-gradient-to-r from-[#2563eb] to-[#1d4ed8] text-white shadow-md' : 'text-slate-600 hover:bg-slate-100'}`}>
              {m}
            </button>
          ))}
        </div>

        {users.length === 0 ? (
          <div className="bg-white rounded-[2rem] p-6 text-center border border-[#cfe0f5] shadow-sm">
            <p className="text-3xl mb-2">⚡</p>
            <p className="text-sm font-black text-slate-700">{mode === 'daily' ? 'No AP earned yet today' : mode === 'weekly' ? 'No AP earned yet this week' : 'No AP earned yet'}</p>
            <p className="text-xs text-slate-500 mt-1">Earn AP from shouts, forum posts, quizzes and games to appear here.</p>
          </div>
        ) : (
          <>
            <div className="bg-white rounded-[1.5rem] px-3 pt-3 pb-2 shadow-sm border border-[#cfe0f5]">
              <RankingPodium rows={rows} />
            </div>
            {remainingRows.length > 0 && (
              <div className="bg-white rounded-[1.5rem] p-2.5 sm:p-3 shadow-sm border border-[#cfe0f5]">
                <p className="px-1 pb-2 text-[11px] font-black uppercase tracking-widest text-blue-700">Community Rankings ({rows.length})</p>
                <div className="space-y-1.5">
                  {remainingRows.map((row) => <RankingListRow key={row.id} row={row} />)}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
};

export default APLeaderboard;

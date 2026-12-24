import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { User } from '../types';
import { mongoService } from '../services/mongoService';
import { RankingPodium, RankingListRow, RankingOnlineChip, RankingRowData } from '../components/RankingBoard';
import { formatTotalOnlineTime } from '../utils/formatOnlineTime';
import { topOnlineToday, dhakaDateLabel, resetCountdownLabel } from '../utils/highlightsToday';

// Today Top Online ranking page (2026-12-23): dedicated ranking by real
// todayOnlineTime (Asia/Dhaka day) — not the ordinary online members list.
const TopOnlineToday: React.FC = () => {
  const navigate = useNavigate();
  const [users, setUsers] = useState<User[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => mongoService.listenUsers((u) => { setUsers(u); setLoaded(true); }), []);

  const rows = useMemo(() => topOnlineToday(users, now), [users, now]);
  const rankingRows: RankingRowData[] = rows.slice(0, 50).map((row, idx) => ({
    id: row.user.id, rank: idx + 1, name: row.user.name, username: row.user.username, avatar: row.user.avatar,
    scoreLabel: formatTotalOnlineTime(row.onlineSecondsToday), subLabel: 'online today',
    presenceUser: row.user,
    badge: <>{row.user.isPremium && <span className="ml-1">👑</span>}</>,
    onClick: () => navigate(`/profile/${row.user.username}`),
  }));

  return (
    <div className="min-h-screen bg-[#f0f7ff] flex flex-col pb-4 sm:pb-24 font-inter overflow-x-hidden">
      <header className="relative bg-gradient-to-br from-[#065f46] via-[#059669] to-[#10b981] text-white p-4 pb-10 shrink-0 overflow-hidden">
        <div className="absolute -top-10 -right-10 w-56 h-56 bg-white/10 rounded-full blur-3xl" />
        <div className="relative z-10">
          <div className="flex items-center gap-3">
            <button onClick={() => navigate('/highlights')} className="w-10 h-10 shrink-0 bg-white/15 hover:bg-white/25 rounded-xl flex items-center justify-center border border-white/25 transition-all active:scale-95" title="Back to Highlights">
              ⬅️
            </button>
            <div className="min-w-0">
              <h1 className="text-lg sm:text-2xl font-black tracking-tight">🕐 Top Online Today</h1>
              <p className="text-xs sm:text-sm font-bold text-emerald-100">{dhakaDateLabel(now)} · Ranking by online time today</p>
            </div>
            <span className="ml-auto flex shrink-0 items-center gap-1.5">
              <RankingOnlineChip rows={rankingRows} />
              <span className="bg-white/15 border border-white/25 rounded-full px-2.5 py-1 text-[11px] font-black">⏳ {resetCountdownLabel(now)}</span>
            </span>
          </div>
        </div>
      </header>

      <div className="px-3 sm:px-5 -mt-5 relative z-20 max-w-4xl mx-auto w-full">
        <div className="bg-white rounded-[1.5rem] p-3 sm:p-4 border border-[#cfe0f5] shadow-xl text-left">
          {!loaded ? (
            <p className="text-sm font-bold text-slate-400 py-10 text-center">Loading ranking…</p>
          ) : rows.length === 0 ? (
            <div className="text-center py-10 px-4">
              <div className="text-5xl mb-3">🕐</div>
              <p className="text-base font-black text-[#1e3a8a]">No online time yet today</p>
              <p className="text-sm text-slate-500 font-bold mt-1">Members online today will appear in this ranking.</p>
            </div>
          ) : (
            <>
              <RankingPodium rows={rankingRows} />
              <div className="space-y-1.5 mt-3">
                {rankingRows.slice(3).map((row) => <RankingListRow key={row.id} row={row} />)}
              </div>
            </>
          )}
          <button onClick={() => navigate('/highlights')} className="w-10 h-10 shrink-0 bg-white/15 hover:bg-white/25 rounded-xl flex items-center justify-center border border-white/25 transition-all active:scale-95" title="Back to Highlights">
              ⬅️
            </button>
            <div className="min-w-0">
              <h1 className="text-lg sm:text-2xl font-black tracking-tight">🕐 Top Online Today</h1>
              <p className="text-xs sm:text-sm font-bold text-emerald-100">{dhakaDateLabel(now)} · Ranking by online time today</p>
            </div>
            <span className="ml-auto flex shrink-0 items-center gap-1.5">
              <RankingOnlineChip rows={rankingRows} />
              <span className="bg-white/15 border border-white/25 rounded-full px-2.5 py-1 text-[11px] font-black">⏳ {resetCountdownLabel(now)}</span>
            </span>
          </div>
        </div>
    </div>
  );
};

export default TopOnlineToday;

import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { mongoService } from '../services/mongoService';
import { xpBadgeName } from '../utils/xpBadge';
import { RankingPodium, RankingListRow, RankingOnlineChip, RankingRowData } from './RankingBoard';

// Coin/Ball leaderboards (Gold / Silver / Color) in the same small
// ranking design as AP/XP/RP/Top Members (2026-12-24): compact
// podium + compact list rows, presence dot + status word on every
// member, online chip in the header. One shared component so the
// three pages can never drift apart again. Real rows only.
const TABS = [
  { key: 'alltime', label: 'All Time', icon: '🏆' },
  { key: 'weekly', label: 'This Week', icon: '📅' },
  { key: 'daily', label: 'Today', icon: '☀️' },
] as const;

type Period = typeof TABS[number]['key'];

export interface CoinBallLeaderboardProps {
  title: string;
  subtitle: string;
  icon: string;
  unit: string;
  fields: Record<Period, string>;
  emptyText: string;
}

const CoinBallLeaderboard: React.FC<CoinBallLeaderboardProps> = ({ title, subtitle, icon, unit, fields, emptyText }) => {
  const navigate = useNavigate();
  const [period, setPeriod] = useState<Period>('alltime');
  const [users, setUsers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const currentUserId = (() => {
    try { return JSON.parse(localStorage.getItem('user_session') || '{}').id; }
    catch { return null; }
  })();

  const field = fields[period];

  useEffect(() => {
    setLoading(true);
    const unsub = mongoService.listenUsers((dbUsers) => {
      const sorted = dbUsers
        .filter((u: any) => (u[field] || 0) > 0)
        .sort((a: any, b: any) => (b[field] || 0) - (a[field] || 0));
      setUsers(sorted);
      setLoading(false);
    });
    return () => unsub();
  }, [field]);

  const rows: RankingRowData[] = users.map((u, i) => ({
    id: u.id, rank: i + 1, name: u.name, username: u.username, avatar: u.avatar,
    scoreLabel: `${(u[field] || 0).toLocaleString()} ${unit}`,
    presenceUser: u, isMe: u.id === currentUserId,
    subLabel: xpBadgeName(u.points),
    badge: u.isVerified ? <span className="ml-1 text-blue-600">✓</span> : undefined,
    onClick: u.username ? () => navigate(`/profile/${u.username}`) : undefined,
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
            <h2 className="text-lg sm:text-2xl font-black tracking-tight">{title} {icon}</h2>
            <p className="text-[11px] sm:text-xs font-medium opacity-90">{subtitle}</p>
          </div>
          <RankingOnlineChip rows={rows} />
        </div>
      </header>

      <div className="px-3 sm:px-4 -mt-5 flex flex-col gap-3 max-w-4xl mx-auto relative z-20">
        <div className="flex bg-white p-1 rounded-2xl shadow-lg border border-[#cfe0f5] mx-auto w-full sm:w-auto">
          {TABS.map(tab => (
            <button key={tab.key} onClick={() => setPeriod(tab.key)}
              className={`flex-1 sm:flex-none px-3 sm:px-6 py-2 rounded-xl text-xs sm:text-sm font-bold uppercase tracking-wider transition-all ${period === tab.key ? 'bg-gradient-to-r from-[#2563eb] to-[#1d4ed8] text-white shadow-md' : 'text-slate-600 hover:bg-slate-100'}`}>
              <span className="mr-1" aria-hidden="true">{tab.icon}</span>{tab.label}
            </button>
          ))}
        </div>

        {loading ? (
          <div className="bg-white rounded-[1.5rem] p-6 flex items-center justify-center border border-[#cfe0f5] shadow-sm" aria-label="Loading rankings">
            <div className="w-8 h-8 border-2 border-blue-500/30 border-t-[#2563eb] rounded-full animate-spin" />
          </div>
        ) : users.length === 0 ? (
          <div className="bg-white rounded-[2rem] p-6 text-center border border-[#cfe0f5] shadow-sm">
            <p className="text-3xl mb-2">{icon}</p>
            <p className="text-sm font-black text-slate-700">{emptyText}</p>
          </div>
        ) : (
          <>
            <div className="bg-white rounded-[1.5rem] px-3 pt-3 pb-2 shadow-sm border border-[#cfe0f5]">
              <RankingPodium rows={rows} />
            </div>
            {remainingRows.length > 0 && (
              <div className="bg-white rounded-[1.5rem] p-2.5 sm:p-3 shadow-sm border border-[#cfe0f5]">
                <p className="px-1 pb-2 text-[11px] font-black uppercase tracking-widest text-blue-700">Rankings ({rows.length})</p>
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

export default CoinBallLeaderboard;

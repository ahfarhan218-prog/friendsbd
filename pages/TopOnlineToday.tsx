import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { User } from '../types';
import { mongoService } from '../services/mongoService';
import { VerifiedTick } from '../components/VerifiedTick';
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
  const podium = rows.slice(0, 3);
  const podiumOrder = podium.length === 3 ? [podium[1], podium[0], podium[2]] : podium;

  return (
    <div className="min-h-screen bg-[#f0f7ff] flex flex-col pb-4 sm:pb-24 font-inter overflow-x-hidden">
      <header className="relative bg-gradient-to-br from-[#065f46] via-[#059669] to-[#10b981] text-white p-4 sm:p-6 pb-14 shrink-0 overflow-hidden">
        <div className="absolute -top-10 -right-10 w-56 h-56 bg-white/10 rounded-full blur-3xl" />
        <div className="relative z-10">
          <div className="flex items-center gap-3">
            <button onClick={() => navigate('/highlights')} className="w-10 h-10 shrink-0 bg-white/15 hover:bg-white/25 rounded-xl flex items-center justify-center border border-white/25 transition-all active:scale-95" title="Back to Highlights">
              ⬅️
            </button>
            <div className="min-w-0">
              <h1 className="text-xl sm:text-2xl font-black tracking-tight">🕐 Top Online Today</h1>
              <p className="text-xs sm:text-sm font-bold text-emerald-100">{dhakaDateLabel(now)} · Ranking by online time today</p>
            </div>
            <span className="ml-auto shrink-0 bg-white/15 border border-white/25 rounded-full px-3 py-1.5 text-xs font-black">
              ⏳ {resetCountdownLabel(now)}
            </span>
          </div>
        </div>
      </header>

      <div className="px-3 sm:px-5 -mt-7 relative z-20">
        <div className="bg-white rounded-[2rem] p-4 sm:p-6 border border-[#cfe0f5] shadow-xl text-left">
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
              {podium.length > 0 && (
                <div className="flex items-end justify-center gap-2 sm:gap-4 mb-6">
                  {podiumOrder.map(row => {
                    const rank = rows.indexOf(row) + 1;
                    const heights = rank === 1 ? 'h-24' : rank === 2 ? 'h-16' : 'h-12';
                    return (
                      <button key={row.user.id} onClick={() => navigate(`/profile/${row.user.username}`)} className="flex flex-col items-center w-24 sm:w-32 min-w-0 active:scale-95 transition-transform">
                        <span className="text-2xl">{rank === 1 ? '🥇' : rank === 2 ? '🥈' : '🥉'}</span>
                        <img src={row.user.avatar} className={`rounded-2xl object-cover border-2 ${rank === 1 ? 'w-16 h-16 border-amber-400' : 'w-12 h-12 border-[#cfe0f5]'}`} alt="" />
                        <p className="text-xs sm:text-sm font-black text-slate-900 text-center break-words mt-1.5 leading-tight max-w-full">{row.user.name}</p>
                        <p className="text-[11px] font-black text-emerald-600">{formatTotalOnlineTime(row.onlineSecondsToday)} online</p>
                        <div className={`w-full ${heights} mt-2 rounded-t-2xl flex items-start justify-center pt-1.5 font-black text-white ${rank === 1 ? 'bg-gradient-to-b from-amber-400 to-amber-500' : rank === 2 ? 'bg-gradient-to-b from-slate-400 to-slate-500' : 'bg-gradient-to-b from-[#d97706] to-[#b45309]'}`}>
                          {rank}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
              <div className="space-y-2.5">
                {rows.slice(0, 50).map((row, idx) => (
                  <div key={row.user.id} onClick={() => navigate(`/profile/${row.user.username}`)} className="p-3.5 rounded-3xl bg-[#f0f7ff] hover:bg-[#e3eefb] border border-[#cfe0f5] transition-all flex items-center gap-3 cursor-pointer min-w-0">
                    <span className="w-8 h-8 shrink-0 rounded-full bg-white border border-[#cfe0f5] flex items-center justify-center text-sm font-black text-slate-600">
                      {idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : idx + 1}
                    </span>
                    <span className="relative shrink-0">
                      <img src={row.user.avatar} className="w-11 h-11 rounded-2xl object-cover border border-[#cfe0f5]" alt="" />
                      <span className={`absolute -bottom-1 -right-1 w-3.5 h-3.5 rounded-full border-2 border-white ${row.online ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'}`} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-black text-slate-900 flex items-center gap-1">
                        <span className="truncate">{row.user.name}</span>
                        <VerifiedTick tick={(row.user as any).verifiedTick} size={14} />
                        {row.user.isPremium && <span className="shrink-0">👑</span>}
                      </p>
                      <p className="truncate text-[11px] font-bold text-slate-500">{row.user.username ? `@${row.user.username}` : '—'}{row.online ? ' · 🟢 Online now' : ''}</p>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="text-sm font-black text-emerald-600">{formatTotalOnlineTime(row.onlineSecondsToday)}</p>
                      <p className="text-[11px] font-black text-slate-500">online today</p>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
          <button onClick={() => navigate('/highlights')} className="w-full mt-5 bg-[#2563eb] hover:bg-blue-500 text-white font-black py-3 rounded-2xl transition-all active:scale-95">
            ← Back to Highlights
          </button>
        </div>
      </div>
    </div>
  );
};

export default TopOnlineToday;

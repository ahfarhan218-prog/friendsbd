import React, { useState, useEffect, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { motion } from 'framer-motion';
import { mongoService, API_BASE } from '../services/mongoService';
import { rpService, RpLeaderboardEntry } from '../services/rpService';
import { shoutNotifApi, ReactionLeaderEntry, leaderboardApi, EliteLeaderboard } from '../services/siteFeatures';
import Avatar from '../components/Avatar';
// Elite Tools (Phase 2): animated nickname + crown on the leaderboard.
import { EliteName } from '../components/EliteIdentity';
import { xpBadgeName } from '../utils/xpBadge';

const RP_CATEGORIES = [
  { key: '', label: 'All', icon: '🏆' },
  { key: 'general', label: 'General Knowledge', icon: '📚' },
  { key: 'sports', label: 'Sports', icon: '⚽' },
  { key: 'entertainment', label: 'Entertainment', icon: '🎬' },
];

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
  // ── RP Leaderboard ───────────────────────────────────────────────────────
  const [board, setBoard] = useState<'points' | 'rp'>('points');
  const [rpCategory, setRpCategory] = useState('');
  const [rpSeason, setRpSeason] = useState<'current' | 'all'>('current');
  const [rpEntries, setRpEntries] = useState<RpLeaderboardEntry[]>([]);
  const [rpLoading, setRpLoading] = useState(false);
  const [currentSeason, setCurrentSeason] = useState<any | null>(null);
  // ── Most Loved This Week (idea 13): whose shouts got the most
  // reactions this week — real data only, clean empty state.
  const [loved, setLoved] = useState<ReactionLeaderEntry[]>([]);
  const [lovedLoaded, setLovedLoaded] = useState(false);
  // ── Elite Leaderboard & Hall of Fame (Elite Tools Phase 4) ─────────
  // Active Elite members only, ranked by points with the same
  // competition ranking as the main board. Public read — the server
  // only ever returns Elite rows.
  const [eliteBoard, setEliteBoard] = useState<EliteLeaderboard | null>(null);
  const [eliteLoaded, setEliteLoaded] = useState(false);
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

  useEffect(() => {
    let cancelled = false;
    shoutNotifApi.reactionLeaderboard('week')
      .then(list => { if (!cancelled && Array.isArray(list)) setLoved(list); })
      .catch(() => {})
      .finally(() => { if (!cancelled) setLovedLoaded(true); });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    let cancelled = false;
    leaderboardApi.elite()
      .then(b => { if (!cancelled) setEliteBoard(b); })
      .catch(() => {})
      .finally(() => { if (!cancelled) setEliteLoaded(true); });
    return () => { cancelled = true; };
  }, []);

  // Most Loved tile (2026-12-07): the Apps Center tile navigates here via
  // #/ranks?section=most-loved — scroll straight to the section. Runs on
  // mount and again once the section data loads (layout shifts), but only
  // once per visit; a plain #/ranks visit never scrolls.
  const [searchParams] = useSearchParams();
  const lovedRef = useRef<HTMLDivElement | null>(null);
  const lovedScrolled = useRef(false);
  useEffect(() => {
    if (lovedScrolled.current) return;
    if (searchParams.get('section') === 'most-loved' && lovedRef.current) {
      lovedScrolled.current = true;
      requestAnimationFrame(() => {
        lovedRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    }
  }, [searchParams, lovedLoaded]);

  // Elite board (Phase 4): /elite-tools links here via
  // #/ranks?section=elite — same one-time scroll pattern as Most Loved.
  const eliteRef = useRef<HTMLDivElement | null>(null);
  const eliteScrolled = useRef(false);
  useEffect(() => {
    if (eliteScrolled.current) return;
    if (searchParams.get('section') === 'elite' && eliteRef.current) {
      eliteScrolled.current = true;
      requestAnimationFrame(() => {
        eliteRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    }
  }, [searchParams, eliteLoaded]);

  // RP board: fetch on board/category/season change; season label best-effort.
  useEffect(() => {
    if (board !== 'rp') return;
    let cancelled = false;
    setRpLoading(true);
    rpService.getRpLeaderboard({ category: rpCategory || undefined, season: rpSeason, limit: 50 })
      .then(list => { if (!cancelled) setRpEntries(list); })
      .catch(() => { if (!cancelled) setRpEntries([]); })
      .finally(() => { if (!cancelled) setRpLoading(false); });
    rpService.getCurrentSeason().then(s => { if (!cancelled) setCurrentSeason(s); }).catch(() => {});
    return () => { cancelled = true; };
  }, [board, rpCategory, rpSeason]);

  const podium = users.slice(0, 3);
  const others = users.slice(3);

  // Server ranks by the EFFECTIVE period value (stale daily/weekly
  // counters read as 0 for the current Dhaka day/week) and returns it
  // as periodPoints; the raw period field is overwritten with the same
  // effective value, so either reads correctly.
  const periodPts = (u: any) => (typeof u?.periodPoints === 'number' ? u.periodPoints : (u?.[period === 'daily' ? 'dailyPoints' : period === 'weekly' ? 'weeklyPoints' : 'points'] || 0));

  return (
    <div className="min-h-screen bg-gradient-to-b from-[#f0f7ff] via-[#f0f7ff] to-[#f0f7ff] pb-4 sm:pb-20 overflow-x-hidden">
      <style>{`
        @keyframes float { 0%,100%{transform:translateY(0)} 50%{transform:translateY(-6px)} }
        .lb-card { background:#ffffff; border:1px solid rgba(37, 99, 235,0.06); border-radius:20px; transition:all .3s; }
        .lb-card:hover { border-color:rgba(37, 99, 235,0.15); }
        .lb-input { background:#ffffff; border:1px solid #cfe0f5; border-radius:12px; padding:10px 14px; color:#1e293b; font-size:0.85rem; outline:none; transition:all .3s; }
        .lb-input:focus { border-color:#2563eb; }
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
              <h2 className="text-xl sm:text-2xl font-black italic">Leaderboard 👑</h2>
              <p className="text-xs sm:text-sm opacity-70 font-bold uppercase tracking-wider">Top performers</p>
            </div>
          </div>
        </div>
      </header>

      <div className="px-4 -mt-6 flex flex-col gap-6 mb-6 sm:mb-24 max-w-4xl mx-auto">
        {/* Board switch: Points vs RP */}
        <div className="lb-card p-1.5 flex gap-1">
          {([
            { key: 'points', label: 'Points Board', icon: '⭐' },
            { key: 'rp', label: 'RP Leaderboard', icon: '🏆' },
          ] as const).map(b => (
            <button
              key={b.key}
              onClick={() => setBoard(b.key)}
              className={`flex-1 flex items-center justify-center gap-2 py-3 px-4 rounded-xl text-sm font-black uppercase tracking-wider transition-all ${
                board === b.key
                  ? 'bg-gradient-to-r from-blue-600 to-blue-600 text-white shadow-lg shadow-blue-900/40 scale-105'
                  : 'text-slate-500 hover:text-slate-900/80 hover:bg-blue-50'
              }`}
            >
              <span>{b.icon}</span>
              <span className="hidden sm:inline">{b.label}</span>
              <span className="sm:hidden">{b.key === 'rp' ? 'RP' : 'Points'}</span>
            </button>
          ))}
        </div>

        {/* ── Most Loved This Week (idea 13) ─────────────────────────────── */}
        <div ref={lovedRef} className="lb-card p-4 sm:p-5 scroll-mt-24">
          <p className="text-xs font-black text-slate-500 uppercase tracking-widest">❤️ Most Loved This Week</p>
          <p className="text-xs text-slate-500 font-bold mt-0.5">Whose shouts got the most reactions this week</p>
          {!lovedLoaded ? (
            <div className="flex justify-center py-6">
              <div className="w-8 h-8 border-2 border-blue-500/30 border-t-blue-500 rounded-full animate-spin" />
            </div>
          ) : loved.length === 0 ? (
            <p className="text-sm font-bold text-slate-500 text-center py-6">No reactions yet this week</p>
          ) : (
            <div className="mt-3 space-y-2">
              {loved.map((entry, i) => (
                <button
                  key={entry.userId}
                  onClick={() => navigate(`/profile/${entry.username}`)}
                  className="w-full flex items-center gap-3 p-2 rounded-2xl hover:bg-blue-50 transition-all text-left"
                >
                  <span className="w-7 text-center text-sm font-black text-slate-500 shrink-0">
                    {i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : `#${i + 1}`}
                  </span>
                  <Avatar src={entry.avatar} name={entry.name || entry.username} className="w-9 h-9 rounded-xl object-cover border border-blue-100 shrink-0" />
                  <span className="flex-1 min-w-0">
                    <span className="block text-sm font-black text-slate-900 truncate"><EliteName user={{ isPremium: entry.isPremium, activeCosmetics: { nameColor: entry.nameColor } }} name={entry.name || entry.username} showBadge className="text-sm font-black" /></span>
                    <span className="block text-xs text-blue-600 font-bold truncate">@{entry.username}</span>
                  </span>
                  <span className="text-sm font-black text-rose-500 shrink-0">❤️ {entry.reactions}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* ── Elite Leaderboard & Hall of Fame (Phase 4) ─────────────── */}
        <div ref={eliteRef} className="lb-card p-4 sm:p-5 scroll-mt-24" style={{ borderColor: 'rgba(245,179,1,0.4)' }}>
          <p className="text-xs font-black text-slate-500 uppercase tracking-widest">👑 Elite Leaderboard</p>
          <p className="text-xs text-slate-500 font-bold mt-0.5">Active Elite members, ranked by points — same ranking as the main board</p>
          {!eliteLoaded ? (
            <div className="flex justify-center py-6">
              <div className="w-8 h-8 border-2 border-blue-500/30 border-t-blue-500 rounded-full animate-spin" />
            </div>
          ) : !eliteBoard || eliteBoard.users.length === 0 ? (
            <p className="text-sm font-bold text-slate-500 text-center py-6">No Elite members on the board yet</p>
          ) : (
            <div className="mt-3 space-y-2">
              {eliteBoard.users.slice(0, 10).map((entry, i) => (
                <button
                  key={entry.id}
                  onClick={() => navigate(`/profile/${entry.username}`)}
                  className="w-full flex items-center gap-3 p-2 rounded-2xl hover:bg-amber-50 transition-all text-left"
                >
                  <span className="w-7 text-center text-sm font-black text-slate-500 shrink-0">
                    {i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : `#${entry.rank}`}
                  </span>
                  <Avatar src={entry.avatar} name={entry.name || entry.username} className="w-9 h-9 rounded-xl object-cover border border-amber-200 shrink-0" />
                  <span className="flex-1 min-w-0">
                    <span className="block text-sm font-black text-slate-900 truncate"><EliteName user={entry} name={entry.name || entry.username} showBadge className="text-sm font-black" /></span>
                    <span className="block text-xs text-blue-600 font-bold truncate">@{entry.username}</span>
                  </span>
                  <span className="text-sm font-black text-amber-600 shrink-0">{(entry.points || 0).toLocaleString()} pts</span>
                </button>
              ))}
            </div>
          )}
          {eliteBoard && eliteBoard.hallOfFame && (eliteBoard.hallOfFame.champions.length > 0 || eliteBoard.hallOfFame.veterans.length > 0) && (
            <div className="mt-4 pt-3 border-t border-amber-100">
              <p className="text-xs font-black text-slate-500 uppercase tracking-widest">🏆 Hall of Fame</p>
              {eliteBoard.hallOfFame.champions.length > 0 && (
                <p className="text-sm font-bold text-slate-700 mt-1.5">All-time top Elite: {eliteBoard.hallOfFame.champions.map((c) => c.name || c.username).join(', ')}</p>
              )}
              {eliteBoard.hallOfFame.veterans.length > 0 && (
                <p className="text-sm font-bold text-slate-700 mt-1">🎖️ Anniversary veterans ({eliteBoard.hallOfFame.veterans.length}): {eliteBoard.hallOfFame.veterans.slice(0, 5).map((v) => v.name || v.username).join(', ')}{eliteBoard.hallOfFame.veterans.length > 5 ? ` +${eliteBoard.hallOfFame.veterans.length - 5} more` : ''}</p>
              )}
            </div>
          )}
          <button onClick={() => navigate('/elite-tools')} className="mt-3 text-sm font-black text-amber-700 hover:text-amber-800">See all Elite tools →</button>
        </div>

        {/* ── RP Leaderboard ─────────────────────────────────────────── */}
        {board === 'rp' && (
          <>
            {currentSeason && (
              <div className="lb-card p-4 flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-black text-slate-900">🗓️ {currentSeason.name || 'Current Season'}</p>
                <p className="text-xs text-slate-500 font-bold">
                  {currentSeason.endsAt ? `Ends ${new Date(currentSeason.endsAt).toLocaleDateString()}` : 'Season in progress'}
                  {' · '}Season Champion earns a permanent title
                </p>
              </div>
            )}
            <div className="lb-card p-1.5 flex gap-1 overflow-x-auto">
              {RP_CATEGORIES.map(c => (
                <button
                  key={c.key || 'all'}
                  onClick={() => setRpCategory(c.key)}
                  className={`flex-1 flex items-center justify-center gap-2 py-3 px-3 rounded-xl text-xs sm:text-sm font-black uppercase tracking-wider transition-all whitespace-nowrap ${
                    rpCategory === c.key
                      ? 'bg-gradient-to-r from-blue-600 to-blue-600 text-white shadow-lg shadow-blue-900/40'
                      : 'text-slate-500 hover:text-slate-900/80 hover:bg-blue-50'
                  }`}
                >
                  <span>{c.icon}</span>
                  <span>{c.label}</span>
                </button>
              ))}
            </div>
            <div className="lb-card p-1.5 flex gap-1">
              {([
                { key: 'current', label: 'This Season' },
                { key: 'all', label: 'All Time' },
              ] as const).map(s => (
                <button
                  key={s.key}
                  onClick={() => setRpSeason(s.key)}
                  className={`flex-1 py-3 px-4 rounded-xl text-sm font-black uppercase tracking-wider transition-all ${
                    rpSeason === s.key
                      ? 'bg-gradient-to-r from-blue-600 to-blue-600 text-white shadow-lg shadow-blue-900/40'
                      : 'text-slate-500 hover:text-slate-900/80 hover:bg-blue-50'
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>

            {rpLoading ? (
              <div className="flex items-center justify-center py-10 sm:py-20">
                <div className="w-10 h-10 border-2 border-blue-500/30 border-t-blue-500 rounded-full animate-spin" />
              </div>
            ) : rpEntries.length === 0 ? (
              <div className="lb-card p-4 sm:p-8 text-center">
                <span className="text-3xl block mb-2">🏆</span>
                <p className="text-sm font-black text-slate-900">No RP earned yet</p>
                <p className="text-xs text-slate-500 mt-1">Win forum quizzes to climb the RP board.</p>
              </div>
            ) : (
              <>
                {/* RP podium */}
                <div className="lb-card p-4 sm:p-6 flex flex-col items-center">
                  <motion.div initial={{ scale: 0 }} animate={{ scale: 1 }} className="text-4xl mb-3">🏆</motion.div>
                  <p className="text-xs font-bold text-slate-500 uppercase tracking-widest mb-4">Top RP Holders</p>
                  <div className="flex items-end justify-center gap-3 sm:gap-6 w-full min-h-[200px]">
                    {rpEntries[1] && (
                      <div className="flex flex-col items-center flex-1 max-w-[120px]">
                        <div className="relative mb-2">
                          <Avatar src={rpEntries[1].avatar} name={rpEntries[1].username} className="w-14 h-14 sm:w-16 sm:h-16 rounded-full border-2 border-blue-400/30 object-cover shadow-lg" />
                          <span className="absolute -top-2 -right-2 text-xl">🥈</span>
                        </div>
                        <div className="w-full bg-gradient-to-t from-blue-700/40 to-blue-500/20 rounded-t-3xl h-20 sm:h-24 flex flex-col items-center justify-center p-2 text-center border-t border-blue-500/20">
                          <p className="text-xs font-black uppercase text-blue-700">#{rpEntries[1].rank ?? 2}</p>
                          <p className="text-xs font-bold text-slate-900 truncate w-full px-1">{rpEntries[1].username}</p>
                          <p className="text-xs font-medium text-blue-700">{rpEntries[1].rp || 0} RP</p>
                        </div>
                      </div>
                    )}
                    {rpEntries[0] && (
                      <div className="flex flex-col items-center flex-1 max-w-[140px]" style={{ animation: 'float 4s ease-in-out infinite' }}>
                        <div className="relative mb-2">
                          <Avatar src={rpEntries[0].avatar} name={rpEntries[0].username} className="w-16 h-16 sm:w-20 sm:h-20 rounded-full border-2 border-amber-400/50 object-cover shadow-xl shadow-amber-900/30" />
                          <span className="absolute -top-3 -right-2 text-2xl">👑</span>
                        </div>
                        <div className="w-full bg-gradient-to-t from-blue-600 to-blue-400/30 rounded-t-3xl h-28 sm:h-32 flex flex-col items-center justify-center p-2 text-center border-t border-blue-400/30 shadow-lg shadow-blue-900/20">
                          <p className="text-xs font-black uppercase text-amber-700">#{rpEntries[0].rank ?? 1}</p>
                          <p className="text-xs sm:text-sm font-black text-slate-900 truncate w-full px-1">{rpEntries[0].username}</p>
                          <p className="text-xs sm:text-sm font-bold text-amber-700">{rpEntries[0].rp || 0} RP</p>
                        </div>
                      </div>
                    )}
                    {rpEntries[2] && (
                      <div className="flex flex-col items-center flex-1 max-w-[120px]">
                        <div className="relative mb-2">
                          <Avatar src={rpEntries[2].avatar} name={rpEntries[2].username} className="w-14 h-14 sm:w-16 sm:h-16 rounded-full border-2 border-blue-400/20 object-cover shadow-lg" />
                          <span className="absolute -top-2 -right-2 text-xl">🥉</span>
                        </div>
                        <div className="w-full bg-gradient-to-t from-blue-800/40 to-blue-600/20 rounded-t-3xl h-16 sm:h-20 flex flex-col items-center justify-center p-2 text-center border-t border-blue-500/10">
                          <p className="text-xs font-black uppercase text-blue-600">#{rpEntries[2].rank ?? 3}</p>
                          <p className="text-xs font-bold text-slate-900 truncate w-full px-1">{rpEntries[2].username}</p>
                          <p className="text-xs font-medium text-blue-700">{rpEntries[2].rp || 0} RP</p>
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {/* RP rankings list */}
                <div className="lb-card p-4">
                  <div className="flex items-center gap-2 px-3 mb-3 text-blue-600 font-black uppercase text-xs tracking-widest">
                    <svg width="16" height="16" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 7h8m0 0v8m0-8l-8 8-4-4-6 6" /></svg>
                    RP Rankings ({rpEntries.length})
                  </div>
                  <div className="space-y-1.5 max-h-[500px] overflow-y-auto pr-1 custom-scrollbar">
                    {rpEntries.map((entry, index) => {
                      const displayRank = typeof entry.rank === 'number' ? entry.rank : index + 1;
                      const isSelf = entry.userId === currentUserId;
                      return (
                        <motion.div
                          initial={{ opacity: 0, x: -10 }}
                          animate={{ opacity: 1, x: 0 }}
                          key={entry.userId}
                          onClick={() => navigate(`/profile/${entry.userId}`)}
                          className={`flex items-center gap-3 p-3 rounded-2xl transition-all cursor-pointer ${
                            isSelf
                              ? 'bg-blue-500/10 border border-blue-500/30 shadow-md'
                              : 'bg-white/50 border border-transparent hover:bg-white hover:border-[#cfe0f5]'
                          }`}
                        >
                          <div className={`w-7 h-7 rounded-full flex items-center justify-center font-black text-xs shrink-0 ${
                            displayRank <= 10 ? 'bg-blue-500/20 text-blue-600' : 'bg-[#cfe0f5]/50 text-slate-500'
                          }`}>
                            {displayRank}
                          </div>
                          <div className="flex items-center gap-3 flex-1 min-w-0">
                            <Avatar src={entry.avatar} name={entry.username} className="w-9 h-9 rounded-xl object-cover border border-[#cfe0f5] shrink-0" />
                            <div className="min-w-0">
                              <h4 className="font-bold text-sm text-slate-900 truncate">
                                {entry.username} {isSelf && <span className="text-blue-600 text-xs">(You)</span>}
                              </h4>
                              <p className="text-xs text-slate-500 font-medium truncate">
                                {(entry.titles || []).join(' · ') || 'No title yet'}
                              </p>
                            </div>
                          </div>
                          <div className="text-right shrink-0">
                            <p className="text-sm font-black text-blue-700">{(entry.rp || 0).toLocaleString()} RP</p>
                          </div>
                        </motion.div>
                      );
                    })}
                  </div>
                </div>
              </>
            )}
          </>
        )}

        {/* Time Period Tabs */}
        {board === 'points' && (
        <div className="lb-card p-1.5 flex gap-1">
          {TABS.map(tab => (
            <button
              key={tab.key}
              onClick={() => setPeriod(tab.key as any)}
              className={`flex-1 flex items-center justify-center gap-2 py-3 px-4 rounded-xl text-sm font-black uppercase tracking-wider transition-all ${
                period === tab.key
                  ? 'bg-gradient-to-r from-blue-600 to-blue-600 text-white shadow-lg shadow-blue-900/40 scale-105'
                  : 'text-slate-500 hover:text-slate-900/80 hover:bg-blue-50'
              }`}
            >
              <span>{tab.icon}</span>
              <span className="hidden sm:inline">{tab.label}</span>
            </button>
          ))}
        </div>
        )}

        {board === 'points' && (loading ? (
          <div className="flex items-center justify-center py-10 sm:py-20">
            <div className="w-10 h-10 border-2 border-blue-500/30 border-t-blue-500 rounded-full animate-spin" />
          </div>
        ) : (
          <>
            {/* Top 3 Podium */}
            <div className="lb-card p-4 sm:p-6 flex flex-col items-center">
              <motion.div initial={{ scale: 0 }} animate={{ scale: 1 }} className="text-4xl mb-3">👑</motion.div>
              <p className="text-xs font-bold text-slate-500 uppercase tracking-widest mb-4">{period === 'daily' ? "Today's" : period === 'weekly' ? "This Week's" : 'All Time'} Champions</p>
              <div className="flex items-end justify-center gap-3 sm:gap-6 w-full min-h-[200px]">
                {/* 2nd */}
                {podium[1] && (
                  <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.1 }} className="flex flex-col items-center flex-1 max-w-[120px]">
                    <div className="relative mb-2">
                      <Avatar src={podium[1].avatar} name={podium[1].name} className="w-14 h-14 sm:w-16 sm:h-16 rounded-full border-2 border-blue-400/30 object-cover shadow-lg" />
                      <span className="absolute -top-2 -right-2 text-xl">🥈</span>
                    </div>
                    <div className="w-full bg-gradient-to-t from-blue-700/40 to-blue-500/20 rounded-t-3xl h-20 sm:h-24 flex flex-col items-center justify-center p-2 text-center border-t border-blue-500/20">
                      {/* FIX-08: rank comes from the server (competition ranking — ties share a rank), never from the podium position. */}
                      <p className="text-xs font-black uppercase text-blue-700">#{podium[1].rank ?? 2}</p>
                      <p className="text-xs font-bold text-slate-900 truncate w-full px-1"><EliteName user={podium[1]} name={podium[1].name?.split(' ')[0] || ''} showBadge className="text-xs font-bold" />{podium[1].isBot ? ' 🤖' : ''}</p>
                      <p className="text-xs font-medium text-blue-700">{periodPts(podium[1])} pts</p>
                    </div>
                  </motion.div>
                )}
                {/* 1st */}
                {podium[0] && (
                  <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0 }} className="flex flex-col items-center flex-1 max-w-[140px]" style={{ animation: 'float 4s ease-in-out infinite' }}>
                    <div className="relative mb-2">
                      <Avatar src={podium[0].avatar} name={podium[0].name} className="w-16 h-16 sm:w-20 sm:h-20 rounded-full border-2 border-amber-400/50 object-cover shadow-xl shadow-amber-900/30" />
                      <span className="absolute -top-3 -right-2 text-2xl">👑</span>
                    </div>
                    <div className="w-full bg-gradient-to-t from-blue-600 to-blue-400/30 rounded-t-3xl h-28 sm:h-32 flex flex-col items-center justify-center p-2 text-center border-t border-blue-400/30 shadow-lg shadow-blue-900/20">
                      {/* FIX-08: server rank, not the podium slot — a tie at the top shows two #1s. */}
                      <p className="text-xs font-black uppercase text-amber-700">#{podium[0].rank ?? 1}</p>
                      <p className="text-xs sm:text-sm font-black text-slate-900 truncate w-full px-1"><EliteName user={podium[0]} name={podium[0].name?.split(' ')[0] || ''} showBadge className="text-xs sm:text-sm font-black" />{podium[0].isBot ? ' 🤖' : ''}</p>
                      <p className="text-xs sm:text-sm font-bold text-amber-700">{periodPts(podium[0])} pts</p>
                    </div>
                  </motion.div>
                )}
                {/* 3rd */}
                {podium[2] && (
                  <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.2 }} className="flex flex-col items-center flex-1 max-w-[120px]">
                    <div className="relative mb-2">
                      <Avatar src={podium[2].avatar} name={podium[2].name} className="w-14 h-14 sm:w-16 sm:h-16 rounded-full border-2 border-blue-400/20 object-cover shadow-lg" />
                      <span className="absolute -top-2 -right-2 text-xl">🥉</span>
                    </div>
                    <div className="w-full bg-gradient-to-t from-blue-800/40 to-blue-600/20 rounded-t-3xl h-16 sm:h-20 flex flex-col items-center justify-center p-2 text-center border-t border-blue-500/10">
                      {/* FIX-08: server rank, not the podium slot. */}
                      <p className="text-xs font-black uppercase text-blue-600">#{podium[2].rank ?? 3}</p>
                      <p className="text-xs font-bold text-slate-900 truncate w-full px-1"><EliteName user={podium[2]} name={podium[2].name?.split(' ')[0] || ''} showBadge className="text-xs font-bold" />{podium[2].isBot ? ' 🤖' : ''}</p>
                      <p className="text-xs font-medium text-blue-700">{periodPts(podium[2])} pts</p>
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
              <p className="text-[11px] text-slate-500 font-medium px-3 mb-3">Ranked by points from the same source as Admin Users — every member included, bots too. Ties share a rank.</p>

              <div className="space-y-1.5 max-h-[500px] overflow-y-auto pr-1 custom-scrollbar">
                {others.length === 0 && users.length === 0 && (
                  <p className="text-center text-sm text-slate-500 py-4 sm:py-8">No users found.</p>
                )}
                {others.map((rank, index) => {
                  // FIX-08: the rank is the server-computed competition rank — never index+4.
                  const displayRank = typeof rank.rank === 'number' ? rank.rank : index + 4;
                  const isSelf = rank.id === currentUserId;
                  const pts = periodPts(rank);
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
                        displayRank <= 10 ? 'bg-blue-500/20 text-blue-600' : 'bg-[#cfe0f5]/50 text-slate-500'
                      }`}>
                        {displayRank}
                      </div>
                      <div className="flex items-center gap-3 flex-1 min-w-0">
                        <Avatar src={rank.avatar} name={rank.name} className="w-9 h-9 rounded-xl object-cover border border-[#cfe0f5] shrink-0" />
                        <div className="min-w-0">
                          <h4 className="font-bold text-sm text-slate-900 truncate">
                            <EliteName user={rank} name={rank.name} showBadge className="font-bold text-sm" /> {isSelf && <span className="text-blue-600 text-xs">(You)</span>}
                            {rank.isBot && <span className="ml-1 text-[10px] bg-blue-100 text-blue-700 px-1.5 py-0.5 rounded-full font-black">BOT</span>}
                            {rank.isVerified && <span className="ml-1 text-blue-600">✓</span>}
                          </h4>
                          <p className="text-xs text-slate-500 font-medium">{xpBadgeName(rank.points)}</p>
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
        ))}
      </div>
    </div>
  );
};

export default Leaderboard;

import React, { useState, useEffect, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { mongoService, API_BASE } from '../services/mongoService';
import { rpService, RpLeaderboardEntry } from '../services/rpService';
import { shoutNotifApi, ReactionLeaderEntry, leaderboardApi, EliteLeaderboard } from '../services/siteFeatures';
import Avatar from '../components/Avatar';
// Elite Tools (Phase 2): animated nickname + crown on the leaderboard.
import { EliteName } from '../components/EliteIdentity';
import { xpBadgeName } from '../utils/xpBadge';
import { RankingPodium, RankingListRow, RankingOnlineChip, RankingRowData } from '../components/RankingBoard';
import { PresenceDot, PresenceLabel } from '../components/PresenceDot';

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

  // Server ranks by the EFFECTIVE period value (stale daily/weekly
  // counters read as 0 for the current Dhaka day/week) and returns it
  // as periodPoints; the raw period field is overwritten with the same
  // effective value, so either reads correctly.
  const periodPts = (u: any) => (typeof u?.periodPoints === 'number' ? u.periodPoints : (u?.[period === 'daily' ? 'dailyPoints' : period === 'weekly' ? 'weeklyPoints' : 'points'] || 0));

  // Small ranking design rows (demo ranking-pages-small-demo).
  const xpRows: RankingRowData[] = users.map((u: any, i: number) => ({
    id: u.id, rank: typeof u.rank === 'number' ? u.rank : i + 1, name: u.name, username: u.username, avatar: u.avatar,
    scoreLabel: `${periodPts(u).toLocaleString()} XP`, subLabel: xpBadgeName(u.points), presenceUser: u,
    isMe: u.id === currentUserId, badge: <>{u.isBot && <span className="ml-1 text-[10px]">🤖</span>}{u.isVerified && <span className="ml-1 text-blue-600">✓</span>}</>,
    onClick: () => navigate(`/profile/${u.username}`),
  }));
  const rpRows: RankingRowData[] = rpEntries.map((e, i) => ({
    id: e.userId, rank: typeof e.rank === 'number' ? e.rank : i + 1, name: e.name || e.username, username: e.username, avatar: e.avatar,
    scoreLabel: `${(e.rp || 0).toLocaleString()} RP`, subLabel: (e.titles || []).join(' · ') || undefined,
    presenceUser: e, isMe: e.userId === currentUserId,
    onClick: () => navigate(`/profile/${e.userId}`),
  }));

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
      <header className="bg-gradient-to-r from-blue-700 via-blue-600 to-blue-600 text-white p-4 pb-10 rounded-b-[2rem] shadow-lg shadow-blue-900/30">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div className="flex items-center gap-4">
            <button onClick={() => navigate(-1)} className="p-2 bg-blue-100 rounded-full active:scale-90 transition-transform backdrop-blur-sm">
              <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 19l-7-7m0 0l7-7m-7 7h18"/></svg>
            </button>
            <div>
              <h2 className="text-lg sm:text-2xl font-black italic">Leaderboard 👑</h2>
              <p className="text-[11px] sm:text-xs opacity-70 font-bold uppercase tracking-wider">Top performers</p>
            </div>
          </div>
          <RankingOnlineChip rows={board === 'rp' ? rpRows : xpRows} />
        </div>
      </header>

      <div className="px-3 sm:px-4 -mt-5 flex flex-col gap-3 mb-6 sm:mb-24 max-w-4xl mx-auto">
        {/* Board switch: Points vs RP */}
        <div className="lb-card p-1.5 flex gap-1">
          {([
            { key: 'points', label: 'XP Board', icon: '⭐' },
            { key: 'rp', label: 'RP Leaderboard', icon: '🏆' },
          ] as const).map(b => (
            <button
              key={b.key}
              onClick={() => setBoard(b.key)}
              className={`flex-1 flex items-center justify-center gap-2 py-2 px-3 rounded-xl text-xs sm:text-sm font-black uppercase tracking-wider transition-all ${
                board === b.key
                  ? 'bg-gradient-to-r from-blue-600 to-blue-600 text-white shadow-lg shadow-blue-900/40 scale-105'
                  : 'text-slate-500 hover:text-slate-900/80 hover:bg-blue-50'
              }`}
            >
              <span>{b.icon}</span>
              <span className="hidden sm:inline">{b.label}</span>
              <span className="sm:hidden">{b.key === 'rp' ? 'RP' : 'XP'}</span>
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
                  <span className="relative shrink-0"><Avatar src={entry.avatar} name={entry.name || entry.username} gender={entry.gender} className="w-9 h-9 rounded-xl object-cover border border-blue-100" /><PresenceDot user={entry} className="w-3 h-3" /></span>
                  <span className="flex-1 min-w-0">
                    <span className="block text-sm font-black text-slate-900 truncate"><EliteName user={{ isPremium: entry.isPremium, activeCosmetics: { nameColor: entry.nameColor } }} name={entry.name || entry.username} showBadge className="text-sm font-black" /></span>
                    <span className="block text-xs text-blue-600 font-bold truncate">@{entry.username} · <PresenceLabel user={entry} /></span>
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
                  <span className="relative shrink-0"><Avatar src={entry.avatar} name={entry.name || entry.username} gender={entry.gender} className="w-9 h-9 rounded-xl object-cover border border-amber-200" /><PresenceDot user={entry} className="w-3 h-3" /></span>
                  <span className="flex-1 min-w-0">
                    <span className="block text-sm font-black text-slate-900 truncate"><EliteName user={entry} name={entry.name || entry.username} showBadge className="text-sm font-black" /></span>
                    <span className="block text-xs text-blue-600 font-bold truncate">@{entry.username} · <PresenceLabel user={entry} /></span>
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
                  className={`flex-1 flex items-center justify-center gap-2 py-2 px-2 rounded-xl text-[11px] sm:text-sm font-black uppercase tracking-wider transition-all whitespace-nowrap ${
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
                  className={`flex-1 py-2 px-3 rounded-xl text-xs sm:text-sm font-black uppercase tracking-wider transition-all ${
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
                <div className="lb-card p-3">
                  <p className="text-[11px] font-black text-slate-500 uppercase tracking-widest pb-2">🏆 Top RP Holders · RP Rankings ({rpRows.length})</p>
                  <RankingPodium rows={rpRows} />
                  <div className="space-y-1.5 mt-3 max-h-[420px] overflow-y-auto pr-1 custom-scrollbar">
                    {rpRows.slice(3).map((row) => <RankingListRow key={row.id} row={row} />)}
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
              className={`flex-1 flex items-center justify-center gap-2 py-2 px-3 rounded-xl text-xs sm:text-sm font-black uppercase tracking-wider transition-all ${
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
            <div className="lb-card p-3">
              <p className="text-[11px] font-black text-slate-500 uppercase tracking-widest pb-2">
                👑 {period === 'daily' ? "Today's" : period === 'weekly' ? "This Week's" : 'All Time'} Champions · Rankings ({xpRows.length})
              </p>
              {xpRows.length === 0 ? (
                <p className="text-center text-sm text-slate-500 py-6">No users found.</p>
              ) : (
                <>
                  <RankingPodium rows={xpRows} />
                  <div className="space-y-1.5 mt-3 max-h-[420px] overflow-y-auto pr-1 custom-scrollbar">
                    {xpRows.slice(3).map((row) => <RankingListRow key={row.id} row={row} />)}
                  </div>
                  <p className="text-[11px] text-slate-500 font-medium pt-2">Ties share a rank.</p>
                </>
              )}
            </div>
          </>
        ))}
      </div>
    </div>
  );
};

export default Leaderboard;

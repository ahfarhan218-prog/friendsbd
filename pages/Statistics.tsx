import React, { useState, useEffect, useRef } from 'react';
import { motion } from 'framer-motion';
import { useNavigate } from 'react-router-dom';
import { mongoService } from '../services/mongoService';
import { shoutNotifApi } from '../services/siteFeatures';
import { countOnline } from '../services/presence';
import { formatLargeNumber } from '../utils/formatNumber';

type ChartRange = 'today' | 'week' | 'month' | 'alltime';
type PodiumTab = 'points' | 'shouts' | 'reactions';

const CHART_RANGES: { id: ChartRange; label: string }[] = [
  { id: 'today', label: 'Today' },
  { id: 'week', label: 'This Week' },
  { id: 'month', label: 'This Month' },
  { id: 'alltime', label: 'All Time' },
];

const PODIUM_TABS: { id: PodiumTab; label: string; fullList: string }[] = [
  { id: 'points', label: 'Points', fullList: '/ranks' },
  { id: 'shouts', label: 'Shouts', fullList: '/stats/top-shouters' },
  { id: 'reactions', label: 'Reactions', fullList: '/ranks?section=most-loved' },
];

interface PodiumEntry {
  id: string;
  name: string;
  username: string;
  avatar: string;
  value: number;
  unit: string;
}

interface ActivityBucket {
  start: number;
  label: string;
  shouts: number;
  members: number;
}

// Animated number: counts up from 0 to `value` on first load ONLY.
// Later refreshes show the new value directly. The old version
// re-animated on every 30s online refresh, so the numbers visibly
// danced up and down while the page sat open.
const CountUp = ({ value }: { value: number }) => {
  const [display, setDisplay] = useState(0);
  const prevRef = useRef(0);
  const animatedRef = useRef(false);
  useEffect(() => {
    const from = prevRef.current;
    const to = typeof value === 'number' ? value : 0;
    prevRef.current = to;
    if (from === to) {
      setDisplay(to);
      return;
    }
    // First change only (page load): animate. After that, show directly.
    if (animatedRef.current) {
      setDisplay(to);
      return;
    }
    animatedRef.current = true;
    const start = Date.now();
    const dur = 800;
    let raf = 0;
    const tick = () => {
      const k = Math.min(1, (Date.now() - start) / dur);
      setDisplay(Math.round(from + (to - from) * (1 - Math.pow(1 - k, 3))));
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value]);
  return <>{formatLargeNumber(display)}</>;
};

// KPI card with an animated count-up number (General Stats).
// MODULE LEVEL on purpose: when this was defined inside Statistics, a
// new component identity was created on every parent render, so React
// unmounted and remounted the whole card (and its CountUp) on every
// 30s online refresh — the numbers replayed the count-up from 0 each
// time. At module level the CountUp state survives parent re-renders.
const KpiCard = ({ label, value, icon, color, onClick }: any) => (
  <div
    onClick={onClick}
    className={`bg-white border border-[#cfe0f5] rounded-2xl p-4 flex items-center justify-between group transition-all duration-300 ${onClick ? 'cursor-pointer hover:bg-blue-50 hover:border-blue-500/30 hover:-translate-y-1' : ''}`}
  >
    <div className="flex flex-wrap items-center gap-3">
      <div className="w-10 h-10 rounded-xl flex items-center justify-center text-xl shadow-lg" style={{ backgroundColor: `${color}15`, color }}>
        {icon}
      </div>
      <span className="text-sm font-bold text-slate-700 uppercase tracking-widest">{label}</span>
    </div>
    <div className="flex flex-wrap items-center gap-3">
      <span className="text-lg font-black text-slate-900"><CountUp value={typeof value === 'number' ? value : 0} /></span>
      {onClick && (
        <span className="text-slate-500 group-hover:text-blue-600 group-hover:translate-x-1 transition-all">
          ➜
        </span>
      )}
    </div>
  </div>
);

const Statistics: React.FC = () => {
  const navigate = useNavigate();
  const [overview, setOverview] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [onlineCount, setOnlineCount] = useState(0);
  const [chartRange, setChartRange] = useState<ChartRange>('today');
  const [chartBuckets, setChartBuckets] = useState<ActivityBucket[]>([]);
  const [chartLoading, setChartLoading] = useState(true);
  const [chartError, setChartError] = useState(false);
  const [podiumTab, setPodiumTab] = useState<PodiumTab>('points');
  const [podium, setPodium] = useState<Record<PodiumTab, PodiumEntry[]>>({
    points: [],
    shouts: [],
    reactions: [],
  });
  const [podiumLoaded, setPodiumLoaded] = useState(false);

  // Drilldown modal state removed in favor of page navigation

  useEffect(() => {
    mongoService.getStatsOverview()
      .then(data => {
        setOverview(data);
        setLoading(false);
      })
      .catch(err => {
        console.error('Failed to load stats overview:', err);
        setLoading(false);
      });
  }, []);

  // Online-now count, refreshed every 30s while the page is open.
  // Same presence rule as Home (services/presence.ts countOnline):
  // interaction within 5 min for Online; Idle 5–30 min is not counted online, and
  // the Chatgirl bot is always online. Previously this page counted
  // GET /users/online only (the socket set), which disagreed with Home
  // (live: stats strip 0 while sidebar/home said 2) and fluctuated as
  // sockets connected/dropped.
  useEffect(() => {
    let cancelled = false;
    const loadOnline = () => {
      Promise.all([mongoService.getUsers(), mongoService.getOnlineUserIds()])
        .then(([users, ids]) => {
          if (cancelled) return;
          setOnlineCount(countOnline(users, Date.now(), new Set(ids.map(String))));
        })
        .catch(() => {});
    };
    loadOnline();
    const timer = setInterval(loadOnline, 30000);
    return () => { cancelled = true; clearInterval(timer); };
  }, []);

  // Podium top 3 for every tab, loaded once up front so switching tabs is instant.
  useEffect(() => {
    let cancelled = false;
    Promise.allSettled([
      mongoService.getLeaderboard('alltime'),
      mongoService.getStatsList('top-shouters', 3),
      shoutNotifApi.reactionLeaderboard('week'),
    ]).then(([pointsRes, shoutsRes, reactionsRes]) => {
      if (cancelled) return;
      const points: PodiumEntry[] = pointsRes.status === 'fulfilled'
        ? (pointsRes.value?.users || []).slice(0, 3).map((u: any) => ({
            id: u.id, name: u.name || u.username, username: u.username,
            avatar: u.avatar || '', value: u.points || 0, unit: 'points',
          }))
        : [];
      const shouts: PodiumEntry[] = shoutsRes.status === 'fulfilled'
        ? (shoutsRes.value?.data || []).slice(0, 3).map((u: any) => ({
            id: u.id, name: u.name || u.username, username: u.username,
            avatar: u.avatar || '', value: u.metricValue || 0, unit: 'shouts',
          }))
        : [];
      const reactions: PodiumEntry[] = reactionsRes.status === 'fulfilled'
        ? (reactionsRes.value || []).slice(0, 3).map((u: any) => ({
            id: u.userId, name: u.name || u.username, username: u.username,
            avatar: u.avatar || '', value: u.reactions || 0, unit: 'reactions',
          }))
        : [];
      setPodium({ points, shouts, reactions });
      setPodiumLoaded(true);
    });
    return () => { cancelled = true; };
  }, []);

  // Activity chart series for the selected range.
  useEffect(() => {
    let cancelled = false;
    setChartLoading(true);
    setChartError(false);
    mongoService.getStatsActivity(chartRange)
      .then(data => {
        if (cancelled) return;
        setChartBuckets(Array.isArray(data?.buckets) ? data.buckets : []);
        setChartLoading(false);
      })
      .catch(err => {
        console.error('Failed to load stats activity:', err);
        if (cancelled) return;
        setChartBuckets([]);
        setChartError(true);
        setChartLoading(false);
      });
    return () => { cancelled = true; };
  }, [chartRange]);

  const openList = (id: string) => {
    navigate(`/stats/${id}`);
  };

  const CardHeader = ({ title }: { title: string }) => (
    <h2 className="text-sm font-black text-[#1e3a8a] uppercase tracking-[0.2em] mb-4 border-b border-[#cfe0f5] pb-2">
      {title}
    </h2>
  );

  const StatItem = ({ label, value, icon, color, onClick }: any) => (
    <div
      onClick={onClick}
      className={`bg-white border border-[#cfe0f5] rounded-2xl p-4 flex items-center justify-between group transition-all duration-300 ${onClick ? 'cursor-pointer hover:bg-blue-50 hover:border-blue-500/30 hover:-translate-y-1' : ''}`}
    >
      <div className="flex flex-wrap items-center gap-3">
        <div className="w-10 h-10 rounded-xl flex items-center justify-center text-xl shadow-lg" style={{ backgroundColor: `${color}15`, color }}>
          {icon}
        </div>
        <span className="text-sm font-bold text-slate-700 uppercase tracking-widest">{label}</span>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-lg font-black text-slate-900">{typeof value === 'number' ? formatLargeNumber(value) : value}</span>
        {onClick && (
          <span className="text-slate-500 group-hover:text-blue-600 group-hover:translate-x-1 transition-all">
            ➜
          </span>
        )}
      </div>
    </div>
  );

  if (loading) {
    return (
      <div className="min-h-screen bg-[#f0f7ff] flex items-center justify-center overflow-x-hidden">
        <div className="w-12 h-12 border-4 border-blue-500 border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  const podiumEntries = podium[podiumTab];
  const podiumFullList = PODIUM_TABS.find(t => t.id === podiumTab)?.fullList || '/ranks';
  const totalShouts = chartBuckets.reduce((s, b) => s + (b.shouts || 0), 0);
  const totalMembers = chartBuckets.reduce((s, b) => s + (b.members || 0), 0);
  const chartMax = Math.max(1, ...chartBuckets.map(b => Math.max(b.shouts || 0, b.members || 0)));
  const labelStep = Math.max(1, Math.ceil(chartBuckets.length / 6));
  const medalBg = ['bg-amber-400 text-amber-900', 'bg-slate-300 text-slate-700', 'bg-amber-700 text-amber-50'];

  return (
    <div className="min-h-screen bg-gradient-to-b from-[#f0f7ff] via-[#f0f7ff] to-[#f0f7ff] font-sans pb-4 sm:pb-20 pt-6 px-4 overflow-x-hidden">
      <div className="max-w-full max-w-5xl mx-auto px-4 sm:px-6 mx-auto space-y-4 sm:space-y-8">

        {/* Header banner */}
        <div className="bg-gradient-to-r from-[#1e3a8a] via-[#2563eb] to-[#1e3a8a] rounded-3xl p-4 sm:p-6 pb-16 sm:pb-20 shadow-md">
          <div className="flex flex-wrap items-center gap-4">
            <button onClick={() => navigate(-1)} className="w-10 h-10 bg-white/15 rounded-xl flex items-center justify-center text-white hover:bg-white/25 transition-all">
              ←
            </button>
            <div>
              <h1 className="text-xl sm:text-2xl font-black text-white">
                Statistics Dashboard
              </h1>
              <p className="text-xs sm:text-sm font-bold text-blue-100 uppercase tracking-[0.2em] mt-1">
                Global Platform Analytics
              </p>
            </div>
          </div>
        </div>

        {/* Online-now strip */}
        <motion.section
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          className="bg-white border border-[#cfe0f5] rounded-2xl px-4 py-3 shadow-md -mt-6 relative z-10 flex flex-wrap items-center justify-between gap-2"
        >
          <span className="flex items-center gap-2 text-sm font-bold text-slate-700">
            <span className="relative flex w-3 h-3">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-green-400 opacity-75" />
              <span className="relative inline-flex rounded-full h-3 w-3 bg-green-500" />
            </span>
            {formatLargeNumber(onlineCount)} members online now
          </span>
          <span className="text-xs font-bold text-slate-500 uppercase tracking-widest">
            {formatLargeNumber(overview?.totalUsers)} total members
          </span>
        </motion.section>

        {/* General Stats */}
        <motion.section
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          className="bg-white border border-[#cfe0f5] rounded-3xl p-4 sm:p-6 shadow-md"
        >
          <CardHeader title="General Stats" />
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <KpiCard label="All Members" value={overview?.totalUsers} icon="👥" color="#2563eb" onClick={() => openList('all-members')} />
            <KpiCard label="Males" value={overview?.males} icon="👨" color="#3b82f6" onClick={() => openList('males')} />
            <KpiCard label="Females" value={overview?.females} icon="👩" color="#2563eb" onClick={() => openList('females')} />
            <KpiCard label="Online Now" value={onlineCount} icon="🟢" color="#22c55e" />
          </div>
        </motion.section>

        {/* Community Activity chart */}
        <motion.section
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          className="bg-white border border-[#cfe0f5] rounded-3xl p-4 sm:p-6 shadow-md"
        >
          <CardHeader title="Community Activity" />
          <div className="flex flex-wrap gap-2 mb-4">
            {CHART_RANGES.map(r => (
              <button
                key={r.id}
                onClick={() => setChartRange(r.id)}
                className={`px-3 py-1.5 rounded-full text-xs font-black uppercase tracking-wider transition-all ${chartRange === r.id ? 'bg-[#2563eb] text-white shadow' : 'bg-blue-50 text-slate-600 hover:bg-blue-100'}`}
              >
                {r.label}
              </button>
            ))}
          </div>
          {chartLoading ? (
            <p className="text-sm font-bold text-slate-500 text-center py-10">Loading chart…</p>
          ) : chartError ? (
            <p className="text-sm font-bold text-slate-500 text-center py-10">Could not load activity. Please try again.</p>
          ) : chartBuckets.length === 0 ? (
            <p className="text-sm font-bold text-slate-500 text-center py-10">No activity in this period yet.</p>
          ) : (
            <>
              <div className="flex items-end gap-1 h-48 sm:h-56">
                {chartBuckets.map((b) => (
                  <div
                    key={b.start}
                    className="flex-1 flex items-end justify-center gap-[2px] h-full"
                    title={`${b.label}: ${b.shouts} shouts, ${b.members} new members`}
                  >
                    <div
                      className="w-1.5 sm:w-2.5 rounded-t bg-gradient-to-t from-[#2563eb] to-[#60a5fa]"
                      style={{ height: `${Math.max(b.shouts > 0 ? 2 : 0, (b.shouts / chartMax) * 100)}%` }}
                    />
                    <div
                      className="w-1.5 sm:w-2.5 rounded-t bg-gradient-to-t from-emerald-600 to-emerald-400"
                      style={{ height: `${Math.max(b.members > 0 ? 2 : 0, (b.members / chartMax) * 100)}%` }}
                    />
                  </div>
                ))}
              </div>
              <div className="flex gap-1 mt-1">
                {chartBuckets.map((b, i) => (
                  <span key={b.start} className="flex-1 text-center text-[10px] font-bold text-slate-400 truncate">
                    {i % labelStep === 0 ? b.label : ''}
                  </span>
                ))}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 mt-4">
                <span className="flex flex-wrap items-center gap-4 text-xs font-bold text-slate-500">
                  <span className="flex items-center gap-1.5"><span className="w-3 h-3 rounded-sm bg-[#2563eb] inline-block" /> Shouts</span>
                  <span className="flex items-center gap-1.5"><span className="w-3 h-3 rounded-sm bg-emerald-500 inline-block" /> New members</span>
                </span>
                <span className="text-xs font-black text-slate-700">
                  {formatLargeNumber(totalShouts)} shouts · {formatLargeNumber(totalMembers)} new members
                </span>
              </div>
            </>
          )}
        </motion.section>

        {/* Members Toplist */}
        <motion.section
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          className="bg-white border border-[#cfe0f5] rounded-3xl p-4 sm:p-6 shadow-md"
        >
          <CardHeader title="Members Toplist" />
          <div className="flex flex-wrap gap-2 mb-4">
            {PODIUM_TABS.map(t => (
              <button
                key={t.id}
                onClick={() => setPodiumTab(t.id)}
                className={`px-3 py-1.5 rounded-full text-xs font-black uppercase tracking-wider transition-all ${podiumTab === t.id ? 'bg-[#2563eb] text-white shadow' : 'bg-blue-50 text-slate-600 hover:bg-blue-100'}`}
              >
                {t.label}
              </button>
            ))}
          </div>
          {!podiumLoaded ? (
            <p className="text-sm font-bold text-slate-500 text-center py-6">Loading top members…</p>
          ) : podiumEntries.length === 0 ? (
            <p className="text-sm font-bold text-slate-500 text-center py-6">No data yet.</p>
          ) : (
            <>
              <div className="flex flex-col sm:flex-row items-stretch gap-3 mb-4">
                {podiumEntries.map((entry, rank) => (
                  <div
                    key={entry.id}
                    className={`flex-1 bg-blue-50 border border-[#cfe0f5] rounded-2xl p-4 flex sm:flex-col items-center gap-3 ${rank === 0 ? 'sm:order-2 sm:-mt-4 sm:py-6 border-amber-300 bg-amber-50' : rank === 1 ? 'sm:order-1' : 'sm:order-3'}`}
                  >
                    <div className="relative shrink-0">
                      {entry.avatar ? (
                        <img src={entry.avatar} alt="" className={`w-14 h-14 sm:w-16 sm:h-16 rounded-full object-cover border-4 ${rank === 0 ? 'border-amber-400' : rank === 1 ? 'border-slate-300' : 'border-amber-700'}`} />
                      ) : (
                        <div className={`w-14 h-14 sm:w-16 sm:h-16 rounded-full flex items-center justify-center text-2xl font-black text-white border-4 ${rank === 0 ? 'border-amber-400 bg-[#2563eb]' : rank === 1 ? 'border-slate-300 bg-slate-500' : 'border-amber-700 bg-amber-600'}`}>
                          {(entry.name || '?').charAt(0).toUpperCase()}
                        </div>
                      )}
                      <span className={`absolute -bottom-1 -right-1 w-6 h-6 rounded-full flex items-center justify-center text-xs font-black shadow ${medalBg[rank]}`}>
                        {rank + 1}
                      </span>
                    </div>
                    <div className="text-left sm:text-center min-w-0 flex-1 sm:flex-none">
                      <p className="text-sm font-black text-slate-900 break-words [overflow-wrap:anywhere] sm:truncate">
                        {rank === 0 ? '👑 ' : ''}{entry.name}
                      </p>
                      <p className="text-xs font-bold text-slate-500 break-all sm:truncate">@{entry.username}</p>
                      <p className="text-sm font-black text-[#2563eb] mt-0.5">
                        {formatLargeNumber(entry.value)} {entry.unit}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
              <button
                onClick={() => navigate(podiumFullList)}
                className="text-xs font-black text-[#2563eb] uppercase tracking-wider hover:underline"
              >
                View full list ➜
              </button>
            </>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 mt-4">
            <StatItem label="Top Posters" icon="📝" color="#f59e0b" onClick={() => openList('top-posters')} />
            <StatItem label="Top Shouters" icon="💬" color="#10b981" onClick={() => openList('top-shouters')} />
            <StatItem label="Longest Online" icon="⏱️" color="#3b82f6" onClick={() => openList('longest-online')} />
            <StatItem label="Top Golden Coins" icon="🪙" color="#fbbf24" onClick={() => openList('golden-coins')} />
            <StatItem label="Top Balance" icon="💵" color="#22c55e" onClick={() => openList('account-balance')} />
            <StatItem label="Top Profile Viewers" icon="👁️" color="#2563eb" onClick={() => openList('top-profile-viewers')} />
            <StatItem label="Top Topics Creator" icon="🧵" color="#f43f5e" onClick={() => openList('top-topics')} />
          </div>
        </motion.section>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-8">
          {/* Permission Stats */}
          <motion.section
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            className="bg-white border border-[#cfe0f5] rounded-3xl p-4 sm:p-6 shadow-md"
          >
            <CardHeader title="Permission Stats" />
            <div className="space-y-4">
              <StatItem label="Staff List" value={overview?.staff} icon="🛡️" color="#ef4444" onClick={() => openList('staff')} />
              <StatItem label="Verified List" value={overview?.verified} icon="✅" color="#3b82f6" onClick={() => openList('verified')} />
              <StatItem label="Premium Users" value={overview?.premium} icon="💎" color="#f59e0b" onClick={() => openList('premium')} />
            </div>
          </motion.section>

          {/* Other Stats */}
          <motion.section
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            className="bg-white border border-[#cfe0f5] rounded-3xl p-4 sm:p-6 shadow-md"
          >
            <CardHeader title="Other Stats" />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <StatItem label="Banned" value={overview?.banned} icon="🔨" color="#ef4444" onClick={() => openList('banned')} />
              <StatItem label="Shout Banned" value={overview?.shoutBanned} icon="🔇" color="#f97316" onClick={() => openList('shout-banned')} />
              <StatItem label="Inbox Banned" value={overview?.inboxBanned} icon="🔕" color="#2563eb" onClick={() => openList('inbox-banned')} />
              <StatItem label="Birthday Today" value={overview?.birthdays} icon="🎂" color="#2563eb" onClick={() => openList('birthdays')} />
            </div>
          </motion.section>
        </div>
      </div>

    </div>
  );
};

export default Statistics;

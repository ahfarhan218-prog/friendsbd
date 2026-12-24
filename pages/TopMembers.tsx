import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import Avatar from '../components/Avatar';
import { EliteName } from '../components/EliteIdentity';
import { API_BASE, getAuthHeaders, mongoService } from '../services/mongoService';
import { isUserOnline, presenceState } from '../services/presence';
import { deriveAuthorStatus } from '../utils/authorStatus';
import { formatAp, formatBalance } from '../utils/formatNumber';
import {
  TopMember,
  sortTopMembers,
  filterTopMembers,
  findViewer,
} from '../utils/topMembers';

// ── Top Members (Apps Center, 2026-12-13) ─────────────────────────────
// User order: "App center a je top member ache sekhane user rank wise
// full list show korbe" — the Apps Center Top Member tile opens the
// FULL member list ordered by User Rank (#1 to last), not a top-20
// board. Preview approved 2026-12-13 ("Top Member Approved").
//
// Data: GET /users (authenticated) already attaches the server-
// computed User Rank to every row (userRank / userRankScore /
// userRankTotal, server/utils/userRank.js) plus the public fields
// this page renders (name, username, avatar, role/user_role,
// presence fields, activeCosmetics, reputation_points, totalAp) —
// so no new endpoint and no client-side rank math. Population is the
// existing leaderboard population (every user, bot and banned
// included), unchanged. Real server values only: a missing number
// renders "—", never a sample value. Full names always wrap — never
// truncated, on mobile or PC.

const PAGE_SIZE = 50;

const num = (v: unknown): string =>
  typeof v === 'number' && Number.isFinite(v) ? formatBalance(v) : '—';

const MEDALS = [
  { chip: 'bg-gradient-to-br from-amber-300 to-yellow-500 text-amber-950 border-amber-300', bar: 'from-amber-300 to-yellow-500', ring: 'ring-amber-300', label: '1st' },
  { chip: 'bg-gradient-to-br from-slate-200 to-slate-400 text-slate-800 border-slate-300', bar: 'from-slate-300 to-slate-400', ring: 'ring-slate-300', label: '2nd' },
  { chip: 'bg-gradient-to-br from-orange-300 to-amber-600 text-amber-950 border-orange-300', bar: 'from-orange-300 to-amber-600', ring: 'ring-orange-300', label: '3rd' },
];

const TopMembers: React.FC = () => {
  const navigate = useNavigate();
  const [members, setMembers] = useState<TopMember[]>([]);
  const [socketIds, setSocketIds] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

  const viewerId = useMemo(() => {
    try {
      return JSON.parse(localStorage.getItem('user_session') || '{}').id || null;
    } catch {
      return null;
    }
  }, []);

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      // Direct fetch (not mongoService.getUsers) so the raw presence
      // fields survive; the dot is decided by the shared presence
      // rule (bot always online, ghost never, socket set, else
      // isOnline + lastActiveTime within 5 minutes).
      const [res, onlineIds] = await Promise.all([
        fetch(`${API_BASE}/users`, { headers: getAuthHeaders() }),
        mongoService.getOnlineUserIds(),
      ]);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      setMembers(sortTopMembers(Array.isArray(data) ? data : []));
      setSocketIds(new Set(onlineIds.map(String)));
      setError('');
    } catch {
      if (!silent) setError('Could not load the member list. Please try again.');
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(() => load(true), 30000);
    return () => clearInterval(t);
  }, [load]);

  // A new search starts again from the first page of matches; the
  // search itself always runs over the FULL list.
  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [query]);

  const filtered = useMemo(() => filterTopMembers(members, query), [members, query]);
  const visible = filtered.slice(0, visibleCount);
  const podium = members.slice(0, 3);
  const viewer = findViewer(members, viewerId);
  const now = Date.now();

  const presenceDot = (u: TopMember) => {
    const state = presenceState(u, now, socketIds);
    const label = state === 'online' ? 'Online' : state === 'idle' ? 'Idle' : 'Offline';
    return (
      <span
        title={label}
        aria-label={label}
        className={`absolute bottom-0 right-0 w-3.5 h-3.5 rounded-full border-2 border-white ${
          state === 'online' ? 'bg-emerald-500' : state === 'idle' ? 'bg-amber-400' : 'bg-red-500'
        }`}
      />
    );
  };

  const nameBlock = (u: TopMember, nameClass: string) => {
    const status = deriveAuthorStatus(u.role, u.user_role, u.username);
    return (
      <span className="block min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          {/* Full name wraps (break-words), never truncated. */}
          <span className="min-w-0 break-words whitespace-normal">
            <EliteName
              user={u}
              name={u.name || u.username || '—'}
              showBadge
              className={`${nameClass} break-words whitespace-normal`}
            />
          </span>
          {status && (
            <span className={`forum-badge ${status.className}`}>{status.label}</span>
          )}
          {viewerId && String(u.id) === String(viewerId) && (
            <span className="text-[10px] font-black uppercase tracking-widest text-[#2563eb] bg-blue-50 border border-[#cfe0f5] px-2 py-0.5 rounded-full">
              You
            </span>
          )}
        </span>
        <span className="block text-xs font-bold text-slate-500 break-all whitespace-normal mt-0.5">
          {u.username ? `@${u.username}` : '—'}
        </span>
      </span>
    );
  };

  const statsRow = (u: TopMember) => (
    <span className="flex flex-wrap gap-1.5 mt-1.5">
      <span className="text-[11px] font-black text-[#1e3a8a] bg-blue-50 border border-[#cfe0f5] px-2 py-0.5 rounded-full tabular-nums">
        Rank Score {num(u.userRankScore)}
      </span>
      <span className="text-[11px] font-bold text-slate-600 bg-white border border-[#cfe0f5] px-2 py-0.5 rounded-full tabular-nums">
        RP {num(u.reputation_points)}
      </span>
      <span className="text-[11px] font-bold text-slate-600 bg-white border border-[#cfe0f5] px-2 py-0.5 rounded-full tabular-nums">
        Total AP {typeof u.totalAp === 'number' ? formatAp(u.totalAp) : '—'}
      </span>
    </span>
  );

  return (
    <div className="min-h-screen bg-[#f0f7ff] font-inter pb-4 sm:pb-24 overflow-x-hidden">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 pt-5 space-y-4">
        {/* Header + search */}
        <header className="bg-white border border-[#cfe0f5] rounded-[20px] p-5 sm:p-6">
          <div className="flex items-start gap-4">
            <button
              onClick={() => navigate('/apps')}
              className="p-2 bg-blue-50 border border-[#cfe0f5] rounded-full text-[#1e3a8a] active:scale-90 transition-transform shrink-0"
              aria-label="Back to Apps Center"
            >
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 19l-7-7m0 0l7-7m-7 7h18" /></svg>
            </button>
            <div className="min-w-0 flex-1">
              <h2 className="text-xl sm:text-3xl font-black text-[#1e3a8a] tracking-tight break-words">
                🏆 Top Members
              </h2>
              <p className="text-xs sm:text-sm text-slate-500 font-medium mt-1">
                Full list by User Rank
                {members.length > 0 && (
                  <> · {members.length} {members.length === 1 ? 'member' : 'members'}</>
                )}
              </p>
            </div>
          </div>
          <div className="mt-4 flex items-center gap-3 bg-white border border-[#cfe0f5] focus-within:border-[#2563eb] rounded-xl px-4 transition-all">
            <svg className="w-5 h-5 shrink-0 text-slate-500" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" /></svg>
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search by name or username..."
              aria-label="Search members by name or username"
              className="flex-1 min-w-0 bg-transparent py-3 text-sm text-slate-900 font-medium outline-none placeholder:text-slate-500"
            />
            {query && (
              <button
                onClick={() => setQuery('')}
                className="shrink-0 flex items-center text-slate-500 hover:text-slate-900 text-xs font-black uppercase tracking-widest"
              >
                ✕ Clear
              </button>
            )}
          </div>
        </header>

        {loading ? (
          <div className="bg-white border border-[#cfe0f5] rounded-[20px] p-10 text-center">
            <p className="text-sm font-bold text-slate-500">Loading top members…</p>
          </div>
        ) : error ? (
          <div className="bg-white border border-[#cfe0f5] rounded-[20px] p-10 text-center space-y-3">
            <p className="text-sm font-bold text-slate-600">{error}</p>
            <button
              onClick={() => load()}
              className="bg-[#2563eb] hover:bg-blue-700 text-white text-xs font-black uppercase tracking-wider px-4 py-2.5 rounded-xl transition-colors"
            >
              Retry
            </button>
          </div>
        ) : members.length === 0 ? (
          <div className="bg-white border border-[#cfe0f5] rounded-[20px] p-10 text-center">
            <p className="text-sm font-bold text-slate-500">No members yet.</p>
          </div>
        ) : (
          <>
            {/* Podium — top 3 of the full list (gold / silver / bronze).
                Names wrap in full; nothing is cut to a first name. */}
            {podium.length > 0 && (
              <section
                aria-label="Top 3 members"
                className="bg-white border border-[#cfe0f5] rounded-[20px] p-4 sm:p-6"
              >
                <div className="grid grid-cols-3 items-end gap-2 sm:gap-4">
                  {[podium[1], podium[0], podium[2]].map((u, slot) => {
                    if (!u) return <div key={`empty-${slot}`} />;
                    const place = slot === 1 ? 0 : slot === 0 ? 1 : 2;
                    const medal = MEDALS[place];
                    const barH = place === 0 ? 'h-20 sm:h-24' : place === 1 ? 'h-14 sm:h-16' : 'h-10 sm:h-12';
                    return (
                      <button
                        key={u.id}
                        onClick={() => u.username && navigate(`/profile/${u.username}`)}
                        className="min-w-0 flex flex-col items-center text-center active:scale-[0.98] transition-transform"
                      >
                        <span className="text-xl sm:text-2xl" aria-hidden="true">
                          {place === 0 ? '🥇' : place === 1 ? '🥈' : '🥉'}
                        </span>
                        <span className="relative mt-1">
                          <Avatar
                            src={u.avatar}
                            name={u.name || u.username}
                            className={`${place === 0 ? 'w-16 h-16 sm:w-20 sm:h-20' : 'w-12 h-12 sm:w-16 sm:h-16'} rounded-full object-cover ring-4 ${medal.ring}`}
                            textClassName={place === 0 ? 'text-xl' : 'text-base'}
                          />
                          {presenceDot(u)}
                        </span>
                        <span className="mt-2 min-w-0 w-full break-words whitespace-normal">
                          <EliteName
                            user={u}
                            name={u.name || u.username || '—'}
                            showBadge
                            className="text-xs sm:text-sm font-black text-[#1e3a8a] break-words whitespace-normal"
                          />
                        </span>
                        <span className="text-[11px] font-bold text-slate-500 break-all whitespace-normal w-full">
                          {u.username ? `@${u.username}` : '—'}
                        </span>
                        <span className="text-[11px] font-black text-[#2563eb] tabular-nums mt-0.5">
                          Score {num(u.userRankScore)}
                        </span>
                        <span
                          className={`mt-2 w-full ${barH} rounded-t-2xl bg-gradient-to-t ${medal.bar} flex items-start justify-center pt-2 text-xs sm:text-sm font-black text-white drop-shadow`}
                        >
                          #{typeof u.userRank === 'number' ? u.userRank : '—'} · {medal.label}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </section>
            )}

            {/* Your Rank — the viewer's own position, highlighted. */}
            {viewer ? (
              <section
                aria-label="Your rank"
                className="rounded-[20px] p-4 sm:p-5 bg-gradient-to-r from-[#1e3a8a] to-[#2563eb] text-white shadow-lg shadow-blue-900/20"
              >
                <p className="text-[11px] font-black uppercase tracking-[0.2em] text-blue-200">
                  Your Rank
                </p>
                <div className="flex items-center gap-3 sm:gap-4 mt-2">
                  <span className="shrink-0 min-w-12 h-12 px-2 rounded-2xl bg-white/15 border border-white/30 flex items-center justify-center text-lg font-black tabular-nums">
                    #{typeof viewer.userRank === 'number' ? viewer.userRank : '—'}
                  </span>
                  <span className="relative shrink-0">
                    <Avatar
                      src={viewer.avatar}
                      name={viewer.name || viewer.username}
                      className="w-12 h-12 rounded-full object-cover ring-2 ring-white/60"
                    />
                    {presenceDot(viewer)}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="min-w-0 break-words whitespace-normal">
                      <EliteName
                        user={viewer}
                        name={viewer.name || viewer.username || '—'}
                        showBadge
                        className="text-sm sm:text-base font-black text-white break-words whitespace-normal"
                      />
                    </p>
                    <p className="text-xs font-bold text-blue-200 break-all whitespace-normal">
                      {viewer.username ? `@${viewer.username}` : '—'}
                      {typeof viewer.userRankTotal === 'number' && (
                        <> · of {viewer.userRankTotal} members</>
                      )}
                    </p>
                    <div className="flex flex-wrap gap-1.5 mt-1.5">
                      <span className="text-[11px] font-black bg-white/15 border border-white/30 px-2 py-0.5 rounded-full tabular-nums">
                        Rank Score {num(viewer.userRankScore)}
                      </span>
                      <span className="text-[11px] font-bold bg-white/10 border border-white/25 px-2 py-0.5 rounded-full tabular-nums">
                        RP {num(viewer.reputation_points)}
                      </span>
                      <span className="text-[11px] font-bold bg-white/10 border border-white/25 px-2 py-0.5 rounded-full tabular-nums">
                        Total AP {typeof viewer.totalAp === 'number' ? formatAp(viewer.totalAp) : '—'}
                      </span>
                    </div>
                  </div>
                </div>
              </section>
            ) : (
              viewerId && (
                <section
                  aria-label="Your rank"
                  className="bg-white border border-[#cfe0f5] rounded-[20px] p-4 sm:p-5"
                >
                  <p className="text-[11px] font-black uppercase tracking-[0.2em] text-[#2563eb]">
                    Your Rank
                  </p>
                  <p className="text-sm font-bold text-slate-500 mt-1">
                    Your rank is not available yet.
                  </p>
                </section>
              )
            )}

            {/* Full ranked list, #1 to last (paginated, all reachable). */}
            <section
              aria-label="All members by User Rank"
              className="bg-white border border-[#cfe0f5] rounded-[20px] p-3 sm:p-5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 px-1 pb-3">
                <h3 className="text-sm font-black uppercase tracking-widest text-[#1e3a8a]">
                  All Members
                </h3>
                <p className="text-xs font-bold text-slate-500 tabular-nums">
                  Showing {visible.length} of {filtered.length}
                  {query.trim() ? ' matching' : ''} members
                </p>
              </div>

              {filtered.length === 0 ? (
                <p className="text-center text-sm font-bold text-slate-500 py-8">
                  No member matches “{query.trim()}”.
                </p>
              ) : (
                <div className="space-y-2">
                  {visible.map((u) => {
                    const rank = typeof u.userRank === 'number' ? u.userRank : null;
                    const medal = rank !== null && rank >= 1 && rank <= 3 ? MEDALS[rank - 1] : null;
                    const isViewer = !!viewerId && String(u.id) === String(viewerId);
                    return (
                      <button
                        key={u.id}
                        onClick={() => u.username && navigate(`/profile/${u.username}`)}
                        className={`w-full text-left flex items-start gap-3 p-3 sm:p-4 rounded-2xl border transition-all hover:shadow-md active:scale-[0.99] ${
                          isViewer
                            ? 'bg-blue-50 border-[#2563eb]/50 ring-1 ring-[#2563eb]/30'
                            : 'bg-[#f0f7ff]/60 hover:bg-white border-[#cfe0f5]'
                        }`}
                      >
                        <span
                          className={`shrink-0 min-w-10 h-10 px-1.5 rounded-xl border flex items-center justify-center text-sm font-black tabular-nums ${
                            medal
                              ? medal.chip
                              : 'bg-white text-[#1e3a8a] border-[#cfe0f5]'
                          }`}
                        >
                          {rank !== null ? `#${rank}` : '—'}
                        </span>
                        <span className="relative shrink-0">
                          <Avatar
                            src={u.avatar}
                            name={u.name || u.username}
                            className="w-11 h-11 sm:w-12 sm:h-12 rounded-full object-cover ring-2 ring-[#cfe0f5]"
                          />
                          {presenceDot(u)}
                        </span>
                        <span className="min-w-0 flex-1">
                          {nameBlock(u, 'text-sm sm:text-base font-black text-slate-900')}
                          {statsRow(u)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {visibleCount < filtered.length && (
                <div className="flex flex-wrap justify-center gap-2 pt-4">
                  <button
                    onClick={() => setVisibleCount((c) => c + PAGE_SIZE)}
                    className="bg-[#2563eb] hover:bg-blue-700 text-white text-xs font-black uppercase tracking-wider px-5 py-2.5 rounded-xl transition-colors"
                  >
                    Show more ({filtered.length - visible.length} left)
                  </button>
                  <button
                    onClick={() => setVisibleCount(filtered.length)}
                    className="bg-white hover:bg-blue-50 text-[#1e3a8a] border border-[#cfe0f5] text-xs font-black uppercase tracking-wider px-5 py-2.5 rounded-xl transition-colors"
                  >
                    Show all {filtered.length}
                  </button>
                </div>
              )}
            </section>
          </>
        )}
      </div>
    </div>
  );
};

export default TopMembers;

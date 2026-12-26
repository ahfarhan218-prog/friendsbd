import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import Avatar from '../components/Avatar';
import { EliteName } from '../components/EliteIdentity';
import { API_BASE, getAuthHeaders, mongoService } from '../services/mongoService';
import { isUserOnline, presenceState } from '../services/presence';
import { formatAp, formatBalance } from '../utils/formatNumber';
import { RankingPodium, RankingListRow, RankingRowData } from '../components/RankingBoard';
import { PresenceLabel } from '../components/PresenceDot';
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
  const toRow = (u: TopMember): RankingRowData => ({
    id: String(u.id), rank: typeof u.userRank === 'number' ? u.userRank : 0,
    name: u.name || u.username || '—', username: u.username, avatar: u.avatar,
    scoreLabel: `Score ${num(u.userRankScore)}`,
    subLabel: `RP ${num(u.reputation_points)} · AP ${typeof u.totalAp === 'number' ? formatAp(u.totalAp) : '—'}`,
    presenceUser: u, isMe: !!viewerId && String(u.id) === String(viewerId),
    onClick: () => u.username && navigate(`/profile/${u.username}`),
  });
  const podiumRows = podium.map(toRow);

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

  return (
    <div className="min-h-screen bg-[#f0f7ff] font-inter pb-4 sm:pb-24 overflow-x-hidden">
      <div className="max-w-4xl mx-auto px-3 sm:px-4 pt-3 space-y-3">
        {/* Header + search */}
        <header className="bg-white border border-[#cfe0f5] rounded-[20px] p-3.5 sm:p-4">
          <div className="flex items-start gap-4">
            <button
              onClick={() => navigate('/apps')}
              className="p-2 bg-blue-50 border border-[#cfe0f5] rounded-full text-[#1e3a8a] active:scale-90 transition-transform shrink-0"
              aria-label="Back to Apps Center"
            >
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 19l-7-7m0 0l7-7m-7 7h18" /></svg>
            </button>
            <div className="min-w-0 flex-1">
              <h2 className="text-lg sm:text-2xl font-black text-[#1e3a8a] tracking-tight break-words">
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
          <div className="mt-2.5 flex items-center gap-3 bg-white border border-[#cfe0f5] focus-within:border-[#2563eb] rounded-xl px-4 transition-all">
            <svg className="w-5 h-5 shrink-0 text-slate-500" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" /></svg>
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search by name or username..."
              aria-label="Search members by name or username"
              className="flex-1 min-w-0 bg-transparent py-2 text-sm text-slate-900 font-medium outline-none placeholder:text-slate-500"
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
              <section aria-label="Top 3 members" className="bg-white border border-[#cfe0f5] rounded-[20px] p-3">
                <RankingPodium rows={podiumRows} />
              </section>
            )}

            {/* Your Rank — the viewer's own position, highlighted. */}
            {viewer ? (
              <section
                aria-label="Your rank"
                className="rounded-[20px] p-3 bg-gradient-to-r from-[#1e3a8a] to-[#2563eb] text-white shadow-lg shadow-blue-900/20"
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
          gender={viewer.gender}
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
                      {' · '}<PresenceLabel user={viewer} />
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
              className="bg-white border border-[#cfe0f5] rounded-[20px] p-2.5 sm:p-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 px-1 pb-2">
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
                <div className="space-y-1.5">
                  {visible.map((u) => <RankingListRow key={u.id} row={toRow(u)} />)}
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

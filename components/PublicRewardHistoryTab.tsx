import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import {
  rpService, RpProfile, RpRewardRow, RpHistoryEntry, positionMedal, positionLabel,
} from '../services/rpService';
import { safeList, normalizeRpProfile, normalizeRpRewardRow } from '../utils/safeProfile';
import RpCertificate from './RpCertificate';

interface PublicRewardHistoryTabProps {
  profileUserId: string;
}

const STATUS_PILL: Record<string, string> = {
  Approved: 'bg-emerald-500/10 text-emerald-700 border-emerald-500/30',
  Pending: 'bg-amber-500/10 text-amber-700 border-amber-500/30',
  Rejected: 'bg-rose-500/10 text-rose-700 border-rose-500/30',
  Revoked: 'bg-slate-500/10 text-slate-600 border-slate-500/30',
};

function fmtDate(ts?: number | string): string {
  if (!ts) return '—';
  const n = typeof ts === 'number' ? ts : Number(ts);
  const d = isNaN(n) ? new Date(String(ts)) : new Date(n);
  return isNaN(d.getTime()) ? '—' : d.toLocaleDateString();
}

function isWithin24h(ts?: number | string): boolean {
  if (!ts) return false;
  const n = typeof ts === 'number' ? ts : Number(ts);
  const t = isNaN(n) ? new Date(String(ts)).getTime() : n;
  return !isNaN(t) && Date.now() - t < 24 * 60 * 60 * 1000;
}

/**
 * Profile Rewards tab — rewritten for the RP Reward System.
 * Uses GET /api/rp/profile/:userId (header stats + titles) and
 * GET /api/rp/profile/:userId/rewards (public approved list).
 * NOTE: the old /extras/reward-approvals route does not exist in server/,
 * so this tab previously always loaded nothing.
 */
const PublicRewardHistoryTab: React.FC<PublicRewardHistoryTabProps> = ({ profileUserId }) => {
  const [profile, setProfile] = useState<RpProfile | null>(null);
  const [rewards, setRewards] = useState<RpRewardRow[]>([]);
  const [history, setHistory] = useState<RpHistoryEntry[]>([]);
  const [historyHasMore, setHistoryHasMore] = useState(false);
  const [historyLoadingMore, setHistoryLoadingMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [certReward, setCertReward] = useState<RpRewardRow | null>(null);
  const [actioningId, setActioningId] = useState<string | null>(null);
  const [disputeReason, setDisputeReason] = useState('');
  const [disputingId, setDisputingId] = useState<string | null>(null);
  const [appealReason, setAppealReason] = useState('');
  const [appealingId, setAppealingId] = useState<string | null>(null);

  const sessionUserId = (() => {
    try { return JSON.parse(localStorage.getItem('user_session') || '{}').id; } catch { return null; }
  })();
  const isOwnProfile = sessionUserId && profileUserId && sessionUserId === profileUserId;

  useEffect(() => {
    if (!profileUserId) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    Promise.all([
      rpService.getRpProfile(profileUserId).catch(() => null),
      rpService.getRpProfileRewards(profileUserId).catch(() => []),
      rpService.getRpHistory(profileUserId, 20, 0).catch(() => null),
    ]).then(([p, r, h]) => {
      if (cancelled) return;
      // Round 2 (React #310 guard): the server passes the user record's
      // reputation fields through raw — an object totalRp / non-array
      // titles / object byCategory value throws in the header render.
      setProfile(p ? normalizeRpProfile(p) : null);
      setRewards(safeList(r, normalizeRpRewardRow));
      setHistory(Array.isArray(h?.history) ? h.history : []);
      setHistoryHasMore(!!h?.hasMore);
    }).catch(() => { if (!cancelled) setError('Could not load reward history.'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [profileUserId]);

  const loadMoreHistory = async () => {
    if (historyLoadingMore || !historyHasMore) return;
    setHistoryLoadingMore(true);
    try {
      const page = await rpService.getRpHistory(profileUserId, 20, history.length);
      setHistory(prev => [...prev, ...(Array.isArray(page?.history) ? page.history : [])]);
      setHistoryHasMore(!!page?.hasMore);
    } catch { /* keep current rows */ } finally { setHistoryLoadingMore(false); }
  };

  const [certError, setCertError] = useState<string | null>(null);

  // Certificate privacy (2026-12-22): own profile only. The button is
  // hidden for every other viewer (admin included), and opening goes
  // through the owner-only server endpoint, so a spoofed session or a
  // direct call still gets 403 and no certificate.
  const openCertificate = async (row: RpRewardRow) => {
    if (!isOwnProfile) return;
    setCertError(null);
    try {
      const cert = await rpService.getCertificate(profileUserId, row.id);
      setCertReward({ ...row, ...cert, target_username: cert.username || row.target_username });
    } catch {
      setCertError('Certificates are only available on your own profile.');
    }
  };

  const handleDispute = async (row: RpRewardRow) => {
    if (!disputeReason.trim()) return;
    setActioningId(row.id);
    try {
      await rpService.disputeApproval(row.id, disputeReason.trim());
      setRewards(prev => prev.map(r => r.id === row.id ? { ...r, disputed: true } : r));
      setDisputingId(null);
      setDisputeReason('');
    } catch (e) { /* server error — leave the row unchanged */ } finally { setActioningId(null); }
  };

  const handleAppeal = async (row: RpRewardRow) => {
    if (!appealReason.trim()) return;
    setActioningId(row.id);
    try {
      await rpService.appealApproval(row.id, appealReason.trim(), row.quiz_id);
      setRewards(prev => prev.map(r => r.id === row.id ? { ...r, appealed: true } : r));
      setAppealingId(null);
      setAppealReason('');
    } catch (e) { /* server error — leave the row unchanged */ } finally { setActioningId(null); }
  };

  if (loading) {
    return (
      <div className="space-y-3">
        <div className="h-28 bg-[#f0f7ff] border border-[#cfe0f5] rounded-[2rem] animate-pulse" />
        {[1, 2, 3].map(i => (
          <div key={i} className="h-20 bg-[#f0f7ff] border border-[#cfe0f5] rounded-2xl animate-pulse" />
        ))}
        <p className="text-xs text-slate-500 font-bold uppercase tracking-wider text-center">Loading rewards…</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="py-10 bg-white border border-[#cfe0f5] rounded-[2rem] text-center">
        <span className="text-2xl block mb-2">⚠️</span>
        <p className="text-sm font-black text-slate-900">{error}</p>
      </div>
    );
  }

  const totalRp = profile?.totalRp ?? 0;
  const seasonRp = profile?.seasonRp ?? 0;
  const titles = profile?.titles || [];
  const wins = profile?.wins ?? rewards.filter(r => r.status === 'Approved').length;
  const streak = profile?.streak ?? 0;

  return (
    <div className="space-y-4">
      {/* Header card — Total RP big gradient number */}
      <div className="bg-gradient-to-r from-[#2563eb] to-[#1e3a8a] rounded-[2rem] p-5 text-white flex flex-wrap items-center gap-4">
        <div className="flex-1 min-w-0">
          <p className="text-xs font-black uppercase tracking-widest text-blue-200">Total RP</p>
          <p className="text-4xl font-black tabular-nums">{totalRp}</p>
          <p className="text-sm text-blue-100 mt-1">
            {seasonRp} RP this season · 🔥 {streak}-win streak · 🏆 {wins} win{wins === 1 ? '' : 's'}
          </p>
        </div>
        <div className="flex flex-col gap-1.5 items-end">
          {titles.length === 0 ? (
            <span className="text-xs font-bold text-blue-100 bg-white/15 border border-white/20 px-3 py-1.5 rounded-full">No titles yet</span>
          ) : titles.map(t => (
            <span key={t} className="text-xs font-black text-[#1e3a8a] bg-white px-3 py-1.5 rounded-full">🏅 {t}</span>
          ))}
        </div>
      </div>

      {profile?.byCategory && Object.keys(profile.byCategory).length > 0 && (
        <div className="flex flex-wrap gap-2">
          {Object.entries(profile.byCategory).map(([cat, rp]) => (
            <span key={cat} className="px-3 py-1.5 bg-white border border-[#cfe0f5] rounded-xl text-xs font-black text-slate-700">
              {cat === 'general' ? '📚 General Knowledge' : cat === 'sports' ? '⚽ Sports' : cat === 'entertainment' ? '🎬 Entertainment' : cat}: {rp} RP
            </span>
          ))}
        </div>
      )}


      {/* RP History (2026-12-23): every RP gain/spend, wherever it
          came from — manual reward, duel, Elite gift, lotto, task,
          converter, shop, tick, admin grant. Same existing profile
          card, no second history section. */}
      <div className="bg-white border border-[#cfe0f5] rounded-[2rem] p-4 sm:p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2 mb-1">
          <h3 className="text-base font-black text-slate-900">🏅 RP History</h3>
          <span className="text-xs font-bold text-slate-400">Newest first</span>
        </div>
        <p className="text-xs sm:text-sm text-slate-500 mb-4">Every RP gain and spend, wherever it came from.</p>
        {history.length === 0 ? (
          <div className="py-8 text-center space-y-1">
            <span className="text-2xl block">🏅</span>
            <p className="text-sm font-black text-slate-900">No RP history yet</p>
            <p className="text-xs sm:text-sm text-slate-400">RP you earn or spend will show up here.</p>
          </div>
        ) : (
          <div className="divide-y divide-[#e6effc]">
            {history.map(entry => (
              <div key={entry.id} className="py-3 flex items-start gap-3">
                <span className={`shrink-0 min-w-[76px] text-center px-2.5 py-1.5 rounded-xl text-sm font-black tabular-nums ${entry.amount >= 0 ? 'bg-emerald-500/10 text-emerald-700' : 'bg-rose-500/10 text-rose-700'}`}>
                  {entry.amount >= 0 ? '+' : ''}{entry.amount} RP
                </span>
                <div className="flex-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="px-2 py-0.5 rounded-full text-[11px] font-black uppercase tracking-wider bg-[#f0f7ff] text-[#2563eb] border border-[#cfe0f5]">
                      {entry.sourceLabel}
                    </span>
                    {entry.createdAt ? <span className="text-xs text-slate-400 font-medium">🕒 {fmtDate(entry.createdAt)}</span> : null}
                  </div>
                  <p className="text-sm text-slate-700 mt-1 break-words">{entry.reason || entry.sourceLabel}</p>
                  <div className="flex flex-wrap gap-x-3 gap-y-0.5 mt-1 text-xs text-slate-400 font-medium">
                    {entry.actorName ? <span>By {entry.actorName}</span> : null}
                    {entry.balanceAfter !== null && entry.balanceAfter !== undefined ? <span>Balance after: {entry.balanceAfter} RP</span> : null}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
        {historyHasMore && (
          <button
            onClick={loadMoreHistory}
            disabled={historyLoadingMore}
            className="mt-4 w-full min-h-[44px] px-4 py-2.5 bg-[#2563eb] hover:bg-[#1d4ed8] text-white text-sm font-black rounded-xl disabled:opacity-50 transition-all"
          >
            {historyLoadingMore ? 'Loading…' : 'Load more RP history'}
          </button>
        )}
      </div>

      {rewards.length === 0 ? (
        <div className="py-12 bg-blue-100 border border-[#cfe0f5]/50 rounded-[2rem] text-center space-y-2 max-w-sm mx-auto">
          <span className="text-2xl block">🏅</span>
          <h4 className="text-sm font-black text-slate-900">No rewards yet</h4>
          <p className="text-xs sm:text-sm text-slate-400">Play forum quizzes and win — approved rewards will show up here.</p>
        </div>
      ) : (
        <div className="space-y-3">
          {rewards.map(item => {
            const status = item.status || 'Approved';
            return (
              <div key={item.id} className="bg-white border border-[#cfe0f5] p-4 sm:p-5 rounded-[2rem] relative overflow-hidden">
                <div className="flex flex-wrap items-start gap-3">
                  <span className="text-2xl shrink-0" title={positionLabel(item.position) || 'Reward'}>{positionMedal(item.position)}</span>
                  <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-black text-slate-900">
                        {/* Bonus / generic approvals have no placement —
                            positionLabel is '' for them, so no "nullth
                            place": just the quiz title. */}
                        {positionLabel(item.position) ? `${positionLabel(item.position)} place — ` : ''}{item.quiz_title || 'Quiz'}
                      </p>
                      <span className={`px-2 py-0.5 rounded-full text-[11px] font-black uppercase tracking-wider border ${STATUS_PILL[status] || STATUS_PILL.Approved}`}>
                        {status}
                      </span>
                      {item.disputed && <span className="px-2 py-0.5 rounded-full text-[11px] font-black uppercase bg-amber-500/10 text-amber-700 border border-amber-500/30">🚩 Disputed</span>}
                      {item.appealed && <span className="px-2 py-0.5 rounded-full text-[11px] font-black uppercase bg-blue-500/10 text-blue-700 border border-blue-500/30">📩 Appealed</span>}
                    </div>
                    <p className="text-sm text-slate-600 mt-1">“{item.reason || 'No reason given'}”</p>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-2 text-xs text-slate-500 font-medium">
                      {item.quiz_link ? (
                        <a href={item.quiz_link} className="text-[#2563eb] hover:underline font-bold truncate max-w-full">🎯 {item.quiz_title || 'Open quiz'}</a>
                      ) : null}
                      <span>Granted by @{item.approved_by_username || item.requested_by_username || 'admin'}</span>
                      <span>🕒 {fmtDate(item.actioned_at || item.created_at)}</span>
                    </div>

                    {/* Dispute (within 24h of approval) / Appeal — own rewards only */}
                    {isOwnProfile && status === 'Approved' && !item.disputed && isWithin24h(item.actioned_at || item.created_at) && (
                      <div className="mt-3">
                        {disputingId === item.id ? (
                          <div className="flex gap-2">
                            <input
                              value={disputeReason}
                              onChange={e => setDisputeReason(e.target.value)}
                              placeholder="Why is this wrong? (required)…"
                              className="flex-1 min-w-0 bg-[#f0f7ff] border border-[#cfe0f5] rounded-xl px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-[#2563eb]"
                            />
                            <button
                              disabled={actioningId === item.id || disputeReason.trim().length < 3}
                              onClick={() => handleDispute(item)}
                              className="px-4 py-2.5 min-h-[44px] bg-amber-600 hover:bg-amber-500 text-white text-sm font-black rounded-xl disabled:opacity-50 shrink-0"
                            >
                              Send dispute
                            </button>
                          </div>
                        ) : (
                          <button
                            onClick={() => setDisputingId(item.id)}
                            className="px-4 py-2.5 min-h-[44px] bg-white border border-amber-200 text-amber-700 text-sm font-bold rounded-xl hover:bg-amber-50 transition-all"
                          >
                            🚩 Dispute (24h window)
                          </button>
                        )}
                      </div>
                    )}
                    {isOwnProfile && status === 'Rejected' && !item.appealed && (
                      <div className="mt-3">
                        {appealingId === item.id ? (
                          <div className="flex gap-2">
                            <input
                              value={appealReason}
                              onChange={e => setAppealReason(e.target.value)}
                              placeholder="Why do you deserve this reward? (required)…"
                              className="flex-1 min-w-0 bg-[#f0f7ff] border border-[#cfe0f5] rounded-xl px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-[#2563eb]"
                            />
                            <button
                              disabled={actioningId === item.id || appealReason.trim().length < 3}
                              onClick={() => handleAppeal(item)}
                              className="px-4 py-2.5 min-h-[44px] bg-[#2563eb] hover:bg-[#1d4ed8] text-white text-sm font-black rounded-xl disabled:opacity-50 shrink-0"
                            >
                              Send appeal
                            </button>
                          </div>
                        ) : (
                          <button
                            onClick={() => setAppealingId(item.id)}
                            className="px-4 py-2.5 min-h-[44px] bg-white border border-[#cfe0f5] text-[#2563eb] text-sm font-bold rounded-xl hover:bg-[#f0f7ff] transition-all"
                          >
                            📩 Appeal
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                  <div className="flex flex-col items-end gap-2 shrink-0">
                    <span className="px-3 py-2 rounded-xl text-sm font-black text-white bg-gradient-to-r from-[#2563eb] to-[#1e3a8a]">
                      +{item.rp_amount} RP
                    </span>
                    {isOwnProfile && status === 'Approved' && item.canViewCertificate !== false && (
                      <button
                        onClick={() => openCertificate(item)}
                        className="px-3 py-2 min-h-[44px] bg-white border border-[#cfe0f5] text-[#2563eb] text-xs font-black rounded-xl hover:bg-blue-50 transition-all"
                      >
                        📜 Certificate
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <p className="text-xs text-slate-400 text-center">
        RP is reputation only — credited server-side after admin approval.{' '}
        <Link to="/ranks" className="text-[#2563eb] font-bold hover:underline">See the RP Leaderboard →</Link>
      </p>

      {certError && (
        <p className="text-xs font-bold text-rose-600 text-center">{certError}</p>
      )}

      {isOwnProfile && certReward && (
        <RpCertificate
          winner={{ userId: profileUserId, username: certReward.target_username || 'Winner', position: certReward.position, rp_amount: certReward.rp_amount, reason: certReward.reason, quiz_id: certReward.quiz_id, quiz_title: certReward.quiz_title, created_at: certReward.created_at, actioned_at: certReward.actioned_at }}
          quizTitle={certReward.quiz_title || 'Quiz'}
          onClose={() => setCertReward(null)}
        />
      )}
    </div>
  );
};

export default PublicRewardHistoryTab;

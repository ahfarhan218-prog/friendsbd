import React, { useState, useEffect, useMemo } from 'react';
import {
  rpService, QuizParticipant, RpDifficulty, computeRp, positionMedal, positionLabel,
} from '../services/rpService';
import { planBulkGrants } from '../services/bulkGrants';
import { triggerToast } from './NotificationToast';

export interface GiveRewardQuiz {
  id: string;
  title: string;
  difficulty?: RpDifficulty;
  rpPool?: number;
  rpPoolSpent?: number;
  forumLink?: string;
  forumThreadId?: string;
  creatorId?: string;
  creatorName?: string;
}

interface RpGiveRewardModalProps {
  quiz: GiveRewardQuiz;
  currentUser: any;
  onClose: () => void;
  onSubmitted?: () => void;
}

const RP_POOL_DEFAULT = 220;

/**
 * Give Reward form — host/admin/mod only (parent hides it otherwise).
 * Participant dropdown from GET /quizzes/:id/participants — no free-text
 * name typing. Position 1st–10th with medals; RP auto-computed live from
 * preset × difficulty. Reason required (min 3 chars). Forum link
 * auto-filled, read-only. Bulk mode: pick 1st/2nd/3rd from the ranked
 * table and submit all at once.
 */
const RpGiveRewardModal: React.FC<RpGiveRewardModalProps> = ({ quiz, currentUser, onClose, onSubmitted }) => {
  const [participants, setParticipants] = useState<QuizParticipant[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [mode, setMode] = useState<'single' | 'bulk'>('single');
  const [selectedUserId, setSelectedUserId] = useState('');
  const [position, setPosition] = useState(1);
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  // Bulk: one reason per placement row (defaults to a sensible template).
  const [bulkRows, setBulkRows] = useState<{ userId: string; position: number; reason: string }[]>([]);

  const difficulty: RpDifficulty = quiz.difficulty || 'normal';
  const pool = typeof quiz.rpPool === 'number' ? quiz.rpPool : RP_POOL_DEFAULT;
  const poolSpent = typeof quiz.rpPoolSpent === 'number' ? quiz.rpPoolSpent : 0;
  const poolLeft = Math.max(pool - poolSpent, 0);
  const forumLink = quiz.forumLink || (quiz.forumThreadId ? `#/forum/thread/${quiz.forumThreadId}` : '');

  const rpPreview = computeRp(position, difficulty);

  useEffect(() => {
    if (!quiz.id) return;
    let cancelled = false;
    setLoading(true);
    rpService.getQuizParticipants(quiz.id)
      .then(list => {
        if (cancelled) return;
        const ranked = [...list].sort((a, b) => (b.score || 0) - (a.score || 0) || (a.timestamp || 0) - (b.timestamp || 0));
        setParticipants(ranked);
        // Auto-suggest: pre-fill 1st/2nd/3rd from the ranked table.
        if (ranked[0]) setSelectedUserId(ranked[0].userId);
        setBulkRows([1, 2, 3].map((pos, i) => ({
          userId: ranked[i]?.userId || '',
          position: pos,
          reason: `${positionLabel(pos)} place in ${quiz.title}`,
        })));
        setLoadError(null);
      })
      .catch(err => { if (!cancelled) setLoadError(err?.message || 'Could not load participants.'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [quiz.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const rankedTop3 = useMemo(() => participants.slice(0, 3), [participants]);
  const selectedParticipant = participants.find(p => p.userId === selectedUserId);
  const isSelf = selectedUserId && currentUser?.id && selectedUserId === currentUser.id;
  const reasonOk = reason.trim().length >= 3;

  const toast = (message: string, type: 'SYSTEM' | 'REWARD' = 'SYSTEM') => triggerToast({
    id: `rp-${Date.now()}`, senderId: 'system', senderName: 'RP Rewards',
    senderAvatar: '', type, message, timestamp: Date.now(), isRead: false,
  } as any);

  const handleSingleSubmit = async () => {
    if (!selectedUserId || !reasonOk || isSelf) return;
    setSubmitting(true);
    setError(null);
    try {
      await rpService.createRewardApproval({
        target_user_id: selectedUserId,
        quiz_id: quiz.id,
        quiz_title: quiz.title,
        quiz_link: forumLink || undefined,
        position,
        reason: reason.trim(),
      });
      setDone(`✅ Reward request filed for @${selectedParticipant?.username || selectedUserId} — ${rpPreview} RP (${positionLabel(position)}). An admin will approve it.`);
      toast(`Reward request filed — ${rpPreview} RP for ${positionLabel(position)} place.`, 'REWARD');
      onSubmitted?.();
    } catch (err: any) {
      const msg = err?.status === 409
        ? 'Duplicate or pool exceeded — this user may already have a reward for this quiz, or the RP pool is spent.'
        : (err?.message || 'Could not file the reward request.');
      setError(msg);
    } finally {
      setSubmitting(false);
    }
  };

  const handleBulkSubmit = async () => {
    const rows = bulkRows.map(r => ({
      userId: r.userId,
      position: r.position,
      reason: r.reason.trim() || `${positionLabel(r.position)} place in ${quiz.title}`,
    }));
    const plan = planBulkGrants(rows, currentUser?.id);
    if (plan.grants.length === 0) {
      // BUG (live test 2026-12-06): the only participant was the host
      // himself, so the self-filter emptied the grant list and the old
      // code showed only a generic "Pick at least one participant" line
      // — no toast, no reason. Self-reward stays BLOCKED; surface the
      // real reason instead of silence.
      const msg = plan.selfRows.length > 0
        ? `You can't reward yourself — the only participant picked (${plan.selfRows.map(r => participants.find(p => p.userId === r.userId)?.username || r.userId).join(', ')}) is you. Rewards can only go to other players.`
        : 'Pick at least one participant for the bulk grant.';
      setError(msg);
      toast(msg);
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const res = await rpService.createBulkRewardApprovals({ quiz_id: quiz.id, grants: plan.grants });
      const skipped = res.skipped?.length || 0;
      const createdCount = res.created?.length ?? 0;
      if (createdCount === 0) {
        // Everything the server was asked to file was refused (self,
        // duplicate, pool) — that is a failure, not a "✅ Bulk filed".
        const reasons = (res.skipped || []).map(s => s.reason).filter(Boolean).join('; ') || 'No rewards could be filed.';
        const msg = `Bulk reward filed nothing: ${reasons}`;
        setError(msg);
        toast(msg);
        return;
      }
      setDone(`✅ Bulk filed: ${createdCount} reward request(s) created${skipped ? `, ${skipped} skipped (${res.skipped.map(s => s.reason).join('; ')})` : ''}.`);
      toast(`Bulk reward filed for ${createdCount} winner(s).`, 'REWARD');
      onSubmitted?.();
    } catch (err: any) {
      setError(err?.status === 409
        ? 'Pool exceeded or duplicate — check the remaining pool and try again.'
        : (err?.message || 'Could not file the bulk reward.'));
    } finally {
      setSubmitting(false);
    }
  };

  // Self rows can never be granted (self-reward is blocked) — don't count
  // their RP in the bulk total, or the total promises a grant that will
  // never be filed.
  const bulkTotal = bulkRows
    .filter(r => r.userId && r.userId !== currentUser?.id)
    .reduce((sum, r) => sum + computeRp(r.position, difficulty), 0);

  return (
    <div className="fixed inset-0 z-[999] flex items-center justify-center p-4 bg-[#0f2040]/70 backdrop-blur-md overflow-y-auto" onClick={onClose}>
      <div
        className="w-full max-w-xl bg-white border border-[#cfe0f5] rounded-[2rem] p-4 sm:p-6 shadow-2xl relative my-8"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 mb-4">
          <div>
            <h2 className="text-lg font-black text-slate-900">🎁 Give Reward</h2>
            <p className="text-sm text-slate-500 truncate">{quiz.title}</p>
          </div>
          <button onClick={onClose} className="w-11 h-11 min-w-11 aspect-square shrink-0 rounded-xl bg-[#f0f7ff] border border-[#cfe0f5] text-slate-600 font-black hover:bg-white transition-all">✕</button>
        </div>

        {/* Pool meter */}
        <div className="mb-4 p-3 bg-[#f0f7ff] border border-[#cfe0f5] rounded-2xl">
          <div className="flex items-center justify-between text-sm font-bold">
            <span className="text-slate-600">Prize Pool</span>
            <span className="text-[#1e3a8a]">{poolLeft} / {pool} RP left</span>
          </div>
          <div className="h-2 bg-white border border-[#cfe0f5] rounded-full overflow-hidden mt-2">
            <div className="h-full bg-gradient-to-r from-[#2563eb] to-[#1e3a8a] transition-all" style={{ width: `${pool > 0 ? Math.min(100, (poolLeft / pool) * 100) : 0}%` }} />
          </div>
          <p className="text-xs text-slate-500 mt-1.5">
            Difficulty {difficulty} (×{difficulty === 'easy' ? '1' : difficulty === 'normal' ? '1.5' : '2'}) · 1st {computeRp(1, difficulty)} · 2nd {computeRp(2, difficulty)} · 3rd {computeRp(3, difficulty)} RP
          </p>
        </div>

        {done ? (
          <div className="space-y-4">
            <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-2xl text-sm font-bold text-emerald-700">{done}</div>
            <button onClick={onClose} className="w-full px-5 py-3 min-h-[44px] bg-[#2563eb] hover:bg-[#1d4ed8] text-white text-sm font-black rounded-2xl transition-all">Done</button>
          </div>
        ) : loading ? (
          <div className="flex items-center justify-center gap-2 py-6 sm:py-10">
            <div className="w-6 h-6 border-2 border-blue-500/30 border-t-blue-500 rounded-full animate-spin" />
            <span className="text-sm font-bold text-slate-500">Loading participants…</span>
          </div>
        ) : loadError ? (
          <div className="p-4 bg-rose-50 border border-rose-200 rounded-2xl text-sm font-bold text-rose-700">{loadError}</div>
        ) : participants.length === 0 ? (
          <div className="py-6 sm:py-10 text-center">
            <span className="text-3xl block mb-2">👥</span>
            <p className="text-sm font-black text-slate-900">Nobody has played this quiz yet</p>
            <p className="text-xs text-slate-500 mt-1">Rewards can only go to players — pick winners from the participants list once someone plays.</p>
          </div>
        ) : (
          <>
            {/* Mode toggle */}
            <div className="flex bg-[#f0f7ff] border border-[#cfe0f5] rounded-2xl p-1 mb-4">
              {([['single', '🎁 Single reward'], ['bulk', '🏆 Bulk — top 3']] as const).map(([m, label]) => (
                <button
                  key={m}
                  onClick={() => setMode(m)}
                  className={`flex-1 min-h-[44px] px-3 py-2 rounded-xl text-sm font-black transition-all ${mode === m ? 'bg-white text-slate-900 border border-[#cfe0f5] shadow-sm' : 'text-slate-500'}`}
                >
                  {label}
                </button>
              ))}
            </div>

            {mode === 'single' ? (
              <div className="space-y-4">
                <div>
                  <label className="text-xs font-black text-slate-500 uppercase tracking-widest block mb-1.5">Winner (from players)</label>
                  <select
                    value={selectedUserId}
                    onChange={e => setSelectedUserId(e.target.value)}
                    className="w-full min-h-[44px] bg-[#f0f7ff] border border-[#cfe0f5] rounded-2xl px-3 py-2.5 text-sm font-bold text-slate-900 outline-none focus:border-[#2563eb]"
                  >
                    {participants.map((p, i) => (
                      <option key={p.userId} value={p.userId}>
                        #{i + 1} @{p.username} — {p.score} pts{p.flagged ? ' ⚠️ flagged' : ''}
                      </option>
                    ))}
                  </select>
                  {selectedParticipant?.flagged && (
                    <p className="text-xs font-bold text-rose-600 mt-1.5">⚠️ Anti-cheat flag on this player — an admin will review before approval.</p>
                  )}
                  {isSelf && <p className="text-xs font-bold text-rose-600 mt-1.5">You can&apos;t reward yourself.</p>}
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs font-black text-slate-500 uppercase tracking-widest block mb-1.5">Position</label>
                    <select
                      value={position}
                      onChange={e => setPosition(Number(e.target.value))}
                      className="w-full min-h-[44px] bg-[#f0f7ff] border border-[#cfe0f5] rounded-2xl px-3 py-2.5 text-sm font-bold text-slate-900 outline-none focus:border-[#2563eb]"
                    >
                      {Array.from({ length: 10 }, (_, i) => i + 1).map(pos => (
                        <option key={pos} value={pos}>{positionMedal(pos)} {positionLabel(pos)}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-xs font-black text-slate-500 uppercase tracking-widest block mb-1.5">RP (auto)</label>
                    <div className="w-full min-h-[44px] flex items-center justify-center rounded-2xl bg-gradient-to-r from-[#2563eb] to-[#1e3a8a] text-white text-base font-black">
                      +{rpPreview} RP
                    </div>
                  </div>
                </div>

                <div>
                  <label className="text-xs font-black text-slate-500 uppercase tracking-widest block mb-1.5">Reason (required)</label>
                  <textarea
                    value={reason}
                    onChange={e => setReason(e.target.value)}
                    rows={3}
                    placeholder="Why does this player deserve the reward?"
                    className="w-full bg-[#f0f7ff] border border-[#cfe0f5] rounded-2xl px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-[#2563eb] resize-none"
                  />
                  <p className="text-xs text-slate-400 mt-1">{reason.trim().length}/3 characters minimum</p>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <p className="text-xs text-slate-500 font-medium">Auto-suggested from the ranked score table — confirm or change each pick, then submit all at once.</p>
                {bulkRows.map((row, idx) => (
                  <div key={row.position} className="p-3 bg-[#f0f7ff] border border-[#cfe0f5] rounded-2xl space-y-2">
                    <div className="flex items-center gap-2">
                      <span className="text-xl shrink-0">{positionMedal(row.position)}</span>
                      <select
                        value={row.userId}
                        onChange={e => setBulkRows(prev => prev.map((r, i) => i === idx ? { ...r, userId: e.target.value } : r))}
                        className="flex-1 min-w-0 min-h-[44px] bg-white border border-[#cfe0f5] rounded-xl px-3 py-2 text-sm font-bold text-slate-900 outline-none focus:border-[#2563eb]"
                      >
                        <option value="">— No reward for {positionLabel(row.position)} —</option>
                        {participants.map((p, i) => (
                          <option key={p.userId} value={p.userId}>#{i + 1} @{p.username} — {p.score} pts</option>
                        ))}
                      </select>
                      <span className="shrink-0 px-2.5 py-1.5 rounded-lg text-xs font-black text-white bg-gradient-to-r from-[#2563eb] to-[#1e3a8a]">
                        +{computeRp(row.position, difficulty)} RP
                      </span>
                    </div>
                    <input
                      value={row.reason}
                      onChange={e => setBulkRows(prev => prev.map((r, i) => i === idx ? { ...r, reason: e.target.value } : r))}
                      placeholder="Reason…"
                      className="w-full bg-white border border-[#cfe0f5] rounded-xl px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-[#2563eb]"
                    />
                    {row.userId && row.userId === currentUser?.id && (
                      <p className="text-xs font-bold text-rose-600">⚠️ You can&apos;t reward yourself — this row will be skipped.</p>
                    )}
                  </div>
                ))}
                <p className="text-sm font-bold text-slate-700 text-right">Bulk total: <span className="text-[#1e3a8a]">{bulkTotal} RP</span> (pool left: {poolLeft} RP)</p>
                {bulkTotal > poolLeft && (
                  <p className="text-xs font-bold text-rose-600">⚠️ Bulk total exceeds the remaining pool — the server will reject the overage.</p>
                )}
              </div>
            )}

            <div className="mt-4">
              <label className="text-xs font-black text-slate-500 uppercase tracking-widest block mb-1.5">Forum link (auto)</label>
              <input value={forumLink || 'No forum thread linked'} readOnly
                className="w-full bg-slate-50 border border-[#cfe0f5] rounded-2xl px-3 py-2.5 text-sm font-bold text-slate-500 outline-none" />
            </div>

            {error && <p className="mt-3 p-3 bg-rose-50 border border-rose-200 rounded-xl text-sm font-bold text-rose-700">{error}</p>}

            <div className="flex gap-3 mt-4">
              <button
                onClick={onClose}
                className="flex-1 px-5 py-3 min-h-[44px] bg-white border border-[#cfe0f5] text-slate-700 text-sm font-black rounded-2xl hover:bg-[#f0f7ff] transition-all"
              >
                Cancel
              </button>
              <button
                onClick={mode === 'single' ? handleSingleSubmit : handleBulkSubmit}
                disabled={submitting || (mode === 'single' && (!selectedUserId || !reasonOk || !!isSelf))}
                className="flex-1 px-5 py-3 min-h-[44px] bg-[#2563eb] hover:bg-[#1d4ed8] text-white text-sm font-black rounded-2xl shadow-lg transition-all disabled:opacity-50"
              >
                {submitting ? 'Filing…' : mode === 'single' ? `File reward — ${rpPreview} RP` : 'File bulk rewards'}
              </button>
            </div>
            <p className="text-xs text-slate-400 text-center mt-3">Requests go to an admin for approval — RP is credited server-side only after approval.</p>
          </>
        )}
      </div>
    </div>
  );
};

export default RpGiveRewardModal;

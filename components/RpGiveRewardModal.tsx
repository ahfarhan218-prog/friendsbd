import React, { useState, useEffect } from 'react';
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
  rpPoolCommitted?: number;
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

/** Auto-generated reward reason (server stores exactly this). */
const autoReason = (position: number, quizTitle: string) =>
  `${positionLabel(position)} Winner Of ${quizTitle}`;

/**
 * Give Reward form — host/admin/mod only (parent hides it otherwise).
 * Rewards are given MANUALLY (user rule 2026-12-13): confirming grants
 * the RP immediately, never auto-granted, no approval queue. Participant
 * dropdown from GET /quizzes/:id/participants — no free-text name typing.
 * Position 1st–3rd only; RP pre-filled from preset × difficulty and
 * editable; the reason is a read-only auto preview. Bulk mode: pick
 * 1st/2nd/3rd from the ranked table and grant all at once.
 */
const RpGiveRewardModal: React.FC<RpGiveRewardModalProps> = ({ quiz, currentUser, onClose, onSubmitted }) => {
  const [participants, setParticipants] = useState<QuizParticipant[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [mode, setMode] = useState<'single' | 'bulk'>('single');
  const [selectedUserId, setSelectedUserId] = useState('');
  const [position, setPosition] = useState(1);
  const [rpAmount, setRpAmount] = useState<number | ''>(() => computeRp(1, quiz.difficulty || 'normal'));
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [doneDetails, setDoneDetails] = useState<string[]>([]);

  // Bulk: one editable RP amount per placement row (pre-filled from the
  // preset); the reason per row is the read-only auto preview.
  const [bulkRows, setBulkRows] = useState<{ userId: string; position: number; rpAmount: number | '' }[]>([]);

  const difficulty: RpDifficulty = quiz.difficulty || 'normal';
  const pool = typeof quiz.rpPool === 'number' ? quiz.rpPool : RP_POOL_DEFAULT;
  const poolCommitted = typeof quiz.rpPoolCommitted === 'number'
    ? quiz.rpPoolCommitted
    : (typeof quiz.rpPoolSpent === 'number' ? quiz.rpPoolSpent : 0);
  const poolLeft = Math.max(pool - poolCommitted, 0);
  const forumLink = quiz.forumLink || (quiz.forumThreadId ? `#/forum/thread/${quiz.forumThreadId}` : '');

  // Re-prefill the RP amount whenever the position (or difficulty) changes;
  // the host can still edit it before confirming.
  useEffect(() => {
    setRpAmount(computeRp(position, difficulty));
  }, [position, difficulty]);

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
          rpAmount: computeRp(pos, difficulty),
        })));
        setLoadError(null);
      })
      .catch(err => { if (!cancelled) setLoadError(err?.message || 'Could not load participants.'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [quiz.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const selectedParticipant = participants.find(p => p.userId === selectedUserId);
  const isSelf = selectedUserId && currentUser?.id && selectedUserId === currentUser.id;
  const rpValid = typeof rpAmount === 'number' && Number.isFinite(rpAmount) && rpAmount > 0;
  const reasonPreview = autoReason(position, quiz.title);

  const toast = (message: string, type: 'SYSTEM' | 'REWARD' = 'SYSTEM') => triggerToast({
    id: `rp-${Date.now()}`, senderId: 'system', senderName: 'RP Rewards',
    senderAvatar: '', type, message, timestamp: Date.now(), isRead: false,
  } as any);

  /** Server error message verbatim (already rewarded / position taken /
   *  pool exceeded), plus the remaining pool when the server sends it. */
  const serverErrorText = (err: any, fallback: string): string => {
    const msg = err?.body?.error || err?.body?.message || err?.message || fallback;
    const remaining = err?.body?.remaining;
    return typeof remaining === 'number' && !String(msg).includes(String(remaining))
      ? `${msg} (Remaining pool: ${remaining} RP)`
      : String(msg);
  };

  const handleSingleSubmit = async () => {
    if (!selectedUserId || !rpValid || isSelf) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await rpService.createRewardApproval({
        target_user_id: selectedUserId,
        quiz_id: quiz.id,
        quiz_title: quiz.title,
        quiz_link: forumLink || undefined,
        position,
        rp_amount: Math.round(rpAmount as number),
      });
      const grantedRp = typeof res?.rp_amount === 'number' ? res.rp_amount : (rpAmount as number);
      const grantedReason = res?.reason || reasonPreview;
      setDone(`✅ Reward granted to @${selectedParticipant?.username || selectedUserId} — +${grantedRp} RP (${grantedReason}).`);
      setDoneDetails([]);
      toast(`Reward granted — +${grantedRp} RP for ${positionLabel(position)} place.`, 'REWARD');
      onSubmitted?.();
    } catch (err: any) {
      setError(serverErrorText(err, 'Could not grant the reward.'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleBulkSubmit = async () => {
    const rows = bulkRows.map(r => ({
      userId: r.userId,
      position: r.position,
      reason: autoReason(r.position, quiz.title),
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
    const invalidRow = bulkRows.find(r =>
      r.userId && r.userId !== currentUser?.id &&
      !(typeof r.rpAmount === 'number' && r.rpAmount > 0));
    if (invalidRow) {
      const msg = `Enter an RP amount above 0 for ${positionLabel(invalidRow.position)} place.`;
      setError(msg);
      toast(msg);
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const grants = plan.grants.map(g => ({
        target_user_id: g.target_user_id,
        position: g.position,
        rp_amount: Math.round(bulkRows.find(r => r.position === g.position)?.rpAmount as number),
      }));
      const res = await rpService.createBulkRewardApprovals({ quiz_id: quiz.id, grants });
      const results = Array.isArray(res.results) ? res.results : [];
      const grantedCount = typeof res.granted === 'number'
        ? res.granted
        : results.filter(r => r.granted).length;
      // Surface every skipped / failed row with its server reason.
      const problems: string[] = [
        ...(res.skipped || []).map(s =>
          `${s.position ? `${positionLabel(s.position)}: ` : ''}${s.reason}`),
        ...results.filter(r => !r.granted && r.error)
          .map(r => `${positionLabel(r.position)}: ${r.error}`),
      ];
      if (grantedCount === 0) {
        // Everything was refused (self, duplicate, pool) — that is a
        // failure, not a "✅ Bulk granted".
        const msg = `Bulk reward granted nothing: ${problems.join('; ') || 'No rewards could be granted.'}`;
        setError(msg);
        toast(msg);
        return;
      }
      setDone(`✅ Bulk granted: ${grantedCount} reward(s) granted${problems.length ? `, ${problems.length} skipped` : ''}.`);
      setDoneDetails(problems);
      toast(`Bulk reward granted for ${grantedCount} winner(s).`, 'REWARD');
      onSubmitted?.();
    } catch (err: any) {
      setError(serverErrorText(err, 'Could not grant the bulk reward.'));
    } finally {
      setSubmitting(false);
    }
  };

  // Self rows can never be granted (self-reward is blocked) — don't count
  // their RP in the bulk total, or the total promises a grant that will
  // never happen.
  const bulkTotal = bulkRows
    .filter(r => r.userId && r.userId !== currentUser?.id)
    .reduce((sum, r) => sum + (typeof r.rpAmount === 'number' ? r.rpAmount : 0), 0);

  return (
    <div className="fixed inset-0 z-[10000] flex items-center justify-center p-4 bg-[#0f2040]/70 backdrop-blur-md overflow-y-auto" onClick={onClose}>
      <div
        className="forum-card w-full max-w-xl rounded-[2rem] p-4 sm:p-6 relative my-8"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 mb-4">
          <div>
            <h2 className="text-lg font-black text-slate-900">🎁 Give Reward</h2>
            <p className="text-sm text-slate-500 truncate">{quiz.title}</p>
          </div>
          <button onClick={onClose} className="forum-icon-btn w-11 h-11 min-w-11 aspect-square shrink-0 font-black">✕</button>
        </div>

        {/* Pool meter */}
        <div className="mb-4 p-3 bg-gradient-to-br from-[#f0f7ff] to-white border border-[#cfe0f5] rounded-2xl">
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
            <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-2xl text-sm font-bold text-emerald-700">
              {done}
              {doneDetails.length > 0 && (
                <ul className="mt-2 space-y-1 text-rose-600">
                  {doneDetails.map((d, i) => <li key={i}>⚠️ Skipped — {d}</li>)}
                </ul>
              )}
            </div>
            <button onClick={onClose} className="forum-btn-primary w-full px-5 py-3 min-h-[44px] text-sm normal-case tracking-normal">Done</button>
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
                  className={`flex-1 min-h-[44px] px-3 py-2 rounded-xl text-sm font-black transition-all ${mode === m ? 'bg-white text-[#1e3a8a] border border-[#cfe0f5] shadow-sm' : 'text-slate-500'}`}
                >
                  {label}
                </button>
              ))}
            </div>

            {mode === 'single' ? (
              <div className="space-y-4">
                <div>
                  <label className="forum-eyebrow block mb-1.5">Winner (from players)</label>
                  <select
                    value={selectedUserId}
                    onChange={e => setSelectedUserId(e.target.value)}
                    className="forum-input min-h-[44px] px-3 py-2.5 text-sm font-bold"
                  >
                    {participants.map((p, i) => (
                      <option key={p.userId} value={p.userId}>
                        #{i + 1} @{p.username} — {p.score} pts{p.flagged ? ' ⚠️ flagged' : ''}
                      </option>
                    ))}
                  </select>
                  {selectedParticipant?.flagged && (
                    <p className="text-xs font-bold text-rose-600 mt-1.5">⚠️ Anti-cheat flag on this player — double-check before granting, RP is credited immediately.</p>
                  )}
                  {isSelf && <p className="text-xs font-bold text-rose-600 mt-1.5">You can&apos;t reward yourself.</p>}
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="forum-eyebrow block mb-1.5">Position</label>
                    <select
                      value={position}
                      onChange={e => setPosition(Number(e.target.value))}
                      className="forum-input min-h-[44px] px-3 py-2.5 text-sm font-bold"
                    >
                      {[1, 2, 3].map(pos => (
                        <option key={pos} value={pos}>{positionMedal(pos)} {positionLabel(pos)}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="forum-eyebrow block mb-1.5">RP amount</label>
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        inputMode="numeric"
                        min={1}
                        value={rpAmount}
                        onChange={e => setRpAmount(e.target.value === '' ? '' : Number(e.target.value))}
                        className="forum-input min-h-[44px] px-3 py-2.5 text-base font-black text-center"
                      />
                      <span className="shrink-0 px-2.5 py-1.5 rounded-full text-xs font-black text-white bg-gradient-to-r from-[#2563eb] to-[#1e3a8a]">RP</span>
                    </div>
                    {!rpValid && <p className="text-xs font-bold text-rose-600 mt-1.5">Enter an RP amount above 0.</p>}
                    {rpValid && (rpAmount as number) > poolLeft && (
                      <p className="text-xs font-bold text-rose-600 mt-1.5">⚠️ Exceeds the remaining pool ({poolLeft} RP).</p>
                    )}
                  </div>
                </div>

                <div>
                  <label className="forum-eyebrow block mb-1.5">Reason (auto)</label>
                  <div className="w-full bg-[#f0f7ff] border border-dashed border-[#93b8ec] rounded-2xl px-3 py-2.5 text-sm font-bold text-[#1e3a8a]">
                    {positionMedal(position)} {reasonPreview}
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <p className="text-xs text-slate-500 font-medium">Auto-suggested from the ranked score table — confirm or change each pick, then grant all at once.</p>
                {bulkRows.map((row, idx) => (
                  <div key={row.position} className="p-3 bg-gradient-to-br from-[#f0f7ff] to-white border border-[#cfe0f5] rounded-2xl space-y-2">
                    <div className="flex items-center gap-2">
                      <span className="text-xl shrink-0">{positionMedal(row.position)}</span>
                      <select
                        value={row.userId}
                        onChange={e => setBulkRows(prev => prev.map((r, i) => i === idx ? { ...r, userId: e.target.value } : r))}
                        className="forum-input flex-1 min-w-0 min-h-[44px] bg-white px-3 py-2 text-sm font-bold"
                      >
                        <option value="">— No reward for {positionLabel(row.position)} —</option>
                        {participants.map((p, i) => (
                          <option key={p.userId} value={p.userId}>#{i + 1} @{p.username} — {p.score} pts</option>
                        ))}
                      </select>
                      <input
                        type="number"
                        inputMode="numeric"
                        min={1}
                        value={row.rpAmount}
                        onChange={e => setBulkRows(prev => prev.map((r, i) => i === idx
                          ? { ...r, rpAmount: e.target.value === '' ? '' : Number(e.target.value) }
                          : r))}
                        className="forum-input w-20 shrink-0 min-h-[44px] bg-white px-2 py-2 text-sm font-black text-center"
                        aria-label={`RP amount for ${positionLabel(row.position)} place`}
                      />
                      <span className="shrink-0 px-2.5 py-1.5 rounded-full text-xs font-black text-white bg-gradient-to-r from-[#2563eb] to-[#1e3a8a]">
                        RP
                      </span>
                    </div>
                    <p className="text-xs font-bold text-[#1e3a8a] bg-white/70 border border-dashed border-[#93b8ec] rounded-xl px-3 py-2">
                      {positionMedal(row.position)} {autoReason(row.position, quiz.title)}
                    </p>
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
              <label className="forum-eyebrow block mb-1.5">Forum link (auto)</label>
              <input value={forumLink || 'No forum thread linked'} readOnly
                className="forum-input bg-slate-50 px-3 py-2.5 text-sm font-bold text-slate-500" />
            </div>

            {error && <p className="mt-3 p-3 bg-rose-50 border border-rose-200 rounded-xl text-sm font-bold text-rose-700">{error}</p>}

            <div className="flex gap-3 mt-4">
              <button
                onClick={onClose}
                className="forum-btn-ghost flex-1 px-5 py-3 min-h-[44px] text-sm normal-case tracking-normal"
              >
                Cancel
              </button>
              <button
                onClick={mode === 'single' ? handleSingleSubmit : handleBulkSubmit}
                disabled={submitting || (mode === 'single' && (!selectedUserId || !rpValid || !!isSelf))}
                className="forum-btn-primary flex-1 px-5 py-3 min-h-[44px] text-sm normal-case tracking-normal"
              >
                {submitting ? 'Granting…' : 'Confirm & Grant'}
              </button>
            </div>
            <p className="text-xs text-slate-400 text-center mt-3">Rewards are given manually by Admin/Host — confirming credits the RP immediately.</p>
          </>
        )}
      </div>
    </div>
  );
};

export default RpGiveRewardModal;

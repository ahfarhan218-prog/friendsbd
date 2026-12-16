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

export interface GiveRewardTopicReplier {
  userId: string;
  username: string;
  avatar?: string;
  replyCount: number;
}

export interface GiveRewardTopic {
  threadId: string;
  title: string;
  repliers: GiveRewardTopicReplier[];
}

interface RpGiveRewardModalProps {
  /** Quiz Board mode. Existing quiz call sites pass only this. */
  quiz?: GiveRewardQuiz;
  /** Forum topic mode — decoupled from the Quiz Board. */
  topic?: GiveRewardTopic;
  currentUser: any;
  onClose: () => void;
  onSubmitted?: () => void;
}

const RP_POOL_DEFAULT = 220;

/** Auto-generated reward reason (server stores exactly this). */
const autoReason = (position: number, title: string) =>
  `${positionLabel(position)} Winner Of ${title}`;

/** Plusses input → payload value: empty is 0, always a whole number ≥ 0. */
const plussesValue = (v: number | ''): number => (v === '' ? 0 : Math.round(v));
const plussesValid = (v: number | ''): boolean =>
  v === '' || (Number.isInteger(v) && v >= 0);

/**
 * Give Reward form — host/admin/mod only (parent hides it otherwise).
 * Rewards are given MANUALLY (user rule 2026-12-13): confirming grants
 * the RP immediately, never auto-granted, no approval queue. Participant
 * dropdown from GET /quizzes/:id/participants — no free-text name typing.
 * Position 1st–3rd only; RP pre-filled from preset × difficulty and
 * editable; the reason is a read-only auto preview. Bulk mode: pick
 * 1st/2nd/3rd from the ranked table and grant all at once.
 *
 * Topic mode (admin/moderator only): single grant, winner picked ONLY
 * from the topic's repliers, RP entered manually (empty input, no pool,
 * no preset), reason preview uses the topic title.
 *
 * Both modes carry an optional Plusses amount — ALWAYS default 0,
 * whole number ≥ 0, empty treated as 0.
 */
const RpGiveRewardModal: React.FC<RpGiveRewardModalProps> = ({ quiz, topic, currentUser, onClose, onSubmitted }) => {
  const isTopic = !!topic;
  const [participants, setParticipants] = useState<QuizParticipant[]>([]);
  const [loading, setLoading] = useState(!isTopic);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [mode, setMode] = useState<'single' | 'bulk'>('single');
  const [selectedUserId, setSelectedUserId] = useState('');
  const [position, setPosition] = useState(1);
  // Quiz: preset pre-fill. Topic: empty — the giver enters RP manually.
  const [rpAmount, setRpAmount] = useState<number | ''>(() =>
    topic ? '' : computeRp(1, quiz?.difficulty || 'normal'));
  const [plussesAmount, setPlussesAmount] = useState<number | ''>(0);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [doneDetails, setDoneDetails] = useState<string[]>([]);

  // Bulk: one editable RP amount per placement row (pre-filled from the
  // preset) plus a Plusses amount (default 0); the reason per row is
  // the read-only auto preview.
  const [bulkRows, setBulkRows] = useState<{ userId: string; position: number; rpAmount: number | ''; plussesAmount: number | '' }[]>([]);

  const title = topic?.title || quiz?.title || '';
  const difficulty: RpDifficulty = quiz?.difficulty || 'normal';
  const pool = typeof quiz?.rpPool === 'number' ? quiz.rpPool : RP_POOL_DEFAULT;
  const poolCommitted = typeof quiz?.rpPoolCommitted === 'number'
    ? quiz.rpPoolCommitted
    : (typeof quiz?.rpPoolSpent === 'number' ? quiz.rpPoolSpent : 0);
  const poolLeft = Math.max(pool - poolCommitted, 0);
  const forumLink = quiz?.forumLink || (quiz?.forumThreadId ? `#/forum/thread/${quiz.forumThreadId}` : '');

  // Re-prefill the RP amount whenever the position (or difficulty) changes;
  // the host can still edit it before confirming. Quiz mode only — topic
  // RP is manual and must never be pre-filled.
  useEffect(() => {
    if (isTopic) return;
    setRpAmount(computeRp(position, difficulty));
  }, [position, difficulty, isTopic]);

  useEffect(() => {
    if (!quiz?.id) return;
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
          plussesAmount: 0,
        })));
        setLoadError(null);
      })
      .catch(err => { if (!cancelled) setLoadError(err?.message || 'Could not load participants.'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [quiz?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const selectedParticipant = participants.find(p => p.userId === selectedUserId);
  const selectedReplier = topic?.repliers.find(r => r.userId === selectedUserId);
  const isSelf = selectedUserId && currentUser?.id && selectedUserId === currentUser.id;
  // Topic RP is manual: required whole number ≥ 1. Quiz RP keeps its
  // existing > 0 rule (preset pre-fill, rounded on submit).
  const rpValid = isTopic
    ? typeof rpAmount === 'number' && Number.isInteger(rpAmount) && rpAmount >= 1
    : typeof rpAmount === 'number' && Number.isFinite(rpAmount) && rpAmount > 0;
  const singlePlussesValid = plussesValid(plussesAmount);
  const reasonPreview = autoReason(position, title);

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
    if (!selectedUserId || !rpValid || !singlePlussesValid || isSelf) return;
    if (!topic && !quiz) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = topic
        ? await rpService.createTopicRewardApproval({
            target_user_id: selectedUserId,
            forum_thread_id: topic.threadId,
            position,
            rp_amount: rpAmount as number,
            plusses_amount: plussesValue(plussesAmount),
          })
        : await rpService.createRewardApproval({
            target_user_id: selectedUserId,
            quiz_id: quiz!.id,
            quiz_title: quiz!.title,
            quiz_link: forumLink || undefined,
            position,
            rp_amount: Math.round(rpAmount as number),
            plusses_amount: plussesValue(plussesAmount),
          });
      const grantedRp = typeof res?.rp_amount === 'number' ? res.rp_amount : (rpAmount as number);
      const grantedPlusses = typeof res?.plusses_amount === 'number'
        ? res.plusses_amount
        : plussesValue(plussesAmount);
      const grantedReason = res?.reason || reasonPreview;
      const winnerName = selectedReplier?.username || selectedParticipant?.username || selectedUserId;
      const plussesText = grantedPlusses > 0 ? ` +${grantedPlusses} Plusses` : '';
      setDone(`✅ Reward granted to @${winnerName} — +${grantedRp} RP${plussesText} (${grantedReason}).`);
      setDoneDetails([]);
      toast(`Reward granted — +${grantedRp} RP${plussesText} for ${positionLabel(position)} place.`, 'REWARD');
      onSubmitted?.();
    } catch (err: any) {
      setError(serverErrorText(err, 'Could not grant the reward.'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleBulkSubmit = async () => {
    if (!quiz) return;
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
    const invalidPlussesRow = bulkRows.find(r =>
      r.userId && r.userId !== currentUser?.id && !plussesValid(r.plussesAmount));
    if (invalidPlussesRow) {
      const msg = `Enter Plusses as a whole number, 0 or more, for ${positionLabel(invalidPlussesRow.position)} place.`;
      setError(msg);
      toast(msg);
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const grants = plan.grants.map(g => {
        const row = bulkRows.find(r => r.position === g.position);
        return {
          target_user_id: g.target_user_id,
          position: g.position,
          rp_amount: Math.round(row?.rpAmount as number),
          plusses_amount: plussesValue(row?.plussesAmount ?? 0),
        };
      });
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
      // Plusses actually granted: server per-row amounts when present,
      // otherwise the entered amounts for the rows that were sent.
      const grantedPlusses = results.some(r => typeof r.plusses_amount === 'number')
        ? results.filter(r => r.granted)
            .reduce((sum, r) => sum + (r.plusses_amount || 0), 0)
        : grants.reduce((sum, g) => sum + g.plusses_amount, 0);
      const plussesText = grantedPlusses > 0 ? ` (+${grantedPlusses} Plusses)` : '';
      setDone(`✅ Bulk granted: ${grantedCount} reward(s) granted${plussesText}${problems.length ? `, ${problems.length} skipped` : ''}.`);
      setDoneDetails(problems);
      toast(`Bulk reward granted for ${grantedCount} winner(s)${plussesText}.`, 'REWARD');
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
  const bulkPlussesTotal = bulkRows
    .filter(r => r.userId && r.userId !== currentUser?.id)
    .reduce((sum, r) => sum + plussesValue(r.plussesAmount), 0);

  if (!quiz && !topic) return null;

  return (
    <div className="fixed inset-0 z-[10000] flex items-center justify-center p-4 bg-[#0f2040]/70 backdrop-blur-md overflow-y-auto" onClick={onClose}>
      <div
        className="popup-panel forum-card w-full max-w-xl rounded-[2rem] p-4 sm:p-6 relative my-8"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 mb-4">
          <div>
            <h2 className="text-lg font-black text-slate-900">🎁 Give Reward</h2>
            <p className="text-sm text-slate-500 truncate">{title}</p>
          </div>
          <button onClick={onClose} className="forum-icon-btn w-11 h-11 min-w-11 aspect-square shrink-0 font-black">✕</button>
        </div>

        {/* Pool meter — Quiz Board only; topic rewards have no pool. */}
        {!isTopic && (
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
        )}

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
        ) : isTopic && topic!.repliers.length === 0 ? (
          <div className="py-6 sm:py-10 text-center">
            <span className="text-3xl block mb-2">👥</span>
            <p className="text-sm font-black text-slate-900">Nobody has replied to this topic yet</p>
            <p className="text-xs text-slate-500 mt-1">Topic rewards can only go to members who replied — pick a winner from the repliers once someone replies.</p>
          </div>
        ) : !isTopic && participants.length === 0 ? (
          <div className="py-6 sm:py-10 text-center">
            <span className="text-3xl block mb-2">👥</span>
            <p className="text-sm font-black text-slate-900">Nobody has played this quiz yet</p>
            <p className="text-xs text-slate-500 mt-1">Rewards can only go to players — pick winners from the participants list once someone plays.</p>
          </div>
        ) : (
          <>
            {/* Mode toggle — Quiz Board only; topic rewards are single. */}
            {!isTopic && (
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
            )}

            {mode === 'single' ? (
              <div className="space-y-4">
                <div>
                  <label className="forum-eyebrow block mb-1.5">{isTopic ? 'Winner (from replies)' : 'Winner (from players)'}</label>
                  <select
                    value={selectedUserId}
                    onChange={e => setSelectedUserId(e.target.value)}
                    className="forum-input min-h-[44px] px-3 py-2.5 text-sm font-bold"
                  >
                    {isTopic ? (
                      <>
                        <option value="">Select a winner</option>
                        {topic!.repliers.map(r => (
                          <option key={r.userId} value={r.userId}>
                            @{r.username} — {r.replyCount} {r.replyCount === 1 ? 'reply' : 'replies'}
                          </option>
                        ))}
                      </>
                    ) : participants.map((p, i) => (
                      <option key={p.userId} value={p.userId}>
                        #{i + 1} @{p.username} — {p.score} pts{p.flagged ? ' ⚠️ flagged' : ''}
                      </option>
                    ))}
                  </select>
                  {!isTopic && selectedParticipant?.flagged && (
                    <p className="text-xs font-bold text-rose-600 mt-1.5">⚠️ Anti-cheat flag on this player — double-check before granting, RP is credited immediately.</p>
                  )}
                  {isSelf && <p className="text-xs font-bold text-rose-600 mt-1.5">You can&apos;t reward yourself.</p>}
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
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
                        step={1}
                        placeholder={isTopic ? 'Enter RP' : undefined}
                        value={rpAmount}
                        onChange={e => setRpAmount(e.target.value === '' ? '' : Number(e.target.value))}
                        className="forum-input flex-1 min-w-0 min-h-[44px] px-3 py-2.5 text-base font-black text-center"
                      />
                      <span className="shrink-0 px-2.5 py-1.5 rounded-full text-xs font-black text-white bg-gradient-to-r from-[#2563eb] to-[#1e3a8a]">RP</span>
                    </div>
                    {!rpValid && (
                      <p className="text-xs font-bold text-rose-600 mt-1.5">
                        {isTopic ? 'Enter an RP amount (whole number, at least 1).' : 'Enter an RP amount above 0.'}
                      </p>
                    )}
                    {!isTopic && rpValid && (rpAmount as number) > poolLeft && (
                      <p className="text-xs font-bold text-rose-600 mt-1.5">⚠️ Exceeds the remaining pool ({poolLeft} RP).</p>
                    )}
                  </div>
                  <div>
                    <label className="forum-eyebrow block mb-1.5">Plusses amount</label>
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        inputMode="numeric"
                        min={0}
                        step={1}
                        value={plussesAmount}
                        onChange={e => setPlussesAmount(e.target.value === '' ? '' : Number(e.target.value))}
                        className="forum-input flex-1 min-w-0 min-h-[44px] px-3 py-2.5 text-base font-black text-center"
                        aria-label="Plusses amount"
                      />
                      <span className="shrink-0 px-2.5 py-1.5 rounded-full text-xs font-black text-[#1e3a8a] bg-[#f0f7ff] border border-[#93b8ec]">➕ Plusses</span>
                    </div>
                    {!singlePlussesValid
                      ? <p className="text-xs font-bold text-rose-600 mt-1.5">Enter Plusses as a whole number, 0 or more.</p>
                      : <p className="text-xs text-slate-500 mt-1.5">Optional — leave 0 for none.</p>}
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
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div className="flex items-center gap-2">
                        <input
                          type="number"
                          inputMode="numeric"
                          min={1}
                          value={row.rpAmount}
                          onChange={e => setBulkRows(prev => prev.map((r, i) => i === idx
                            ? { ...r, rpAmount: e.target.value === '' ? '' : Number(e.target.value) }
                            : r))}
                          className="forum-input flex-1 min-w-0 min-h-[44px] bg-white px-2 py-2 text-sm font-black text-center"
                          aria-label={`RP amount for ${positionLabel(row.position)} place`}
                        />
                        <span className="shrink-0 px-2.5 py-1.5 rounded-full text-xs font-black text-white bg-gradient-to-r from-[#2563eb] to-[#1e3a8a]">
                          RP
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <input
                          type="number"
                          inputMode="numeric"
                          min={0}
                          step={1}
                          value={row.plussesAmount}
                          onChange={e => setBulkRows(prev => prev.map((r, i) => i === idx
                            ? { ...r, plussesAmount: e.target.value === '' ? '' : Number(e.target.value) }
                            : r))}
                          className="forum-input flex-1 min-w-0 min-h-[44px] bg-white px-2 py-2 text-sm font-black text-center"
                          aria-label={`Plusses amount for ${positionLabel(row.position)} place`}
                        />
                        <span className="shrink-0 px-2.5 py-1.5 rounded-full text-xs font-black text-[#1e3a8a] bg-white border border-[#93b8ec]">
                          ➕ Plusses
                        </span>
                      </div>
                    </div>
                    <p className="text-xs font-bold text-[#1e3a8a] bg-white/70 border border-dashed border-[#93b8ec] rounded-xl px-3 py-2">
                      {positionMedal(row.position)} {autoReason(row.position, title)}
                    </p>
                    {row.userId && row.userId === currentUser?.id && (
                      <p className="text-xs font-bold text-rose-600">⚠️ You can&apos;t reward yourself — this row will be skipped.</p>
                    )}
                  </div>
                ))}
                <p className="text-sm font-bold text-slate-700 text-right">Bulk total: <span className="text-[#1e3a8a]">{bulkTotal} RP{bulkPlussesTotal > 0 ? ` + ${bulkPlussesTotal} Plusses` : ''}</span> (pool left: {poolLeft} RP)</p>
                {bulkTotal > poolLeft && (
                  <p className="text-xs font-bold text-rose-600">⚠️ Bulk total exceeds the remaining pool — the server will reject the overage.</p>
                )}
              </div>
            )}

            {!isTopic && (
              <div className="mt-4">
                <label className="forum-eyebrow block mb-1.5">Forum link (auto)</label>
                <input value={forumLink || 'No forum thread linked'} readOnly
                  className="forum-input bg-slate-50 px-3 py-2.5 text-sm font-bold text-slate-500" />
              </div>
            )}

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
                disabled={submitting || (mode === 'single' && (!selectedUserId || !rpValid || !singlePlussesValid || !!isSelf))}
                className="forum-btn-primary flex-1 px-5 py-3 min-h-[44px] text-sm normal-case tracking-normal"
              >
                {submitting ? 'Granting…' : 'Confirm & Grant'}
              </button>
            </div>
            <p className="text-xs text-slate-400 text-center mt-3">
              {isTopic
                ? 'Rewards are given manually by Admin/Moderator — confirming credits the reward immediately.'
                : 'Rewards are given manually by Admin/Host — confirming credits the RP immediately.'}
            </p>
          </>
        )}
      </div>
    </div>
  );
};

export default RpGiveRewardModal;

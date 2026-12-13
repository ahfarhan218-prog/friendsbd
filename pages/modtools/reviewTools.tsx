// Verified Review, Deposit Approve, Quiz Question Review,
// RP Reward Approval (Moderator Tools P2, 2026-12-09).
//
// Server endpoints enforce each tool key; a 403 shows the denied state.

import React, { useState } from 'react';
import { btnDanger, btnGhost, btnPrimary, cardCls, fmtTime, inputCls, ToolDenied, ToolEmpty, ToolError, ToolLoading, ToolShell, useModList } from './common';
import { modPatch, modPost } from '../../services/modTools';
import { formatSerialUserId } from '../../utils/serialUserId';

export function VerifiedReviewTool() {
  const { items, loading, error, denied, reload } = useModList<any>('/verification/queue', (b) => (Array.isArray(b) ? b : []));
  const [busyId, setBusyId] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [msg, setMsg] = useState('');

  async function decide(id: string, approve: boolean) {
    setBusyId(id);
    setMsg('');
    try {
      await modPost(`/verification/${encodeURIComponent(id)}/${approve ? 'approve' : 'reject'}`, approve ? {} : { note: note.trim() });
      setMsg(approve ? 'Application approved — the member is now verified.' : 'Application rejected.');
      reload();
    } catch (err: any) {
      setMsg(err?.message || 'Action failed.');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <ToolShell title="Verified Review" subtitle="Review Get Verified applications, approve or reject them.">
      <div className={cardCls}>
        <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Rejection note (optional, sent to the applicant)" className={inputCls} />
        {msg ? <p className="text-xs font-bold text-slate-600 mt-2">{msg}</p> : null}
      </div>
      {loading ? <ToolLoading label="LOADING APPLICATIONS..." /> : null}
      {denied ? <ToolDenied /> : null}
      {error ? <ToolError message={error} onRetry={reload} /> : null}
      {!loading && !denied && !error && items.length === 0 ? <ToolEmpty message="No verification applications waiting for review." /> : null}
      {!loading && !denied && !error ? items.map((a: any) => (
        <div key={a.id} className={cardCls}>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-black text-slate-900">{a.username ? `@${a.username}` : 'Unknown user'}</span>
            <span className="text-xs text-slate-400 font-medium ml-auto">{fmtTime(a.createdAt)}</span>
          </div>
          <p className="text-sm font-medium text-slate-700 mt-2 break-words">“{a.reason}”</p>
          <div className="flex gap-2 mt-3">
            <button type="button" disabled={busyId === a.id} onClick={() => decide(a.id, true)} className={btnPrimary}>Approve</button>
            <button type="button" disabled={busyId === a.id} onClick={() => decide(a.id, false)} className={btnDanger}>Reject</button>
          </div>
        </div>
      )) : null}
    </ToolShell>
  );
}

export function DepositApproveTool() {
  const [status, setStatus] = useState('pending');
  const { items, loading, error, denied, reload } = useModList<any>(`/wallet/deposits?status=${status}`, (b) => (Array.isArray(b?.deposits) ? b.deposits : []));
  const [busyId, setBusyId] = useState<string | null>(null);
  const [msg, setMsg] = useState('');

  async function decide(id: string, approve: boolean) {
    setBusyId(id);
    setMsg('');
    try {
      await modPatch(`/wallet/deposits/${encodeURIComponent(id)}`, { status: approve ? 'approved' : 'rejected' });
      setMsg(approve ? 'Deposit approved — the balance is credited.' : 'Deposit rejected — nothing was credited.');
      reload();
    } catch (err: any) {
      setMsg(err?.message || 'Action failed.');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <ToolShell title="Deposit Approve" subtitle="Verify wallet deposits (bKash / Nagad / Rocket) and approve them.">
      <div className={`${cardCls} flex flex-wrap gap-2`}>
        <select value={status} onChange={(e) => setStatus(e.target.value)} className={`${inputCls} !w-auto`}>
          <option value="pending">Pending</option>
          <option value="completed">Approved</option>
          <option value="failed">Rejected</option>
        </select>
        <button type="button" onClick={reload} className={btnGhost}>Refresh</button>
      </div>
      {msg ? <p className="text-xs font-bold text-slate-700 px-1">{msg}</p> : null}
      {loading ? <ToolLoading label="LOADING DEPOSITS..." /> : null}
      {denied ? <ToolDenied /> : null}
      {error ? <ToolError message={error} onRetry={reload} /> : null}
      {!loading && !denied && !error && items.length === 0 ? <ToolEmpty message="No deposits in this state." /> : null}
      {!loading && !denied && !error ? items.map((d: any) => (
        <div key={d.id} className={cardCls}>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-black text-slate-900">{d.amount} {d.currency || 'taka'}</span>
            <span className="text-[11px] font-black uppercase tracking-widest text-blue-700 bg-blue-50 px-2 py-0.5 rounded-full">{d.method}</span>
            <span className="text-[11px] font-black uppercase tracking-widest text-amber-700 bg-amber-50 px-2 py-0.5 rounded-full">{d.status}</span>
            <span className="text-xs text-slate-400 font-medium ml-auto">{fmtTime(d.createdAt)}</span>
          </div>
          <p className="text-xs text-slate-500 font-medium mt-1">User: {d.username ? `@${d.username}` : 'Unknown user'} · User ID {formatSerialUserId(d.serialUserId)} · Reference: {d.reference || '—'} · Txn: {d.id}</p>
          {d.note ? <p className="text-xs text-slate-600 font-medium mt-1 break-words">{d.note}</p> : null}
          {d.status === 'pending' ? (
            <div className="flex gap-2 mt-3">
              <button type="button" disabled={busyId === d.id} onClick={() => decide(d.id, true)} className={btnPrimary}>Approve</button>
              <button type="button" disabled={busyId === d.id} onClick={() => decide(d.id, false)} className={btnDanger}>Reject</button>
            </div>
          ) : null}
        </div>
      )) : null}
    </ToolShell>
  );
}

export function QuizQuestionReviewTool() {
  const [status, setStatus] = useState('pending');
  const { items, loading, error, denied, reload } = useModList<any>(`/mod-tools/quiz-questions?status=${status}`, (b) => (Array.isArray(b?.questions) ? b.questions : []));
  const [busyId, setBusyId] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [msg, setMsg] = useState('');

  async function decide(id: string, approve: boolean) {
    setBusyId(id);
    setMsg('');
    try {
      await modPost(`/mod-tools/quiz-questions/${encodeURIComponent(id)}/${approve ? 'approve' : 'reject'}`, { note: note.trim() });
      setMsg(approve ? 'Question approved — it is now in the question bank.' : 'Question rejected.');
      reload();
    } catch (err: any) {
      setMsg(err?.message || 'Action failed.');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <ToolShell title="Quiz Question Review" subtitle="Approve or reject written quiz questions proposed by members.">
      <div className={`${cardCls} flex flex-wrap gap-2 items-center`}>
        <select value={status} onChange={(e) => setStatus(e.target.value)} className={`${inputCls} !w-auto`}>
          <option value="pending">Pending</option>
          <option value="approved">Approved</option>
          <option value="rejected">Rejected</option>
        </select>
        <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note (sent on reject)" className={`${inputCls} !w-auto flex-1 min-w-[160px]`} />
        <button type="button" onClick={reload} className={btnGhost}>Refresh</button>
      </div>
      {msg ? <p className="text-xs font-bold text-slate-700 px-1">{msg}</p> : null}
      {loading ? <ToolLoading label="LOADING QUESTIONS..." /> : null}
      {denied ? <ToolDenied /> : null}
      {error ? <ToolError message={error} onRetry={reload} /> : null}
      {!loading && !denied && !error && items.length === 0 ? <ToolEmpty message="No questions in this state." /> : null}
      {!loading && !denied && !error ? items.map((qq: any) => (
        <div key={qq.id} className={cardCls}>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-black uppercase tracking-widest text-blue-700 bg-blue-50 px-2 py-0.5 rounded-full">{qq.kind || 'written'} · {qq.timeLimit || 30}s</span>
            <span className="text-xs text-slate-400 font-medium ml-auto">{fmtTime(qq.createdAt)}</span>
          </div>
          <p className="text-sm font-black text-slate-900 mt-2 break-words">{qq.question}</p>
          <p className="text-xs text-slate-500 font-medium mt-1">Answer: {qq.answerText}</p>
          {qq.keywords?.length ? <p className="text-xs text-slate-500 font-medium mt-1">Keywords: {qq.keywords.join(', ')}</p> : null}
          <p className="text-xs text-slate-500 font-medium mt-1">Proposed by {qq.submittedByName || qq.submittedBy}</p>
          {qq.status === 'pending' ? (
            <div className="flex gap-2 mt-3">
              <button type="button" disabled={busyId === qq.id} onClick={() => decide(qq.id, true)} className={btnPrimary}>Approve</button>
              <button type="button" disabled={busyId === qq.id} onClick={() => decide(qq.id, false)} className={btnDanger}>Reject</button>
            </div>
          ) : null}
        </div>
      )) : null}
    </ToolShell>
  );
}

export function RpRewardApprovalTool() {
  const [status, setStatus] = useState('Pending');
  const { items, loading, error, denied, reload } = useModList<any>(`/reward-approvals?status=${status}`, (b) => (Array.isArray(b) ? b : []));
  const [busyId, setBusyId] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [msg, setMsg] = useState('');

  async function decide(id: string, approve: boolean) {
    setBusyId(id);
    setMsg('');
    try {
      await modPatch(`/reward-approvals/${encodeURIComponent(id)}`, { status: approve ? 'Approved' : 'Rejected', note: note.trim() || undefined });
      setMsg(approve ? 'RP reward approved.' : 'RP reward rejected.');
      reload();
    } catch (err: any) {
      setMsg(err?.message || 'Action failed.');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <ToolShell title="RP Reward Approval" subtitle="Approve RP rewards from the approval queue. The requester can never approve their own request.">
      <div className={`${cardCls} flex flex-wrap gap-2 items-center`}>
        <select value={status} onChange={(e) => setStatus(e.target.value)} className={`${inputCls} !w-auto`}>
          <option value="Pending">Pending</option>
          <option value="Approved">Approved</option>
          <option value="Rejected">Rejected</option>
          <option value="Revoked">Revoked</option>
        </select>
        <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note (optional)" className={`${inputCls} !w-auto flex-1 min-w-[160px]`} />
        <button type="button" onClick={reload} className={btnGhost}>Refresh</button>
      </div>
      {msg ? <p className="text-xs font-bold text-slate-700 px-1">{msg}</p> : null}
      {loading ? <ToolLoading label="LOADING APPROVALS..." /> : null}
      {denied ? <ToolDenied /> : null}
      {error ? <ToolError message={error} onRetry={reload} /> : null}
      {!loading && !denied && !error && items.length === 0 ? <ToolEmpty message="No RP reward approvals in this state." /> : null}
      {!loading && !denied && !error ? items.map((a: any) => (
        <div key={a.id} className={cardCls}>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-black text-slate-900">{a.rp_amount} RP</span>
            <span className="text-[11px] font-black uppercase tracking-widest text-blue-700 bg-blue-50 px-2 py-0.5 rounded-full">{a.status}</span>
            {a.disputed ? <span className="text-[11px] font-black uppercase tracking-widest text-rose-700 bg-rose-50 px-2 py-0.5 rounded-full">Disputed</span> : null}
            <span className="text-xs text-slate-400 font-medium ml-auto">{fmtTime(a.created_at)}</span>
          </div>
          <p className="text-xs text-slate-500 font-medium mt-1">For: {a.target_username || a.target_user_id} · Requested by: {a.requested_by_name || a.requested_by_id}</p>
          <p className="text-xs text-slate-600 font-medium mt-1 break-words">{a.reason || ''}</p>
          {a.status === 'Pending' ? (
            <div className="flex gap-2 mt-3">
              <button type="button" disabled={busyId === a.id} onClick={() => decide(a.id, true)} className={btnPrimary}>Approve</button>
              <button type="button" disabled={busyId === a.id} onClick={() => decide(a.id, false)} className={btnDanger}>Reject</button>
            </div>
          ) : null}
        </div>
      )) : null}
    </ToolShell>
  );
}

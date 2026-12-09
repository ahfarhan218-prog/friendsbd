// Mod Queue, Report Dashboard, Duel Disputes, Challenge Disputes
// (Moderator Tools P2, 2026-12-09).
//
// All four read the unified mod queue / reports endpoints. The server
// enforces the caller's tool key on every call; a 403 shows the denied
// state. Duel and challenge disputes share the kind='dispute' queue but
// are separate tools — each page shows only its own source (the server
// also filters the list by the caller's dispute tools).

import React, { useState } from 'react';
import { btnDanger, btnGhost, btnPrimary, cardCls, fmtTime, inputCls, ToolDenied, ToolEmpty, ToolError, ToolLoading, ToolShell, useModList } from './common';
import { modPatch, modPost } from '../../services/modTools';

const MOD_KINDS = ['report', 'appeal', 'reward-approval', 'anon-shout', 'spam-flag', 'verification', 'dispute'];

function QueueActions({ kind, refId, isDispute, onDone }: { kind: string; refId: string; isDispute: boolean; onDone: () => void }) {
  const [winnerId, setWinnerId] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  async function act(action: string) {
    if (isDispute && action === 'approve' && !winnerId.trim()) {
      setMsg('Enter the winner user id to settle a duel dispute.');
      return;
    }
    setBusy(true);
    setMsg('');
    try {
      await modPost(`/mod-queue/${kind}/${encodeURIComponent(refId)}/action`, {
        action, note: note.trim() || undefined, winnerId: winnerId.trim() || undefined,
      });
      setMsg('Done.');
      onDone();
    } catch (err: any) {
      setMsg(err?.message || 'Action failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-3 space-y-2">
      {isDispute ? (
        <input value={winnerId} onChange={(e) => setWinnerId(e.target.value)} placeholder="Winner user id (required to settle)" className={inputCls} />
      ) : null}
      <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note (optional)" className={inputCls} />
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy} onClick={() => act('approve')} className={btnPrimary}>Approve</button>
        <button type="button" disabled={busy} onClick={() => act('reject')} className={btnGhost}>Reject</button>
        <button type="button" disabled={busy} onClick={() => act('warn')} className={btnGhost}>Warn</button>
        <button type="button" disabled={busy} onClick={() => act('delete')} className={btnDanger}>Delete</button>
      </div>
      {msg ? <p className="text-xs font-bold text-slate-600">{msg}</p> : null}
    </div>
  );
}

function QueueItemRow({ item, onDone }: { item: any; onDone: () => void }) {
  const source = item?.meta?.source || 'duel';
  return (
    <div className={cardCls}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[11px] font-black uppercase tracking-widest text-blue-700 bg-blue-50 px-2 py-0.5 rounded-full">{item.kind}</span>
        <span className="text-[11px] font-black uppercase tracking-widest text-slate-500 bg-slate-100 px-2 py-0.5 rounded-full">{item.status}</span>
        {item.priority ? <span className="text-[11px] font-black uppercase tracking-widest text-amber-700 bg-amber-50 px-2 py-0.5 rounded-full">Priority</span> : null}
        {item.kind === 'dispute' ? <span className="text-[11px] font-black uppercase tracking-widest text-slate-500 bg-slate-100 px-2 py-0.5 rounded-full">{source}</span> : null}
        <span className="text-xs text-slate-400 font-medium ml-auto">{fmtTime(item.createdAt)}</span>
      </div>
      <p className="text-sm font-bold text-slate-800 mt-2 break-words">{item.summary || item.refId}</p>
      {item.meta?.quizTitle ? <p className="text-xs text-slate-500 font-medium mt-1">Quiz: {item.meta.quizTitle}</p> : null}
      {item.status === 'pending' ? <QueueActions kind={item.kind} refId={item.refId} isDispute={item.kind === 'dispute' && source !== 'challenge'} onDone={onDone} /> : null}
    </div>
  );
}

export function ModQueueTool() {
  const [kind, setKind] = useState('all');
  const [status, setStatus] = useState('pending');
  const path = `/mod-queue?${kind !== 'all' ? `kind=${kind}&` : ''}status=${status}`;
  const { items, loading, error, denied, reload } = useModList<any>(path, (b) => (Array.isArray(b) ? b : []));

  return (
    <ToolShell title="Mod Queue" subtitle="Reports, appeals and disputes — pending items first.">
      <div className={`${cardCls} flex flex-wrap gap-2`}>
        <select value={kind} onChange={(e) => setKind(e.target.value)} className={`${inputCls} !w-auto`}>
          <option value="all">All kinds</option>
          {MOD_KINDS.map((k) => <option key={k} value={k}>{k}</option>)}
        </select>
        <select value={status} onChange={(e) => setStatus(e.target.value)} className={`${inputCls} !w-auto`}>
          <option value="pending">Pending</option>
          <option value="resolved">Resolved</option>
          <option value="dismissed">Dismissed</option>
        </select>
        <button type="button" onClick={reload} className={btnGhost}>Refresh</button>
      </div>
      {loading ? <ToolLoading label="LOADING QUEUE..." /> : null}
      {denied ? <ToolDenied /> : null}
      {error ? <ToolError message={error} onRetry={reload} /> : null}
      {!loading && !denied && !error && items.length === 0 ? <ToolEmpty message="No queue items match this filter." /> : null}
      {!loading && !denied && !error ? items.map((item: any) => <QueueItemRow key={item.id || `${item.kind}-${item.refId}`} item={item} onDone={reload} />) : null}
    </ToolShell>
  );
}

export function ReportDashboardTool() {
  const pending = useModList<any>('/reports?status=pending', (b) => (Array.isArray(b) ? b : []));
  const resolved = useModList<any>('/reports?status=resolved', (b) => (Array.isArray(b) ? b : []));
  const [busyId, setBusyId] = useState<string | null>(null);
  const [msg, setMsg] = useState('');

  async function decide(id: string, status: string) {
    setBusyId(id);
    setMsg('');
    try {
      await modPatch(`/reports/${encodeURIComponent(id)}`, { status });
      setMsg(`Report ${status}.`);
      pending.reload();
      resolved.reload();
    } catch (err: any) {
      setMsg(err?.message || 'Action failed.');
    } finally {
      setBusyId(null);
    }
  }

  if (pending.denied || resolved.denied) {
    return (<ToolShell title="Report Dashboard" subtitle="How many reports are pending and how many are resolved."><ToolDenied /></ToolShell>);
  }
  const error = pending.error || resolved.error;
  return (
    <ToolShell title="Report Dashboard" subtitle="How many reports are pending and how many are resolved.">
      <div className="grid grid-cols-2 gap-3">
        <div className={cardCls}><p className="text-2xl font-black text-slate-900">{pending.loading ? '…' : pending.items.length}</p><p className="text-xs font-black uppercase tracking-widest text-slate-500">Pending reports</p></div>
        <div className={cardCls}><p className="text-2xl font-black text-slate-900">{resolved.loading ? '…' : resolved.items.length}</p><p className="text-xs font-black uppercase tracking-widest text-slate-500">Resolved reports</p></div>
      </div>
      <p className="text-xs text-slate-500 font-medium px-1">Counts show up to 100 reports per list.</p>
      {msg ? <p className="text-xs font-bold text-slate-700 px-1">{msg}</p> : null}
      {pending.loading ? <ToolLoading label="LOADING REPORTS..." /> : null}
      {error ? <ToolError message={error} onRetry={() => { pending.reload(); resolved.reload(); }} /> : null}
      {!pending.loading && !error ? pending.items.map((r: any) => (
        <div key={r.id} className={cardCls}>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-black uppercase tracking-widest text-blue-700 bg-blue-50 px-2 py-0.5 rounded-full">{r.targetType || 'user'}</span>
            <span className="text-[11px] font-black uppercase tracking-widest text-amber-700 bg-amber-50 px-2 py-0.5 rounded-full">{r.status || 'pending'}</span>
            <span className="text-xs text-slate-400 font-medium ml-auto">{fmtTime(r.createdAt)}</span>
          </div>
          <p className="text-sm font-bold text-slate-800 mt-2 break-words">{r.reason || 'No reason given.'}</p>
          <p className="text-xs text-slate-500 font-medium mt-1">Target: {r.targetName || r.targetId} · Reported by: {r.reporterName || r.reporterId}</p>
          {r.details ? <p className="text-xs text-slate-500 font-medium mt-1 break-words">{r.details}</p> : null}
          <div className="flex flex-wrap gap-2 mt-3">
            <button type="button" disabled={busyId === r.id} onClick={() => decide(r.id, 'resolved')} className={btnPrimary}>Resolve</button>
            <button type="button" disabled={busyId === r.id} onClick={() => decide(r.id, 'dismissed')} className={btnGhost}>Dismiss</button>
          </div>
        </div>
      )) : null}
      {!pending.loading && !error && pending.items.length === 0 ? <ToolEmpty message="No pending reports." /> : null}
    </ToolShell>
  );
}

export function DuelDisputeTool() {
  const { items, loading, error, denied, reload } = useModList<any>('/mod-queue?kind=dispute&status=pending', (b) => (Array.isArray(b) ? b : []));
  const duels = items.filter((it: any) => (it?.meta?.source || 'duel') === 'duel');
  return (
    <ToolShell title="Duel Dispute Settlement" subtitle="Settle disputed duels — pick the winner and the prize is awarded.">
      {loading ? <ToolLoading label="LOADING DISPUTES..." /> : null}
      {denied ? <ToolDenied /> : null}
      {error ? <ToolError message={error} onRetry={reload} /> : null}
      {!loading && !denied && !error && duels.length === 0 ? <ToolEmpty message="No pending duel disputes." /> : null}
      {!loading && !denied && !error ? duels.map((item: any) => <QueueItemRow key={item.id || item.refId} item={item} onDone={reload} />) : null}
    </ToolShell>
  );
}

export function ChallengeDisputeTool() {
  const { items, loading, error, denied, reload } = useModList<any>('/mod-tools/challenge-disputes?status=pending', (b) => (Array.isArray(b?.disputes) ? b.disputes : []));
  return (
    <ToolShell title="Challenge Dispute Review" subtitle="Settle disputes on friend challenges — approve to force-complete and grant the bonus.">
      {loading ? <ToolLoading label="LOADING DISPUTES..." /> : null}
      {denied ? <ToolDenied /> : null}
      {error ? <ToolError message={error} onRetry={reload} /> : null}
      {!loading && !denied && !error && items.length === 0 ? <ToolEmpty message="No pending challenge disputes." /> : null}
      {!loading && !denied && !error ? items.map((item: any) => <QueueItemRow key={item.id || item.refId} item={item} onDone={reload} />) : null}
    </ToolShell>
  );
}

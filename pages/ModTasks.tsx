// Moderator Tasks page (Moderator Tools P3, 2026-12-10).
//
// Not one of the 26 registry tools — tasks are per-moderator work, so
// this page lives at /mod-tools/tasks under protectStaff and the server
// scopes every call: a moderator sees only their own tasks, an admin
// sees all of them and owns the create/cancel forms. Completing a task
// grants the admin-set reward server-side (the client never grants
// anything); a completed task cannot complete again.

import React, { useEffect, useState } from 'react';
import { btnDanger, btnGhost, btnPrimary, cardCls, fmtTime, inputCls, ToolDenied, ToolEmpty, ToolError, ToolLoading, ToolShell } from './modtools/common';
import { modGet, modPatch, modPost } from '../services/modTools';

export const REWARD_TYPES = ['RP', 'Taka', 'Premiumship', 'Golden Coin', 'Silver Coin', 'Color Ball'];

function sessionRole(): string {
  try {
    return (JSON.parse(localStorage.getItem('user_session') || '{}') as any)?.role || '';
  } catch {
    return '';
  }
}

function rewardLabel(t: any): string {
  if (t.rewardType === 'Premiumship') return `${t.rewardAmount} day${t.rewardAmount === 1 ? '' : 's'} of Premium`;
  return `${t.rewardAmount} ${t.rewardType}`;
}

function statusPill(status: string): string {
  if (status === 'completed') return 'text-emerald-700 bg-emerald-50';
  if (status === 'cancelled') return 'text-slate-600 bg-slate-100';
  if (status === 'in-progress') return 'text-blue-700 bg-blue-50';
  return 'text-amber-700 bg-amber-50';
}

const ModTasks: React.FC = () => {
  const [isAdmin] = useState(() => sessionRole() === 'admin');
  const [tasks, setTasks] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [denied, setDenied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState('all');
  const [showHistory, setShowHistory] = useState(false);
  const [moderators, setModerators] = useState<any[]>([]);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [assignedTo, setAssignedTo] = useState('');
  const [rewardType, setRewardType] = useState('RP');
  const [rewardAmount, setRewardAmount] = useState('100');
  const [busy, setBusy] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [progressById, setProgressById] = useState<Record<string, string>>({});
  const [noteById, setNoteById] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState('');

  async function load() {
    setLoading(true);
    setError(null);
    setDenied(false);
    try {
      const path = showHistory
        ? '/mod-tools/tasks/history'
        : statusFilter === 'all' ? '/mod-tools/tasks' : `/mod-tools/tasks?status=${statusFilter}`;
      const body = await modGet(path);
      setTasks(Array.isArray(body?.tasks) ? body.tasks : []);
    } catch (err: any) {
      if (err?.status === 403) setDenied(true);
      else setError(err?.message || 'Could not load tasks.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { load(); }, [statusFilter, showHistory]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!isAdmin) return;
    (async () => {
      try {
        const body = await modGet('/mod-tools/moderators');
        const list = Array.isArray(body?.moderators) ? body.moderators : [];
        setModerators(list);
        if (list.length > 0) setAssignedTo(list[0].id);
      } catch { /* admin-only list; the create form stays hidden on failure */ }
    })();
  }, [isAdmin]);

  async function create() {
    if (!title.trim() || !assignedTo || !rewardAmount) {
      setMsg('Title, moderator and reward amount are required.');
      return;
    }
    setBusy(true);
    setMsg('');
    try {
      await modPost('/mod-tools/tasks', { title: title.trim(), description: description.trim(), assignedTo, rewardType, rewardAmount: Number(rewardAmount) });
      setMsg('Task created and assigned.');
      setTitle('');
      setDescription('');
      load();
    } catch (err: any) {
      setMsg(err?.message || 'Create failed.');
    } finally {
      setBusy(false);
    }
  }

  async function updateProgress(t: any) {
    const p = progressById[t.id];
    if (p === undefined || p === '') { setMsg('Enter a progress value (0–100) first.'); return; }
    setBusyId(`progress:${t.id}`);
    setMsg('');
    try {
      await modPatch(`/mod-tools/tasks/${encodeURIComponent(t.id)}/progress`, { progress: Number(p), note: noteById[t.id] || '' });
      setMsg('Progress updated.');
      load();
    } catch (err: any) {
      setMsg(err?.message || 'Update failed.');
    } finally {
      setBusyId(null);
    }
  }

  async function complete(t: any) {
    setBusyId(`complete:${t.id}`);
    setMsg('');
    try {
      const body = await modPost(`/mod-tools/tasks/${encodeURIComponent(t.id)}/complete`, {});
      setMsg(`Task completed — reward granted: ${body?.reward || rewardLabel(t)}.`);
      load();
    } catch (err: any) {
      setMsg(err?.message || 'Complete failed.');
    } finally {
      setBusyId(null);
    }
  }

  async function cancel(t: any) {
    setBusyId(`cancel:${t.id}`);
    setMsg('');
    try {
      await modPost(`/mod-tools/tasks/${encodeURIComponent(t.id)}/cancel`, {});
      setMsg('Task cancelled.');
      load();
    } catch (err: any) {
      setMsg(err?.message || 'Cancel failed.');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <ToolShell title="Moderator Tasks" subtitle="Tasks assigned to moderators. Completing a task grants its reward automatically — exactly once.">
      {isAdmin ? (
        <div className={`${cardCls} space-y-2`}>
          <h2 className="text-sm font-black text-slate-900">Create a task</h2>
          <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Task title" className={inputCls} />
          <textarea value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What needs doing? (optional)" rows={2} className={inputCls} />
          <div className="flex flex-wrap gap-2">
            <select value={assignedTo} onChange={(e) => setAssignedTo(e.target.value)} className={`${inputCls} !w-auto flex-1 min-w-[160px]`}>
              {moderators.map((m: any) => (
                <option key={m.id} value={m.id}>{m.name || m.username} (@{m.username})</option>
              ))}
            </select>
            <select value={rewardType} onChange={(e) => setRewardType(e.target.value)} className={`${inputCls} !w-auto`}>
              {REWARD_TYPES.map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
            <input value={rewardAmount} onChange={(e) => setRewardAmount(e.target.value.replace(/[^0-9]/g, ''))} placeholder="Amount" inputMode="numeric" className={`${inputCls} !w-auto w-24`} />
          </div>
          <p className="text-xs text-slate-500 font-medium">Reward: {rewardType === 'Premiumship' ? 'days of Premium' : rewardType === 'Taka' ? 'wallet Taka' : rewardType}.</p>
          <button type="button" disabled={busy} onClick={create} className={btnPrimary}>Create Task</button>
        </div>
      ) : null}
      <div className={`${cardCls} flex flex-wrap gap-2 items-center`}>
        <select value={statusFilter} disabled={showHistory} onChange={(e) => setStatusFilter(e.target.value)} className={`${inputCls} !w-auto`}>
          <option value="all">All open tasks</option>
          <option value="open">Open</option>
          <option value="in-progress">In progress</option>
          <option value="completed">Completed</option>
          <option value="cancelled">Cancelled</option>
        </select>
        <button type="button" onClick={() => setShowHistory(!showHistory)} className={btnGhost}>{showHistory ? 'Show Current' : 'Show History'}</button>
        <button type="button" onClick={load} className={btnGhost}>Refresh</button>
      </div>
      {msg ? <p className="text-xs font-bold text-slate-700 px-1">{msg}</p> : null}
      {loading ? <ToolLoading label="LOADING TASKS..." /> : null}
      {denied ? <ToolDenied /> : null}
      {error ? <ToolError message={error} onRetry={load} /> : null}
      {!loading && !denied && !error && tasks.length === 0 ? <ToolEmpty message={showHistory ? 'No completed or cancelled tasks yet.' : 'No tasks here yet.'} /> : null}
      {!loading && !denied && !error ? tasks.map((t: any) => (
        <div key={t.id} className={cardCls}>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-black text-slate-900">{t.title}</span>
            <span className={`text-[11px] font-black uppercase tracking-widest px-2 py-0.5 rounded-full ${statusPill(t.status)}`}>{t.status}</span>
            <span className="text-[11px] font-black uppercase tracking-widest text-blue-700 bg-blue-50 px-2 py-0.5 rounded-full">Reward: {rewardLabel(t)}</span>
            <span className="text-xs text-slate-400 font-medium ml-auto">{fmtTime(t.createdAt)}</span>
          </div>
          {t.description ? <p className="text-sm font-medium text-slate-700 mt-2 break-words">{t.description}</p> : null}
          <p className="text-xs text-slate-500 font-medium mt-1">Assigned to {t.assignedToName || t.assignedTo} · by {t.createdByName || 'Admin'}</p>
          <div className="mt-2">
            <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
              <div className="h-full bg-blue-600 rounded-full" style={{ width: `${Math.min(100, Math.max(0, t.progress || 0))}%` }} />
            </div>
            <p className="text-xs text-slate-500 font-medium mt-1">{t.progress || 0}% complete{t.rewardGranted ? ` · reward granted${t.completedAt ? ` · completed ${fmtTime(t.completedAt)}` : ''}` : ''}</p>
          </div>
          {(t.status === 'open' || t.status === 'in-progress') ? (
            <div className="space-y-2 mt-3">
              <div className="flex flex-wrap gap-2">
                <input value={progressById[t.id] ?? String(t.progress || 0)} onChange={(e) => setProgressById({ ...progressById, [t.id]: e.target.value.replace(/[^0-9]/g, '') })} placeholder="Progress 0–100" inputMode="numeric" className={`${inputCls} !w-auto w-32`} />
                <input value={noteById[t.id] ?? ''} onChange={(e) => setNoteById({ ...noteById, [t.id]: e.target.value })} placeholder="Progress note (optional)" className={`${inputCls} !w-auto flex-1 min-w-[160px]`} />
                <button type="button" disabled={busyId === `progress:${t.id}`} onClick={() => updateProgress(t)} className={btnGhost}>Update Progress</button>
              </div>
              <div className="flex flex-wrap gap-2">
                <button type="button" disabled={busyId === `complete:${t.id}`} onClick={() => complete(t)} className={btnPrimary}>Complete Task — Grant Reward</button>
                {isAdmin ? <button type="button" disabled={busyId === `cancel:${t.id}`} onClick={() => cancel(t)} className={btnDanger}>Cancel Task</button> : null}
              </div>
            </div>
          ) : null}
        </div>
      )) : null}
    </ToolShell>
  );
};

export default ModTasks;

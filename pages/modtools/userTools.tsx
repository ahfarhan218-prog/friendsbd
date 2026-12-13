// Banned List, Warning System, Bulk Action, Member Join Approval,
// Online Members (Moderator Tools P2, 2026-12-09).
//
// Server endpoints enforce each tool key; a 403 shows the denied state.

import React, { useState } from 'react';
import { btnDanger, btnGhost, btnPrimary, cardCls, fmtTime, inputCls, ToolDenied, ToolEmpty, ToolError, ToolLoading, ToolShell, useModList } from './common';
import { modPost, searchUsersByName } from '../../services/modTools';
import { formatSerialUserId } from '../../utils/serialUserId';

export function BannedListTool() {
  const { items, loading, error, denied, reload } = useModList<any>('/mod-tools/banned-list', (b) => (Array.isArray(b?.users) ? b.users : []));
  return (
    <ToolShell title="Banned List" subtitle="Banned, shout-banned and inbox-banned users in one place.">
      {loading ? <ToolLoading label="LOADING BANNED LIST..." /> : null}
      {denied ? <ToolDenied /> : null}
      {error ? <ToolError message={error} onRetry={reload} /> : null}
      {!loading && !denied && !error && items.length === 0 ? <ToolEmpty message="No banned users right now." /> : null}
      {!loading && !denied && !error ? items.map((u: any) => (
        <div key={u.id} className={`${cardCls} flex flex-wrap items-center gap-3`}>
          {u.avatar ? <img src={u.avatar} alt="" className="w-10 h-10 rounded-full object-cover" /> : <span className="w-10 h-10 rounded-full bg-blue-100 text-blue-700 flex items-center justify-center font-black">{(u.name || u.username || '?')[0]}</span>}
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-black text-slate-900 truncate">{u.name || u.username}</span>
            <span className="block text-xs text-slate-500 font-medium">@{u.username} · {u.role}</span>
          </span>
          <span className="flex flex-wrap gap-1.5">
            {u.isBanned ? <span className="text-[11px] font-black uppercase tracking-widest text-rose-700 bg-rose-50 px-2 py-0.5 rounded-full">Banned</span> : null}
            {u.isShadowBanned ? <span className="text-[11px] font-black uppercase tracking-widest text-amber-700 bg-amber-50 px-2 py-0.5 rounded-full">Shout-banned</span> : null}
            {u.inboxBanned ? <span className="text-[11px] font-black uppercase tracking-widest text-slate-600 bg-slate-100 px-2 py-0.5 rounded-full">Inbox-banned</span> : null}
            {u.strikes ? <span className="text-[11px] font-black uppercase tracking-widest text-orange-700 bg-orange-50 px-2 py-0.5 rounded-full">{u.strikes} strike(s)</span> : null}
          </span>
        </div>
      )) : null}
    </ToolShell>
  );
}

export function WarningSystemTool() {
  const { items, loading, error, denied, reload } = useModList<any>('/mod-tools/warnings', (b) => (Array.isArray(b?.warnings) ? b.warnings : []));
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<Array<{ id: string; name: string; username: string }>>([]);
  const [searching, setSearching] = useState(false);
  const [targetId, setTargetId] = useState('');
  const [targetName, setTargetName] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  async function search() {
    if (!query.trim()) return;
    setSearching(true);
    try {
      setFound(await searchUsersByName(query.trim()));
    } catch (err: any) {
      setMsg(err?.message || 'Search failed.');
    } finally {
      setSearching(false);
    }
  }

  async function warn() {
    if (!targetId || !reason.trim()) {
      setMsg('Pick a user and write a reason first.');
      return;
    }
    setBusy(true);
    setMsg('');
    try {
      await modPost(`/users/${encodeURIComponent(targetId)}/warn`, { reason: reason.trim() });
      setMsg(`Warning sent to ${targetName || targetId}.`);
      setReason('');
      reload();
    } catch (err: any) {
      setMsg(err?.message || 'Warning failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <ToolShell title="Warning System" subtitle="Warn a user before issuing a strike. Warnings are logged and visible to staff.">
      <div className={`${cardCls} space-y-2`}>
        <div className="flex gap-2">
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search a user by name or username..." className={inputCls} />
          <button type="button" disabled={searching} onClick={search} className={btnPrimary}>Search</button>
        </div>
        {found.map((u) => (
          <button key={u.id} type="button" onClick={() => { setTargetId(u.id); setTargetName(u.name || u.username); setFound([]); }} className="w-full text-left px-3 py-2 rounded-xl bg-blue-50 hover:bg-blue-100 text-sm font-bold text-slate-800">
            {u.name || u.username} @{u.username}
          </button>
        ))}
        {targetId ? <p className="text-sm font-bold text-slate-800">Warning: {targetName} <span className="text-slate-400 font-medium">({targetId})</span></p> : null}
        <textarea value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Warning reason — the user sees this message." rows={3} className={inputCls} />
        <button type="button" disabled={busy} onClick={warn} className={btnPrimary}>Send Warning</button>
        {msg ? <p className="text-xs font-bold text-slate-600">{msg}</p> : null}
      </div>
      <h2 className="text-sm font-black uppercase tracking-widest text-slate-500 px-1">Warnings sent</h2>
      {loading ? <ToolLoading label="LOADING WARNINGS..." /> : null}
      {denied ? <ToolDenied /> : null}
      {error ? <ToolError message={error} onRetry={reload} /> : null}
      {!loading && !denied && !error && items.length === 0 ? <ToolEmpty message="No warnings sent yet." /> : null}
      {!loading && !denied && !error ? items.map((w: any) => (
        <div key={w.id} className={cardCls}>
          <p className="text-sm font-bold text-slate-800 break-words">{w.reason || 'Warning'}</p>
          <p className="text-xs text-slate-500 font-medium mt-1">To user {w.targetId} · by {w.byName || w.byId} · {fmtTime(w.timestamp)}</p>
        </div>
      )) : null}
    </ToolShell>
  );
}

export function BulkActionTool() {
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<Array<{ id: string; name: string; username: string }>>([]);
  const [searching, setSearching] = useState(false);
  const [selected, setSelected] = useState<Array<{ id: string; name: string; username: string }>>([]);
  const [action, setAction] = useState('ban');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<Array<{ userId: string; username?: string; ok: boolean; skipped?: boolean; reason?: string }>>([]);
  const [msg, setMsg] = useState('');

  async function search() {
    if (!query.trim()) return;
    setSearching(true);
    try {
      setFound(await searchUsersByName(query.trim()));
    } catch (err: any) {
      setMsg(err?.message || 'Search failed.');
    } finally {
      setSearching(false);
    }
  }

  function addUser(u: { id: string; name: string; username: string }) {
    if (selected.some((s) => s.id === u.id)) return;
    if (selected.length >= 50) { setMsg('At most 50 users per bulk action.'); return; }
    setSelected([...selected, u]);
    setFound([]);
    setQuery('');
  }

  async function run() {
    if (selected.length === 0) { setMsg('Add at least one user first.'); return; }
    if (!reason.trim()) { setMsg('A reason is required.'); return; }
    setBusy(true);
    setMsg('');
    setResults([]);
    try {
      const body = await modPost('/mod-tools/bulk-action', { userIds: selected.map((s) => s.id), action, reason: reason.trim() });
      setResults(Array.isArray(body?.results) ? body.results : []);
      setMsg('Bulk action finished — see the results below.');
      setSelected([]);
    } catch (err: any) {
      setMsg(err?.message || 'Bulk action failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <ToolShell title="Bulk Action" subtitle="Ban or mute many users at once. Staff accounts are never bulk-actioned.">
      <div className={`${cardCls} space-y-2`}>
        <div className="flex gap-2">
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search a user to add..." className={inputCls} />
          <button type="button" disabled={searching} onClick={search} className={btnPrimary}>Search</button>
        </div>
        {found.map((u) => (
          <button key={u.id} type="button" onClick={() => addUser(u)} className="w-full text-left px-3 py-2 rounded-xl bg-blue-50 hover:bg-blue-100 text-sm font-bold text-slate-800">
            {u.name || u.username} @{u.username}
          </button>
        ))}
        {selected.length > 0 ? (
          <div className="flex flex-wrap gap-1.5">
            {selected.map((s) => (
              <span key={s.id} className="inline-flex items-center gap-1 text-xs font-black bg-blue-50 text-blue-700 px-2 py-1 rounded-full">
                {s.name || s.username}
                <button type="button" aria-label={`Remove ${s.username}`} onClick={() => setSelected(selected.filter((x) => x.id !== s.id))} className="font-black">×</button>
              </span>
            ))}
          </div>
        ) : <p className="text-xs text-slate-500 font-medium">No users selected yet ({selected.length}/50).</p>}
        <div className="flex flex-wrap gap-2">
          <select value={action} onChange={(e) => setAction(e.target.value)} className={`${inputCls} !w-auto`}>
            <option value="ban">Ban</option>
            <option value="unban">Unban</option>
            <option value="shadow-ban">Shout-ban (mute shouts)</option>
            <option value="unshadow-ban">Remove shout-ban</option>
          </select>
        </div>
        <textarea value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason — every affected user is notified with this reason." rows={3} className={inputCls} />
        <button type="button" disabled={busy} onClick={run} className={btnDanger}>Run Bulk Action ({selected.length})</button>
        {msg ? <p className="text-xs font-bold text-slate-600">{msg}</p> : null}
      </div>
      {results.length > 0 ? (
        <div className={cardCls}>
          <h2 className="text-sm font-black text-slate-900 mb-2">Results</h2>
          {results.map((r, i) => (
            <p key={`${r.userId}-${i}`} className="text-xs font-bold text-slate-700 py-0.5">
              {r.ok ? '✅' : '⏭️'} {r.username ? `@${r.username}` : 'Unknown user'}{r.ok ? '' : ` — ${r.reason || 'skipped'}`}
            </p>
          ))}
        </div>
      ) : null}
    </ToolShell>
  );
}

export function MemberJoinApprovalTool() {
  const { items, loading, error, denied, reload } = useModList<any>('/auth/pending', (b) => (Array.isArray(b) ? b : []));
  const [busyId, setBusyId] = useState<string | null>(null);
  const [msg, setMsg] = useState('');

  async function decide(id: string, approve: boolean) {
    setBusyId(id);
    setMsg('');
    try {
      await modPost(`/auth/${encodeURIComponent(id)}/${approve ? 'approve' : 'reject'}`, approve ? {} : { note: '' });
      setMsg(approve ? 'Member approved — they can now log in.' : 'Join request rejected.');
      reload();
    } catch (err: any) {
      setMsg(err?.message || 'Action failed.');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <ToolShell title="Member Join Approval" subtitle="Approve or reject new member requests.">
      {msg ? <p className="text-xs font-bold text-slate-700 px-1">{msg}</p> : null}
      {loading ? <ToolLoading label="LOADING REQUESTS..." /> : null}
      {denied ? <ToolDenied /> : null}
      {error ? <ToolError message={error} onRetry={reload} /> : null}
      {!loading && !denied && !error && items.length === 0 ? <ToolEmpty message="No member requests waiting for approval." /> : null}
      {!loading && !denied && !error ? items.map((u: any) => (
        <div key={u.id} className={`${cardCls} flex flex-wrap items-center gap-3`}>
          {u.avatar ? <img src={u.avatar} alt="" className="w-10 h-10 rounded-full object-cover" /> : <span className="w-10 h-10 rounded-full bg-blue-100 text-blue-700 flex items-center justify-center font-black">{(u.name || u.username || '?')[0]}</span>}
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-black text-slate-900 truncate">{u.name || u.username}</span>
            <span className="block text-xs text-slate-500 font-medium">@{u.username} · User ID {formatSerialUserId(u.userId)} · {fmtTime(u.createdAt)}</span>
          </span>
          <span className="flex gap-2">
            <button type="button" disabled={busyId === u.id} onClick={() => decide(u.id, true)} className={btnPrimary}>Approve</button>
            <button type="button" disabled={busyId === u.id} onClick={() => decide(u.id, false)} className={btnDanger}>Reject</button>
          </span>
        </div>
      )) : null}
    </ToolShell>
  );
}

export function OnlineMembersTool() {
  const { items, loading, error, denied, reload } = useModList<any>('/mod-tools/online-members', (b) => (Array.isArray(b?.members) ? b.members : []));
  const online = items.filter((m: any) => !m.ghost);
  const ghosts = items.filter((m: any) => m.ghost);
  return (
    <ToolShell title="Online Members" subtitle="Who is online right now — including ghost-mode members (staff only).">
      <div className="grid grid-cols-2 gap-3">
        <div className={cardCls}><p className="text-2xl font-black text-slate-900">{loading ? '…' : online.length}</p><p className="text-xs font-black uppercase tracking-widest text-slate-500">Online now</p></div>
        <div className={cardCls}><p className="text-2xl font-black text-slate-900">{loading ? '…' : ghosts.length}</p><p className="text-xs font-black uppercase tracking-widest text-slate-500">Ghost mode online</p></div>
      </div>
      <button type="button" onClick={reload} className={btnGhost}>Refresh</button>
      {loading ? <ToolLoading label="LOADING ONLINE MEMBERS..." /> : null}
      {denied ? <ToolDenied /> : null}
      {error ? <ToolError message={error} onRetry={reload} /> : null}
      {!loading && !denied && !error && items.length === 0 ? <ToolEmpty message="Nobody is online right now." /> : null}
      {!loading && !denied && !error ? items.map((m: any) => (
        <div key={m.id} className={`${cardCls} flex flex-wrap items-center gap-3`}>
          {m.avatar ? <img src={m.avatar} alt="" className="w-10 h-10 rounded-full object-cover" /> : <span className="w-10 h-10 rounded-full bg-blue-100 text-blue-700 flex items-center justify-center font-black">{(m.name || m.username || '?')[0]}</span>}
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-black text-slate-900 truncate">{m.name || m.username}</span>
            <span className="block text-xs text-slate-500 font-medium">@{m.username} · {m.role} · last active {fmtTime(m.lastActiveTime)}</span>
          </span>
          {m.ghost
            ? <span className="text-[11px] font-black uppercase tracking-widest text-slate-600 bg-slate-100 px-2 py-0.5 rounded-full">👻 Ghost</span>
            : <span className="text-[11px] font-black uppercase tracking-widest text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full">🟢 Online</span>}
        </div>
      )) : null}
    </ToolShell>
  );
}

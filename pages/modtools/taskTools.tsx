// Shout Moderation, Ban Appeal Review, Live Quiz Manage, IP / Device
// Lookup, Mod Activity Stats, Signup Alert (Moderator Tools P3,
// 2026-12-10).
//
// Server endpoints enforce each tool key; a 403 shows the denied state.
// Each page reuses an existing flow where one exists: shout delete is
// the widened DELETE /api/shouts/:shoutId, hide/unhide flip the same
// Shout.status flag the word-filter/mod-queue flows use, appeals are
// the existing /api/appeals queue, live-quiz hosting is the existing
// /api/quizzes staff flow, IP/device lookup reuses the fake-ID matcher,
// signup alerts are the 'Fake-ID Signup Alert' AdminLog rows.

import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { btnDanger, btnGhost, btnPrimary, cardCls, fmtTime, inputCls, ToolDenied, ToolEmpty, ToolError, ToolLoading, ToolShell, useModList } from './common';
import { modDelete, modGet, modPatch, modPost } from '../../services/modTools';
import { formatSerialUserId } from '../../utils/serialUserId';
import { BBCodeParser } from '../../components/BBCodeParser';

export function ShoutModerationTool() {
  const [q, setQ] = useState('');
  const [userId, setUserId] = useState('');
  const [status, setStatus] = useState('all');
  const [shouts, setShouts] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [denied, setDenied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searched, setSearched] = useState(false);
  const [reason, setReason] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [msg, setMsg] = useState('');

  async function search() {
    setLoading(true);
    setError(null);
    setDenied(false);
    setSearched(true);
    try {
      const params = new URLSearchParams();
      if (q.trim()) params.set('q', q.trim());
      if (userId.trim()) params.set('userId', userId.trim());
      if (status !== 'all') params.set('status', status);
      const body = await modGet(`/mod-tools/shouts?${params.toString()}`);
      setShouts(Array.isArray(body?.shouts) ? body.shouts : []);
    } catch (err: any) {
      if (err?.status === 403) setDenied(true);
      else setError(err?.message || 'Search failed.');
      setShouts([]);
    } finally {
      setLoading(false);
    }
  }

  async function act(shout: any, kind: 'hide' | 'unhide' | 'delete' | 'shout-ban' | 'shout-unban') {
    if ((kind === 'shout-ban' || kind === 'shout-unban') && kind === 'shout-ban' && !reason.trim()) {
      setMsg('Write a reason first — the user is notified with it.');
      return;
    }
    setBusyId(`${kind}:${shout.id}`);
    setMsg('');
    try {
      if (kind === 'delete') await modDelete(`/shouts/${encodeURIComponent(shout.id)}`);
      else if (kind === 'hide' || kind === 'unhide') await modPost(`/mod-tools/shouts/${encodeURIComponent(shout.id)}/${kind}`, {});
      else await modPost(`/mod-tools/users/${encodeURIComponent(shout.userId)}/${kind}`, { reason: reason.trim() });
      setMsg(kind === 'delete' ? 'Shout deleted.' : kind === 'hide' ? 'Shout hidden — it no longer shows in the feed.' : kind === 'unhide' ? 'Shout is visible again.' : kind === 'shout-ban' ? 'User shout-banned.' : 'Shout-ban removed.');
      search();
    } catch (err: any) {
      setMsg(err?.message || 'Action failed.');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <ToolShell title="Shout Moderation" subtitle="Delete or hide shouts and shout-ban users. Hiding keeps the shout stored but out of the feed.">
      <div className={`${cardCls} space-y-2`}>
        <div className="flex flex-wrap gap-2">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Keyword..." className={`${inputCls} !w-auto flex-1 min-w-[140px]`} />
          <input value={userId} onChange={(e) => setUserId(e.target.value)} placeholder="Internal user id filter (optional)" className={`${inputCls} !w-auto flex-1 min-w-[140px]`} />
          <select value={status} onChange={(e) => setStatus(e.target.value)} className={`${inputCls} !w-auto`}>
            <option value="all">All statuses</option>
            <option value="live">Live</option>
            <option value="pending">Hidden</option>
          </select>
          <button type="button" disabled={loading} onClick={search} className={btnPrimary}>Search</button>
        </div>
        <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason for a shout-ban (required, the user sees it)" className={inputCls} />
        {msg ? <p className="text-xs font-bold text-slate-600">{msg}</p> : null}
      </div>
      {denied ? <ToolDenied /> : null}
      {loading ? <ToolLoading label="SEARCHING SHOUTS..." /> : null}
      {error ? <ToolError message={error} onRetry={search} /> : null}
      {searched && !loading && !denied && !error && shouts.length === 0 ? <ToolEmpty message="No shouts match." /> : null}
      {searched && !loading && !denied && !error ? shouts.map((s: any) => (
        <div key={s.id} className={cardCls}>
          <div className="flex flex-wrap items-center gap-2">
            <span className={`text-[11px] font-black uppercase tracking-widest px-2 py-0.5 rounded-full ${s.status === 'pending' ? 'text-amber-700 bg-amber-50' : 'text-emerald-700 bg-emerald-50'}`}>{s.status === 'pending' ? 'Hidden' : 'Live'}</span>
            <span className="text-xs text-slate-400 font-medium ml-auto">{fmtTime(s.timestamp)}</span>
          </div>
          <div className="text-sm font-bold text-slate-800 mt-2 break-words bbcode-render"><BBCodeParser rawText={s.content} /></div>
          <p className="text-xs text-slate-500 font-medium mt-1">by {s.username ? `@${s.username}` : 'Unknown user'} · User ID {formatSerialUserId(s.authorSerialUserId)}</p>
          <div className="flex flex-wrap gap-2 mt-3">
            {s.status === 'pending'
              ? <button type="button" disabled={busyId === `unhide:${s.id}`} onClick={() => act(s, 'unhide')} className={btnPrimary}>Unhide</button>
              : <button type="button" disabled={busyId === `hide:${s.id}`} onClick={() => act(s, 'hide')} className={btnGhost}>Hide</button>}
            <button type="button" disabled={busyId === `delete:${s.id}`} onClick={() => act(s, 'delete')} className={btnDanger}>Delete</button>
            <button type="button" disabled={busyId === `shout-ban:${s.id}`} onClick={() => act(s, 'shout-ban')} className={btnDanger}>Shout-ban Author</button>
            <button type="button" disabled={busyId === `shout-unban:${s.id}`} onClick={() => act(s, 'shout-unban')} className={btnGhost}>Remove Shout-ban</button>
          </div>
        </div>
      )) : null}
    </ToolShell>
  );
}

export function BanAppealReviewTool() {
  const [status, setStatus] = useState('pending');
  const { items, loading, error, denied, reload } = useModList<any>(`/appeals?status=${status}`, (b) => (Array.isArray(b) ? b : []));
  const [busyId, setBusyId] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [msg, setMsg] = useState('');

  async function decide(id: string, approve: boolean) {
    setBusyId(id);
    setMsg('');
    try {
      await modPatch(`/appeals/${encodeURIComponent(id)}`, { status: approve ? 'approved' : 'rejected', note: note.trim() });
      setMsg(approve ? 'Appeal approved — the user is unbanned.' : 'Appeal rejected.');
      reload();
    } catch (err: any) {
      setMsg(err?.message || 'Action failed.');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <ToolShell title="Ban Appeal Review" subtitle="Review ban appeals. Approving unbans the user and resets their strikes.">
      <div className={`${cardCls} flex flex-wrap gap-2 items-center`}>
        <select value={status} onChange={(e) => setStatus(e.target.value)} className={`${inputCls} !w-auto`}>
          <option value="pending">Pending</option>
          <option value="approved">Approved</option>
          <option value="rejected">Rejected</option>
        </select>
        <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Review note (sent on reject)" className={`${inputCls} !w-auto flex-1 min-w-[160px]`} />
        <button type="button" onClick={reload} className={btnGhost}>Refresh</button>
      </div>
      {msg ? <p className="text-xs font-bold text-slate-700 px-1">{msg}</p> : null}
      {loading ? <ToolLoading label="LOADING APPEALS..." /> : null}
      {denied ? <ToolDenied /> : null}
      {error ? <ToolError message={error} onRetry={reload} /> : null}
      {!loading && !denied && !error && items.length === 0 ? <ToolEmpty message="No ban appeals in this state." /> : null}
      {!loading && !denied && !error ? items.map((a: any) => (
        <div key={a.id} className={cardCls}>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-black text-slate-900">{a.username ? `@${a.username}` : 'Unknown user'}</span>
            {a.priority ? <span className="text-[11px] font-black uppercase tracking-widest text-amber-700 bg-amber-50 px-2 py-0.5 rounded-full">Priority</span> : null}
            <span className="text-[11px] font-black uppercase tracking-widest text-blue-700 bg-blue-50 px-2 py-0.5 rounded-full">{a.status}</span>
            <span className="text-xs text-slate-400 font-medium ml-auto">{fmtTime(a.createdAt)}</span>
          </div>
          <p className="text-sm font-medium text-slate-700 mt-2 break-words">“{a.reason}”</p>
          {a.reviewNote ? <p className="text-xs text-slate-500 font-medium mt-1">Review: {a.reviewNote}</p> : null}
          {a.status === 'pending' ? (
            <div className="flex gap-2 mt-3">
              <button type="button" disabled={busyId === a.id} onClick={() => decide(a.id, true)} className={btnPrimary}>Approve + Unban</button>
              <button type="button" disabled={busyId === a.id} onClick={() => decide(a.id, false)} className={btnDanger}>Reject</button>
            </div>
          ) : null}
        </div>
      )) : null}
    </ToolShell>
  );
}

export function LiveQuizManageTool() {
  const { items, loading, error, denied, reload } = useModList<any>('/mod-tools/live-quizzes', (b) => (Array.isArray(b?.quizzes) ? b.quizzes : []));
  const navigate = useNavigate();
  const [title, setTitle] = useState('');
  const [question, setQuestion] = useState('');
  const [options, setOptions] = useState(['', '', '', '']);
  const [correct, setCorrect] = useState(0);
  const [startsAt, setStartsAt] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  async function host() {
    if (!title.trim() || !question.trim() || options.some((o) => !o.trim())) {
      setMsg('Title, question and all 4 options are required.');
      return;
    }
    setBusy(true);
    setMsg('');
    try {
      const body: any = { title: title.trim(), type: 'live', questions: [{ q: question.trim(), options: options.map((o) => o.trim()), correct }] };
      if (startsAt) body.startsAt = new Date(startsAt).getTime();
      const res = await modPost('/quizzes', body);
      setMsg(`Live quiz hosted${res?.id ? ` (${res.id})` : ''} — start it from the list below.`);
      setTitle('');
      setQuestion('');
      setOptions(['', '', '', '']);
      reload();
    } catch (err: any) {
      setMsg(err?.message || 'Hosting failed.');
    } finally {
      setBusy(false);
    }
  }

  async function roomAction(id: string, action: 'start' | 'next' | 'close') {
    setBusyId(`${action}:${id}`);
    setMsg('');
    try {
      await modPost(`/quizzes/${encodeURIComponent(id)}/${action}`, {});
      setMsg(action === 'start' ? 'Live room started.' : action === 'close' ? 'Quiz closed — placements go to the RP approval queue.' : 'Moved to the next question.');
      reload();
    } catch (err: any) {
      setMsg(err?.message || 'Action failed.');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <ToolShell title="Live Quiz Manage" subtitle="Host live quizzes, run the room, and send placements to the RP approval queue.">
      <div className={`${cardCls} space-y-2`}>
        <h2 className="text-sm font-black text-slate-900">Host a live quiz</h2>
        <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Quiz title" className={inputCls} />
        <input value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="First question" className={inputCls} />
        {options.map((o, i) => (
          <div key={i} className="flex gap-2 items-center">
            <input value={o} onChange={(e) => setOptions(options.map((x, j) => (j === i ? e.target.value : x)))} placeholder={`Option ${i + 1}`} className={inputCls} />
            <button type="button" onClick={() => setCorrect(i)} className={`shrink-0 px-2 py-2 rounded-xl text-xs font-black ${correct === i ? 'bg-emerald-600 text-white' : 'bg-slate-100 text-slate-600'}`}>{correct === i ? '✓ Correct' : 'Mark correct'}</button>
          </div>
        ))}
        <input type="datetime-local" value={startsAt} onChange={(e) => setStartsAt(e.target.value)} className={inputCls} />
        <button type="button" disabled={busy} onClick={host} className={btnPrimary}>Host Live Quiz</button>
        <button type="button" onClick={() => navigate('/mod-tools/rp-reward-approval')} className={btnGhost}>Open RP Reward Approval Queue →</button>
        {msg ? <p className="text-xs font-bold text-slate-600">{msg}</p> : null}
      </div>
      <h2 className="text-sm font-black uppercase tracking-widest text-slate-500 px-1">Live quizzes</h2>
      {loading ? <ToolLoading label="LOADING LIVE QUIZZES..." /> : null}
      {denied ? <ToolDenied /> : null}
      {error ? <ToolError message={error} onRetry={reload} /> : null}
      {!loading && !denied && !error && items.length === 0 ? <ToolEmpty message="No live quizzes yet — host one above." /> : null}
      {!loading && !denied && !error ? items.map((quiz: any) => (
        <div key={quiz.id} className={cardCls}>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-black text-slate-900">{quiz.title}</span>
            <span className={`text-[11px] font-black uppercase tracking-widest px-2 py-0.5 rounded-full ${quiz.status === 'live' ? 'text-emerald-700 bg-emerald-50' : quiz.status === 'closed' ? 'text-slate-600 bg-slate-100' : 'text-blue-700 bg-blue-50'}`}>{quiz.status}</span>
            <span className="text-xs text-slate-400 font-medium ml-auto">{fmtTime(quiz.createdAt)}</span>
          </div>
          <p className="text-xs text-slate-500 font-medium mt-1">by {quiz.creatorName || quiz.creatorId} · {quiz.questionCount} question(s){quiz.rpPool != null ? ` · RP pool ${quiz.rpPool}` : ''}{quiz.startsAt ? ` · starts ${fmtTime(quiz.startsAt)}` : ''}</p>
          <div className="flex flex-wrap gap-2 mt-3">
            {quiz.status !== 'closed' ? <button type="button" disabled={busyId === `start:${quiz.id}`} onClick={() => roomAction(quiz.id, 'start')} className={btnPrimary}>Start Room</button> : null}
            {quiz.status === 'live' ? <button type="button" disabled={busyId === `next:${quiz.id}`} onClick={() => roomAction(quiz.id, 'next')} className={btnGhost}>Next Question</button> : null}
            {quiz.status !== 'closed' ? <button type="button" disabled={busyId === `close:${quiz.id}`} onClick={() => roomAction(quiz.id, 'close')} className={btnDanger}>Close Quiz</button> : null}
          </div>
        </div>
      )) : null}
    </ToolShell>
  );
}

export function IpDeviceLookupTool() {
  const [ip, setIp] = useState('');
  const [device, setDevice] = useState('');
  const [result, setResult] = useState<any | null>(null);
  const [loading, setLoading] = useState(false);
  const [denied, setDenied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searched, setSearched] = useState(false);

  async function search() {
    if (!ip.trim() && !device.trim()) {
      setError('Give an IP address or a device id to look up.');
      return;
    }
    setLoading(true);
    setError(null);
    setDenied(false);
    setSearched(true);
    try {
      const params = new URLSearchParams();
      if (ip.trim()) params.set('ip', ip.trim());
      if (device.trim()) params.set('device', device.trim());
      setResult(await modGet(`/mod-tools/ip-lookup?${params.toString()}`));
    } catch (err: any) {
      if (err?.status === 403) setDenied(true);
      else setError(err?.message || 'Lookup failed.');
      setResult(null);
    } finally {
      setLoading(false);
    }
  }

  const accounts = Array.isArray(result?.accounts) ? result.accounts : [];
  return (
    <ToolShell title="IP / Device Lookup" subtitle="See how many accounts share one IP or device. Matches are suspicion, not proof — the fake-ID matcher decides the links.">
      <div className={`${cardCls} space-y-2`}>
        <input value={ip} onChange={(e) => setIp(e.target.value)} placeholder="IP address (e.g. 1.2.3.4)" className={inputCls} />
        <input value={device} onChange={(e) => setDevice(e.target.value)} placeholder="Device id (optional)" className={inputCls} />
        <button type="button" disabled={loading} onClick={search} className={btnPrimary}>Look Up</button>
        {error ? <p className="text-xs font-bold text-rose-600">{error}</p> : null}
      </div>
      {denied ? <ToolDenied /> : null}
      {loading ? <ToolLoading label="LOOKING UP..." /> : null}
      {searched && !loading && !denied && !error && accounts.length === 0 ? <ToolEmpty message="No accounts share this IP or device." /> : null}
      {searched && !loading && !denied && !error && accounts.length > 0 ? (
        <p className="text-xs font-black uppercase tracking-widest text-slate-500 px-1">{accounts.length} account(s) share {result?.ip ? `IP ${result.ip}` : 'this device'}</p>
      ) : null}
      {accounts.map((a: any) => (
        <div key={a.user.id} className={cardCls}>
          <div className="flex flex-wrap items-center gap-3">
            {a.user.avatar ? <img src={a.user.avatar} alt="" className="w-10 h-10 rounded-full object-cover" /> : <span className="w-10 h-10 rounded-full bg-blue-100 text-blue-700 flex items-center justify-center font-black">{(a.user.username || '?')[0]}</span>}
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-black text-slate-900 truncate">{a.user.username}</span>
              <span className="block text-xs text-slate-500 font-medium">Joined {fmtTime(a.user.createdAt)} · last active {fmtTime(a.user.lastActiveTime)}</span>
            </span>
            {a.user.isBanned ? <span className="text-[11px] font-black uppercase tracking-widest text-rose-700 bg-rose-50 px-2 py-0.5 rounded-full">Banned</span> : null}
          </div>
          <div className="flex flex-wrap gap-1.5 mt-2">
            {a.matchedOn.map((m: string) => (
              <span key={m} className="text-[11px] font-black uppercase tracking-widest text-blue-700 bg-blue-50 px-2 py-0.5 rounded-full">{m}</span>
            ))}
          </div>
          {a.user.signupIp || a.user.lastLoginIp ? (
            <p className="text-xs text-slate-500 font-medium mt-2">Signup IP {a.user.signupIp || '—'} · Last login IP {a.user.lastLoginIp || '—'}</p>
          ) : null}
          {a.links?.length ? (
            <div className="mt-2 border-t border-blue-50 pt-2">
              <p className="text-[11px] font-black uppercase tracking-widest text-slate-500">Linked accounts ({a.links.length})</p>
              {a.links.map((l: any) => (
                <p key={l.user.id} className="text-xs font-bold text-slate-700 py-0.5">
                  {l.user.username} · <span className={l.strength === 'strong' ? 'text-rose-700' : l.strength === 'medium' ? 'text-amber-700' : 'text-slate-500'}>{l.strength}</span> — {l.reasons.join(', ')}
                </p>
              ))}
            </div>
          ) : null}
        </div>
      ))}
    </ToolShell>
  );
}

export function ModActivityStatsTool() {
  const [data, setData] = useState<{ stats: any[]; totals: any } | null>(null);
  const [loading, setLoading] = useState(true);
  const [denied, setDenied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    setError(null);
    setDenied(false);
    try {
      setData(await modGet('/mod-tools/mod-activity-stats'));
    } catch (err: any) {
      if (err?.status === 403) setDenied(true);
      else setError(err?.message || 'Could not load stats.');
    } finally {
      setLoading(false);
    }
  }

  React.useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const stats = data?.stats || [];
  return (
    <ToolShell title="Mod Activity Stats" subtitle="See how much work each moderator did — every logged admin action, counted.">
      <div className="grid grid-cols-2 gap-3">
        <div className={cardCls}><p className="text-2xl font-black text-slate-900">{loading ? '…' : (data?.totals?.totalActions ?? 0)}</p><p className="text-xs font-black uppercase tracking-widest text-slate-500">Logged actions</p></div>
        <div className={cardCls}><p className="text-2xl font-black text-slate-900">{loading ? '…' : (data?.totals?.actors ?? 0)}</p><p className="text-xs font-black uppercase tracking-widest text-slate-500">Staff active</p></div>
      </div>
      <button type="button" onClick={load} className={btnGhost}>Refresh</button>
      {loading ? <ToolLoading label="LOADING STATS..." /> : null}
      {denied ? <ToolDenied /> : null}
      {error ? <ToolError message={error} onRetry={load} /> : null}
      {!loading && !denied && !error && stats.length === 0 ? <ToolEmpty message="No moderator actions logged yet." /> : null}
      {!loading && !denied && !error ? stats.map((s: any) => {
        const top = Object.entries(s.byAction || {}).sort((a: any, b: any) => b[1] - a[1]).slice(0, 5);
        return (
          <div key={s.userId} className={cardCls}>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-black text-slate-900">{s.name || 'Unknown staff member'}</span>
              <span className="text-[11px] font-black uppercase tracking-widest text-blue-700 bg-blue-50 px-2 py-0.5 rounded-full">{s.role}</span>
              <span className="text-sm font-black text-slate-900 ml-auto">{s.total} action(s)</span>
            </div>
            <p className="text-xs text-slate-500 font-medium mt-1">Last active {fmtTime(s.lastActive)}</p>
            {top.map(([action, count]: any) => (
              <p key={action} className="text-xs font-bold text-slate-700 py-0.5">{action} — {count}</p>
            ))}
          </div>
        );
      }) : null}
    </ToolShell>
  );
}

export function SignupAlertTool() {
  const { items, loading, error, denied, reload } = useModList<any>('/mod-tools/signup-alerts', (b) => (Array.isArray(b?.alerts) ? b.alerts : []));
  const [filter, setFilter] = useState('');
  const shown = filter.trim()
    ? items.filter((a: any) => `${a.details || ''} ${a.targetId || ''}`.toLowerCase().includes(filter.trim().toLowerCase()))
    : items;
  return (
    <ToolShell title="Signup Alert" subtitle="Alerts when many accounts are created from one IP. Open the profile to check linked accounts.">
      <div className={cardCls}>
        <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter alerts..." className={inputCls} />
      </div>
      <button type="button" onClick={reload} className={btnGhost}>Refresh</button>
      {loading ? <ToolLoading label="LOADING ALERTS..." /> : null}
      {denied ? <ToolDenied /> : null}
      {error ? <ToolError message={error} onRetry={reload} /> : null}
      {!loading && !denied && !error && shown.length === 0 ? <ToolEmpty message="No signup alerts." /> : null}
      {!loading && !denied && !error ? shown.map((a: any) => (
        <div key={a.id} className={cardCls}>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-black text-slate-900">🚨 Signup alert</span>
            <span className="text-xs text-slate-400 font-medium ml-auto">{fmtTime(a.timestamp)}</span>
          </div>
          <p className="text-xs text-slate-600 font-medium mt-1 break-words">{a.details || 'Multiple accounts were created from one IP or device.'}</p>
          <p className="text-xs text-slate-500 font-medium mt-1">by {a.byName || a.byId || 'System'}{a.targetId ? ` · target ${a.targetId}` : ''}</p>
          {a.targetId ? <Link to={`/profile/${encodeURIComponent(a.targetId)}`} className="inline-block mt-2 text-[11px] font-black uppercase tracking-widest text-blue-700 bg-blue-50 px-2 py-1 rounded-full">View Profile →</Link> : null}
        </div>
      )) : null}
    </ToolShell>
  );
}

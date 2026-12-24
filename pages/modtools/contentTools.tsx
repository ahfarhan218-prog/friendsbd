// Content Search, Word Filter, Activity Log, Announcement,
// Smiley Review (Moderator Tools P2, 2026-12-09).
//
// Server endpoints enforce each tool key; a 403 shows the denied state.

import React, { useState } from 'react';
import { btnDanger, btnGhost, btnPrimary, cardCls, fmtTime, inputCls, ToolDenied, ToolEmpty, ToolError, ToolLoading, ToolShell, useModList } from './common';
import { modDelete, modGet, modPatch, modPost } from '../../services/modTools';
import { formatSerialUserId } from '../../utils/serialUserId';
import { BBCodeParser } from '../../components/BBCodeParser';

export function ContentSearchTool() {
  const [q, setQ] = useState('');
  const [userId, setUserId] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [type, setType] = useState('all');
  const [result, setResult] = useState<{ shouts: any[]; threads: any[]; posts: any[] } | null>(null);
  const [loading, setLoading] = useState(false);
  const [denied, setDenied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searched, setSearched] = useState(false);

  async function search() {
    if (!q.trim() && !userId.trim()) {
      setError('Give a keyword or a user id to search.');
      return;
    }
    setLoading(true);
    setError(null);
    setDenied(false);
    setSearched(true);
    try {
      const params = new URLSearchParams();
      if (q.trim()) params.set('q', q.trim());
      if (userId.trim()) params.set('userId', userId.trim());
      if (from) params.set('from', String(new Date(from).getTime()));
      if (to) params.set('to', String(new Date(to).getTime()));
      params.set('type', type);
      const body = await modGet(`/mod-tools/content-search?${params.toString()}`);
      setResult({ shouts: body?.shouts || [], threads: body?.threads || [], posts: body?.posts || [] });
    } catch (err: any) {
      if (err?.status === 403) setDenied(true);
      else setError(err?.message || 'Search failed.');
      setResult(null);
    } finally {
      setLoading(false);
    }
  }

  const total = (result?.shouts.length || 0) + (result?.threads.length || 0) + (result?.posts.length || 0);
  return (
    <ToolShell title="Content Search" subtitle="Find shouts and posts by user, keyword or date.">
      <div className={`${cardCls} space-y-2`}>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Keyword..." className={inputCls} />
        <input value={userId} onChange={(e) => setUserId(e.target.value)} placeholder="Internal user id filter (optional)" className={inputCls} />
        <div className="flex flex-wrap gap-2">
          <label className="flex-1 min-w-[140px]"><span className="block text-[11px] font-black uppercase tracking-widest text-slate-500 mb-1">From</span><input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className={inputCls} /></label>
          <label className="flex-1 min-w-[140px]"><span className="block text-[11px] font-black uppercase tracking-widest text-slate-500 mb-1">To</span><input type="date" value={to} onChange={(e) => setTo(e.target.value)} className={inputCls} /></label>
          <label className="flex-1 min-w-[140px]"><span className="block text-[11px] font-black uppercase tracking-widest text-slate-500 mb-1">Type</span>
            <select value={type} onChange={(e) => setType(e.target.value)} className={inputCls}>
              <option value="all">Shouts + forum</option>
              <option value="shouts">Shouts only</option>
              <option value="threads">Forum threads only</option>
              <option value="posts">Forum posts only</option>
            </select>
          </label>
        </div>
        <button type="button" disabled={loading} onClick={search} className={btnPrimary}>Search</button>
        {error ? <p className="text-xs font-bold text-rose-600">{error}</p> : null}
      </div>
      {denied ? <ToolDenied /> : null}
      {loading ? <ToolLoading label="SEARCHING..." /> : null}
      {searched && !loading && !denied && result ? (
        <>
          <p className="text-xs font-black uppercase tracking-widest text-slate-500 px-1">{total} result(s) — up to 50 per type.</p>
          {total === 0 ? <ToolEmpty message="Nothing found for this search." /> : null}
          {result.shouts.map((s: any) => (
            <div key={s.id} className={cardCls}>
              <div className="flex flex-wrap items-center gap-2"><span className="text-[11px] font-black uppercase tracking-widest text-blue-700 bg-blue-50 px-2 py-0.5 rounded-full">Shout</span><span className="text-[11px] font-black uppercase tracking-widest text-slate-500 bg-slate-100 px-2 py-0.5 rounded-full">{s.status}</span><span className="text-xs text-slate-400 font-medium ml-auto">{fmtTime(s.timestamp)}</span></div>
              <div className="text-sm font-bold text-slate-800 mt-2 break-words bbcode-render"><BBCodeParser rawText={s.content} /></div>
              <p className="text-xs text-slate-500 font-medium mt-1">by {s.username ? `@${s.username}` : 'Unknown user'} · User ID {formatSerialUserId(s.authorSerialUserId)}</p>
            </div>
          ))}
          {result.threads.map((t: any) => (
            <div key={t.id} className={cardCls}>
              <div className="flex flex-wrap items-center gap-2"><span className="text-[11px] font-black uppercase tracking-widest text-blue-700 bg-blue-50 px-2 py-0.5 rounded-full">Thread</span><span className="text-xs text-slate-400 font-medium ml-auto">{fmtTime(t.createdAt)}</span></div>
              <p className="text-sm font-black text-slate-900 mt-2 break-words">{t.title}</p>
              <div className="text-sm font-medium text-slate-700 mt-1 break-words bbcode-render"><BBCodeParser rawText={t.content} /></div>
              <p className="text-xs text-slate-500 font-medium mt-1">by {t.authorName || 'Unknown user'} · User ID {formatSerialUserId(t.authorSerialUserId)}</p>
            </div>
          ))}
          {result.posts.map((p: any) => (
            <div key={p.id} className={cardCls}>
              <div className="flex flex-wrap items-center gap-2"><span className="text-[11px] font-black uppercase tracking-widest text-blue-700 bg-blue-50 px-2 py-0.5 rounded-full">Forum post</span><span className="text-xs text-slate-400 font-medium ml-auto">{fmtTime(p.timestamp)}</span></div>
              <div className="text-sm font-bold text-slate-800 mt-2 break-words bbcode-render"><BBCodeParser rawText={p.content} /></div>
              <p className="text-xs text-slate-500 font-medium mt-1">by {p.authorName || 'Unknown user'} · User ID {formatSerialUserId(p.authorSerialUserId)} · thread {p.threadId}</p>
            </div>
          ))}
        </>
      ) : null}
    </ToolShell>
  );
}

export function WordFilterTool() {
  const { items, loading, error, denied, reload } = useModList<any>('/word-filters', (b) => (Array.isArray(b) ? b : []));
  const [word, setWord] = useState('');
  const [action, setAction] = useState('block');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  async function add() {
    if (!word.trim()) { setMsg('Type a word first.'); return; }
    setBusy(true);
    setMsg('');
    try {
      await modPost('/word-filters', { word: word.trim(), action });
      setMsg(`"${word.trim()}" added to the filter.`);
      setWord('');
      reload();
    } catch (err: any) {
      setMsg(err?.message || 'Add failed.');
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string, w: string) {
    setBusy(true);
    try {
      await modDelete(`/word-filters/${encodeURIComponent(id)}`);
      setMsg(`"${w}" removed from the filter.`);
      reload();
    } catch (err: any) {
      setMsg(err?.message || 'Remove failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <ToolShell title="Word Filter" subtitle="Add or remove blocked words. Block = rejected, flag = allowed with a strike logged.">
      <div className={`${cardCls} space-y-2`}>
        <div className="flex flex-wrap gap-2">
          <input value={word} onChange={(e) => setWord(e.target.value)} placeholder="Blocked word..." className={`${inputCls} !w-auto flex-1 min-w-[140px]`} />
          <select value={action} onChange={(e) => setAction(e.target.value)} className={`${inputCls} !w-auto`}>
            <option value="block">Block</option>
            <option value="flag">Flag</option>
          </select>
          <button type="button" disabled={busy} onClick={add} className={btnPrimary}>Add Word</button>
        </div>
        {msg ? <p className="text-xs font-bold text-slate-600">{msg}</p> : null}
      </div>
      {loading ? <ToolLoading label="LOADING FILTERS..." /> : null}
      {denied ? <ToolDenied /> : null}
      {error ? <ToolError message={error} onRetry={reload} /> : null}
      {!loading && !denied && !error && items.length === 0 ? <ToolEmpty message="No blocked words yet." /> : null}
      {!loading && !denied && !error ? items.map((f: any) => (
        <div key={f.id} className={`${cardCls} flex flex-wrap items-center gap-3`}>
          <span className="flex-1 min-w-0"><span className="block text-sm font-black text-slate-900 break-words">{f.word}</span><span className="block text-xs text-slate-500 font-medium">{f.action || 'block'}</span></span>
          <button type="button" disabled={busy} onClick={() => remove(f.id, f.word)} className={btnDanger}>Remove</button>
        </div>
      )) : null}
    </ToolShell>
  );
}

export function ActivityLogTool() {
  const { items, loading, error, denied, reload } = useModList<any>('/admin-logs', (b) => (Array.isArray(b) ? b : []));
  const [filter, setFilter] = useState('');
  const shown = filter.trim()
    ? items.filter((l: any) => `${l.action || ''} ${l.details || ''} ${l.deletedByName || ''}`.toLowerCase().includes(filter.trim().toLowerCase()))
    : items;
  return (
    <ToolShell title="Activity Log" subtitle="See what admins and moderators did, and when.">
      <div className={cardCls}>
        <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter actions..." className={inputCls} />
      </div>
      <button type="button" onClick={reload} className={btnGhost}>Refresh</button>
      {loading ? <ToolLoading label="LOADING LOG..." /> : null}
      {denied ? <ToolDenied /> : null}
      {error ? <ToolError message={error} onRetry={reload} /> : null}
      {!loading && !denied && !error && shown.length === 0 ? <ToolEmpty message="No log entries match." /> : null}
      {!loading && !denied && !error ? shown.map((l: any) => (
        <div key={l.id} className={cardCls}>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-black text-slate-900">{l.action}</span>
            <span className="text-xs text-slate-400 font-medium ml-auto">{fmtTime(l.timestamp)}</span>
          </div>
          <p className="text-xs text-slate-500 font-medium mt-1">by {l.deletedByName || l.deletedBy || '—'}{l.targetId ? ` · target ${l.targetType || ''} ${l.targetId}` : ''}</p>
          {l.details ? <p className="text-xs text-slate-600 font-medium mt-1 break-words">{l.details}</p> : null}
        </div>
      )) : null}
    </ToolShell>
  );
}

export function AnnouncementTool() {
  const scheduled = useModList<any>('/scheduled', (b) => (Array.isArray(b) ? b : []));
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [schedText, setSchedText] = useState('');
  const [schedAt, setSchedAt] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  async function postNow() {
    if (!title.trim() || !content.trim()) { setMsg('Title and content are required.'); return; }
    setBusy(true);
    setMsg('');
    try {
      await modPost('/announcements', { title: title.trim(), content: content.trim() });
      setMsg('Announcement posted.');
      setTitle('');
      setContent('');
    } catch (err: any) {
      setMsg(err?.message || 'Post failed.');
    } finally {
      setBusy(false);
    }
  }

  async function schedule() {
    if (!schedText.trim() || !schedAt) { setMsg('Text and a publish time are required.'); return; }
    const at = new Date(schedAt).getTime();
    if (!Number.isFinite(at) || at <= Date.now()) { setMsg('Pick a future publish time.'); return; }
    setBusy(true);
    setMsg('');
    try {
      await modPost('/scheduled', { text: schedText.trim(), publishAt: at, kind: 'announcement' });
      setMsg('Announcement scheduled.');
      setSchedText('');
      setSchedAt('');
      scheduled.reload();
    } catch (err: any) {
      setMsg(err?.message || 'Schedule failed.');
    } finally {
      setBusy(false);
    }
  }

  async function cancel(id: string) {
    setBusy(true);
    try {
      await modDelete(`/scheduled/${encodeURIComponent(id)}`);
      setMsg('Scheduled announcement cancelled.');
      scheduled.reload();
    } catch (err: any) {
      setMsg(err?.message || 'Cancel failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <ToolShell title="Announcement" subtitle="Post site announcements now, or schedule one for later.">
      <div className={`${cardCls} space-y-2`}>
        <h2 className="text-sm font-black text-slate-900">Post now</h2>
        <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Title" className={inputCls} />
        <textarea value={content} onChange={(e) => setContent(e.target.value)} placeholder="Announcement content..." rows={3} className={inputCls} />
        <button type="button" disabled={busy} onClick={postNow} className={btnPrimary}>Post Announcement</button>
      </div>
      <div className={`${cardCls} space-y-2`}>
        <h2 className="text-sm font-black text-slate-900">Schedule for later</h2>
        <textarea value={schedText} onChange={(e) => setSchedText(e.target.value)} placeholder="Announcement text..." rows={3} className={inputCls} />
        <input type="datetime-local" value={schedAt} onChange={(e) => setSchedAt(e.target.value)} className={inputCls} />
        <button type="button" disabled={busy} onClick={schedule} className={btnPrimary}>Schedule Announcement</button>
        {msg ? <p className="text-xs font-bold text-slate-600">{msg}</p> : null}
      </div>
      <h2 className="text-sm font-black uppercase tracking-widest text-slate-500 px-1">Scheduled</h2>
      {scheduled.loading ? <ToolLoading label="LOADING SCHEDULED..." /> : null}
      {scheduled.denied ? <ToolDenied /> : null}
      {scheduled.error ? <ToolError message={scheduled.error} onRetry={scheduled.reload} /> : null}
      {!scheduled.loading && !scheduled.denied && !scheduled.error && scheduled.items.length === 0 ? <ToolEmpty message="No scheduled announcements." /> : null}
      {!scheduled.loading && !scheduled.denied && !scheduled.error ? scheduled.items.map((it: any) => (
        <div key={it.id} className={cardCls}>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-black uppercase tracking-widest text-blue-700 bg-blue-50 px-2 py-0.5 rounded-full">
              {it.status === 'pending' && it.publishAt <= Date.now() ? 'overdue — publishing shortly' : it.status}
            </span>
            <span className="text-xs text-slate-400 font-medium ml-auto">
              {it.status === 'published' ? `published ${fmtTime(it.publishedAt || it.publishAt)}` : `publishes ${fmtTime(it.publishAt)}`}
            </span>
          </div>
          <p className="text-sm font-bold text-slate-800 mt-2 break-words">{it.text}</p>
          <div className="flex flex-wrap gap-2 mt-3">
            {it.status === 'pending' ? <button type="button" disabled={busy} onClick={() => cancel(it.id)} className={btnDanger}>Cancel</button> : null}
            {it.status === 'published' && it.shoutId ? (
              <a href={`/shouts?id=${it.shoutId}`} className="px-4 py-2.5 min-h-[44px] inline-flex items-center bg-blue-50 text-blue-700 font-black text-sm rounded-xl border border-blue-200">View shout</a>
            ) : null}
          </div>
        </div>
      )) : null}
    </ToolShell>
  );
}

export function SmileyReviewTool() {
  const { items, loading, error, denied, reload } = useModList<any>('/smileys/pending', (b) => (Array.isArray(b?.smileys) ? b.smileys : []));
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [msg, setMsg] = useState('');

  async function decide(id: string, approve: boolean) {
    if (!approve && !rejectReason.trim()) { setMsg('A reason is required to reject a smiley.'); return; }
    setBusyId(id);
    setMsg('');
    try {
      await modPatch(`/smileys/${encodeURIComponent(id)}/${approve ? 'approve' : 'reject'}`, approve ? {} : { reason: rejectReason.trim() });
      setMsg(approve ? 'Smiley approved — it is now live.' : 'Smiley rejected.');
      setRejectReason('');
      reload();
    } catch (err: any) {
      setMsg(err?.message || 'Action failed.');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <ToolShell title="Smiley Review" subtitle="Approve or reject new smiley submissions.">
      <div className={cardCls}>
        <input value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} placeholder="Rejection reason (required when rejecting)" className={inputCls} />
        {msg ? <p className="text-xs font-bold text-slate-600 mt-2">{msg}</p> : null}
      </div>
      {loading ? <ToolLoading label="LOADING SMILEYS..." /> : null}
      {denied ? <ToolDenied /> : null}
      {error ? <ToolError message={error} onRetry={reload} /> : null}
      {!loading && !denied && !error && items.length === 0 ? <ToolEmpty message="No smiley submissions waiting for review." /> : null}
      {!loading && !denied && !error ? items.map((s: any) => (
        <div key={s.id} className={`${cardCls} flex flex-wrap items-center gap-3`}>
          {s.data ? <img src={`data:${s.mime || 'image/png'};base64,${s.data}`} alt={s.code} className="w-12 h-12 rounded-xl object-cover bg-slate-100" /> : <span className="w-12 h-12 rounded-xl bg-slate-100 flex items-center justify-center text-xl">😊</span>}
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-black text-slate-900">:{s.code}:{s.name ? ` — ${s.name}` : ''}</span>
            <span className="block text-xs text-slate-500 font-medium">by {s.uploadedByUsername || s.uploadedBy} · {fmtTime(s.createdAt)}</span>
          </span>
          <span className="flex gap-2">
            <button type="button" disabled={busyId === s.id} onClick={() => decide(s.id, true)} className={btnPrimary}>Approve</button>
            <button type="button" disabled={busyId === s.id} onClick={() => decide(s.id, false)} className={btnDanger}>Reject</button>
          </span>
        </div>
      )) : null}
    </ToolShell>
  );
}

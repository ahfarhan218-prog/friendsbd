import React, { useState, useEffect } from 'react';
import {
  modQueueApi, staffStatsApi, digestApi, bannerApi, verificationApi, verifiedApi,
  joinApprovalApi, scheduledApi, announcementsApi, keywordAlertsApi,
  sfErr, ModQueueItem, StaffStat, Digest, VerificationRequest,
  ScheduledAnnouncement, KeywordAlert, SiteBanner,
} from '../../services/siteFeatures';
import { triggerToast } from '../NotificationToast';
import { specialDaysApi, SpecialDaySetting } from '../../services/specialDays';

// Admin-only staff sections for the 47 site features, rendered as
// AdminPanel tabs. Every section loads its own data on mount (the tab is
// only mounted when active) and shows loading / error / empty states.
// All mutations go through the contract endpoints; the server enforces
// permissions and audit-logs — this UI only hides what the staff member
// cannot use.

const toast = (msg: string) =>
  triggerToast({ id: 'sf-adm-' + Date.now(), senderId: 'admin', senderName: 'Admin', senderAvatar: '', type: 'SYSTEM', message: msg, timestamp: Date.now(), isRead: false });

const Card: React.FC<{ title: string; desc?: string; children: React.ReactNode }> = ({ title, desc, children }) => (
  <div className="bg-white border border-[#cfe0f5] rounded-2xl p-4 sm:p-5 shadow-sm space-y-3">
    <div>
      <h3 className="text-base font-black text-slate-900">{title}</h3>
      {desc && <p className="text-sm text-slate-500 mt-0.5">{desc}</p>}
    </div>
    {children}
  </div>
);

const Loading: React.FC = () => (
  <div className="py-8 text-center">
    <div className="w-8 h-8 mx-auto border-2 border-blue-500/30 border-t-blue-500 rounded-full animate-spin" />
    <p className="text-sm font-black text-slate-500 uppercase tracking-widest mt-3">Loading…</p>
  </div>
);

const Err: React.FC<{ msg: string; retry: () => void }> = ({ msg, retry }) => (
  <div className="text-center py-6">
    <p className="text-sm font-bold text-red-600">{msg}</p>
    <button onClick={retry} className="mt-3 bg-[#2563eb] text-white font-bold text-sm px-6 py-2.5 min-h-[44px] rounded-xl">Retry</button>
  </div>
);

const Empty: React.FC<{ msg: string }> = ({ msg }) => (
  <p className="text-sm font-black text-slate-500 uppercase tracking-widest text-center py-6">{msg}</p>
);

const btnPrimary = 'px-4 py-2.5 min-h-[44px] bg-[#2563eb] text-white font-black text-sm rounded-xl disabled:opacity-50';
const btnGhost = 'px-4 py-2.5 min-h-[44px] bg-white text-slate-600 font-black text-sm rounded-xl border border-[#cfe0f5] disabled:opacity-50';
const btnDanger = 'px-4 py-2.5 min-h-[44px] bg-white text-rose-600 font-black text-sm rounded-xl border border-rose-200 disabled:opacity-50';
const inputCls = 'w-full bg-white border border-[#cfe0f5] rounded-xl px-4 py-3 min-h-[44px] text-sm outline-none focus:border-[#2563eb]';

// ── Moderation queue ─────────────────────────────────────────────────────────
const MOD_KINDS = ['all', 'report', 'appeal', 'reward-approval', 'anon-shout', 'spam-flag', 'verification', 'dispute'] as const;

const ModQueueSection: React.FC = () => {
  const [items, setItems] = useState<ModQueueItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [kind, setKind] = useState<string>('all');
  const [status, setStatus] = useState<string>('pending');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      setItems(await modQueueApi.list(kind === 'all' ? undefined : kind, status === 'all' ? undefined : status));
    } catch (e: any) { setError(sfErr(e)); } finally { setLoading(false); }
  };

  useEffect(() => { load(); }, [kind, status]); // eslint-disable-line

  const act = async (item: ModQueueItem, action: 'approve' | 'reject' | 'delete' | 'warn') => {
    setBusy(item.id + action);
    try {
      await modQueueApi.action(item.kind, item.refId, action, note.trim() || undefined);
      toast(`${action} done for ${item.kind} ${item.refId}`);
      setItems(prev => prev.filter(i => i.id !== item.id));
    } catch (e: any) { toast(sfErr(e)); } finally { setBusy(null); }
  };

  return (
    <Card title="🛡️ Moderation Queue" desc="Unified queue: reports, appeals, reward approvals, anonymous shouts, spam flags, verification requests and duel disputes.">
      <div className="flex flex-wrap gap-2">
        <select value={kind} onChange={e => setKind(e.target.value)} className={inputCls + ' flex-1 min-w-[160px]'} aria-label="Filter by kind">
          {MOD_KINDS.map(k => <option key={k} value={k}>{k === 'all' ? 'All kinds' : k}</option>)}
        </select>
        <select value={status} onChange={e => setStatus(e.target.value)} className={inputCls + ' flex-1 min-w-[160px]'} aria-label="Filter by status">
          {['pending', 'all', 'approved', 'rejected', 'resolved'].map(s => <option key={s} value={s}>{s}</option>)}
        </select>
      </div>
      <input value={note} onChange={e => setNote(e.target.value)} placeholder="Action note (optional, shown to the user)" className={inputCls} maxLength={200} />
      {loading ? <Loading /> : error ? <Err msg={error} retry={load} /> : items.length === 0 ? <Empty msg="Queue is clear" /> : (
        <div className="space-y-3">
          {items.map(item => (
            <div key={item.id} className="border border-[#cfe0f5] rounded-xl p-3.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-black uppercase tracking-wider px-2 py-1 rounded-full bg-blue-50 text-blue-700 border border-blue-100">{item.kind}</span>
                {/* Elite priority (Phase 4): filed by an active Elite member — reviewed first. */}
                {item.priority && <span className="text-xs font-black uppercase tracking-wider px-2 py-1 rounded-full bg-amber-100 text-amber-800 border border-amber-300" title="Filed by an active Elite member — review first">👑 Elite priority</span>}
                <span className="text-xs font-bold text-slate-500">{item.status}</span>
                <span className="text-xs text-slate-400 ml-auto">{item.createdAt ? new Date(item.createdAt).toLocaleString() : ''}</span>
              </div>
              <p className="text-sm text-slate-700 mt-2 break-words">{item.summary || item.refId}</p>
              <div className="flex flex-wrap gap-2 mt-3">
                {(['approve', 'reject', 'delete', 'warn'] as const).map(a => (
                  <button key={a} onClick={() => act(item, a)} disabled={busy !== null}
                    className={a === 'delete' ? btnDanger : a === 'approve' ? btnPrimary : btnGhost}>
                    {busy === item.id + a ? '…' : a.charAt(0).toUpperCase() + a.slice(1)}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
};

// ── Staff stats ──────────────────────────────────────────────────────────────
const StaffStatsSection: React.FC = () => {
  const [rows, setRows] = useState<StaffStat[]>([]);
  const [meRow, setMeRow] = useState<StaffStat | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [month, setMonth] = useState(() => new Date().toISOString().slice(0, 7));

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const [all, me] = await Promise.all([
        staffStatsApi.all(month),
        staffStatsApi.me().catch(() => null),
      ]);
      setRows(Array.isArray(all) ? all : []);
      setMeRow(me);
    } catch (e: any) { setError(sfErr(e)); } finally { setLoading(false); }
  };

  useEffect(() => { load(); }, [month]); // eslint-disable-line

  return (
    <Card title="📈 Staff Stats" desc="Admin actions per staff member this month, from the audit log.">
      <div className="flex flex-wrap items-center gap-3">
        <input type="month" value={month} onChange={e => setMonth(e.target.value)} className={inputCls + ' max-w-[220px]'} aria-label="Month" />
        <button onClick={load} className={btnGhost}>Refresh</button>
      </div>
      {meRow && (
        <div className="bg-blue-50 border border-blue-100 rounded-xl p-3 text-sm font-bold text-blue-800">
          Your month: {meRow.actionsThisMonth} actions · {meRow.reportsResolved} reports resolved · {meRow.approvals} approvals · {meRow.rejects} rejects · {meRow.warns} warns · {meRow.bans} bans
        </div>
      )}
      {loading ? <Loading /> : error ? <Err msg={error} retry={load} /> : rows.length === 0 ? <Empty msg="No staff activity this month" /> : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm min-w-[560px]">
            <thead>
              <tr className="text-left text-xs uppercase tracking-wider text-slate-500 border-b border-[#cfe0f5]">
                <th className="py-2 pr-2">Staff</th><th className="py-2 pr-2">Role</th><th className="py-2 pr-2">Actions</th><th className="py-2 pr-2">Resolved</th><th className="py-2 pr-2">Approve</th><th className="py-2 pr-2">Reject</th><th className="py-2 pr-2">Warn</th><th className="py-2">Ban</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(r => (
                <tr key={r.userId} className="border-b border-blue-50">
                  <td className="py-2 pr-2 font-black text-slate-900">{r.username}</td>
                  <td className="py-2 pr-2 text-slate-600">{r.role}</td>
                  <td className="py-2 pr-2 font-bold">{r.actionsThisMonth}</td>
                  <td className="py-2 pr-2">{r.reportsResolved}</td>
                  <td className="py-2 pr-2">{r.approvals}</td>
                  <td className="py-2 pr-2">{r.rejects}</td>
                  <td className="py-2 pr-2">{r.warns}</td>
                  <td className="py-2">{r.bans}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
};

// ── Weekly digest ────────────────────────────────────────────────────────────
const DigestSection: React.FC = () => {
  const [digest, setDigest] = useState<Digest | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const d = await digestApi.current().catch(() => digestApi.latest());
      setDigest(d);
    } catch (e: any) { setError(sfErr(e)); } finally { setLoading(false); }
  };

  useEffect(() => { load(); }, []);

  return (
    <Card title="📰 Weekly Digest" desc="This week's community summary — computed server-side.">
      {loading ? <Loading /> : error ? <Err msg={error} retry={load} /> : !digest ? <Empty msg="No digest yet" /> : (
        <div className="space-y-4">
          <p className="text-sm text-slate-500">Week of {digest.weekStart ? new Date(digest.weekStart).toLocaleDateString() : '—'}</p>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {[
              { label: 'New members', value: digest.newMembers },
              { label: 'Reports opened', value: digest.reportsOpened },
              { label: 'Reports resolved', value: digest.reportsResolved },
              { label: 'Total shouts', value: digest.totalShouts },
            ].map(s => (
              <div key={s.label} className="bg-[#f0f7ff] border border-[#cfe0f5] rounded-xl p-3 text-center">
                <p className="text-xl font-black text-slate-900">{s.value ?? 0}</p>
                <p className="text-xs font-bold text-slate-500 uppercase tracking-wider mt-0.5">{s.label}</p>
              </div>
            ))}
          </div>
          {Array.isArray(digest.topPosts) && digest.topPosts.length > 0 && (
            <div>
              <h4 className="text-sm font-black text-slate-900 mb-2">Top posts (by likes)</h4>
              <div className="space-y-2">
                {digest.topPosts.slice(0, 5).map((p: any, i: number) => (
                  <p key={i} className="text-sm text-slate-700 bg-[#f0f7ff] border border-[#cfe0f5] rounded-xl px-3 py-2 break-words">
                    {typeof p === 'string' ? p : (p.content || p.text || p.title || JSON.stringify(p))}
                  </p>
                ))}
              </div>
            </div>
          )}
          {Array.isArray(digest.mostActiveUsers) && digest.mostActiveUsers.length > 0 && (
            <div>
              <h4 className="text-sm font-black text-slate-900 mb-2">Most active users</h4>
              <div className="flex flex-wrap gap-2">
                {digest.mostActiveUsers.slice(0, 8).map((u: any, i: number) => (
                  <span key={i} className="text-xs font-black px-2.5 py-1.5 rounded-full bg-blue-50 text-blue-700 border border-blue-100">
                    {typeof u === 'string' ? u : (u.username || u.name || 'Unknown user')}
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </Card>
  );
};

// ── Site banner ──────────────────────────────────────────────────────────────
const BannerSection: React.FC = () => {
  const [banner, setBanner] = useState<SiteBanner | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [text, setText] = useState('');
  const [saving, setSaving] = useState(false);

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const b = await bannerApi.get();
      setBanner(b);
      setText(b?.text || '');
    } catch (e: any) { setError(sfErr(e)); } finally { setLoading(false); }
  };

  useEffect(() => { load(); }, []);

  const save = async () => {
    if (!text.trim()) return;
    setSaving(true);
    try {
      const b = await bannerApi.set(text.trim());
      setBanner(b);
      toast('Site banner updated — it shows at the top of Home.');
    } catch (e: any) { toast(sfErr(e)); } finally { setSaving(false); }
  };

  const remove = async () => {
    if (!confirm('Remove the site banner?')) return;
    setSaving(true);
    try {
      await bannerApi.remove();
      setBanner(null);
      setText('');
      toast('Site banner removed.');
    } catch (e: any) { toast(sfErr(e)); } finally { setSaving(false); }
  };

  return (
    <Card title="📣 Site Banner" desc="One banner shown at the top of Home for every member.">
      {loading ? <Loading /> : error ? <Err msg={error} retry={load} /> : (
        <>
          {banner?.enabled && <p className="text-sm font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2">Live now: “{banner.text}”</p>}
          <input value={text} onChange={e => setText(e.target.value)} placeholder="Banner text…" className={inputCls} maxLength={200} />
          <div className="flex flex-wrap gap-2">
            <button onClick={save} disabled={saving || !text.trim()} className={btnPrimary}>{saving ? 'Saving…' : 'Set Banner'}</button>
            {banner && <button onClick={remove} disabled={saving} className={btnDanger}>Remove Banner</button>}
          </div>
        </>
      )}
    </Card>
  );
};

// ── Verified ticks (2026-12-13) + legacy verification queue ────────────────
const VerificationSection: React.FC = () => {
  const [apps, setApps] = useState<any[]>([]);
  const [holders, setHolders] = useState<any[]>([]);
  const [queue, setQueue] = useState<VerificationRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState('');

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const [a, h, q] = await Promise.all([
        verifiedApi.applications().catch(() => []),
        verifiedApi.holders().catch(() => []),
        verificationApi.queue().catch(() => []),
      ]);
      setApps(Array.isArray(a) ? a : []);
      setHolders(Array.isArray(h) ? h : []);
      setQueue(Array.isArray(q) ? q : []);
    } catch (e: any) { setError(sfErr(e)); } finally { setLoading(false); }
  };

  useEffect(() => { load(); }, []);

  const actApp = async (userId: string, approve: boolean) => {
    if (!approve && !note.trim()) { toast('Write a reject reason first.'); return; }
    setBusy(userId);
    try {
      if (approve) await verifiedApi.approve(userId);
      else await verifiedApi.reject(userId, note.trim());
      toast(approve ? 'Blue Tick approved ✓ (no expiry)' : 'Blue Tick application rejected.');
      setApps(prev => prev.filter(q => q.id !== userId));
      load();
    } catch (e: any) { toast(sfErr(e)); } finally { setBusy(null); }
  };

  const removeTick = async (userId: string) => {
    if (!note.trim()) { toast('Write the warning / removal reason first.'); return; }
    setBusy('rm-' + userId);
    try {
      await verifiedApi.remove(userId, note.trim());
      toast('Tick removed — user warned.');
      setHolders(prev => prev.filter(h => h.id !== userId));
    } catch (e: any) { toast(sfErr(e)); } finally { setBusy(null); }
  };

  const actLegacy = async (id: string, approve: boolean) => {
    setBusy(id);
    try {
      if (approve) await verificationApi.approve(id);
      else await verificationApi.reject(id, note.trim() || undefined);
      toast(approve ? 'User verified ✓' : 'Verification request rejected.');
      setQueue(prev => prev.filter(q => q.id !== id));
      load();
    } catch (e: any) { toast(sfErr(e)); } finally { setBusy(null); }
  };

  return (
    <div className="space-y-4">
      <Card title="🔵 Blue Tick Applications" desc="Approving gives the Blue Tick with no expiry date. Reject needs a reason.">
        <input value={note} onChange={e => setNote(e.target.value)} placeholder="Reject / removal reason (warning)" className={inputCls} maxLength={500} />
        {loading ? <Loading /> : error ? <Err msg={error} retry={load} /> : apps.length === 0 ? <Empty msg="No pending Blue Tick applications" /> : (
          <div className="space-y-3">
            {apps.map(q => (
              <div key={q.id} className="border border-[#cfe0f5] rounded-xl p-3.5">
                <p className="text-sm font-black text-slate-900 break-words">{q.name} <span className="text-slate-400 font-bold">@{q.username}</span></p>
                <p className="text-sm text-slate-600 mt-1 break-words">{q.reason}</p>
                <p className="text-xs text-slate-400 mt-1">{q.appliedAt ? new Date(q.appliedAt).toLocaleString() : ''}</p>
                <div className="flex flex-wrap gap-2 mt-3">
                  <button onClick={() => actApp(q.id, true)} disabled={busy !== null} className={btnPrimary}>{busy === q.id ? '…' : 'Approve Blue ✓'}</button>
                  <button onClick={() => actApp(q.id, false)} disabled={busy !== null} className={btnDanger}>Reject</button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      <Card title="✔️ Tick Holders" desc="Remove a tick for rule breaking — the user gets a warning with your reason above.">
        {loading ? <Loading /> : holders.length === 0 ? <Empty msg="No tick holders yet" /> : (
          <div className="space-y-3">
            {holders.map(h => (
              <div key={h.id} className="border border-[#cfe0f5] rounded-xl p-3.5 flex flex-wrap items-center gap-3">
                <div className="flex-1 min-w-[180px]">
                  <p className="text-sm font-black text-slate-900 break-words">
                    {h.tick === 'gold' ? '🟡' : '🔵'} {h.name} <span className="text-slate-400 font-bold">@{h.username}</span>
                  </p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {h.tick === 'gold' ? 'Gold Tick' : 'Blue Tick'}
                    {h.blueApplied ? ' · approved (no expiry)' : ''}
                    {h.bought ? ` · bought ${h.bought.type}, expires ${new Date(h.bought.expiresAt).toLocaleDateString()}` : ''}
                  </p>
                </div>
                <button onClick={() => removeTick(h.id)} disabled={busy !== null} className={btnDanger}>{busy === 'rm-' + h.id ? '…' : 'Remove Tick'}</button>
              </div>
            ))}
          </div>
        )}
      </Card>

      {queue.length > 0 && (
        <Card title="✅ Legacy Verification Queue" desc="Old verification requests. Approving also grants the Blue Tick (no expiry).">
          <div className="space-y-3">
            {queue.map(q => (
              <div key={q.id} className="border border-[#cfe0f5] rounded-xl p-3.5">
                <p className="text-sm font-black text-slate-900">@{q.username || 'unknown'} {q.name ? `(${q.name})` : ''}</p>
                <p className="text-sm text-slate-600 mt-1 break-words">{q.reason}</p>
                <div className="flex flex-wrap gap-2 mt-3">
                  <button onClick={() => actLegacy(q.id, true)} disabled={busy !== null} className={btnPrimary}>Approve ✓</button>
                  <button onClick={() => actLegacy(q.id, false)} disabled={busy !== null} className={btnDanger}>Reject</button>
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
};

// ── Join approval ────────────────────────────────────────────────────────────
const JoinApprovalSection: React.FC = () => {
  const [pending, setPending] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError('');
    try { setPending(await joinApprovalApi.pending()); } catch (e: any) { setError(sfErr(e)); } finally { setLoading(false); }
  };

  useEffect(() => { load(); }, []);

  const toggle = async (on: boolean) => {
    setBusy('toggle');
    try {
      await joinApprovalApi.set(on);
      setEnabled(on);
      toast(on ? 'Join approval ON — new signups wait for approval.' : 'Join approval OFF — signups are instant again.');
    } catch (e: any) { toast(sfErr(e)); } finally { setBusy(null); }
  };

  const act = async (id: string, approve: boolean) => {
    setBusy(id);
    try {
      if (approve) await joinApprovalApi.approve(id); else await joinApprovalApi.reject(id);
      toast(approve ? 'Member approved.' : 'Signup rejected.');
      setPending(prev => prev.filter(p => (p.id || p._id) !== id));
    } catch (e: any) { toast(sfErr(e)); } finally { setBusy(null); }
  };

  return (
    <Card title="🚪 Join Approval" desc="When on, new signups are created pending-approval and cannot log in until an admin approves them.">
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-sm font-bold text-slate-700">New signups need approval:</span>
        <button onClick={() => toggle(true)} disabled={busy === 'toggle'} className={enabled === true ? btnPrimary : btnGhost}>ON</button>
        <button onClick={() => toggle(false)} disabled={busy === 'toggle'} className={enabled === false ? btnPrimary : btnGhost}>OFF</button>
        {enabled === null && <span className="text-xs text-slate-400">(current state unknown — toggle to set it)</span>}
      </div>
      {loading ? <Loading /> : error ? <Err msg={error} retry={load} /> : pending.length === 0 ? <Empty msg="No pending signups" /> : (
        <div className="space-y-3">
          {pending.map((p: any) => {
            const pid = p.id || p._id;
            return (
              <div key={pid} className="border border-[#cfe0f5] rounded-xl p-3.5 flex flex-wrap items-center gap-3">
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-black text-slate-900">{p.name || p.username || pid}</p>
                  <p className="text-xs text-slate-500 truncate">@{p.username || ''} · {p.email || ''}</p>
                </div>
                <button onClick={() => act(pid, true)} disabled={busy !== null} className={btnPrimary}>Approve</button>
                <button onClick={() => act(pid, false)} disabled={busy !== null} className={btnDanger}>Reject</button>
              </div>
            );
          })}
        </div>
      )}
    </Card>
  );
};

// ── Scheduled announcements ──────────────────────────────────────────────────
const ScheduledSection: React.FC = () => {
  const [items, setItems] = useState<ScheduledAnnouncement[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [text, setText] = useState('');
  const [publishAt, setPublishAt] = useState('');
  const [kind, setKind] = useState<'announcement' | 'shout'>('announcement');
  const [busy, setBusy] = useState(false);

  const load = async () => {
    setLoading(true);
    setError('');
    try { setItems(await scheduledApi.list()); } catch (e: any) { setError(sfErr(e)); } finally { setLoading(false); }
  };

  useEffect(() => { load(); }, []);

  const create = async () => {
    if (!text.trim() || !publishAt) return;
    const ts = new Date(publishAt).getTime();
    if (!Number.isFinite(ts) || ts <= Date.now()) { toast('Pick a future time.'); return; }
    setBusy(true);
    try {
      await scheduledApi.create(text.trim(), ts, kind);
      setText(''); setPublishAt('');
      toast('Announcement scheduled.');
      load();
    } catch (e: any) { toast(sfErr(e)); } finally { setBusy(false); }
  };

  const remove = async (id: string) => {
    try {
      await scheduledApi.remove(id);
      setItems(prev => prev.filter(i => i.id !== id));
    } catch (e: any) { toast(sfErr(e)); }
  };

  return (
    <Card title="🗓️ Scheduled Announcements" desc="Announcements / shouts that publish automatically at the chosen time (shared due-runner, every 60s).">
      <textarea value={text} onChange={e => setText(e.target.value)} rows={2} maxLength={500} placeholder="Announcement text…"
        className="w-full bg-white border border-[#cfe0f5] rounded-xl px-4 py-3 text-sm outline-none focus:border-[#2563eb] resize-none" />
      <div className="flex flex-wrap gap-2">
        <input type="datetime-local" value={publishAt} onChange={e => setPublishAt(e.target.value)} className={inputCls + ' flex-1 min-w-[200px]'} />
        <select value={kind} onChange={e => setKind(e.target.value as any)} className={inputCls + ' w-[170px]'}>
          <option value="announcement">Announcement</option>
          <option value="shout">Shout</option>
        </select>
        <button onClick={create} disabled={busy || !text.trim() || !publishAt} className={btnPrimary}>Schedule</button>
      </div>
      {loading ? <Loading /> : error ? <Err msg={error} retry={load} /> : items.length === 0 ? <Empty msg="Nothing scheduled" /> : (
        <div className="space-y-3">
          {items.map(item => (
            <div key={item.id} className="border border-[#cfe0f5] rounded-xl p-3.5 flex flex-wrap items-start gap-3">
              <div className="flex-1 min-w-0">
                <span className="text-xs font-black uppercase tracking-wider px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-100">{item.kind}</span>
                <span className={`text-xs font-bold ml-2 ${item.status === 'published' ? 'text-emerald-600' : 'text-amber-600'}`}>
                  {item.status === 'published' ? 'Published' : item.publishAt <= Date.now() ? 'Overdue — publishing shortly' : 'Pending'}
                </span>
                <p className="text-sm text-slate-700 mt-1.5 break-words">{item.text}</p>
                <p className="text-xs text-slate-400 mt-1">
                  {item.status === 'published'
                    ? `Published ${new Date(item.publishedAt || item.publishAt).toLocaleString()}`
                    : `Publishes ${new Date(item.publishAt).toLocaleString()}`}
                </p>
              </div>
              {item.status === 'published' && item.shoutId && (
                <a href={`/shouts?id=${item.shoutId}`} className="px-4 py-2.5 min-h-[44px] inline-flex items-center bg-blue-50 text-blue-700 font-black text-sm rounded-xl border border-blue-200 shrink-0">View shout</a>
              )}
              {item.status !== 'published' && <button onClick={() => remove(item.id)} className={btnDanger}>Cancel</button>}
            </div>
          ))}
        </div>
      )}
    </Card>
  );
};

// ── Mass announcement ────────────────────────────────────────────────────────
const MassSection: React.FC = () => {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [lastSent, setLastSent] = useState<number | null>(null);

  const send = async () => {
    if (!text.trim()) return;
    if (!confirm(`Send this announcement to ALL members as a notification?\n\n"${text.trim()}"`)) return;
    setSending(true);
    try {
      const res = await announcementsApi.mass(text.trim());
      setLastSent(res.sentCount);
      setText('');
      toast(`Mass announcement sent to ${res.sentCount} members.`);
    } catch (e: any) { toast(sfErr(e)); } finally { setSending(false); }
  };

  return (
    <Card title="📢 Mass Announcement" desc="One notification to every member (members who disabled mass notices are skipped server-side).">
      <textarea value={text} onChange={e => setText(e.target.value)} rows={3} maxLength={500} placeholder="Message for all members…"
        className="w-full bg-white border border-[#cfe0f5] rounded-xl px-4 py-3 text-sm outline-none focus:border-[#2563eb] resize-none" />
      <button onClick={send} disabled={sending || !text.trim()} className={btnPrimary}>
        {sending ? 'Sending…' : 'Send to All Members'}
      </button>
      {lastSent !== null && <p className="text-sm font-bold text-emerald-700">Last send reached {lastSent} members.</p>}
    </Card>
  );
};

// ── Keyword alerts ───────────────────────────────────────────────────────────
const KeywordSection: React.FC = () => {
  const [items, setItems] = useState<KeywordAlert[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [keyword, setKeyword] = useState('');
  const [busy, setBusy] = useState(false);

  const load = async () => {
    setLoading(true);
    setError('');
    try { setItems(await keywordAlertsApi.list()); } catch (e: any) { setError(sfErr(e)); } finally { setLoading(false); }
  };

  useEffect(() => { load(); }, []);

  const add = async () => {
    if (!keyword.trim()) return;
    setBusy(true);
    try {
      const k = await keywordAlertsApi.create(keyword.trim());
      setItems(prev => [k, ...prev]);
      setKeyword('');
      toast(`Keyword alert added for "${k.keyword}".`);
    } catch (e: any) { toast(sfErr(e)); } finally { setBusy(false); }
  };

  const remove = async (id: string) => {
    try {
      await keywordAlertsApi.remove(id);
      setItems(prev => prev.filter(i => i.id !== id));
    } catch (e: any) { toast(sfErr(e)); }
  };

  return (
    <Card title="🔔 Keyword Alerts" desc="When a shout or forum post contains a watched keyword, admins get a notification + audit log entry. Alerts only notify — word filters block.">
      <div className="flex flex-wrap gap-2">
        <input value={keyword} onChange={e => setKeyword(e.target.value)} placeholder="Keyword to watch…" className={inputCls + ' flex-1 min-w-[180px]'} maxLength={60}
          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); add(); } }} />
        <button onClick={add} disabled={busy || !keyword.trim()} className={btnPrimary}>Add Keyword</button>
      </div>
      {loading ? <Loading /> : error ? <Err msg={error} retry={load} /> : items.length === 0 ? <Empty msg="No keyword alerts yet" /> : (
        <div className="flex flex-wrap gap-2">
          {items.map(k => (
            <span key={k.id} className="inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-blue-50 border border-blue-100 text-sm font-black text-blue-800">
              {k.keyword}
              <button onClick={() => remove(k.id)} className="text-rose-600 font-black" aria-label={`Remove ${k.keyword}`}>✕</button>
            </span>
          ))}
        </div>
      )}
    </Card>
  );
};

// ── Special Day auto-wish (2026-12-16) ───────────────────────────────────────
// Admin-only (server requireAdmin): per-day on/off, message edit, channel
// toggles (banner / notification / shout) and approx-date adjust for
// lunar days. Fixed days recur on their month/day every year. On the day
// (Asia/Dhaka) the banner shows 00:00–23:59 and the server sends one
// notification + one official shout per occurrence automatically.
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fmtDayDate = (d: SpecialDaySetting): string => {
  if (!d.approx) return `${d.day} ${MONTHS[(d.month || 1) - 1]}`;
  const fmt = (s?: string) => {
    if (!s) return '';
    const [, m, dd] = s.split('-');
    return `${Number(dd)} ${MONTHS[Number(m) - 1]} ${s.slice(0, 4)}`;
  };
  return d.start === d.end ? fmt(d.start) : `${fmt(d.start)} – ${fmt(d.end)}`;
};

const SpecialDaysSection: React.FC = () => {
  const [days, setDays] = useState<SpecialDaySetting[]>([]);
  const [today, setToday] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [filter, setFilter] = useState<'All' | 'National' | 'Religious' | 'International'>('All');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<any>(null);
  const [runResult, setRunResult] = useState('');

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const r = await specialDaysApi.list();
      setDays(Array.isArray(r.days) ? r.days : []);
      setToday(r.date || '');
    } catch (e: any) { setError(sfErr(e)); } finally { setLoading(false); }
  };

  useEffect(() => { load(); }, []); // eslint-disable-line

  const patch = async (id: string, body: any, okMsg: string) => {
    setBusy(id);
    try {
      await specialDaysApi.update(id, body);
      toast(okMsg);
      await load();
      return true;
    } catch (e: any) { toast(sfErr(e)); return false; } finally { setBusy(null); }
  };

  const startEdit = (d: SpecialDaySetting) => {
    setEditingId(d.id);
    setForm({
      kicker: d.kicker, title: d.title, bn: d.bn, message: d.message,
      channels: { ...d.channels }, start: d.start || '', end: d.end || '',
    });
  };

  const saveEdit = async (d: SpecialDaySetting) => {
    if (!form) return;
    const body: any = {
      kicker: form.kicker, title: form.title, bn: form.bn,
      message: form.message, channels: form.channels,
    };
    if (d.approx) { body.start = form.start; body.end = form.end; }
    if (await patch(d.id, body, `${d.name} saved ✓`)) setEditingId(null);
  };

  const runNow = async () => {
    setBusy('run');
    setRunResult('');
    try {
      const r = await specialDaysApi.runNow();
      const sent = Array.isArray(r.sent) ? r.sent.length : 0;
      setRunResult(r.active?.length
        ? `Today (${r.date}): ${r.active.join(', ')} — ${sent} channel send(s) done now, rest already sent/off.`
        : `Today (${r.date}) is not a special day — nothing sent.`);
      await load();
    } catch (e: any) { toast(sfErr(e)); } finally { setBusy(null); }
  };

  const visible = days.filter((d) => filter === 'All' || d.category === filter);
  const todayDays = days.filter((d) => d.today && d.enabled);
  const needsUpdate = days.filter((d) => d.needsDateUpdate);
  const nextDay = days
    .filter((d) => d.enabled && d.nextOccurrence && !d.nextOccurrence.active)
    .sort((a, b) => String(a.nextOccurrence!.start).localeCompare(String(b.nextOccurrence!.start)))[0];

  const badge = 'text-[11px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full border';

  return (
    <Card
      title="🇧🇩 Special Day Auto-Wish"
      desc="Bangladesh important days auto-wish: Home banner full day (00:00–23:59 Asia/Dhaka, auto-hide at date change, no empty gap), one notification to all members and one FriendsBD official shout per occurrence. Mourning days send a respect (shroddha) message. Approx/lunar dates (Eid, Ramadan, Puja…) must be confirmed and adjusted here each year."
    >
      <div className="flex flex-wrap items-center gap-2 text-sm font-bold text-slate-600">
        <span className="bg-[#f0f7ff] border border-[#cfe0f5] rounded-xl px-3 py-2">{days.length} special days · {days.filter((d) => d.enabled).length} on</span>
        <span className="bg-[#f0f7ff] border border-[#cfe0f5] rounded-xl px-3 py-2">
          {todayDays.length ? `🔴 Live today (${today}): ${todayDays.map((d) => d.name).join(', ')}` : `No special day today (${today})`}
        </span>
        {nextDay && <span className="bg-[#f0f7ff] border border-[#cfe0f5] rounded-xl px-3 py-2">Next: {nextDay.name} · {nextDay.nextOccurrence!.start}</span>}
        {needsUpdate.length > 0 && (
          <span className="bg-amber-50 border border-amber-300 text-amber-800 rounded-xl px-3 py-2">
            ⚠️ {needsUpdate.length} approx date(s) passed — set next year's date: {needsUpdate.map((d) => d.name).join(', ')}
          </span>
        )}
        <button onClick={runNow} disabled={busy !== null} className={btnGhost}>{busy === 'run' ? '…' : '▶ Run due wishes now'}</button>
      </div>
      {runResult && <p className="text-sm font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2">{runResult}</p>}
      <div className="flex flex-wrap gap-2">
        {(['All', 'National', 'Religious', 'International'] as const).map((c) => (
          <button key={c} onClick={() => setFilter(c)}
            className={`px-3 py-2 min-h-[44px] rounded-xl text-sm font-black border ${filter === c ? 'bg-[#2563eb] text-white border-[#2563eb]' : 'bg-white text-slate-600 border-[#cfe0f5]'}`}>
            {c}
          </button>
        ))}
      </div>
      {loading ? <Loading /> : error ? <Err msg={error} retry={load} /> : visible.length === 0 ? <Empty msg="No special days in this category" /> : (
        <div className="space-y-3">
          {visible.map((d) => (
            <div key={d.id} className={`border rounded-xl p-3.5 ${d.today && d.enabled ? 'border-[#006a4e]/50 bg-emerald-50/50' : 'border-[#cfe0f5]'} ${d.enabled ? '' : 'opacity-60'}`}>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-black text-[#1e3a8a] bg-[#f0f7ff] border border-[#cfe0f5] rounded-lg px-2 py-1 whitespace-nowrap">{fmtDayDate(d)}</span>
                <p className="text-sm font-black text-slate-900 flex-1 min-w-[160px]">{d.name}</p>
                <span className={`${badge} bg-blue-50 text-blue-700 border-blue-100`}>{d.category}</span>
                {d.mourning && <span className={`${badge} bg-slate-100 text-slate-700 border-slate-300`}>🕯️ Mourning</span>}
                {d.approx && <span className={`${badge} bg-amber-50 text-amber-700 border-amber-200`}>Approx date</span>}
                {d.today && d.enabled && <span className={`${badge} bg-emerald-100 text-emerald-700 border-emerald-300`}>Live today</span>}
                {d.needsDateUpdate && <span className={`${badge} bg-rose-50 text-rose-700 border-rose-200`}>Set new date</span>}
                {d.customized && <span className={`${badge} bg-violet-50 text-violet-700 border-violet-200`}>Edited</span>}
                <button
                  onClick={() => patch(d.id, { enabled: !d.enabled }, `${d.name} ${d.enabled ? 'off — no wish will go' : 'on ✓'}`)}
                  disabled={busy !== null}
                  aria-label={`${d.enabled ? 'Turn off' : 'Turn on'} ${d.name}`}
                  className={`relative w-12 h-7 rounded-full transition-colors shrink-0 ${d.enabled ? 'bg-[#006a4e]' : 'bg-slate-300'}`}
                >
                  <span className={`absolute top-0.5 w-6 h-6 bg-white rounded-full shadow transition-all ${d.enabled ? 'left-[22px]' : 'left-0.5'}`} />
                </button>
                <button onClick={() => (editingId === d.id ? setEditingId(null) : startEdit(d))} className={btnGhost}>
                  {editingId === d.id ? 'Close' : 'Edit'}
                </button>
              </div>
              <p className="text-xs text-slate-500 font-medium mt-1.5">
                {d.note} · Banner {d.channels.banner ? 'on' : 'off'} · Notification {d.channels.notification ? 'on' : 'off'} · Shout {d.channels.shout ? 'on' : 'off'}
                {d.today && d.sendStatus ? ` · Sent today: notification ${d.sendStatus.notification || 'pending'}, shout ${d.sendStatus.shout || 'pending'}` : ''}
              </p>
              <p className="text-sm text-slate-700 mt-1 break-words"><b>{d.title}</b> · {d.bn} — {d.message}</p>
              {editingId === d.id && form && (
                <div className="mt-3 space-y-3 bg-[#f0f7ff] border border-[#cfe0f5] rounded-xl p-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <label className="text-xs font-black text-slate-500 uppercase tracking-wider">Small line (kicker)
                      <input value={form.kicker} onChange={(e) => setForm({ ...form, kicker: e.target.value })} className={inputCls + ' mt-1'} maxLength={120} />
                    </label>
                    <label className="text-xs font-black text-slate-500 uppercase tracking-wider">Title
                      <input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} className={inputCls + ' mt-1'} maxLength={120} />
                    </label>
                    <label className="text-xs font-black text-slate-500 uppercase tracking-wider">Bengali line
                      <input value={form.bn} onChange={(e) => setForm({ ...form, bn: e.target.value })} className={inputCls + ' mt-1'} maxLength={120} />
                    </label>
                    {d.approx ? (
                      <div className="grid grid-cols-2 gap-2">
                        <label className="text-xs font-black text-slate-500 uppercase tracking-wider">Start date
                          <input type="date" value={form.start} onChange={(e) => setForm({ ...form, start: e.target.value })} className={inputCls + ' mt-1'} />
                        </label>
                        <label className="text-xs font-black text-slate-500 uppercase tracking-wider">End date
                          <input type="date" value={form.end} onChange={(e) => setForm({ ...form, end: e.target.value })} className={inputCls + ' mt-1'} />
                        </label>
                      </div>
                    ) : (
                      <p className="text-xs font-bold text-slate-500 self-end pb-2">Fixed date — recurs every year on {fmtDayDate(d)} (Asia/Dhaka).</p>
                    )}
                  </div>
                  <label className="block text-xs font-black text-slate-500 uppercase tracking-wider">Wish message
                    <textarea value={form.message} onChange={(e) => setForm({ ...form, message: e.target.value })} className={inputCls + ' mt-1 resize-none h-24'} maxLength={1000} />
                  </label>
                  <div className="flex flex-wrap gap-4">
                    {([['banner', '🏠 Home Banner'], ['notification', '🔔 Notification'], ['shout', '📣 Auto Shout']] as const).map(([ch, label]) => (
                      <label key={ch} className="flex items-center gap-2 text-sm font-black text-slate-700 cursor-pointer min-h-[44px]">
                        <input
                          type="checkbox"
                          checked={!!form.channels[ch]}
                          onChange={(e) => setForm({ ...form, channels: { ...form.channels, [ch]: e.target.checked } })}
                          className="w-5 h-5 accent-[#2563eb]"
                        />
                        {label}
                      </label>
                    ))}
                  </div>
                  <p className="text-xs text-slate-500 font-medium">
                    Banner always shows the latest saved text. Notification/shout send once per occurrence — editing after they sent does not resend them.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <button onClick={() => saveEdit(d)} disabled={busy !== null} className={btnPrimary}>{busy === d.id ? '…' : 'Save'}</button>
                    {d.customized && (
                      <button onClick={async () => { if (await patch(d.id, { reset: true }, `${d.name} reset to default ✓`)) setEditingId(null); }} disabled={busy !== null} className={btnDanger}>
                        Reset to default
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </Card>
  );
};

// ── Tab router ───────────────────────────────────────────────────────────────
export type SiteFeatureAdminTab =
  | 'modqueue' | 'staffstats' | 'digest' | 'banner' | 'verification'
  | 'joinapproval' | 'scheduled' | 'mass' | 'keywords' | 'specialdays';

export const SITE_FEATURE_ADMIN_TABS: { id: SiteFeatureAdminTab; label: string; icon: string }[] = [
  { id: 'modqueue', label: 'Mod Queue', icon: '🛡️' },
  { id: 'staffstats', label: 'Staff Stats', icon: '📈' },
  { id: 'digest', label: 'Weekly Digest', icon: '📰' },
  { id: 'banner', label: 'Site Banner', icon: '📣' },
  { id: 'verification', label: 'Verification', icon: '✅' },
  { id: 'joinapproval', label: 'Join Approval', icon: '🚪' },
  { id: 'scheduled', label: 'Scheduled', icon: '🗓️' },
  { id: 'mass', label: 'Mass Announce', icon: '📢' },
  { id: 'keywords', label: 'Keyword Alerts', icon: '🔔' },
  { id: 'specialdays', label: 'Special Days', icon: '🇧🇩' },
];

const SiteFeaturesAdminTabs: React.FC<{ tab: SiteFeatureAdminTab }> = ({ tab }) => {
  switch (tab) {
    case 'modqueue': return <ModQueueSection />;
    case 'staffstats': return <StaffStatsSection />;
    case 'digest': return <DigestSection />;
    case 'banner': return <BannerSection />;
    case 'verification': return <VerificationSection />;
    case 'joinapproval': return <JoinApprovalSection />;
    case 'scheduled': return <ScheduledSection />;
    case 'mass': return <MassSection />;
    case 'keywords': return <KeywordSection />;
    case 'specialdays': return <SpecialDaysSection />;
    default: return null;
  }
};

export default SiteFeaturesAdminTabs;

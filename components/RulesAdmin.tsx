import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { API_BASE, getAuthHeaders } from '../services/mongoService';
import { triggerToast } from './NotificationToast';

// Admin Rules Manager (2026-12-24): edit the public /rules page from
// Admin Panel. Every call hits /api/rules/admin* — server requires DB
// role 'admin' + Staff PIN unlock, so this UI is only a convenience;
// a moderator/member direct API call still gets 403.
type RuleTab = 'site' | 'quiz' | 'winner' | 'newbie';
interface Rule {
  id: string; slug: string; tab: RuleTab; category: string; icon: string;
  titleEn: string; titleBn: string; bodyEn: string; bodyBn: string;
  order: number; active: boolean; link?: string; updatedAt?: number;
}

const TAB_LABEL: Record<RuleTab, string> = {
  site: '🏠 Site Rules', quiz: '🧠 Quiz Rules', winner: '🏆 Winner & Rewards', newbie: '🌱 Newbie Guide',
};
const EMPTY: Omit<Rule, 'id'> = {
  slug: '', tab: 'site', category: 'General', icon: '📜',
  titleEn: '', titleBn: '', bodyEn: '', bodyBn: '', order: 0, active: true, link: '',
};

const toast = (msg: string) => triggerToast({
  id: 'rules-' + Date.now(), senderId: 'admin', senderName: 'Admin',
  senderAvatar: '', type: 'SYSTEM', message: msg, timestamp: Date.now(), isRead: false,
} as any);

async function api(path: string, init?: RequestInit) {
  const res = await fetch(`${API_BASE}${path}`, {
    headers: getAuthHeaders(), ...init,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

const inputCls = 'w-full bg-white border border-[#cfe0f5] rounded-xl px-3 py-2.5 text-sm font-bold text-slate-700 focus:outline-none focus:border-blue-500';
const labelCls = 'block text-[11px] font-black uppercase tracking-widest text-slate-500 mb-1';

const RulesAdmin: React.FC = () => {
  const [rules, setRules] = useState<Rule[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  const [tabFilter, setTabFilter] = useState<'all' | RuleTab>('all');
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<Rule | null>(null);
  const [form, setForm] = useState<Omit<Rule, 'id'>>(EMPTY);
  const [isNew, setIsNew] = useState(false);
  const [busy, setBusy] = useState(false);
  const [previewLang, setPreviewLang] = useState<'en' | 'bn'>('en');

  const load = useCallback(async () => {
    try {
      const d = await api('/rules/admin');
      setRules(Array.isArray(d.rules) ? d.rules : []);
      setError('');
    } catch (e: any) { setError(e?.message || 'Could not load rules'); }
    setLoaded(true);
  }, []);
  useEffect(() => { load(); }, [load]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rules
      .filter(r => tabFilter === 'all' || r.tab === tabFilter)
      .filter(r => !q || [r.titleEn, r.titleBn, r.slug, r.category].join(' ').toLowerCase().includes(q))
      .sort((a, b) => a.tab.localeCompare(b.tab) || a.order - b.order);
  }, [rules, tabFilter, search]);

  const startNew = () => {
    const tab = tabFilter === 'all' ? 'site' : tabFilter;
    const maxOrder = Math.max(0, ...rules.filter(r => r.tab === tab).map(r => r.order));
    setForm({ ...EMPTY, tab, order: maxOrder + 10 });
    setEditing(null); setIsNew(true);
  };
  const startEdit = (r: Rule) => {
    setEditing(r); setIsNew(false);
    setForm({
      slug: r.slug, tab: r.tab, category: r.category, icon: r.icon,
      titleEn: r.titleEn, titleBn: r.titleBn, bodyEn: r.bodyEn, bodyBn: r.bodyBn,
      order: r.order, active: r.active, link: r.link || '',
    });
  };
  const closeForm = () => { setEditing(null); setIsNew(false); setForm(EMPTY); };

  const save = async () => {
    if (busy) return;
    setBusy(true);
    try {
      if (isNew) {
        const d = await api('/rules/admin', { method: 'POST', body: JSON.stringify(form) });
        setRules(prev => [...prev, d.rule]);
        toast('📜 Rule added — live on the Rules page.');
      } else if (editing) {
        const d = await api(`/rules/admin/${editing.id}`, { method: 'PATCH', body: JSON.stringify(form) });
        setRules(prev => prev.map(r => (r.id === d.rule.id ? d.rule : r)));
        toast('📜 Rule updated — live on the Rules page.');
      }
      closeForm();
    } catch (e: any) { toast(`❌ ${e?.message || 'Save failed'}`); }
    setBusy(false);
  };

  const remove = async (r: Rule) => {
    if (!window.confirm(`Delete "${r.titleEn || r.titleBn}" permanently?`)) return;
    try {
      await api(`/rules/admin/${r.id}`, { method: 'DELETE' });
      setRules(prev => prev.filter(x => x.id !== r.id));
      if (editing?.id === r.id) closeForm();
      toast('🗑️ Rule deleted.');
    } catch (e: any) { toast(`❌ ${e?.message || 'Delete failed'}`); }
  };

  const toggleActive = async (r: Rule) => {
    try {
      const d = await api(`/rules/admin/${r.id}`, {
        method: 'PATCH', body: JSON.stringify({ ...r, active: !r.active }),
      });
      setRules(prev => prev.map(x => (x.id === d.rule.id ? d.rule : x)));
      toast(d.rule.active ? '✅ Rule is now visible.' : '🙈 Rule hidden from the Rules page.');
    } catch (e: any) { toast(`❌ ${e?.message || 'Update failed'}`); }
  };

  // Move within its tab: send the tab's full ordered id list.
  const move = async (r: Rule, dir: -1 | 1) => {
    const tabRules = rules.filter(x => x.tab === r.tab).sort((a, b) => a.order - b.order);
    const i = tabRules.findIndex(x => x.id === r.id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= tabRules.length) return;
    const ids = tabRules.map(x => x.id);
    [ids[i], ids[j]] = [ids[j], ids[i]];
    try {
      await api('/rules/admin/reorder', {
        method: 'POST', body: JSON.stringify({ tab: r.tab, ids }),
      });
      const orderById = new Map(ids.map((id, n) => [id, (n + 1) * 10]));
      setRules(prev => prev.map(x => (orderById.has(x.id) ? { ...x, order: orderById.get(x.id)! } : x)));
    } catch (e: any) { toast(`❌ ${e?.message || 'Reorder failed'}`); }
  };

  const formOpen = isNew || !!editing;
  const previewTitle = previewLang === 'bn' ? (form.titleBn || form.titleEn) : (form.titleEn || form.titleBn);
  const previewBody = previewLang === 'bn' ? (form.bodyBn || form.bodyEn) : (form.bodyEn || form.bodyBn);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <p className="flex-1 min-w-[200px] text-sm font-bold text-slate-500">
          {rules.length} rules · {rules.filter(r => r.active).length} visible on{' '}
          <a href="#/rules" className="text-[#2563eb] underline">/rules</a>
        </p>
        <button onClick={load} className="px-4 py-2.5 min-h-[44px] rounded-xl bg-white border border-[#cfe0f5] text-sm font-black text-slate-600">Refresh</button>
        <button onClick={startNew} className="px-4 py-2.5 min-h-[44px] rounded-xl bg-[#2563eb] text-white text-sm font-black shadow">➕ Add Rule</button>
      </div>

      <div className="flex flex-wrap gap-2">
        <select value={tabFilter} onChange={e => setTabFilter(e.target.value as any)}
          className="bg-white border border-[#cfe0f5] rounded-xl px-3 py-2.5 min-h-[44px] text-sm font-bold">
          <option value="all">All tabs</option>
          {(Object.keys(TAB_LABEL) as RuleTab[]).map(t => <option key={t} value={t}>{TAB_LABEL[t]}</option>)}
        </select>
        <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search rules…"
          className="flex-1 min-w-[160px] bg-white border border-[#cfe0f5] rounded-xl px-3 py-2.5 min-h-[44px] text-sm font-bold focus:outline-none focus:border-blue-500" />
      </div>

      {error && <p className="text-sm font-bold text-red-600">{error}</p>}
      {!loaded && <p className="py-8 text-center text-sm font-bold text-slate-400">Loading rules…</p>}
      {loaded && visible.length === 0 && !error && (
        <p className="py-8 text-center text-sm font-bold text-slate-400">No rules match.</p>
      )}

      <div className="space-y-2">
        {visible.map(r => (
          <div key={r.id} className={`flex flex-wrap items-center gap-2 p-3 rounded-xl border ${r.active ? 'bg-white border-[#cfe0f5]' : 'bg-slate-50 border-slate-200 opacity-70'}`}>
            <span className="text-lg shrink-0">{r.icon || '📜'}</span>
            <span className="flex-1 min-w-[180px]">
              <span className="block text-sm font-black text-[#1e3a8a] break-words">{r.titleEn || r.titleBn}</span>
              <span className="block text-[11px] font-bold text-slate-400">
                {TAB_LABEL[r.tab]} · {r.category} · /{r.slug} · order {r.order}{r.active ? '' : ' · hidden'}
              </span>
            </span>
            <span className="flex shrink-0 gap-1">
              <button onClick={() => move(r, -1)} title="Move up" className="w-10 h-10 rounded-lg bg-blue-50 text-[#2563eb] font-black">↑</button>
              <button onClick={() => move(r, 1)} title="Move down" className="w-10 h-10 rounded-lg bg-blue-50 text-[#2563eb] font-black">↓</button>
              <button onClick={() => toggleActive(r)} title={r.active ? 'Hide' : 'Show'}
                className="px-3 h-10 rounded-lg bg-blue-50 text-[#2563eb] text-xs font-black">{r.active ? 'Hide' : 'Show'}</button>
              <button onClick={() => startEdit(r)} className="px-3 h-10 rounded-lg bg-[#2563eb] text-white text-xs font-black">Edit</button>
              <button onClick={() => remove(r)} className="px-3 h-10 rounded-lg bg-red-50 text-red-600 text-xs font-black">Delete</button>
            </span>
          </div>
        ))}
      </div>

      {formOpen && (
        <div className="bg-blue-50/60 border border-blue-200 rounded-2xl p-4 space-y-3">
          <h3 className="text-sm font-black uppercase tracking-widest text-[#1e3a8a]">
            {isNew ? '➕ New Rule' : `✏️ Edit — ${editing?.titleEn || editing?.titleBn}`}
          </h3>
          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <label className={labelCls}>Tab</label>
              <select value={form.tab} onChange={e => setForm({ ...form, tab: e.target.value as RuleTab })} className={inputCls}>
                {(Object.keys(TAB_LABEL) as RuleTab[]).map(t => <option key={t} value={t}>{TAB_LABEL[t]}</option>)}
              </select>
            </div>
            <div>
              <label className={labelCls}>Category</label>
              <input value={form.category} onChange={e => setForm({ ...form, category: e.target.value })} className={inputCls} placeholder="e.g. Word Quiz" />
            </div>
            <div>
              <label className={labelCls}>Icon (emoji)</label>
              <input value={form.icon} onChange={e => setForm({ ...form, icon: e.target.value })} className={inputCls} maxLength={16} />
            </div>
            <div>
              <label className={labelCls}>Order (small = first)</label>
              <input type="number" value={form.order} onChange={e => setForm({ ...form, order: Number(e.target.value) || 0 })} className={inputCls} />
            </div>
            <div>
              <label className={labelCls}>Title (English)</label>
              <input value={form.titleEn} onChange={e => setForm({ ...form, titleEn: e.target.value })} className={inputCls} maxLength={160} />
            </div>
            <div>
              <label className={labelCls}>Title (বাংলা)</label>
              <input value={form.titleBn} onChange={e => setForm({ ...form, titleBn: e.target.value })} className={inputCls} maxLength={160} />
            </div>
            <div>
              <label className={labelCls}>Internal Link (guide card)</label>
              <input value={form.link || ''} onChange={e => setForm({ ...form, link: e.target.value })} className={inputCls} placeholder="/apps" />
            </div>
            <div>
              <label className={labelCls}>Slug (URL id, unique)</label>
              <input value={form.slug} onChange={e => setForm({ ...form, slug: e.target.value })} className={inputCls} placeholder="auto from title if empty" />
            </div>
            <label className="flex items-end gap-2 pb-2 text-sm font-black text-slate-600">
              <input type="checkbox" checked={form.active} onChange={e => setForm({ ...form, active: e.target.checked })}
                className="w-5 h-5 accent-[#2563eb]" />
              Visible on Rules page
            </label>
          </div>
          <div>
            <label className={labelCls}>Body (English)</label>
            <textarea value={form.bodyEn} onChange={e => setForm({ ...form, bodyEn: e.target.value })}
              rows={8} className={inputCls + ' font-medium leading-relaxed'} />
          </div>
          <div>
            <label className={labelCls}>Body (বাংলা)</label>
            <textarea value={form.bodyBn} onChange={e => setForm({ ...form, bodyBn: e.target.value })}
              rows={8} className={inputCls + ' font-medium leading-relaxed'} />
          </div>

          {/* Live preview, same card as the public page */}
          <div>
            <div className="flex items-center justify-between gap-2 mb-1">
              <span className={labelCls + ' mb-0'}>Preview</span>
              <span className="flex rounded-full bg-white border border-[#cfe0f5] p-0.5">
                <button onClick={() => setPreviewLang('en')} className={`px-3 py-1 rounded-full text-xs font-black ${previewLang === 'en' ? 'bg-[#2563eb] text-white' : 'text-slate-500'}`}>English</button>
                <button onClick={() => setPreviewLang('bn')} className={`px-3 py-1 rounded-full text-xs font-black ${previewLang === 'bn' ? 'bg-[#2563eb] text-white' : 'text-slate-500'}`}>বাংলা</button>
              </span>
            </div>
            <article className="bg-white border border-[#cfe0f5] rounded-2xl overflow-hidden">
              <div className="flex items-center gap-3 p-4">
                <span className="w-10 h-10 shrink-0 rounded-xl bg-blue-50 flex items-center justify-center text-lg">{form.icon || '📜'}</span>
                <span className="min-w-0">
                  <span className="block text-sm font-black text-[#1e3a8a] break-words">{previewTitle || '(no title)'}</span>
                  <span className="block text-[11px] font-bold uppercase tracking-widest text-slate-400">{form.category}</span>
                </span>
              </div>
              <div className="px-4 pb-5 pt-1 border-t border-blue-50">
                <p className="text-sm leading-relaxed text-slate-700 whitespace-pre-wrap break-words">{previewBody || '(no body)'}</p>
                <p className="mt-4 pt-3 border-t border-blue-50 text-xs font-black uppercase tracking-widest text-[#2563eb]">
                  ✅ Approved by Admin
                </p>
              </div>
            </article>
          </div>

          <div className="flex flex-wrap gap-2">
            <button onClick={save} disabled={busy}
              className="px-5 py-2.5 min-h-[44px] rounded-xl bg-[#2563eb] text-white text-sm font-black shadow disabled:opacity-50">
              {busy ? 'Saving…' : isNew ? 'Add Rule' : 'Save Changes'}
            </button>
            <button onClick={closeForm} disabled={busy}
              className="px-5 py-2.5 min-h-[44px] rounded-xl bg-white border border-[#cfe0f5] text-sm font-black text-slate-600 disabled:opacity-50">
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export default RulesAdmin;

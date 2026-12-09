// Admin permission management (Moderator Tools P3, 2026-12-10).
//
// Admin-only page at /mod-tools/permissions under protectAdmin. The
// admin picks a moderator, ticks their permitted tools from the full
// 26-tool registry (fetched from GET /api/mod-tools/registry — the
// server is the source of truth, the client holds no copy), saves via
// the P1 PATCH /api/users/:id/mod-tool-permissions endpoint, and sees
// the resulting visible set from GET /api/users/:id/mod-tools-preview
// (the same visibleModToolsFor() the list endpoint uses). Moderators
// can never open this page or call its endpoints — both are admin-only.

import React, { useEffect, useMemo, useState } from 'react';
import { btnGhost, btnPrimary, cardCls, inputCls, ToolDenied, ToolEmpty, ToolError, ToolLoading, ToolShell } from './modtools/common';
import { modGet, modPatch } from '../services/modTools';

const ModToolPermissions: React.FC = () => {
  const [moderators, setModerators] = useState<any[]>([]);
  const [registry, setRegistry] = useState<any[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [checked, setChecked] = useState<string[]>([]);
  const [preview, setPreview] = useState<any[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [denied, setDenied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  const selected = useMemo(() => moderators.find((m: any) => m.id === selectedId) || null, [moderators, selectedId]);

  async function load() {
    setLoading(true);
    setError(null);
    setDenied(false);
    try {
      const [mods, reg] = await Promise.all([modGet('/mod-tools/moderators'), modGet('/mod-tools/registry')]);
      const list = Array.isArray(mods?.moderators) ? mods.moderators : [];
      setModerators(list);
      setRegistry(Array.isArray(reg?.tools) ? reg.tools : []);
      if (list.length > 0) {
        setSelectedId(list[0].id);
        setChecked(Array.isArray(list[0].modToolPermissions) ? list[0].modToolPermissions : []);
      }
    } catch (err: any) {
      if (err?.status === 403) setDenied(true);
      else setError(err?.message || 'Could not load moderators.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  function pick(id: string) {
    setSelectedId(id);
    const m = moderators.find((x: any) => x.id === id);
    setChecked(m && Array.isArray(m.modToolPermissions) ? [...m.modToolPermissions] : []);
    setPreview(null);
    setMsg('');
  }

  function toggle(key: string) {
    setChecked(checked.includes(key) ? checked.filter((k) => k !== key) : [...checked, key]);
    setPreview(null);
  }

  async function save() {
    if (!selected) return;
    setBusy(true);
    setMsg('');
    try {
      await modPatch(`/users/${encodeURIComponent(selected.id)}/mod-tool-permissions`, { tools: checked });
      const prev = await modGet(`/users/${encodeURIComponent(selected.id)}/mod-tools-preview`);
      setPreview(Array.isArray(prev?.tools) ? prev.tools : []);
      setModerators(moderators.map((m: any) => (m.id === selected.id ? { ...m, modToolPermissions: [...checked] } : m)));
      setMsg(`Saved — ${selected.name || selected.username} now sees ${Array.isArray(prev?.tools) ? prev.tools.length : 0} tool(s).`);
    } catch (err: any) {
      setMsg(err?.message || 'Save failed.');
    } finally {
      setBusy(false);
    }
  }

  const categories = useMemo(() => {
    const seen: string[] = [];
    for (const t of registry) if (!seen.includes(t.category)) seen.push(t.category);
    return seen;
  }, [registry]);

  return (
    <ToolShell title="Manage Tool Permissions" subtitle="Admin only — pick a moderator, tick the tools they may use, save, and see exactly what they will see.">
      {loading ? <ToolLoading label="LOADING MODERATORS..." /> : null}
      {denied ? <ToolDenied /> : null}
      {error ? <ToolError message={error} onRetry={load} /> : null}
      {!loading && !denied && !error && moderators.length === 0 ? <ToolEmpty message="No moderators yet." /> : null}
      {!loading && !denied && !error && moderators.length > 0 ? (
        <>
          <div className={cardCls}>
            <h2 className="text-sm font-black text-slate-900 mb-2">Moderator</h2>
            <div className="flex flex-wrap gap-2">
              {moderators.map((m: any) => (
                <button key={m.id} type="button" onClick={() => pick(m.id)} className={`px-3 py-2 rounded-xl text-xs font-black ${selectedId === m.id ? 'bg-blue-600 text-white' : 'bg-blue-50 text-slate-700 hover:bg-blue-100'}`}>
                  {m.name || m.username} · {Array.isArray(m.modToolPermissions) ? m.modToolPermissions.length : 0} tool(s)
                </button>
              ))}
            </div>
          </div>
          {selected ? (
            <>
              <div className={cardCls}>
                <h2 className="text-sm font-black text-slate-900">Tools for {selected.name || selected.username} <span className="text-slate-400 font-medium">({checked.length} ticked)</span></h2>
                {categories.map((cat) => (
                  <div key={cat} className="mt-3">
                    <p className="text-[11px] font-black uppercase tracking-widest text-slate-500 mb-1">{cat}</p>
                    {registry.filter((t: any) => t.category === cat).map((t: any) => (
                      <label key={t.key} className="flex items-start gap-2 px-2 py-1.5 rounded-xl hover:bg-blue-50 cursor-pointer">
                        <input type="checkbox" checked={checked.includes(t.key)} onChange={() => toggle(t.key)} className="mt-0.5 w-4 h-4 accent-blue-600" />
                        <span className="min-w-0">
                          <span className="block text-sm font-black text-slate-900">{t.icon} {t.label}</span>
                          <span className="block text-xs text-slate-500 font-medium">{t.description}</span>
                        </span>
                      </label>
                    ))}
                  </div>
                ))}
                <button type="button" disabled={busy} onClick={save} className={`${btnPrimary} mt-3`}>Save Permissions</button>
                {msg ? <p className="text-xs font-bold text-slate-600 mt-2">{msg}</p> : null}
              </div>
              {preview ? (
                <div className={cardCls}>
                  <h2 className="text-sm font-black text-slate-900">Visible to {selected.name || selected.username} ({preview.length} tool{preview.length === 1 ? '' : 's'})</h2>
                  {preview.length === 0 ? <p className="text-xs text-slate-500 font-medium mt-1">This moderator sees no tools — the Moderator Tools page shows the empty state.</p> : null}
                  {preview.map((t: any) => (
                    <p key={t.key} className="text-xs font-bold text-slate-700 py-0.5">{t.icon} {t.label} <span className="text-slate-400 font-medium">· {t.category}</span></p>
                  ))}
                </div>
              ) : null}
            </>
          ) : null}
          <button type="button" onClick={load} className={btnGhost}>Refresh</button>
        </>
      ) : null}
    </ToolShell>
  );
};

export default ModToolPermissions;

// Shared UI for the dedicated Moderator Tools pages (P2, 2026-12-09).
//
// Every tool page is a thin view over a server endpoint that enforces
// its own tool key — nothing here decides permission. The runner
// (pages/ModToolRunner.tsx) gates on the server-returned tool list; a
// 403 from any call below shows the denied state, never a silent empty
// list. All text is English; no tool names or labels are hard-coded in
// the list page — each tool component only ever names itself.

import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { modGet } from '../../services/modTools';

export const btnPrimary = 'px-3 py-2 rounded-xl bg-blue-600 text-white font-black text-xs uppercase tracking-wider min-h-[40px] disabled:opacity-50';
export const btnDanger = 'px-3 py-2 rounded-xl bg-rose-600 text-white font-black text-xs uppercase tracking-wider min-h-[40px] disabled:opacity-50';
export const btnGhost = 'px-3 py-2 rounded-xl bg-white border border-[#cfe0f5] text-slate-700 font-black text-xs uppercase tracking-wider min-h-[40px] disabled:opacity-50';
export const inputCls = 'w-full bg-white border border-blue-100 rounded-xl px-3 py-2.5 text-sm text-slate-800 placeholder-slate-400 outline-none font-medium';
export const cardCls = 'bg-white border border-[#cfe0f5] rounded-2xl p-4 shadow-sm';

export function fmtTime(v?: number | string | null): string {
  if (v == null || v === '') return '—';
  const ms = typeof v === 'number' ? (v < 10_000_000_000 ? v * 1000 : v) : Date.parse(String(v));
  if (!Number.isFinite(ms)) return '—';
  return new Date(ms).toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function ToolShell({ title, subtitle, children }: { title: string; subtitle?: string; children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-[#f0f7ff] text-slate-900 pb-4 sm:pb-28 font-inter w-full overflow-x-hidden">
      <header className="relative overflow-hidden bg-gradient-to-br from-blue-900 via-blue-700 to-blue-500 pt-6 pb-16 sm:pt-10 sm:pb-20 px-4 sm:px-6">
        <div className="relative z-10 max-w-5xl mx-auto">
          <Link to="/mod-tools" className="text-sm font-black text-blue-100 hover:text-white uppercase tracking-widest">← Moderator Tools</Link>
          <h1 className="text-xl sm:text-3xl font-black text-white tracking-tight mt-2">{title}</h1>
          {subtitle ? <p className="text-xs sm:text-sm text-blue-100/90 font-medium mt-1">{subtitle}</p> : null}
        </div>
      </header>
      <div className="px-3 sm:px-4 -mt-6 space-y-4 relative z-10 max-w-5xl mx-auto w-full">
        {children}
      </div>
    </div>
  );
}

export function ToolError({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className={`${cardCls} text-center`}>
      <p className="text-4xl mb-3">⚠️</p>
      <p className="text-sm font-bold text-slate-700">{message}</p>
      {onRetry ? <button type="button" onClick={onRetry} className={`${btnPrimary} mt-4`}>Try Again</button> : null}
    </div>
  );
}

export function ToolDenied() {
  return (
    <div className={`${cardCls} text-center`}>
      <p className="text-4xl mb-3">🛡️</p>
      <h2 className="text-lg font-black text-slate-900">Not assigned to you</h2>
      <p className="text-sm text-slate-600 mt-1 max-w-sm mx-auto">This tool has not been assigned to your account. Ask an admin to assign it if you need it.</p>
      <Link to="/mod-tools" className={`${btnPrimary} inline-block mt-4`}>Back to Moderator Tools</Link>
    </div>
  );
}

export function ToolLoading({ label }: { label: string }) {
  return (
    <div className={`${cardCls} text-center`}>
      <p className="text-sm font-black text-slate-700 animate-pulse">{label}</p>
    </div>
  );
}

export function ToolEmpty({ message }: { message: string }) {
  return (
    <div className={`${cardCls} text-center`}>
      <p className="text-sm font-bold text-slate-600">{message}</p>
    </div>
  );
}

// Load a list endpoint into state. `pick` extracts the array from the
// response body. A 403 is surfaced as `denied` (the tool is not assigned)
// rather than as a generic error, so the page can show the denied state.
export function useModList<T>(path: string | null, pick: (body: any) => T[]): {
  items: T[]; loading: boolean; error: string | null; denied: boolean; reload: () => void;
} {
  const [items, setItems] = useState<T[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [denied, setDenied] = useState(false);
  const [nonce, setNonce] = useState(0);
  const reload = useCallback(() => setNonce((n) => n + 1), []);

  useEffect(() => {
    if (!path) { setLoading(false); return; }
    let cancelled = false;
    setLoading(true);
    setError(null);
    setDenied(false);
    (async () => {
      try {
        const body = await modGet(path);
        if (cancelled) return;
        setItems(pick(body));
        setLoading(false);
      } catch (err: any) {
        if (cancelled) return;
        if (err?.status === 403) setDenied(true);
        else setError(err?.message || 'Could not load this tool.');
        setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [path, nonce]); // eslint-disable-line react-hooks/exhaustive-deps

  return { items, loading, error, denied, reload };
}

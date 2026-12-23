import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { API_BASE, getAuthHeaders } from '../services/mongoService';
import { PinInput } from './StaffPinGate';
import { verifyStaffPin, isValidPinFormat } from '../services/staffPin';

type Entry = { id: string; currency: string; currencyLabel: string; icon: string; amount: number;
  sourceType: string; sourceLabel: string; reason: string; actorName?: string | null;
  balanceAfter?: number | null; createdAt: number };
type Currency = { key: string; label: string; icon: string };

const PAGE_SIZE = 10;
const fmtAmount = (e: Entry) => `${e.amount > 0 ? '+' : ''}${Number.isInteger(e.amount) ? e.amount : e.amount.toFixed(2)} ${e.currencyLabel}`;
const fmtWhen = (ts: number) => ts ? new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Dhaka', day: '2-digit', month: 'short', year: 'numeric',
  hour: 'numeric', minute: '2-digit', hour12: true,
}).format(new Date(ts)) : 'Earlier (date not recorded)';

/**
 * All Reward History — collapsed tab by default on own profile and on
 * another profile (admin viewer only there). Clicking the tab expands
 * exactly 10 entries per page; clicking again collapses it. The server
 * additionally requires DB admin role + Staff PIN unlock for another
 * user's history, and the PIN entry stays inside the expanded tab.
 */
const AllRewardHistory: React.FC<{ profileUserId?: string; adminView?: boolean }> = ({ profileUserId, adminView = false }) => {
  const [expanded, setExpanded] = useState(false);
  const [rows, setRows] = useState<Entry[]>([]);
  const [currencies, setCurrencies] = useState<Currency[]>([]);
  const [sources, setSources] = useState<string[]>([]);
  const [currency, setCurrency] = useState('');
  const [source, setSource] = useState('');
  const [q, setQ] = useState('');
  const [debouncedQ, setDebouncedQ] = useState('');
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [pinRequired, setPinRequired] = useState(false);
  const [pin, setPin] = useState('');
  const [pinBusy, setPinBusy] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQ(q.trim()), q ? 350 : 0);
    return () => clearTimeout(t);
  }, [q]);

  const load = useCallback(async () => {
    const params = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String((page - 1) * PAGE_SIZE) });
    if (profileUserId) params.set('userId', profileUserId);
    if (currency) params.set('currency', currency);
    if (source) params.set('source', source);
    if (debouncedQ) params.set('q', debouncedQ);
    const res = await fetch(`${API_BASE}/rewards/history?${params}`, { headers: getAuthHeaders() });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      const err: any = new Error(body?.error || 'load failed');
      err.code = body?.code;
      throw err;
    }
    setPinRequired(false);
    const data = await res.json();
    setRows(data.history || []);
    setCurrencies(data.currencies || []);
    setSources(data.sources || []);
    setTotal(Number(data.total) || 0);
    setTotalPages(Math.max(1, Number(data.totalPages) || Math.ceil((Number(data.total) || 0) / PAGE_SIZE) || 1));
  }, [currency, source, debouncedQ, page, profileUserId]);

  useEffect(() => {
    if (!expanded) return;
    let cancelled = false;
    setLoading(true); setError('');
    load()
      .catch((err: any) => {
        if (cancelled) return;
        setPinRequired(adminView && String(err?.code || '').startsWith('STAFF_PIN'));
        setError(err?.message || 'Could not load reward history.');
      })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [expanded, load, adminView, reloadKey]);

  const unlockWithPin = async () => {
    if (pinBusy || !isValidPinFormat(pin)) { setError('PIN must be 4 to 6 digits.'); return; }
    setPinBusy(true);
    try {
      await verifyStaffPin(pin);
      setPin(''); setPinRequired(false); setError(''); setReloadKey(k => k + 1);
    } catch (err: any) {
      setPin(''); setError(err?.message || 'PIN check failed. Please try again.');
    } finally { setPinBusy(false); }
  };

  const pageNumbers = useMemo(() => {
    const wanted = new Set([1, totalPages, page - 1, page, page + 1]);
    const nums = [...wanted].filter(n => n >= 1 && n <= totalPages).sort((a, b) => a - b);
    const out: Array<number | '…'> = [];
    nums.forEach((n, i) => {
      if (i > 0 && n - nums[i - 1] > 1) out.push('…');
      out.push(n);
    });
    return out;
  }, [page, totalPages]);

  const rangeStart = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const rangeEnd = Math.min(total, (page - 1) * PAGE_SIZE + rows.length);
  const pageBtn = 'min-w-[38px] min-h-[38px] px-2 rounded-lg border text-sm font-black disabled:opacity-40';

  return (
    <div className="bg-white border border-[#cfe0f5] rounded-[2rem] overflow-hidden">
      <button type="button" onClick={() => setExpanded(v => !v)} aria-expanded={expanded}
        className="w-full flex items-center justify-between gap-2 px-4 sm:px-5 py-3.5 text-left">
        <span className="text-base font-black text-slate-900">🎁 All Reward History</span>
        <span className="flex items-center gap-2 shrink-0">
          <span className="text-xs font-bold text-slate-400">{adminView ? 'Admin only' : 'Only you can see this'}</span>
          <span aria-hidden className={`text-slate-400 text-sm transition-transform ${expanded ? 'rotate-180' : ''}`}>▾</span>
        </span>
      </button>
      {expanded && (
        <div className="px-4 sm:px-5 pb-4 sm:pb-5">
          <p className="text-xs sm:text-sm text-slate-500 mb-3">{adminView ? 'Every reward this user earned or spent — when, from where, and how much.' : 'Every reward you earned or spent — when, from where, and how much.'}</p>
          <div className="flex flex-wrap gap-2 mb-3">
            <select aria-label="Filter by currency" value={currency} onChange={e => { setCurrency(e.target.value); setPage(1); }}
              className="min-h-[44px] px-3 rounded-xl border border-[#cfe0f5] bg-[#f0f7ff] text-sm font-bold text-slate-700">
              <option value="">All currencies</option>
              {currencies.map(c => <option key={c.key} value={c.key}>{c.icon} {c.label}</option>)}
            </select>
            <select aria-label="Filter by source" value={source} onChange={e => { setSource(e.target.value); setPage(1); }}
              className="min-h-[44px] px-3 rounded-xl border border-[#cfe0f5] bg-[#f0f7ff] text-sm font-bold text-slate-700 max-w-full">
              <option value="">All sources</option>
              {sources.map(s => <option key={s} value={s}>{s.replace(/_/g, ' ')}</option>)}
            </select>
            <input aria-label="Search reward history" value={q} onChange={e => { setQ(e.target.value); setPage(1); }} placeholder="Search…"
              className="min-h-[44px] flex-1 min-w-[130px] px-3 rounded-xl border border-[#cfe0f5] text-sm font-bold text-slate-700" />
          </div>
          {pinRequired ? (
            <div className="py-6 max-w-sm mx-auto text-center">
              <span className="text-3xl block" aria-hidden>🔐</span>
              <p className="text-sm font-black text-slate-900 mt-2">Staff PIN Required</p>
              <p className="text-xs text-slate-500 mt-1 mb-4">Enter your Staff PIN to view this user's reward history.</p>
              <PinInput value={pin} onChange={setPin} onEnter={unlockWithPin} disabled={pinBusy} />
              {error ? <p className="text-xs font-black text-rose-600 mt-3">{error}</p> : null}
              <button onClick={unlockWithPin} disabled={pinBusy || !isValidPinFormat(pin)}
                className="mt-4 w-full min-h-[44px] px-4 py-2.5 bg-[#2563eb] hover:bg-[#1d4ed8] text-white text-sm font-black rounded-xl disabled:opacity-50">
                {pinBusy ? 'Checking…' : 'Unlock Reward History'}
              </button>
            </div>
          ) : loading ? <p className="py-8 text-center text-sm font-bold text-slate-400">Loading reward history…</p>
            : error ? <p className="py-8 text-center text-sm font-black text-rose-600">{error}</p>
            : rows.length === 0 ? (
              <div className="py-8 text-center"><span className="text-2xl block">🎁</span>
                <p className="text-sm font-black text-slate-900 mt-1">No rewards found</p>
                <p className="text-xs text-slate-400">{adminView ? 'Rewards this user earns or spends will show up here.' : 'Rewards you earn or spend will show up here.'}</p></div>
            ) : (
              <div className="divide-y divide-[#e6effc]">
                {rows.map(e => (
                  <div key={e.id} className="py-3 flex items-start gap-3">
                    <span className="text-xl shrink-0" aria-hidden>{e.icon}</span>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm text-slate-700 break-words">{e.reason || e.sourceLabel}</p>
                      <div className="flex flex-wrap gap-x-3 gap-y-0.5 mt-1 text-xs text-slate-400 font-medium">
                        <span className="px-2 py-0.5 rounded-full bg-[#f0f7ff] text-[#2563eb] border border-[#cfe0f5] font-black">{e.sourceLabel}</span>
                        <span>🕒 {fmtWhen(e.createdAt)}</span>
                        {e.actorName ? <span>By {e.actorName}</span> : null}
                        {e.balanceAfter !== null && e.balanceAfter !== undefined ? <span>Balance after: {e.balanceAfter} {e.currencyLabel}</span> : null}
                      </div>
                    </div>
                    <span className={`shrink-0 px-2.5 py-1.5 rounded-xl text-sm font-black tabular-nums ${e.amount >= 0 ? 'bg-emerald-500/10 text-emerald-700' : 'bg-rose-500/10 text-rose-700'}`}>
                      {fmtAmount(e)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          {!pinRequired && !loading && !error && total > 0 && (
            <div className="mt-3">
              <div className="flex flex-wrap items-center justify-center gap-1.5">
                <button type="button" aria-label="Previous page" disabled={page <= 1} onClick={() => setPage(p => Math.max(1, p - 1))}
                  className={`${pageBtn} border-[#cfe0f5] bg-[#f0f7ff] text-[#2563eb]`}>‹ Prev</button>
                {pageNumbers.map((n, i) => n === '…'
                  ? <span key={`gap-${i}`} className="px-1 text-slate-400 font-black">…</span>
                  : <button key={n} type="button" aria-label={`Page ${n}`} aria-current={n === page ? 'page' : undefined} onClick={() => setPage(n)}
                      className={`${pageBtn} ${n === page ? 'border-[#2563eb] bg-[#2563eb] text-white' : 'border-[#cfe0f5] bg-[#f0f7ff] text-[#2563eb]'}`}>{n}</button>)}
                <button type="button" aria-label="Next page" disabled={page >= totalPages} onClick={() => setPage(p => Math.min(totalPages, p + 1))}
                  className={`${pageBtn} border-[#cfe0f5] bg-[#f0f7ff] text-[#2563eb]`}>Next ›</button>
              </div>
              <p className="mt-2 text-center text-xs font-bold text-slate-400">
                Page {page} of {totalPages} · Showing {rangeStart}–{rangeEnd} of {total}
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
export default AllRewardHistory;

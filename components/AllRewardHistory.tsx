import React, { useCallback, useEffect, useState } from 'react';
import { API_BASE, getAuthHeaders } from '../services/mongoService';
import { PinInput } from './StaffPinGate';
import { verifyStaffPin, isValidPinFormat } from '../services/staffPin';

type Entry = { id: string; currency: string; currencyLabel: string; icon: string; amount: number;
  sourceType: string; sourceLabel: string; reason: string; actorName?: string | null;
  balanceAfter?: number | null; createdAt: number };
type Currency = { key: string; label: string; icon: string };

const fmtAmount = (e: Entry) => `${e.amount > 0 ? '+' : ''}${Number.isInteger(e.amount) ? e.amount : e.amount.toFixed(2)} ${e.currencyLabel}`;
const fmtWhen = (ts: number) => ts ? new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Dhaka', day: '2-digit', month: 'short', year: 'numeric',
  hour: 'numeric', minute: '2-digit', hour12: true,
}).format(new Date(ts)) : 'Earlier (date not recorded)';

/**
 * All Reward History — owner on own profile; on another profile this
 * is rendered only for an admin viewer and the server additionally
 * requires DB admin role + Staff PIN unlock.
 */
const AllRewardHistory: React.FC<{ profileUserId?: string; adminView?: boolean }> = ({ profileUserId, adminView = false }) => {
  const [rows, setRows] = useState<Entry[]>([]);
  const [currencies, setCurrencies] = useState<Currency[]>([]);
  const [sources, setSources] = useState<string[]>([]);
  const [currency, setCurrency] = useState('');
  const [source, setSource] = useState('');
  const [q, setQ] = useState('');
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const [pinRequired, setPinRequired] = useState(false);
  const [pin, setPin] = useState('');
  const [pinBusy, setPinBusy] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  const load = useCallback(async (offset: number, append: boolean) => {
    const params = new URLSearchParams({ limit: '20', offset: String(offset) });
    if (profileUserId) params.set('userId', profileUserId);
    if (currency) params.set('currency', currency);
    if (source) params.set('source', source);
    if (q.trim()) params.set('q', q.trim());
    const res = await fetch(`${API_BASE}/rewards/history?${params}`, { headers: getAuthHeaders() });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      const err: any = new Error(body?.error || 'load failed');
      err.code = body?.code;
      throw err;
    }
    setPinRequired(false);
    const data = await res.json();
    setRows(prev => append ? [...prev, ...(data.history || [])] : (data.history || []));
    setCurrencies(data.currencies || []);
    setSources(data.sources || []);
    setHasMore(!!data.hasMore);
  }, [currency, source, q, profileUserId]);

  useEffect(() => {
    const t = setTimeout(() => {
      setLoading(true); setError('');
      load(0, false).catch((err: any) => { setPinRequired(adminView && String(err?.code || '').startsWith('STAFF_PIN')); setError(err?.message || 'Could not load reward history.'); }).finally(() => setLoading(false));
    }, q ? 350 : 0);
    return () => clearTimeout(t);
  }, [load, q, adminView, reloadKey]);

  const loadMore = async () => {
    if (loadingMore || !hasMore) return;
    setLoadingMore(true);
    try { await load(rows.length, true); } catch { setError('Could not load more.'); }
    finally { setLoadingMore(false); }
  };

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

  return (
    <div className="bg-white border border-[#cfe0f5] rounded-[2rem] p-4 sm:p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-base font-black text-slate-900">🎁 All Reward History</h3>
        <span className="text-xs font-bold text-slate-400">{adminView ? 'Admin only' : 'Only you can see this'}</span>
      </div>
      <p className="text-xs sm:text-sm text-slate-500 mt-1 mb-4">{adminView ? 'Every reward this user earned or spent — when, from where, and how much.' : 'Every reward you earned or spent — when, from where, and how much.'}</p>
      <div className="flex flex-wrap gap-2 mb-4">
        <select aria-label="Filter by currency" value={currency} onChange={e => setCurrency(e.target.value)}
          className="min-h-[44px] px-3 rounded-xl border border-[#cfe0f5] bg-[#f0f7ff] text-sm font-bold text-slate-700">
          <option value="">All currencies</option>
          {currencies.map(c => <option key={c.key} value={c.key}>{c.icon} {c.label}</option>)}
        </select>
        <select aria-label="Filter by source" value={source} onChange={e => setSource(e.target.value)}
          className="min-h-[44px] px-3 rounded-xl border border-[#cfe0f5] bg-[#f0f7ff] text-sm font-bold text-slate-700 max-w-full">
          <option value="">All sources</option>
          {sources.map(s => <option key={s} value={s}>{s.replace(/_/g, ' ')}</option>)}
        </select>
        <input aria-label="Search reward history" value={q} onChange={e => setQ(e.target.value)} placeholder="Search…"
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
      {hasMore && !loading && (
        <button onClick={loadMore} disabled={loadingMore}
          className="mt-4 w-full min-h-[44px] px-4 py-2.5 bg-[#2563eb] hover:bg-[#1d4ed8] text-white text-sm font-black rounded-xl disabled:opacity-50">
          {loadingMore ? 'Loading…' : 'Load more'}
        </button>
      )}
    </div>
  );
};
export default AllRewardHistory;

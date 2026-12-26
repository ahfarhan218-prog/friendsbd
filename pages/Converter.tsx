import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { API_BASE, mongoService } from '../services/mongoService';
import { formatAp, formatBalance } from '../utils/formatNumber';
import { fetchWithTimeout } from '../utils/loadTimeout';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { SupportLink } from '../components/SupportLink';

// Currency Converter (2026-12-13): standalone /converter page, reached
// from the Apps Center Convert tile and the Wallet link card. The
// server is the single source of truth for rates — GET /wallet/rates
// returns { pairs: { "from>to": { in, out } }, minimums } where `in`
// units of `from` exchange for `out` units of `to`. There is NO
// hardcoded fallback table here: if rates cannot load, the page shows
// an error + Retry instead of guessing.
//
// Final rules enforced server-side (mirrored only via the fetched
// pairs): RP converts OUT only and nothing converts back into RP;
// coins/balls exchange among themselves (Golden Balls only with Gold
// Coins, plus Plusses/RP); Plusses exchanges with all coins. AP and
// Taka NEVER convert — they appear below as locked tiles only and are
// never offered in either dropdown. No fee, no daily limit.

// Same defensive session parse as Wallet (AUDIT-A): a corrupt stored
// session must not blank the page.
const readSession = (): any | null => {
  try { return JSON.parse(localStorage.getItem('user_session') || 'null'); }
  catch { return null; }
};

type CurrencyKey =
  | 'reputation_points' | 'plusses' | 'goldenCoins'
  | 'silverPoints' | 'colorBalls' | 'goldenBalls';

interface CurrencyMeta {
  key: CurrencyKey;
  icon: string;
  label: string;    // plural / tile label
  singular: string; // for "1 Gold Coin" rate lines
  color: string;
}

// Canonical display order for tiles and dropdowns.
const CURRENCIES: CurrencyMeta[] = [
  { key: 'reputation_points', icon: '🏅', label: 'RP', singular: 'RP', color: 'text-violet-600' },
  { key: 'plusses', icon: '➕', label: 'Plusses', singular: 'Plusses', color: 'text-orange-600' },
  { key: 'goldenCoins', icon: '🪙', label: 'Gold Coins', singular: 'Gold Coin', color: 'text-amber-600' },
  { key: 'silverPoints', icon: '🥈', label: 'Silver Coins', singular: 'Silver Coin', color: 'text-slate-600' },
  { key: 'colorBalls', icon: '🎨', label: 'Color Balls', singular: 'Color Ball', color: 'text-rose-600' },
  { key: 'goldenBalls', icon: '🏐', label: 'Golden Balls', singular: 'Golden Ball', color: 'text-yellow-600' },
];
const META: Record<string, CurrencyMeta> = Object.fromEntries(CURRENCIES.map(c => [c.key, c]));
const ORDER: Record<string, number> = Object.fromEntries(CURRENCIES.map((c, i) => [c.key, i]));

const labelFor = (key: string, n?: number): string => {
  const m = META[key];
  if (!m) return key;
  return n === 1 ? m.singular : m.label;
};
const iconFor = (key: string): string => META[key]?.icon || '💱';

interface Rate { in: number; out: number }
interface HistoryRow {
  id: string;
  amount: number;
  currency: string;
  toCurrency: string;
  toAmount: number;
  note?: string;
  createdAt: string;
}

const ConverterInner: React.FC = () => {
  const session = readSession();
  const token = localStorage.getItem('auth_token');

  // Live balances from the server record (same pattern as Wallet):
  // session copy only until the first listenUser poll returns.
  const [walletUser, setWalletUser] = useState<any>(null);
  const bal = walletUser || session;
  const balanceOf = useCallback(
    (key: string): number => Number(bal?.[key]) || 0,
    [bal]
  );

  const [pairs, setPairs] = useState<Record<string, Rate> | null>(null);
  const [minimums, setMinimums] = useState<Record<string, number>>({});
  const [ratesLoading, setRatesLoading] = useState(true);
  const [ratesError, setRatesError] = useState(false);

  const [fromCur, setFromCur] = useState<string>('reputation_points');
  const [toCur, setToCur] = useState<string>('');
  const [amount, setAmount] = useState('');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [exchanging, setExchanging] = useState(false);
  const [msg, setMsg] = useState('');
  const [msgOk, setMsgOk] = useState(true);
  const [ratesOpen, setRatesOpen] = useState(false);

  const [history, setHistory] = useState<HistoryRow[]>([]);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [historyError, setHistoryError] = useState(false);

  useEffect(() => {
    if (!session?.id) return;
    const unsub = mongoService.listenUser(session.id, (u) => { if (u) setWalletUser(u); });
    return () => unsub();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadRates = useCallback(async () => {
    setRatesLoading(true);
    setRatesError(false);
    try {
      const r = await fetchWithTimeout(`${API_BASE}/wallet/rates`);
      if (!r.ok) throw new Error('rates failed');
      const d = await r.json();
      if (!d || typeof d.pairs !== 'object' || d.pairs === null) throw new Error('bad rates');
      // Keep only well-formed pairs between convertible currencies;
      // AP/Taka can never appear, even if the server sent them.
      const clean: Record<string, Rate> = {};
      for (const [k, v] of Object.entries(d.pairs) as [string, any][]) {
        const [f, t] = k.split('>');
        if (META[f] && META[t] && f !== t && t !== 'reputation_points'
          && typeof v?.in === 'number' && typeof v?.out === 'number'
          && v.in > 0 && v.out > 0) {
          clean[k] = { in: v.in, out: v.out };
        }
      }
      if (Object.keys(clean).length === 0) throw new Error('empty rates');
      setPairs(clean);
      setMinimums(d.minimums && typeof d.minimums === 'object' ? d.minimums : {});
    } catch {
      setPairs(null);
      setRatesError(true);
    } finally {
      setRatesLoading(false);
    }
  }, []);

  const loadHistory = useCallback(async () => {
    setHistoryLoading(true);
    setHistoryError(false);
    try {
      const r = await fetchWithTimeout(`${API_BASE}/wallet/exchange-history`, {
        headers: { 'Authorization': `Bearer ${token}` },
      });
      if (!r.ok) throw new Error('history failed');
      const d = await r.json();
      setHistory(Array.isArray(d) ? d : []);
    } catch {
      setHistoryError(true);
    } finally {
      setHistoryLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => { loadRates(); loadHistory(); }, [loadRates, loadHistory]);

  // From options: every currency that has at least one outgoing pair.
  const fromOptions = useMemo(() => {
    if (!pairs) return CURRENCIES;
    const froms = new Set(Object.keys(pairs).map(k => k.split('>')[0]));
    return CURRENCIES.filter(c => froms.has(c.key));
  }, [pairs]);

  // To options: filtered from the fetched pairs for the chosen From.
  // RP is never a To (nothing converts back into RP); AP/Taka never
  // appear anywhere (already filtered out of `pairs` above).
  const toOptions = useMemo(() => {
    if (!pairs) return [];
    return Object.keys(pairs)
      .filter(k => k.startsWith(`${fromCur}>`))
      .map(k => k.split('>')[1])
      .filter(t => t !== 'reputation_points' && META[t])
      .sort((a, b) => ORDER[a] - ORDER[b])
      .map(t => META[t]);
  }, [pairs, fromCur]);

  // Keep From/To valid once rates land or From changes.
  useEffect(() => {
    if (!pairs) return;
    if (!fromOptions.some(c => c.key === fromCur) && fromOptions.length > 0) {
      setFromCur(fromOptions[0].key);
      return;
    }
    if (!toOptions.some(c => c.key === toCur)) {
      setToCur(toOptions[0]?.key || '');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pairs, fromCur]);

  const rate: Rate | null = pairs && toCur ? pairs[`${fromCur}>${toCur}`] || null : null;
  // Effective minimum: the per-currency minimum, but never below one
  // whole rate step (e.g. RP → Golden Ball needs 2 RP even though the
  // RP minimum itself is 1).
  const minAmount = rate ? Math.max(Number(minimums[fromCur]) || 0, rate.in) : 0;
  const fromBalance = balanceOf(fromCur);

  const amountNum = amount === '' ? NaN : Number(amount);
  const isWhole = Number.isInteger(amountNum);
  const steps = rate && isWhole && amountNum > 0 ? Math.floor(amountNum / rate.in) : 0;
  const spent = rate ? steps * rate.in : 0;
  const received = rate ? steps * rate.out : 0;
  const leftover = isWhole && amountNum > 0 ? amountNum - spent : 0;

  let warning = '';
  if (amount !== '') {
    if (!isWhole || amountNum <= 0) warning = 'Enter a whole number amount.';
    else if (amountNum < minAmount) warning = `Minimum exchange is ${formatBalance(minAmount)} ${labelFor(fromCur, minAmount)}.`;
    else if (amountNum > fromBalance) warning = `Insufficient balance — you have ${formatBalance(fromBalance)} ${labelFor(fromCur, fromBalance)}.`;
    else if (received <= 0) warning = `Minimum exchange is ${formatBalance(minAmount)} ${labelFor(fromCur, minAmount)}.`;
  }
  const canExchange = !!rate && !ratesLoading && !ratesError && !exchanging
    && amount !== '' && !warning && received > 0;

  const setMin = () => { if (rate) setAmount(String(minAmount)); };
  const setMax = () => {
    if (!rate) return;
    // Largest whole-step amount the balance covers; fall back to the
    // raw balance so the insufficient/minimum warning can explain.
    const maxSpend = Math.floor(fromBalance / rate.in) * rate.in;
    setAmount(String(maxSpend > 0 ? maxSpend : Math.floor(fromBalance)));
  };

  const refreshBalances = async () => {
    if (!session?.id) return;
    try {
      const u = await mongoService.getUser(session.id);
      if (u) setWalletUser(u);
    } catch { /* the poller will pick it up */ }
  };

  const handleExchange = async () => {
    if (!canExchange) return;
    setExchanging(true);
    setMsg('');
    try {
      const r = await fetch(`${API_BASE}/wallet/convert`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
        body: JSON.stringify({ fromCurrency: fromCur, toCurrency: toCur, amount: amountNum }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || d.error) {
        setMsgOk(false);
        setMsg(d.error || d.message || 'Exchange failed. Please try again.');
        setConfirmOpen(false);
        return;
      }
      setMsgOk(true);
      setMsg(d.message || `✅ Exchanged ${formatBalance(d.spent ?? spent)} ${labelFor(fromCur, d.spent ?? spent)} → ${formatBalance(d.received ?? received)} ${labelFor(toCur, d.received ?? received)}`);
      if (d.balances && typeof d.balances === 'object') {
        setWalletUser((prev: any) => ({ ...(prev || session || {}), ...d.balances }));
      }
      setAmount('');
      setConfirmOpen(false);
      refreshBalances();
      loadHistory();
    } catch (e: any) {
      setMsgOk(false);
      setMsg(e?.message || 'Exchange failed. Please try again.');
      setConfirmOpen(false);
    } finally {
      setExchanging(false);
    }
  };

  // Grouped rate list for the collapsible section, built purely from
  // the fetched pairs: RP out, coin/ball among themselves, and every
  // pair involving Plusses.
  const rateGroups = useMemo(() => {
    if (!pairs) return [];
    const entries = Object.entries(pairs).map(([k, v]) => {
      const [f, t] = k.split('>');
      return { f, t, ...v };
    }).sort((a, b) => ORDER[a.f] - ORDER[b.f] || ORDER[a.t] - ORDER[b.t]);
    return [
      { title: '🏅 RP Convert', rows: entries.filter(e => e.f === 'reputation_points') },
      { title: '🪙 Coin & Ball Exchange', rows: entries.filter(e => e.f !== 'reputation_points' && e.f !== 'plusses' && e.t !== 'plusses') },
      { title: '➕ Plusses Exchange', rows: entries.filter(e => e.f === 'plusses' || e.t === 'plusses') },
    ].filter(g => g.rows.length > 0);
  }, [pairs]);

  const selectCls = 'w-full min-w-0 bg-[#eff6ff] border border-[#cfe0f5] rounded-xl p-2.5 text-slate-900 text-sm font-bold';

  return (
    <div className="min-h-screen bg-gradient-to-b from-[#f0f7ff] via-[#dbeafe] to-[#f0f7ff] p-4 sm:p-6 overflow-x-hidden">
      <div className="max-w-4xl mx-auto">
        <h1 className="text-xl sm:text-2xl font-black text-[#1e3a8a] mb-2">🔄 Currency Converter</h1>
        <p className="text-sm text-slate-500 mb-2">Exchange RP, Plusses, Coins and Balls</p>
        <div className="flex flex-wrap gap-x-4 gap-y-1 mb-6">
          <Link to="/apps" className="inline-block text-sm font-bold text-blue-700 hover:text-blue-900">← Back to Apps Center</Link>
          <Link to="/wallet" className="inline-block text-sm font-bold text-blue-700 hover:text-blue-900">💰 Wallet</Link>
        </div>

        {/* Balance tiles — live server balances. AP + Taka are locked:
            they never convert. */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-6">
          {CURRENCIES.map(c => (
            <div key={c.key} className="bg-white border border-[#cfe0f5] rounded-2xl p-4 text-center min-w-0">
              <p className="text-xs text-slate-500 truncate">{c.icon} {c.label}</p>
              <p className={`text-xl font-black ${c.color}`}>{formatBalance(balanceOf(c.key))}</p>
            </div>
          ))}
          <div className="bg-slate-100 border border-slate-200 rounded-2xl p-4 text-center min-w-0 opacity-70">
            <p className="text-xs text-slate-500 truncate">🔒 AP</p>
            <p className="text-xl font-black text-slate-500">{formatAp(balanceOf('ap'))}</p>
            <p className="text-[11px] font-bold text-slate-400">Not convertible</p>
          </div>
          <div className="bg-slate-100 border border-slate-200 rounded-2xl p-4 text-center min-w-0 opacity-70">
            <p className="text-xs text-slate-500 truncate">🔒 Taka Balance</p>
            <p className="text-xl font-black text-slate-500">{formatBalance(balanceOf('balance_taka'))}</p>
            <p className="text-[11px] font-bold text-slate-400">Not convertible</p>
          </div>
        </div>

        {msg && (
          <div className={`text-sm text-center mb-4 font-bold p-3 rounded-xl border ${msgOk
            ? 'text-emerald-700 bg-emerald-500/10 border-emerald-500/20'
            : 'text-red-700 bg-red-500/10 border-red-500/20'}`}>{msg}</div>
        )}

        {/* Converter card */}
        <div className="bg-white border border-[#cfe0f5] rounded-2xl p-5 mb-6">
          <h3 className="font-bold text-[#1e3a8a] mb-4">🔄 Exchange Currency</h3>
          {ratesLoading ? (
            <p className="text-slate-500 text-sm text-center py-6">Loading exchange rates…</p>
          ) : ratesError ? (
            <div className="text-center py-6">
              <p className="text-slate-500 text-sm mb-3">Couldn&apos;t load exchange rates — check your connection and try again.</p>
              <div className="flex flex-wrap justify-center gap-2">
                <button onClick={loadRates} className="bg-[#2563eb] text-white font-bold py-2 px-5 rounded-xl text-sm">Retry</button>
                <SupportLink label="Conversion problem? Contact Support" category="Payment" subject="Converter problem" />
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto_1fr] gap-3 items-center">
                <div className="min-w-0">
                  <label className="block text-xs font-bold text-slate-500 mb-1">From</label>
                  <select
                    className={selectCls}
                    value={fromCur}
                    onChange={e => { setFromCur(e.target.value); setMsg(''); }}
                  >
                    {fromOptions.map(c => (
                      <option key={c.key} value={c.key}>
                        {c.icon} {c.label} — {formatBalance(balanceOf(c.key))}
                      </option>
                    ))}
                  </select>
                </div>
                <span className="hidden sm:block text-slate-500 text-lg font-black pt-5">→</span>
                <div className="min-w-0">
                  <label className="block text-xs font-bold text-slate-500 mb-1">To</label>
                  <select
                    className={selectCls}
                    value={toCur}
                    onChange={e => { setToCur(e.target.value); setMsg(''); }}
                  >
                    {toOptions.map(c => (
                      <option key={c.key} value={c.key}>
                        {c.icon} {c.label} — {formatBalance(balanceOf(c.key))}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex gap-2">
                <input
                  className="flex-1 min-w-0 bg-[#eff6ff] border border-[#cfe0f5] rounded-xl p-2.5 text-slate-900 text-sm"
                  type="number"
                  inputMode="numeric"
                  min={0}
                  step={1}
                  placeholder="Enter amount"
                  value={amount}
                  onChange={e => setAmount(e.target.value)}
                />
                <button onClick={setMin} className="shrink-0 bg-[#eff6ff] border border-[#cfe0f5] text-[#2563eb] font-bold px-4 rounded-xl text-sm">Min</button>
                <button onClick={setMax} className="shrink-0 bg-[#eff6ff] border border-[#cfe0f5] text-[#2563eb] font-bold px-4 rounded-xl text-sm">Max</button>
              </div>

              {rate && (
                <div className="bg-[#eff6ff] border border-[#cfe0f5] rounded-xl p-3 text-sm leading-relaxed">
                  <p className="font-bold text-slate-600">
                    Rate: {formatBalance(rate.in)} {labelFor(fromCur, rate.in)} = {formatBalance(rate.out)} {labelFor(toCur, rate.out)}
                    {' · '}Minimum: {formatBalance(minAmount)} {labelFor(fromCur, minAmount)}
                  </p>
                  {amount !== '' && isWhole && amountNum > 0 && (
                    <>
                      <p className="font-black text-[#1e3a8a] mt-1">
                        You will receive: {formatBalance(received)} {labelFor(toCur, received)} {iconFor(toCur)}
                      </p>
                      {leftover > 0 && received > 0 && (
                        <p className="font-bold text-amber-700 text-xs mt-1">
                          {formatBalance(leftover)} {labelFor(fromCur, leftover)} will stay in your balance.
                        </p>
                      )}
                    </>
                  )}
                </div>
              )}

              {warning && <p className="text-xs font-bold text-red-600">⚠️ {warning}</p>}

              <button
                onClick={() => setConfirmOpen(true)}
                disabled={!canExchange}
                className="w-full bg-[#2563eb] disabled:bg-slate-300 disabled:cursor-not-allowed text-white font-black py-3.5 rounded-xl text-base"
              >
                {exchanging ? 'Exchanging…' : '🔄 Exchange'}
              </button>
            </div>
          )}
        </div>

        {/* Exchange rates — collapsed by default */}
        <div className="bg-white border border-[#cfe0f5] rounded-2xl mb-6 overflow-hidden">
          <button
            onClick={() => setRatesOpen(o => !o)}
            className="w-full flex items-center justify-between p-5 font-bold text-[#1e3a8a] text-left"
            aria-expanded={ratesOpen}
          >
            <span>📋 Exchange Rates</span>
            <span className={`inline-block transition-transform duration-200 ${ratesOpen ? 'rotate-180' : ''}`}>▾</span>
          </button>
          {ratesOpen && (
            <div className="px-5 pb-5">
              {ratesLoading ? (
                <p className="text-slate-500 text-sm text-center py-3">Loading exchange rates…</p>
              ) : ratesError ? (
                <div className="text-center py-3">
                  <p className="text-slate-500 text-sm mb-3">Couldn&apos;t load exchange rates.</p>
                  <button onClick={loadRates} className="bg-[#2563eb] text-white font-bold py-2 px-5 rounded-xl text-sm">Retry</button>
                </div>
              ) : (
                <div className="space-y-4">
                  {rateGroups.map(g => (
                    <div key={g.title}>
                      <p className="text-xs font-black text-slate-500 uppercase tracking-wide mb-2">{g.title}</p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {g.rows.map(r => (
                          <div key={`${r.f}>${r.t}`} className="flex items-center justify-between gap-2 bg-[#eff6ff] border border-[#cfe0f5] rounded-xl px-3 py-2 text-sm min-w-0">
                            <span className="font-bold text-slate-700 truncate">{iconFor(r.f)} {formatBalance(r.in)} {labelFor(r.f, r.in)}</span>
                            <span className="text-slate-400 shrink-0">=</span>
                            <span className="font-black text-[#1e3a8a] truncate">{formatBalance(r.out)} {labelFor(r.t, r.out)} {iconFor(r.t)}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                  <p className="text-xs font-bold text-slate-400">🔒 AP and Taka Balance cannot be converted.</p>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Exchange history */}
        <div className="bg-white border border-[#cfe0f5] rounded-2xl p-5">
          <h3 className="font-bold text-[#1e3a8a] mb-4">🕘 Exchange History</h3>
          {historyLoading ? (
            <p className="text-slate-500 text-sm text-center py-3 sm:py-6">Loading exchange history…</p>
          ) : historyError ? (
            <div className="text-center py-3 sm:py-6">
              <p className="text-slate-500 text-sm mb-3">Couldn&apos;t load exchange history — check your connection and try again.</p>
              <div className="flex flex-wrap justify-center gap-2">
                <button onClick={loadHistory} className="bg-[#2563eb] text-white font-bold py-2 px-5 rounded-xl text-sm">Retry</button>
                <SupportLink label="Conversion problem? Contact Support" category="Payment" subject="Converter problem" />
              </div>
            </div>
          ) : history.length === 0 ? (
            <p className="text-slate-500 text-sm text-center py-3 sm:py-6">No exchanges yet</p>
          ) : (
            <div className="space-y-2 max-h-80 overflow-y-auto">
              {history.map(h => (
                <div key={h.id} className="flex items-center justify-between gap-3 bg-[#eff6ff] rounded-xl p-3 min-w-0">
                  <div className="min-w-0">
                    <p className="text-sm text-slate-900 font-bold truncate">
                      {h.note || `${formatBalance(h.amount)} ${labelFor(h.currency, h.amount)} → ${formatBalance(h.toAmount)} ${labelFor(h.toCurrency, h.toAmount)}`}
                    </p>
                    <p className="text-xs text-slate-500">{new Date(h.createdAt).toLocaleString()}</p>
                  </div>
                  <span className="text-sm font-bold text-emerald-600 shrink-0">
                    +{formatBalance(h.toAmount)} {labelFor(h.toCurrency, h.toAmount)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Confirm modal */}
      {confirmOpen && rate && (
        <div className="popup-overlay flex items-center justify-center bg-black/50 p-4" onClick={() => !exchanging && setConfirmOpen(false)}>
          <div
            className="popup-panel bg-white rounded-2xl p-6 w-full max-w-sm shadow-xl"
            onClick={e => e.stopPropagation()}
          >
            <h3 className="font-black text-[#1e3a8a] text-lg mb-3 text-center">Confirm Exchange</h3>
            <p className="text-center text-slate-700 font-bold mb-2">
              Exchange {formatBalance(spent)} {labelFor(fromCur, spent)} {iconFor(fromCur)} → {formatBalance(received)} {labelFor(toCur, received)} {iconFor(toCur)}?
            </p>
            {leftover > 0 && (
              <p className="text-center text-xs font-bold text-amber-700 mb-2">
                {formatBalance(leftover)} {labelFor(fromCur, leftover)} will stay in your balance.
              </p>
            )}
            <p className="text-center text-xs text-slate-500 mb-5">
              Rate: {formatBalance(rate.in)} {labelFor(fromCur, rate.in)} = {formatBalance(rate.out)} {labelFor(toCur, rate.out)} · No fee
            </p>
            <div className="flex gap-3">
              <button
                onClick={() => setConfirmOpen(false)}
                disabled={exchanging}
                className="flex-1 bg-slate-100 border border-slate-200 text-slate-700 font-bold py-3 rounded-xl text-sm disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                onClick={handleExchange}
                disabled={exchanging}
                className="flex-1 bg-[#2563eb] disabled:bg-slate-300 text-white font-black py-3 rounded-xl text-sm"
              >
                {exchanging ? 'Exchanging…' : 'Confirm'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

// Self-wrap like Wallet: a render crash shows the boundary card
// instead of blanking the whole SPA.
const Converter: React.FC = () => (
  <ErrorBoundary>
    <ConverterInner />
  </ErrorBoundary>
);

export default Converter;

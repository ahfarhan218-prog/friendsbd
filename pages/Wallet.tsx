import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { API_BASE, mongoService } from '../services/mongoService';
import { formatBalance } from '../utils/formatNumber';
import { fetchWithTimeout } from '../utils/loadTimeout';
import { ErrorBoundary } from '../components/ErrorBoundary';

// AUDIT-A: an unwrapped JSON.parse at render top threw on a corrupt
// stored session and blanked the whole page (no ErrorBoundary on
// /wallet). Parse defensively; a missing session just hides balances.
const readSession = (): any | null => {
  try { return JSON.parse(localStorage.getItem('user_session') || 'null'); }
  catch { return null; }
};

const WalletInner: React.FC = () => {
  const session = readSession();
  const [txns, setTxns] = useState<any[]>([]);
  const [txnsLoading, setTxnsLoading] = useState(true);
  const [txnsError, setTxnsError] = useState(false);
  // FIX-06: the wallet used to render balances from `user_session` — a
  // copy frozen at login and never re-synced — while Profile renders the
  // fresh server record, so Wallet showed 0 AP after AP was earned
  // server-side. The ONE source of truth is the server `ap` field
  // (M11); this page now listens to the live server record and only
  // falls back to the session copy before the first poll returns.
  const [walletUser, setWalletUser] = useState<any>(null);
  const bal = walletUser || session;
  const [method, setMethod] = useState('bkash');
  const [amount, setAmount] = useState('');
  const [fromCur, setFromCur] = useState('taka');
  const [toCur, setToCur] = useState('goldenCoins');
  const [convAmount, setConvAmount] = useState('');
  const [msg, setMsg] = useState('');
  const [loading, setLoading] = useState(false);
  const token = localStorage.getItem('auth_token');

  const loadTxns = async () => {
    setTxnsLoading(true);
    setTxnsError(false);
    try {
      // AUDIT-A: raw fetch, no deadline, silent catch — a hung/failed
      // load left a permanent false "No transactions yet". 8s deadline
      // (FIX-21 fetchWithTimeout) + a real error/retry state instead.
      const r = await fetchWithTimeout(`${API_BASE}/wallet/transactions`, { headers: { 'Authorization': `Bearer ${token}` } });
      if (r.ok) setTxns(await r.json());
      else setTxnsError(true);
    } catch (_) { setTxnsError(true); }
    finally { setTxnsLoading(false); }
  };

  useEffect(() => { loadTxns(); }, []);

  useEffect(() => {
    if (!session?.id) return;
    const unsub = mongoService.listenUser(session.id, (u) => { if (u) setWalletUser(u); });
    return () => unsub();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // WALLET AUDIT E18 (2026-12-10): convert rates were never shown
  // before confirming — and the pairs are lossy (taka→golden 10:1,
  // golden→taka 5:1, taka→AP 1:1, AP→taka 100:1). The server worker
  // is adding GET /api/wallet/rates in parallel; until it exists the
  // rates below are the static values from server/routes/wallet.js
  // (the authority — do not change them here, change the server).
  const STATIC_RATES: Record<string, { in: number; out: number }> = {
    takaToGolden: { in: 10, out: 1 },
    goldenToTaka: { in: 5, out: 1 },
    takaToAp: { in: 1, out: 1 },
    apToTaka: { in: 100, out: 1 },
  };
  const [rates, setRates] = useState<Record<string, { in: number; out: number }>>(STATIC_RATES);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const r = await fetchWithTimeout(`${API_BASE}/wallet/rates`, { headers: { 'Authorization': `Bearer ${token}` } });
        if (!r.ok) return;
        const d = await r.json();
        if (!cancelled && d && typeof d === 'object') {
          const next = { ...STATIC_RATES };
          for (const k of Object.keys(STATIC_RATES)) {
            if (d[k] && typeof d[k].in === 'number' && typeof d[k].out === 'number') next[k] = d[k];
          }
          setRates(next);
        }
      } catch { /* endpoint not deployed yet — the static rates stand */ }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // WALLET AUDIT M10: balances only refreshed via the 5s poller after
  // a convert/deposit, so a successful action could show a stale
  // balance. Re-fetch the live server record immediately on success.
  const refreshBalances = async () => {
    if (!session?.id) return;
    try {
      const u = await mongoService.getUser(session.id);
      if (u) setWalletUser(u);
    } catch { /* the poller will pick it up */ }
  };

  const handleDeposit = async () => {
    if (!amount || Number(amount) < 10) { setMsg('Minimum deposit 10 taka'); return; }
    setMsg(''); setLoading(true);
    try {
      const r = await fetch(`${API_BASE}/wallet/deposit`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
        body: JSON.stringify({ method, amount: Number(amount) })
      });
      const d = await r.json();
      setMsg(d.message || (d.error || 'Failed'));
      if (r.ok) { loadTxns(); refreshBalances(); setAmount(''); }
    } catch (e: any) { setMsg(e.message); }
    finally { setLoading(false); }
  };

  const handleConvert = async () => {
    if (!convAmount || Number(convAmount) <= 0) { setMsg('Invalid amount'); return; }
    setMsg(''); setLoading(true);
    try {
      const r = await fetch(`${API_BASE}/wallet/convert`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
        body: JSON.stringify({ fromCurrency: fromCur, toCurrency: toCur, amount: Number(convAmount) })
      });
      const d = await r.json();
      setMsg(d.message || (d.error || 'Failed'));
      if (r.ok) { loadTxns(); refreshBalances(); setConvAmount(''); }
    } catch (e: any) { setMsg(e.message); }
    finally { setLoading(false); }
  };

  // Convert-rate display (E18): label + rate for the selected pair,
  // plus the reverse rate so the loss on a round trip is visible.
  const CUR_LABEL: Record<string, string> = { taka: 'taka', goldenCoins: 'Golden Coin', ap: 'AP' };
  const rateKey = fromCur === 'taka' && toCur === 'goldenCoins' ? 'takaToGolden'
    : fromCur === 'goldenCoins' && toCur === 'taka' ? 'goldenToTaka'
    : fromCur === 'taka' && toCur === 'ap' ? 'takaToAp'
    : fromCur === 'ap' && toCur === 'taka' ? 'apToTaka' : '';
  const rate = rateKey ? rates[rateKey] : null;
  const reverseRate = rateKey ? rates[
    rateKey === 'takaToGolden' ? 'goldenToTaka'
    : rateKey === 'goldenToTaka' ? 'takaToGolden'
    : rateKey === 'takaToAp' ? 'apToTaka' : 'takaToAp'
  ] : null;

  return (
    <div className="min-h-screen bg-gradient-to-b from-[#f0f7ff] via-[#dbeafe] to-[#f0f7ff] p-4 sm:p-6 overflow-x-hidden">
      <div className="max-w-4xl mx-auto">
        <h1 className="text-xl sm:text-2xl font-black text-slate-900 mb-2">💰 Wallet</h1>
        <p className="text-sm text-slate-500 mb-2">Deposit, convert, and track transactions</p>
        {/* WALLET AUDIT M2: the page had no way back to Profile. */}
        <Link to="/profile" className="inline-block text-sm font-bold text-blue-700 hover:text-blue-900 mb-6">← Back to Profile</Link>

        {session && (
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 mb-6">
            <div className="bg-white border border-blue-100 rounded-2xl p-4 text-center">
              <p className="text-xs text-slate-500">Taka</p>
              <p className="text-xl font-black text-slate-900">{formatBalance((bal as any).balance_taka || 0)}</p>
            </div>
            <div className="bg-white border border-blue-100 rounded-2xl p-4 text-center">
              <p className="text-xs text-slate-500">Golden Coins</p>
              <p className="text-xl font-black text-amber-600">{formatBalance(bal?.goldenCoins || 0)}</p>
            </div>
            <div className="bg-white border border-blue-100 rounded-2xl p-4 text-center">
              <p className="text-xs text-slate-500">AP</p>
              <p className="text-xl font-black text-blue-600">{formatBalance(bal?.ap || 0)}</p>
            </div>
            <div className="bg-white border border-blue-100 rounded-2xl p-4 text-center">
              <p className="text-xs text-slate-500">Silver Points</p>
              <p className="text-xl font-black text-slate-600">{formatBalance(bal?.silverPoints || 0)}</p>
            </div>
            {/* WALLET AUDIT M1 (2026-12-10): /wallet showed only 4 of
                the 13 balances. The missing spendable ones are shown
                here from the same live server record. Magic Points is
                deliberately NOT shown — it is a dead field with no earn
                and no spend path, and is being removed, not displayed. */}
            <div className="bg-white border border-blue-100 rounded-2xl p-4 text-center">
              <p className="text-xs text-slate-500">RP</p>
              <p className="text-xl font-black text-violet-600">{formatBalance(bal?.reputation_points || 0)}</p>
            </div>
            <div className="bg-white border border-blue-100 rounded-2xl p-4 text-center">
              <p className="text-xs text-slate-500">Profile Points</p>
              <p className="text-xl font-black text-emerald-600">{formatBalance(bal?.points || 0)}</p>
            </div>
            <div className="bg-white border border-blue-100 rounded-2xl p-4 text-center">
              <p className="text-xs text-slate-500">Color Balls</p>
              <p className="text-xl font-black text-rose-600">{formatBalance(bal?.colorBalls || 0)}</p>
            </div>
            <div className="bg-white border border-blue-100 rounded-2xl p-4 text-center">
              <p className="text-xs text-slate-500">Plusses</p>
              <p className="text-xl font-black text-orange-600">{formatBalance(bal?.plusses || 0)}</p>
            </div>
            <div className="bg-white border border-blue-100 rounded-2xl p-4 text-center">
              <p className="text-xs text-slate-500">Golden Balls</p>
              <p className="text-xl font-black text-yellow-600">{formatBalance(bal?.goldenBalls || 0)}</p>
            </div>
            <div className="bg-white border border-blue-100 rounded-2xl p-4 text-center">
              <p className="text-xs text-slate-500">Total AP</p>
              <p className="text-xl font-black text-sky-600">{formatBalance(bal?.totalAp || 0)}</p>
            </div>
          </div>
        )}

        {msg && <div className="text-sm text-center mb-4 font-bold text-slate-700 bg-blue-500/10 p-3 rounded-xl border border-blue-500/20">{msg}</div>}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mb-6">
          <div className="bg-white border border-blue-100 rounded-2xl p-5">
            <h3 className="font-bold text-slate-900 mb-4">💳 Deposit Taka</h3>
            <div className="space-y-3">
              <select className="w-full bg-[#eff6ff] border border-[#cfe0f5] rounded-xl p-2.5 text-slate-900 text-sm" value={method} onChange={e => setMethod(e.target.value)}>
                <option value="bkash">📱 bKash</option>
                <option value="nagad">📱 Nagad</option>
                <option value="rocket">🚀 Rocket</option>
              </select>
              <input className="w-full bg-[#eff6ff] border border-[#cfe0f5] rounded-xl p-2.5 text-slate-900 text-sm" type="number" placeholder="Amount (min 10 taka)" value={amount} onChange={e => setAmount(e.target.value)} />
              <button onClick={handleDeposit} disabled={loading} className="w-full bg-gradient-to-r from-emerald-600 to-teal-600 text-white font-bold py-3 rounded-xl text-sm">{loading ? 'Processing...' : 'Deposit'}</button>
            </div>
          </div>

          <div className="bg-white border border-blue-100 rounded-2xl p-5">
            <h3 className="font-bold text-slate-900 mb-4">🔄 Convert Currency</h3>
            <div className="space-y-3">
              <div className="flex gap-3">
                <select className="flex-1 bg-[#eff6ff] border border-[#cfe0f5] rounded-xl p-2.5 text-slate-900 text-sm" value={fromCur} onChange={e => setFromCur(e.target.value)}>
                  <option value="taka">Taka</option>
                  <option value="goldenCoins">Golden Coins</option>
                  <option value="ap">AP</option>
                </select>
                <span className="text-slate-500 self-center">→</span>
                <select className="flex-1 bg-[#eff6ff] border border-[#cfe0f5] rounded-xl p-2.5 text-slate-900 text-sm" value={toCur} onChange={e => setToCur(e.target.value)}>
                  <option value="taka">Taka</option>
                  <option value="goldenCoins">Golden Coins</option>
                  <option value="ap">AP</option>
                </select>
              </div>
              <input className="w-full bg-[#eff6ff] border border-[#cfe0f5] rounded-xl p-2.5 text-slate-900 text-sm" type="number" placeholder="Amount" value={convAmount} onChange={e => setConvAmount(e.target.value)} />
              {fromCur === toCur ? (
                <p className="text-xs font-bold text-slate-500">Pick two different currencies to convert.</p>
              ) : rate ? (
                <div className="bg-[#eff6ff] border border-[#cfe0f5] rounded-xl p-3 text-xs leading-relaxed">
                  <p className="font-black text-slate-900">Rate: {rate.in} {CUR_LABEL[fromCur]} → {rate.out} {CUR_LABEL[toCur]}</p>
                  {reverseRate && (
                    <p className="font-bold text-amber-700 mt-1">⚠️ Lossy: converting back costs {reverseRate.in} {CUR_LABEL[toCur]} for {reverseRate.out} {CUR_LABEL[fromCur]} — a round trip loses value.</p>
                  )}
                </div>
              ) : null}
              <button onClick={handleConvert} disabled={loading} className="w-full bg-gradient-to-r from-blue-600 to-blue-600 text-white font-bold py-3 rounded-xl text-sm">Convert</button>
            </div>
          </div>
        </div>

        <div className="bg-white border border-blue-100 rounded-2xl p-5">
          <h3 className="font-bold text-slate-900 mb-4">📋 Transaction History</h3>
          {txnsLoading ? (
            <p className="text-slate-500 text-sm text-center py-3 sm:py-6">Loading transactions…</p>
          ) : txnsError ? (
            <div className="text-center py-3 sm:py-6">
              <p className="text-slate-500 text-sm mb-3">Couldn&apos;t load transactions — check your connection and try again.</p>
              <button onClick={loadTxns} className="bg-blue-600 text-white font-bold py-2 px-5 rounded-xl text-sm">Retry</button>
            </div>
          ) : txns.length === 0 ? <p className="text-slate-500 text-sm text-center py-3 sm:py-6">No transactions yet</p> : (
            <div className="space-y-2 max-h-80 overflow-y-auto">
              {txns.map(t => (
                <div key={t.id} className="flex items-center justify-between bg-[#eff6ff] rounded-xl p-3">
                  <div>
                    <p className="text-sm text-slate-900 font-bold">{t.type} {t.method !== 'system' && `via ${t.method}`}</p>
                    <p className="text-xs text-slate-500">{new Date(t.createdAt).toLocaleString()}</p>
                  </div>
                  <span className={`text-sm font-bold ${t.status === 'completed' ? 'text-emerald-600' : t.status === 'pending' ? 'text-amber-600' : 'text-red-600'}`}>
                    {t.status === 'completed' ? '+' : ''}{t.amount} {t.currency}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

// AUDIT-A: /wallet had no ErrorBoundary (App.tsx only wraps Profile +
// the cricket pages), so any render error blanked the whole SPA. The
// page now self-wraps: a crash shows the boundary's message + Try again
// card instead of a white page.
const Wallet: React.FC = () => (
  <ErrorBoundary>
    <WalletInner />
  </ErrorBoundary>
);

export default Wallet;

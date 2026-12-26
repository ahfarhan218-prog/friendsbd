import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { API_BASE, mongoService } from '../services/mongoService';
import { formatAp, formatBalance } from '../utils/formatNumber';
import { fetchWithTimeout } from '../utils/loadTimeout';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { SupportLink } from '../components/SupportLink';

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

  return (
    <div className="min-h-screen bg-gradient-to-b from-[#f0f7ff] via-[#dbeafe] to-[#f0f7ff] p-4 sm:p-6 overflow-x-hidden">
      <div className="max-w-4xl mx-auto">
        <h1 className="text-xl sm:text-2xl font-black text-slate-900 mb-2">💰 Wallet</h1>
        <p className="text-sm text-slate-500 mb-2">Deposit, track transactions, and open the Currency Converter</p>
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
              <p className="text-xl font-black text-blue-600">{formatAp(bal?.ap || 0)}</p>
            </div>
            <div className="bg-white border border-blue-100 rounded-2xl p-4 text-center">
              <p className="text-xs text-slate-500">Silver Points</p>
              <p className="text-xl font-black text-slate-600">{formatBalance(bal?.silverPoints || 0)}</p>
            </div>
            {/* WALLET AUDIT M1 (2026-12-10): /wallet showed only 4 of
                the balances. The missing spendable ones are shown here
                from the same live server record. */}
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
              <p className="text-xl font-black text-sky-600">{formatAp(bal?.totalAp || 0)}</p>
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
              <div className="text-center">
                <SupportLink label="Deposit problem? Contact Support" category="Payment" subject="Deposit problem" />
              </div>
            </div>
          </div>

          {/* Currency Converter (2026-12-13): conversion moved to its
              own /converter page (RP/Plusses/Coins/Balls; AP + Taka
              never convert) — this card is only a link there. */}
          <Link to="/converter" className="block bg-white border border-blue-100 rounded-2xl p-5 hover:border-blue-300 transition-colors">
            <h3 className="font-bold text-slate-900 mb-2">🔄 Currency Converter</h3>
            <p className="text-sm text-slate-500 mb-4">Exchange RP, Plusses, Coins and Balls</p>
            <span className="block w-full text-center bg-gradient-to-r from-blue-600 to-blue-600 text-white font-bold py-3 rounded-xl text-sm">Open Converter →</span>
          </Link>
        </div>

        <div className="bg-white border border-blue-100 rounded-2xl p-5">
          <h3 className="font-bold text-slate-900 mb-4">📋 Transaction History</h3>
          {txnsLoading ? (
            <p className="text-slate-500 text-sm text-center py-3 sm:py-6">Loading transactions…</p>
          ) : txnsError ? (
            <div className="text-center py-3 sm:py-6">
              <p className="text-slate-500 text-sm mb-3">Couldn&apos;t load transactions — check your connection and try again.</p>
              <div className="flex flex-wrap justify-center gap-2">
                <button onClick={loadTxns} className="bg-blue-600 text-white font-bold py-2 px-5 rounded-xl text-sm">Retry</button>
                <SupportLink label="Need help? Open Support" category="Payment" subject="Transaction history problem" />
              </div>
            </div>
          ) : txns.length === 0 ? (
            <div className="text-center py-3 sm:py-6">
              <p className="text-slate-500 text-sm mb-3">No transactions yet</p>
              <SupportLink label="Deposit missing? Contact Support" category="Payment" subject="Deposit problem" />
            </div>
          ) : (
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

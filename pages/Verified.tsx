import React, { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { API_BASE, getAuthHeaders } from '../services/mongoService';
import { triggerToast } from '../components/NotificationToast';
import { VerifiedTick } from '../components/VerifiedTick';

// Verified app (2026-12-13) — Apps Center Store → Verified.
// Blue Tick: apply (Admin approval, NO expiry) or buy 50 RP / ৳30 (30 days).
// Gold Tick: buy 100 RP / ৳50 (30 days), higher value.
// Prices/status come from GET /api/verified/me — server is the truth.
interface TickStatus {
  tick: 'blue' | 'gold' | null;
  blueApplied: boolean;
  blueSince: number | null;
  bought: { type: 'blue' | 'gold'; since: number | null; expiresAt: number } | null;
  application: { status: string; reason: string; appliedAt: number | null; reviewedAt: number | null; rejectReason: string } | null;
  removed: { at: number; reason: string } | null;
  prices: { blue: { rp: number; taka: number }; gold: { rp: number; taka: number } };
  durationDays: number;
  balances: { rp: number; taka: number };
}

const fmtDate = (ts?: number | null) =>
  ts ? new Date(ts).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';

const Verified: React.FC = () => {
  const navigate = useNavigate();
  const [status, setStatus] = useState<TickStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<{ tick: 'blue' | 'gold'; currency: 'rp' | 'taka' } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`${API_BASE}/verified/me`, { headers: getAuthHeaders() });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not load your verified status.');
      setStatus(data);
    } catch (e: any) {
      setError(e.message || 'Could not load your verified status.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const toast = (message: string) =>
    triggerToast({ id: 'verified-' + Date.now(), type: 'SYSTEM', message, senderId: 'system', senderName: 'System', senderAvatar: '', timestamp: Date.now(), isRead: false } as any);

  const apply = async () => {
    if (busy) return;
    setBusy('apply');
    try {
      const res = await fetch(`${API_BASE}/verified/apply`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        body: JSON.stringify({ reason: reason.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Application failed.');
      setStatus(data);
      setReason('');
      toast('✔️ Blue Tick application sent — an Admin will review it.');
    } catch (e: any) {
      toast(e.message || 'Application failed.');
    } finally {
      setBusy(null);
    }
  };

  const buy = async () => {
    if (!confirm || busy) return;
    setBusy('buy');
    try {
      const res = await fetch(`${API_BASE}/verified/buy`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        body: JSON.stringify(confirm),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Purchase failed.');
      setStatus(data);
      setConfirm(null);
      toast(`✔️ ${confirm.tick === 'gold' ? 'Gold' : 'Blue'} Tick active until ${fmtDate(data.expiresAt)}.`);
    } catch (e: any) {
      toast(e.message || 'Purchase failed.');
    } finally {
      setBusy(null);
    }
  };

  const prices = status?.prices || { blue: { rp: 50, taka: 30 }, gold: { rp: 100, taka: 50 } };
  const app = status?.application;

  return (
    <div className="min-h-screen bg-[#f0f7ff] pb-24">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 pt-5 space-y-4">
        <header className="bg-white border border-[#cfe0f5] rounded-[20px] p-5 sm:p-6">
          <div className="flex items-start gap-4">
            <button onClick={() => navigate('/apps')} className="w-10 h-10 shrink-0 rounded-xl bg-[#f0f7ff] border border-[#cfe0f5] text-[#1e3a8a] font-black" aria-label="Back to Apps Center">←</button>
            <div className="min-w-0">
              <h1 className="text-xl sm:text-2xl font-black text-[#1e3a8a]">✔️ Get Verified</h1>
              <p className="text-sm text-slate-500 mt-1">Blue Tick by application or purchase. Gold Tick is the premium tick.</p>
              {status && (
                <p className="text-sm font-bold text-slate-600 mt-2">
                  Your balance: {status.balances.rp} RP · ৳{status.balances.taka}
                </p>
              )}
            </div>
          </div>
          {status?.tick && (
            <div className={`mt-4 rounded-xl border px-4 py-3 flex items-center gap-2 flex-wrap ${status.tick === 'gold' ? 'bg-amber-50 border-amber-200 text-amber-800' : 'bg-blue-50 border-blue-200 text-blue-800'}`}>
              <VerifiedTick tick={status.tick} size={20} />
              <span className="font-black">{status.tick === 'gold' ? 'Gold Tick active' : 'Blue Tick active'}</span>
              <span className="text-sm font-bold">
                {status.tick === 'blue' && status.blueApplied && !status.bought
                  ? '· No expiry'
                  : status.bought
                    ? `· Expires ${fmtDate(status.bought.expiresAt)}`
                    : ''}
                {status.tick === 'gold' && status.blueApplied ? ' · Blue Tick (no expiry) stays under it' : ''}
              </span>
            </div>
          )}
          {status?.removed && !status.tick && (
            <p className="mt-4 text-sm font-bold text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-4 py-3">
              ⚠️ Your tick was removed on {fmtDate(status.removed.at)}. Reason: {status.removed.reason}
            </p>
          )}
        </header>

        {loading ? (
          <div className="bg-white border border-[#cfe0f5] rounded-[20px] p-8 text-center text-slate-500 font-bold">Loading…</div>
        ) : error ? (
          <div className="bg-white border border-[#cfe0f5] rounded-[20px] p-8 text-center">
            <p className="text-rose-600 font-bold mb-3">{error}</p>
            <button onClick={load} className="px-5 py-2.5 rounded-xl bg-[#2563eb] text-white font-black">Retry</button>
          </div>
        ) : (
          <>
            <div className="grid sm:grid-cols-2 gap-4">
              {/* Blue */}
              <section className="bg-white border border-[#cfe0f5] rounded-[20px] p-5">
                <div className="flex items-center gap-2">
                  <VerifiedTick tick="blue" size={26} />
                  <h2 className="text-lg font-black text-[#1e3a8a]">Blue Tick</h2>
                </div>
                <p className="text-sm text-slate-500 mt-2">Apply and get approved by an Admin — that Blue Tick has <b>no expiry date</b>. Or buy it for {status?.durationDays || 30} days.</p>

                {status?.blueApplied ? (
                  <p className="mt-4 text-sm font-bold text-blue-700 bg-blue-50 border border-blue-200 rounded-xl px-3 py-2">
                    ✔️ Approved Blue Tick — no expiry{status.blueSince ? ` (since ${fmtDate(status.blueSince)})` : ''}.
                  </p>
                ) : app?.status === 'pending' ? (
                  <p className="mt-4 text-sm font-bold text-amber-700 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">
                    ⏳ Application pending Admin review (sent {fmtDate(app.appliedAt)}).
                  </p>
                ) : (
                  <div className="mt-4 space-y-2">
                    {app?.status === 'rejected' && (
                      <p className="text-sm font-bold text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">
                        Last application was rejected{app.rejectReason ? `: ${app.rejectReason}` : ''}. You can apply again.
                      </p>
                    )}
                    <textarea
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                      placeholder="Why should you get the Blue Tick?"
                      maxLength={500}
                      rows={3}
                      className="w-full rounded-xl border border-[#cfe0f5] bg-[#f0f7ff] px-3 py-2 text-sm outline-none focus:border-[#2563eb]"
                    />
                    <button
                      onClick={apply}
                      disabled={busy !== null || reason.trim().length < 10}
                      className="w-full py-2.5 rounded-xl bg-[#2563eb] text-white font-black disabled:opacity-50"
                    >
                      {busy === 'apply' ? 'Sending…' : 'Apply for Blue Tick (Free)'}
                    </button>
                  </div>
                )}

                <div className="mt-4 pt-4 border-t border-[#cfe0f5]">
                  <p className="text-sm font-black text-slate-700 mb-2">Or buy for {status?.durationDays || 30} days</p>
                  <div className="grid grid-cols-2 gap-2">
                    <button onClick={() => setConfirm({ tick: 'blue', currency: 'rp' })} disabled={busy !== null || status?.blueApplied} className="py-2.5 rounded-xl border border-blue-200 bg-blue-50 text-blue-700 font-black disabled:opacity-50">
                      {prices.blue.rp} RP
                    </button>
                    <button onClick={() => setConfirm({ tick: 'blue', currency: 'taka' })} disabled={busy !== null || status?.blueApplied} className="py-2.5 rounded-xl border border-blue-200 bg-blue-50 text-blue-700 font-black disabled:opacity-50">
                      ৳{prices.blue.taka}
                    </button>
                  </div>
                  {status?.bought?.type === 'blue' && (
                    <p className="text-xs text-slate-500 mt-2">Bought Blue expires {fmtDate(status.bought.expiresAt)}. Buying again extends it.</p>
                  )}
                </div>
              </section>

              {/* Gold */}
              <section className="bg-white border border-amber-200 rounded-[20px] p-5">
                <div className="flex items-center gap-2">
                  <VerifiedTick tick="gold" size={26} />
                  <h2 className="text-lg font-black text-amber-700">Gold Tick</h2>
                  <span className="text-[11px] font-black uppercase tracking-wide bg-amber-100 text-amber-700 border border-amber-200 rounded-full px-2 py-0.5">Premium</span>
                </div>
                <p className="text-sm text-slate-500 mt-2">The higher-value tick. Buy it for {status?.durationDays || 30} days with RP or Taka Balance.</p>
                <p className="text-xs text-slate-400 mt-1">Gold Tick members get 50% off site purchases.</p>
                <div className="grid grid-cols-2 gap-2 mt-4">
                  <button onClick={() => setConfirm({ tick: 'gold', currency: 'rp' })} disabled={busy !== null} className="py-2.5 rounded-xl bg-amber-500 text-white font-black disabled:opacity-50">
                    {prices.gold.rp} RP
                  </button>
                  <button onClick={() => setConfirm({ tick: 'gold', currency: 'taka' })} disabled={busy !== null} className="py-2.5 rounded-xl bg-amber-500 text-white font-black disabled:opacity-50">
                    ৳{prices.gold.taka}
                  </button>
                </div>
                {status?.bought?.type === 'gold' && (
                  <p className="text-xs text-slate-500 mt-2">Gold Tick expires {fmtDate(status.bought.expiresAt)}. Buying again extends it.</p>
                )}
              </section>
            </div>

            <section className="bg-white border border-[#cfe0f5] rounded-[20px] p-5">
              <h2 className="text-lg font-black text-[#1e3a8a] mb-3">Verified perks</h2>
              <ul className="space-y-2 text-sm text-slate-600 font-medium">
                <li>✔️ Tick next to your name in shouts, forum posts, profile and member lists</li>
                <li>🪪 Verified card on your profile</li>
                <li>🏷️ “Verified” tag on your forum posts</li>
                <li>🏪 “Verified Seller” on your Marketplace listings</li>
              </ul>
              <p className="text-xs text-slate-400 mt-3">Gold Tick: 50% off site purchases.</p>
            </section>

            <section className="bg-white border border-[#cfe0f5] rounded-[20px] p-5">
              <h2 className="text-lg font-black text-[#1e3a8a] mb-3">Rules</h2>
              <ul className="space-y-2 text-sm text-slate-600 font-medium">
                <li>• Approved Blue Tick has no expiry date. Bought ticks expire after {status?.durationDays || 30} days.</li>
                <li>• If you break the rules, an Admin can remove your tick with a warning.</li>
                <li>• Gold Tick shows above Blue. An approved Blue Tick stays under it and returns when Gold expires.</li>
              </ul>
            </section>
          </>
        )}
      </div>

      {confirm && (
        <div className="popup-overlay bg-black/50 flex items-end sm:items-center justify-center p-4" onClick={() => busy === null && setConfirm(null)}>
          <div className="popup-panel bg-white rounded-[20px] w-full max-w-sm p-5" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center gap-2">
              <VerifiedTick tick={confirm.tick} size={24} />
              <h3 className="text-lg font-black text-[#1e3a8a]">Buy {confirm.tick === 'gold' ? 'Gold' : 'Blue'} Tick?</h3>
            </div>
            <p className="text-sm text-slate-600 mt-2">
              {confirm.currency === 'rp' ? `${prices[confirm.tick].rp} RP` : `৳${prices[confirm.tick].taka}`} will be deducted from your balance. The tick lasts {status?.durationDays || 30} days
              {status?.bought?.type === confirm.tick ? ' and extends your current expiry' : ''}.
            </p>
            <div className="grid grid-cols-2 gap-2 mt-4">
              <button onClick={() => setConfirm(null)} disabled={busy !== null} className="py-2.5 rounded-xl border border-[#cfe0f5] font-black text-slate-600 disabled:opacity-50">Cancel</button>
              <button onClick={buy} disabled={busy !== null} className={`py-2.5 rounded-xl text-white font-black disabled:opacity-50 ${confirm.tick === 'gold' ? 'bg-amber-500' : 'bg-[#2563eb]'}`}>
                {busy === 'buy' ? 'Buying…' : 'Confirm'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default Verified;

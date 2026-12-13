import React, { useState, useEffect } from 'react';
import { API_BASE } from '../services/mongoService';
import { referralsApi } from '../services/siteFeatures';

const Referrals: React.FC = () => {
  const session = JSON.parse(localStorage.getItem('user_session') || 'null');
  const [refs, setRefs] = useState<any[]>([]);
  const [code, setCode] = useState('');
  const [msg, setMsg] = useState('');
  const token = localStorage.getItem('auth_token');
  // ── 47 site features: contract referral summary (GET /referrals/mine) ──
  const [mine, setMine] = useState<{ code: string; invitedCount: number; earnedPoints: number } | null>(null);

  const loadRefs = async () => {
    try {
      const r = await fetch(`${API_BASE}/referrals/my`, { headers: { 'Authorization': `Bearer ${token}` } });
      if (r.ok) setRefs(await r.json());
    } catch (_) {}
    referralsApi.mine().then(setMine).catch(() => {});
  };

  useEffect(() => { loadRefs(); }, []);

  const claimReferral = async () => {
    if (!code.trim()) return;
    setMsg('');
    try {
      const r = await fetch(`${API_BASE}/referrals/claim`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
        body: JSON.stringify({ code: code.trim() })
      });
      const d = await r.json();
      setMsg(d.message || (d.error || 'Failed'));
      if (r.ok) { setCode(''); loadRefs(); }
    } catch (e: any) { setMsg(e.message); }
  };

  const referralLink = session ? `${window.location.origin}/signup?ref=${session.id}` : '';

  return (
    <div className="min-h-screen bg-gradient-to-b from-[#f0f7ff] via-[#f0f7ff] to-[#f0f7ff] p-4 sm:p-6 overflow-x-hidden">
      <div className="max-w-4xl mx-auto">
        <h1 className="text-xl sm:text-2xl font-black text-slate-900 mb-2">🤝 Referrals</h1>
        <p className="text-sm text-slate-900/40 mb-6">Invite friends and earn rewards together</p>

        {msg && <div className="text-sm text-center mb-4 font-bold text-slate-900/80 bg-blue-500/10 p-3 rounded-xl border border-blue-500/20">{msg}</div>}

        {/* Contract referral summary (47 site features) */}
        {mine && (
          <div className="grid grid-cols-3 gap-3 mb-6">
            <div className="bg-white border border-[#cfe0f5] rounded-2xl p-4 text-center">
              <p className="text-xs font-black uppercase tracking-wider text-slate-500">Your Code</p>
              <p className="text-base font-black text-blue-700 truncate mt-1">{mine.code || '—'}</p>
            </div>
            <div className="bg-white border border-[#cfe0f5] rounded-2xl p-4 text-center">
              <p className="text-xs font-black uppercase tracking-wider text-slate-500">Invited</p>
              <p className="text-base font-black text-slate-900 mt-1">{mine.invitedCount ?? 0}</p>
            </div>
            <div className="bg-white border border-[#cfe0f5] rounded-2xl p-4 text-center">
              <p className="text-xs font-black uppercase tracking-wider text-slate-500">Earned</p>
              <p className="text-base font-black text-amber-700 mt-1">+{mine.earnedPoints ?? 0} pts</p>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mb-6">
          <div className="bg-white border border-[#cfe0f5] rounded-2xl p-5">
            <h3 className="font-bold text-slate-900 mb-3">🔗 Your Referral Link</h3>
            {session ? (
              <>
                <div className="bg-white border border-[#cfe0f5] rounded-xl p-3 text-sm text-slate-900/60 break-all mb-3">{referralLink}</div>
                <button onClick={() => { navigator.clipboard.writeText(referralLink); setMsg('✅ Link copied!'); }} className="w-full bg-blue-600 text-white font-bold py-2.5 rounded-xl text-sm">Copy Link</button>
              </>
            ) : <p className="text-slate-900/40 text-sm">Login to get your referral link</p>}
          </div>

          <div className="bg-white border border-[#cfe0f5] rounded-2xl p-5">
            <h3 className="font-bold text-slate-900 mb-3">🎁 Claim Referral</h3>
            <p className="text-xs text-slate-900/40 mb-3">Enter the referral code of the person who referred you</p>
            <div className="flex gap-3">
              <input className="flex-1 bg-white border border-[#cfe0f5] rounded-xl p-2.5 text-slate-900 text-sm" placeholder="Referral code" value={code} onChange={e => setCode(e.target.value)} />
              <button onClick={claimReferral} className="bg-emerald-600 text-white font-bold px-4 py-2.5 rounded-xl text-sm">Claim</button>
            </div>
          </div>
        </div>

        <div className="bg-white border border-[#cfe0f5] rounded-2xl p-5">
          <h3 className="font-bold text-slate-900 mb-4">📊 Your Referrals</h3>
          {refs.length === 0 ? (
            <div className="text-center py-5 sm:py-10 text-slate-900/60">
              <p className="text-4xl mb-2">🤝</p>
              <p className="font-bold">No referrals yet</p>
              <p className="text-xs mt-1">Share your referral link to start earning!</p>
            </div>
          ) : (
            <div className="space-y-2">
              {refs.map(r => (
                <div key={r.id} className="flex items-center justify-between bg-white rounded-xl p-3">
                  <span className="text-sm text-slate-900">{r.referredName || 'New User'}</span>
                  <span className={`text-xs font-bold px-2 py-1 rounded-full ${r.status === 'verified' ? 'bg-emerald-500/10 text-emerald-600' : r.status === 'rewarded' ? 'bg-blue-500/10 text-blue-600' : 'bg-amber-500/10 text-amber-600'}`}>{r.status}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="bg-white border border-[#cfe0f5] rounded-2xl p-5 mt-4">
          <h3 className="font-bold text-slate-900 mb-3">🎯 Rewards</h3>
          <div className="grid grid-cols-2 gap-3 text-sm">
            <div className="bg-white rounded-xl p-3">
              <p className="text-amber-600 font-bold">You (Referrer)</p>
              {/* WALLET AUDIT E19 (2026-12-10): the server pays +100 /
                  +50 Points only, no coins (server/routes/referrals.js).
                  The old copy promised 2× points plus phantom coins. */}
              <p className="text-slate-900/60 text-xs mt-1">+100 Points</p>
            </div>
            <div className="bg-white rounded-xl p-3">
              <p className="text-emerald-600 font-bold">Friend (Referred)</p>
              <p className="text-slate-900/60 text-xs mt-1">+50 Points</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default Referrals;

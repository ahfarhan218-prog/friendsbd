import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { User } from '../types';
import { API_BASE, getAuthHeaders } from '../services/mongoService';
import { shopApi, sfErr } from '../services/siteFeatures';
import { triggerToast } from '../components/NotificationToast';

const Rewards: React.FC = () => {
  const navigate = useNavigate();
  const [user, setUser] = useState<User | null>(null);
  const [activeTab, setActiveTab] = useState<'earn' | 'redeem'>('earn');
  const [checkedIn, setCheckedIn] = useState(false);
  const [claimedRewards, setClaimedRewards] = useState<string[]>([]);
  // ── 47 site features: VIP day pass (100 golden / 24h, server-charged) ──
  const [vipBusy, setVipBusy] = useState(false);
  const [vipUntil, setVipUntil] = useState<number | null>(null);

  const vipActive = () => {
    if (vipUntil) return vipUntil > Date.now();
    const pu = (user as any)?.premiumUntil;
    return pu ? new Date(pu).getTime() > Date.now() : false;
  };

  const handleVipPass = async () => {
    setVipBusy(true);
    try {
      const res = await shopApi.vipDayPass();
      const until = res?.premiumUntil ? new Date(res.premiumUntil).getTime() : Date.now() + 24 * 3600 * 1000;
      setVipUntil(until);
      triggerToast({ id: 'vip-' + Date.now(), senderId: 'system', senderName: 'Rewards', senderAvatar: '', type: 'SYSTEM', message: '👑 VIP day pass active for 24 hours!', timestamp: Date.now(), isRead: false } as any);
    } catch (e: any) {
      triggerToast({ id: 'vip-fail-' + Date.now(), senderId: 'system', senderName: 'Rewards', senderAvatar: '', type: 'SYSTEM', message: sfErr(e), timestamp: Date.now(), isRead: false } as any);
    } finally {
      setVipBusy(false);
    }
  };

  useEffect(() => {
    const saved = localStorage.getItem('user_session');
    if (saved) {
      const userData = JSON.parse(saved);
      setUser(userData);
      const savedRewards = localStorage.getItem(`rewards_${userData.id}`);
      const localClaimed: string[] = savedRewards ? JSON.parse(savedRewards) : [];
      const serverClaimed: string[] = Array.isArray(userData.claimedRewards) ? userData.claimedRewards : [];
      setClaimedRewards(Array.from(new Set([...localClaimed, ...serverClaimed])));
      // Daily bonus already claimed today (server-side lastCheckIn)?
      if (userData.lastCheckIn) {
        const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });
        const last = new Date(userData.lastCheckIn).toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });
        if (today === last) setCheckedIn(true);
      }
    }
  }, []);

  // Sync local state + session cache FROM a server response — never from
  // local arithmetic. (The old code PATCHed /users/:id with { points }
  // and no auth header; `points` is not in that route's self-update
  // allow-list, so the deduction was silently dropped and reverted on
  // reload while the item stayed OWNED in localStorage only.)
  const syncSession = (points: number, claimed?: string[]) => {
    if (!user) return;
    const updatedUser = { ...user, points, ...(claimed ? { claimedRewards: claimed } : {}) };
    setUser(updatedUser);
    localStorage.setItem('user_session', JSON.stringify(updatedUser));
  };

  const handleCheckIn = async () => {
    if (checkedIn || !user) return;
    try {
      const res = await fetch(`${API_BASE}/rewards/check-in`, { method: 'POST', headers: getAuthHeaders() });
      const data = await res.json().catch(() => ({} as any));
      if (!res.ok) { alert(data.error || 'Check-in failed.'); return; }
      syncSession(data.points);
      setCheckedIn(true);
    } catch { alert('Check-in failed. Please try again.'); }
  };

  const handleRedeem = async (id: string, cost: number) => {
    if (!user || user.points < cost || claimedRewards.includes(id)) return;
    try {
      const res = await fetch(`${API_BASE}/rewards/redeem`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ itemId: id }),
      });
      const data = await res.json().catch(() => ({} as any));
      if (!res.ok) { alert(data.error || 'Redeem failed.'); return; }
      const newClaimed = [...claimedRewards, id];
      setClaimedRewards(newClaimed);
      localStorage.setItem(`rewards_${user.id}`, JSON.stringify(newClaimed));
      syncSession(data.points, newClaimed);
    } catch { alert('Redeem failed. Please try again.'); }
  };

  const earnTasks = [
    { id: 'shout', label: 'Post a Shout', desc: 'Share your thoughts with the community', pts: 15, icon: '📢', color: 'bg-blue-500/10 text-blue-600' },
    { id: 'quiz', label: 'Win a Quiz', desc: 'Get all answers correct in a quiz', pts: 50, icon: '🧠', color: 'bg-green-500/10 text-green-600' },
    { id: 'friend', label: 'Add a Friend', desc: 'Connect with a new person', pts: 10, icon: '🤝', color: 'bg-blue-500/10 text-blue-600' },
    { id: 'premium', label: 'Go Premium', desc: 'Unlock the ultimate social status', pts: 500, icon: '👑', color: 'bg-amber-500/10 text-amber-600' },
  ];

  const redeemItems = [
    { id: 'gold_name', label: 'Golden Name', desc: 'Stand out in the shoutbox', cost: 200, icon: '✨' },
    { id: 'double_xp', label: '2X XP Booster', desc: 'Double your level gains for 24h', cost: 500, icon: '⚡' },
    { id: 'chat_bubble', label: 'Neon Bubble', desc: 'Custom chat message style', cost: 350, icon: '💬' },
    { id: 'exclusive_tag', label: 'Elite Tag', desc: 'Exclusive profile badge', cost: 1000, icon: '🎗️' },
  ];

  if (!user) return null;

  return (
    <div className="min-h-screen bg-[#f0f7ff] pb-4 sm:pb-24 overflow-x-hidden">
      <header className="relative overflow-hidden bg-gradient-to-br from-[#1e3a8a] via-[#2563eb] to-[#1d4ed8] text-white p-4 sm:p-6 pb-16 sm:pb-20 rounded-b-[2rem] sm:rounded-b-[3rem] shadow-lg shadow-blue-900/30">
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_60%_0%,_#2563eb33,_transparent_70%)]" />
        <div className="absolute bottom-0 left-0 right-0 h-12 bg-gradient-to-t from-[#f0f7ff] to-transparent" />
        <div className="absolute top-8 right-4 w-24 h-24 bg-blue-600/10 rounded-full blur-3xl" />
        <div className="relative z-10 flex items-center justify-between">
          <div className="flex flex-wrap items-center gap-4">
            <button onClick={() => navigate(-1)} className="p-2 bg-black/20 rounded-full backdrop-blur-sm active:scale-90 transition-transform">
              <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 19l-7-7m0 0l7-7m-7 7h18"/></svg>
            </button>
            <div>
              <h2 className="text-xl sm:text-2xl font-bold">Rewards Hub</h2>
              <p className="text-xs sm:text-sm opacity-90 uppercase tracking-widest font-bold">Earn & Redeem Points</p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <div className="bg-blue-100 backdrop-blur-sm px-4 py-2 rounded-2xl flex flex-wrap items-center gap-2 border border-[#cfe0f5] text-[#1e3a8a]">
              <span className="text-yellow-600 text-sm">💰</span>
              <span className="font-black text-sm">{user.points}</span>
            </div>
          </div>
        </div>
      </header>

      <div className="px-4 -mt-16 flex flex-col gap-6 mb-6 sm:mb-24">
        {/* VIP day pass + economy links (47 site features) */}
        <div className="bg-white rounded-[2.5rem] p-4 sm:p-6 border border-[#cfe0f5] shadow-lg">
          <div className="flex items-center justify-between mb-3">
            <div>
              <h3 className="text-lg font-black text-slate-900">👑 VIP Day Pass</h3>
              <p className="text-sm text-slate-600">100 🪙 golden for 24 hours of Premium perks.</p>
            </div>
            <div className="w-12 h-12 bg-amber-500/10 rounded-2xl flex items-center justify-center text-2xl">👑</div>
          </div>
          <button onClick={handleVipPass} disabled={vipBusy || vipActive()}
            className="w-full py-4 rounded-2xl font-black text-sm bg-gradient-to-r from-amber-500 to-orange-500 text-white shadow-lg shadow-amber-500/30 hover:opacity-90 active:scale-[0.98] disabled:opacity-60 transition-all">
            {vipActive() ? `👑 VIP ACTIVE${vipUntil ? ' · until ' + new Date(vipUntil).toLocaleString() : ''}` : vipBusy ? 'Activating…' : 'Activate VIP · 100 🪙'}
          </button>
          <div className="flex flex-wrap gap-2 mt-3">
            <button onClick={() => navigate('/shop')} className="flex-1 min-h-[44px] px-3 rounded-2xl bg-blue-600 text-white text-xs font-black uppercase tracking-wider">🛍️ Shop</button>
            <button onClick={() => navigate('/spin')} className="flex-1 min-h-[44px] px-3 rounded-2xl bg-purple-600 text-white text-xs font-black uppercase tracking-wider">🎡 Lucky Spin</button>
            <button onClick={() => navigate('/gifts')} className="flex-1 min-h-[44px] px-3 rounded-2xl bg-rose-600 text-white text-xs font-black uppercase tracking-wider">🎁 Gift Shop</button>
          </div>
        </div>

        {/* Daily Check-in */}
        <div className="bg-white rounded-[2.5rem] p-4 sm:p-6 border border-[#cfe0f5] shadow-lg">
          <div className="flex items-center justify-between mb-6">
            <div className="flex flex-col">
              <h3 className="text-lg font-black text-slate-900">Daily Bonus</h3>
              <p className="text-sm text-slate-600">Come back tomorrow for more!</p>
            </div>
            <div className="w-12 h-12 bg-amber-500/10 rounded-2xl flex items-center justify-center text-2xl">🎁</div>
          </div>
          <button onClick={handleCheckIn} disabled={checkedIn}
            className={`w-full py-4 rounded-2xl font-black text-sm flex flex-wrap items-center justify-center gap-2 transition-all shadow-lg ${
              checkedIn ? 'bg-white text-slate-500 shadow-none cursor-not-allowed border border-[#cfe0f5]' : 'bg-gradient-to-r from-[#2563eb] to-[#1d4ed8] text-white shadow-lg shadow-blue-900/30 hover:opacity-90 active:scale-[0.98]'}`}>
            {checkedIn ? 'CHECKED IN TODAY' : 'CLAIM DAILY +20 COINS'}
          </button>
        </div>

        {/* Tabs */}
        <div className="bg-white p-2 rounded-[2rem] border border-[#cfe0f5] grid grid-cols-1 sm:grid-cols-1 sm:grid-cols-2 gap-4 gap-2">
          <button onClick={() => setActiveTab('earn')}
            className={`py-3 rounded-2xl text-sm font-black transition-all flex flex-wrap items-center justify-center gap-2 ${activeTab === 'earn' ? 'bg-gradient-to-r from-[#2563eb] to-[#1d4ed8] text-white shadow-lg shadow-blue-900/30' : 'text-slate-500 hover:bg-blue-50'}`}>
            <span>⭐</span> EARN POINTS
          </button>
          <button onClick={() => setActiveTab('redeem')}
            className={`py-3 rounded-2xl text-sm font-black transition-all flex flex-wrap items-center justify-center gap-2 ${activeTab === 'redeem' ? 'bg-gradient-to-r from-[#2563eb] to-[#1d4ed8] text-white shadow-lg shadow-blue-900/30' : 'text-slate-500 hover:bg-blue-50'}`}>
            <span>🎁</span> REDEEM SHOP
          </button>
        </div>

        {/* Content */}
        <div className="bg-white rounded-[2.5rem] p-4 sm:p-6 border border-[#cfe0f5] shadow-md">
          {activeTab === 'earn' ? (
            <div className="space-y-3 sm:space-y-6">
              <div className="flex items-center justify-between mb-2">
                <h4 className="text-sm font-black text-slate-600 uppercase tracking-widest">Available Tasks</h4>
                <span className="text-xs sm:text-sm text-slate-500">Refreshes Daily</span>
              </div>
              <div className="space-y-5">
                {earnTasks.map((task) => (
                  <div key={task.id} className="flex items-center justify-between group">
                    <div className="flex flex-wrap items-center gap-4">
                      <div className={`w-12 h-12 rounded-2xl flex items-center justify-center text-xl ${task.color} shadow-sm group-hover:scale-110 transition-transform`}>
                        {task.icon}
                      </div>
                      <div>
                        <h5 className="font-bold text-slate-900 text-sm leading-tight">{task.label}</h5>
                        <p className="text-xs sm:text-sm text-slate-600 mt-0.5">{task.desc}</p>
                      </div>
                    </div>
                    <div className="bg-white px-3 py-1 rounded-full border border-[#cfe0f5]">
                      <span className="text-sm font-black text-blue-600">+{task.pts}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="space-y-3 sm:space-y-6">
              <div className="flex items-center justify-between mb-2">
                <h4 className="text-sm font-black text-slate-600 uppercase tracking-widest">Redeem Rewards</h4>
                <div className="flex flex-wrap items-center gap-1">
                  <span className="text-xs sm:text-sm text-slate-500">Balance:</span>
                  <span className="text-xs sm:text-sm font-black text-amber-700">💰 {user.points}</span>
                </div>
              </div>
              <div className="grid grid-cols-1 gap-4">
                {redeemItems.map((item) => {
                  const isOwned = claimedRewards.includes(item.id);
                  const canAfford = user.points >= item.cost;
                  return (
                    <div key={item.id} className={`p-4 rounded-3xl border transition-all flex items-center justify-between ${isOwned ? 'bg-white border-[#cfe0f5] opacity-60' : 'bg-white border-[#cfe0f5] hover:border-blue-500/30'}`}>
                      <div className="flex flex-wrap items-center gap-4">
                        <div className="w-12 h-12 rounded-2xl bg-blue-500/10 flex items-center justify-center text-2xl">
                          {item.icon}
                        </div>
                        <div>
                          <h5 className="font-bold text-slate-900 text-sm">{item.label}</h5>
                          <p className="text-xs sm:text-sm text-slate-600">{item.desc}</p>
                        </div>
                      </div>
                      <button onClick={() => handleRedeem(item.id, item.cost)} disabled={isOwned || !canAfford}
                        className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-black uppercase tracking-tighter transition-all ${
                          isOwned ? 'bg-emerald-500/10 text-emerald-600 cursor-default' : canAfford ? 'bg-gradient-to-r from-[#2563eb] to-[#1d4ed8] text-white shadow-lg shadow-blue-900/30 hover:opacity-90 active:scale-95' : 'bg-white text-slate-500 cursor-not-allowed border border-[#cfe0f5]'}`}>
                        {isOwned ? 'OWNED' : `REDEEM ${item.cost}`}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Level Progress */}
        <div className="bg-white rounded-[2.5rem] p-4 sm:p-6 text-slate-900 shadow-xl mb-6 overflow-hidden relative border border-[#cfe0f5]">
          <div className="absolute -bottom-10 -right-10 w-32 h-32 bg-blue-50 rounded-full blur-2xl" />
          <div className="relative z-10">
            <div className="flex justify-between items-end mb-4">
              <div>
                <p className="text-xs sm:text-sm font-black uppercase tracking-widest text-slate-500">Level Progress</p>
                <h4 className="text-xl font-black text-[#1e3a8a]">Level {user.level} <span className="text-sm text-slate-500 ml-1">→ Level {(user.level || 1) + 1}</span></h4>
              </div>
              <p className="text-sm font-bold text-slate-700">{user.points}/5000 XP</p>
            </div>
            <div className="h-2.5 bg-blue-100 rounded-full overflow-hidden">
              <div className="h-full bg-gradient-to-r from-[#2563eb] to-[#1d4ed8] transition-all duration-1000" style={{ width: `${Math.min((user.points / 5000) * 100, 100)}%` }} />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default Rewards;


import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { mongoService, API_BASE, getAuthHeaders } from '../services/mongoService';
import { triggerToast } from '../components/NotificationToast';
import LottoGiftModule from '../components/LottoGiftModule';
import { User } from '../types';
import { GameClosedCard, formatCountdownMs, formatDhakaDateTime } from '../components/GameClosedCard';

interface Winner {
  id: string;
  username: string;
  prize_won: string;
  created_at?: any;
}

const LottoService: React.FC = () => {
  const navigate = useNavigate();
  const [activeUser, setActiveUser] = useState<User | null>(() => {
    const saved = localStorage.getItem('user_session');
    return saved ? JSON.parse(saved) : null;
  });

  const [activeTab, setActiveTab] = useState<'subscribe' | 'gift'>('subscribe');
  const [winners, setWinners] = useState<Winner[]>([]);
  const [subLoading, setSubLoading] = useState(false);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const activeRef = useRef(true);

  useEffect(() => {
    const handleStorage = () => {
      const saved = localStorage.getItem('user_session');
      if (saved) {
        setActiveUser(JSON.parse(saved));
      }
    };
    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, []);

  useEffect(() => {
    const fetchWinners = async () => {
      try {
        const res = await fetch(`${API_BASE}/lotto/winners`);
        if (activeRef.current) {
          const data = await res.json();
          if (data.length > 0) setWinners(data);
        }
      } catch (err) {
        console.warn("Failed to fetch winners:", err);
      }
    };
    fetchWinners();
    const interval = setInterval(fetchWinners, 10000);
    return () => {
      activeRef.current = false;
      clearInterval(interval);
    };
  }, []);

  const marqueeWinners = [...winners, ...winners, ...winners];

  const handleSubscribe = async () => {
    if (!activeUser || activeUser.goldenCoins < 15) {
      alert("Insufficient Golden Coins! Subscription costs 15 Golden Coins.");
      return;
    }

    setSubLoading(true);
    try {
      const res = await fetch(`${API_BASE}/lotto/subscribe`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        body: JSON.stringify({ userId: activeUser.id })
      });

      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || 'Subscription failed');
      }

      const data = await res.json();

      // Wallet audit F5/#14: sync ONLY from the server-returned values
      // ({prize, newCoins, lottoExpiry, reputation_points, total_rp,
      // plusses, isPremium, premiumExpiry}). The old code computed the
      // prize grant from the prize LABEL string (+5 RP / +250 Plusses /
      // 7-day premium by substring) and then PATCHed economy fields
      // the server silently drops — the displayed grant was
      // client-invented. A field the server omits keeps its previous
      // value; nothing is derived from the label.
      const updatedUser: any = { ...activeUser };
      if (typeof data.newCoins === 'number') updatedUser.goldenCoins = data.newCoins;
      if (data.lottoExpiry) updatedUser.lotto_active_until = data.lottoExpiry;
      if (typeof data.reputation_points === 'number') updatedUser.reputation_points = data.reputation_points;
      if (typeof data.total_rp === 'number') updatedUser.total_rp = data.total_rp;
      if (typeof data.plusses === 'number') updatedUser.plusses = data.plusses;
      if (typeof data.isPremium === 'boolean') updatedUser.isPremium = data.isPremium;
      if (data.premiumExpiry !== undefined) updatedUser.premiumExpiry = data.premiumExpiry;

      setActiveUser(updatedUser);
      localStorage.setItem('user_session', JSON.stringify(updatedUser));
      window.dispatchEvent(new Event('storage'));

      triggerToast({
        id: 'subscribe-lotto-' + Date.now(),
        senderId: 'system',
        senderName: 'Lotto System',
        senderAvatar: 'https://i.pravatar.cc/100?img=12',
        type: 'SYSTEM',
        message: `Successfully Subscribed! Lotto activated for 7 days! 🎫`,
        timestamp: Date.now(),
        isRead: false
      } as any);

      triggerToast({
        id: 'magic-box-' + Date.now(),
        senderId: 'system',
        senderName: 'Magic Box Roll',
        senderAvatar: 'https://i.pravatar.cc/100?img=15',
        type: 'REWARD',
        message: `🎁 Magic Box Roll awarded you: ${data.prize}!`,
        timestamp: Date.now(),
        isRead: false
      } as any);

      mongoService.addActivity({
        id: 'act_' + Date.now(),
        time: new Date().toLocaleTimeString([], { hour12: true, hour: '2-digit', minute: '2-digit' }),
        username: activeUser.username || activeUser.name,
        msg: `subscribed to the weekly Lotto!`,
        timestamp: Date.now(),
        link: `/lotto`
      });

    } catch (e: any) {
      alert(`Subscription failed: ${e.message}`);
    } finally {
      setSubLoading(false);
    }
  };

  const getLottoStatusText = () => {
    if (!activeUser.lotto_active_until) return 'Inactive';
    let time = 0;
    if (typeof activeUser.lotto_active_until === 'number') {
      time = activeUser.lotto_active_until;
    } else {
      time = new Date(activeUser.lotto_active_until).getTime();
    }
    if (time < Date.now()) return 'Expired';
    return `Active until ${new Date(time).toLocaleDateString()}`;
  };

  const lottoActiveUntilMs = !activeUser?.lotto_active_until
    ? 0
    : typeof activeUser.lotto_active_until === 'number'
      ? activeUser.lotto_active_until
      : new Date(activeUser.lotto_active_until).getTime();
  const lottoActive = lottoActiveUntilMs > now;

  return (
    <div className="min-h-screen bg-transparent font-sans pb-4 sm:pb-32 overflow-x-hidden">
      <div className="max-w-md mx-auto px-4 pt-6 flex justify-between items-center">
        <button 
          onClick={() => navigate('/apps')} 
          className="p-3 bg-white border border-[#cfe0f5] rounded-2xl active:scale-95 transition-all text-slate-900 hover:bg-slate-50 shadow-sm"
        >
          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M15 19l-7-7 7-7" />
          </svg>
        </button>
        <h2 className="text-lg font-black text-slate-900 uppercase tracking-tight">Golden Lotto Portal</h2>
        <div className="flex flex-wrap items-center gap-2 bg-white border border-[#cfe0f5] px-4 py-2 rounded-2xl shadow-sm">
          <span className="text-amber-500">🪙</span>
          <span className="font-extrabold text-sm text-slate-900">{activeUser.goldenCoins}</span>
        </div>
      </div>

      <div className="max-w-md mx-auto px-4 mt-6 space-y-3 sm:space-y-6">
        <div className={`${lottoActive ? 'hidden' : ''} overflow-hidden w-full relative whitespace-nowrap bg-[#2563eb]/10 text-[#2563eb] border border-[#2563eb]/20 py-2.5 px-4 rounded-xl font-bold text-sm flex flex-wrap items-center gap-4`}>
          <span className="shrink-0 font-bold bg-[#2563eb] text-white px-2.5 py-1 rounded-lg uppercase tracking-wider text-sm z-10">
            Live Winners
          </span>
          <div className="animate-marquee-wrapper overflow-hidden w-full relative flex">
            <div className="animate-marquee flex flex-wrap gap-8 whitespace-nowrap">
              {marqueeWinners.map((w, index) => (
                <span key={`${w.id}-${index}`} className="inline-block font-semibold">
                  🎉 @{w.username} won <strong className="text-slate-900">{w.prize_won}</strong>
                </span>
              ))}
            </div>
          </div>
        </div>

        <div className="bg-white border border-[#cfe0f5] rounded-2xl p-5 shadow-sm flex items-center justify-between">
          <div className="space-y-1">
            <p className="text-xs sm:text-sm text-slate-500 font-bold uppercase tracking-wider">Subscription Status</p>
            <h3 className="font-extrabold text-base text-slate-900">Golden Lotto</h3>
          </div>
          <span className={`font-black text-sm px-3.5 py-1 rounded-full uppercase tracking-wider ${getLottoStatusText().startsWith('Active') ? 'text-[#2563eb] bg-[#2563eb]/10 border border-[#2563eb]/20' : 'text-slate-500 bg-slate-100 border border-slate-200'}`}>
            {getLottoStatusText()}
          </span>
        </div>

        <div className="flex flex-wrap bg-[#cfe0f5]/40 p-1 rounded-2xl gap-1 border border-[#cfe0f5]/65">
          <button
            onClick={() => setActiveTab('subscribe')}
            className={`flex-1 py-3 text-sm font-black uppercase tracking-wider rounded-xl transition-all ${activeTab === 'subscribe' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-900'}`}
          >
            🎫 Subscribe Portal
          </button>
          <button
            onClick={() => setActiveTab('gift')}
            className={`flex-1 py-3 text-sm font-black uppercase tracking-wider rounded-xl transition-all ${activeTab === 'gift' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-900'}`}
          >
            🎁 Lotto Gifting Hub
          </button>
        </div>

        <AnimatePresence mode="wait">
          {activeTab === 'subscribe' ? (
            <motion.div
              key="subscribe-panel"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              transition={{ duration: 0.2 }}
              className="space-y-3 sm:space-y-6"
            >
              {lottoActive ? (
                <GameClosedCard
                  icon="🎫"
                  name="Golden Lotto"
                  pill="Waiting"
                  tone="waiting"
                  meta={<>Your lotto subscription is active.<br />Active until {formatDhakaDateTime(lottoActiveUntilMs)}</>}
                  countdownLabel="Subscription ends in"
                  countdown={formatCountdownMs(lottoActiveUntilMs - now)}
                  actionLabel="Gift Lotto"
                  onAction={() => setActiveTab('gift')}
                />
              ) : (
              <>
              <div className="bg-white border border-[#cfe0f5] rounded-3xl p-4 sm:p-6 shadow-sm space-y-4">
                <h3 className="font-black text-slate-900 uppercase tracking-wider text-sm">✨ Subscription Perks</h3>
                <ul className="space-y-3.5 text-sm text-slate-600 font-medium">
                  <li className="flex flex-wrap items-start gap-3">
                    <span className="text-[#2563eb] text-base shrink-0">⚡</span>
                    <div>
                      {/* Wallet audit F9/#14: the old line promised a
                          "5 → 15 Plusses per hour" hourly boost — no
                          server-side hourly Plusses grant exists, so
                          lotto cannot boost it. The perk is the 7-day
                          lotto entry itself. */}
                      <strong className="text-slate-900 block">7-Day Lotto Entry</strong>
                      Your lotto subscription stays active for 7 days after subscribing.
                    </div>
                  </li>
                  <li className="flex flex-wrap items-start gap-3">
                    <span className="text-[#2563eb] text-base shrink-0">🎁</span>
                    <div>
                      <strong className="text-slate-900 block">Instant Magic Box Loot Roll</strong>
                      Unboxing roll executes instantly upon subscribing: win either 7 Days Premium, +5 RP, or +250 Plusses.
                    </div>
                  </li>
                  <li className="flex flex-wrap items-start gap-3">
                    <span className="text-[#2563eb] text-base shrink-0">🛡️</span>
                    <div>
                      <strong className="text-slate-900 block">Secure Server Roll</strong>
                      Every transaction and roll runs on the MongoDB backend.
                    </div>
                  </li>
                </ul>
              </div>

              <div className="bg-white border border-[#cfe0f5] rounded-3xl p-4 sm:p-6 shadow-sm space-y-3 sm:space-y-6">
                <div>
                  <h3 className="font-black text-slate-900 uppercase tracking-wider text-sm">🎫 Select Package</h3>
                  <p className="text-sm text-slate-500 font-medium mt-1">Confirm subscription to start your boost.</p>
                </div>

                <div className="border border-[#cfe0f5] bg-[#f0f7ff] rounded-2xl p-5 flex justify-between items-center">
                  <div className="space-y-1">
                    <p className="text-sm font-extrabold text-slate-900">Package 1 (Standard)</p>
                    <p className="text-xs sm:text-sm text-slate-500 font-bold uppercase">7 Days Boost Subscription</p>
                  </div>
                  <div className="text-right">
                    <p className="text-sm font-black text-[#2563eb]">15 Golden Coins</p>
                  </div>
                </div>

                <button
                  onClick={handleSubscribe}
                  disabled={subLoading || activeUser.goldenCoins < 15}
                  className="w-full bg-[#2563eb] hover:bg-[#2563eb]/90 active:scale-95 text-white font-bold py-4 px-3 sm:px-6 rounded-2xl shadow-md transition-all uppercase tracking-widest text-sm disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  {subLoading ? 'PROCESSING...' : activeUser.goldenCoins < 15 ? 'INSUFFICIENT GOLDEN COINS' : 'SUBSCRIBE & OPEN MAGIC BOX'}
                </button>
              </div>
              </>
              )}
            </motion.div>
          ) : (
            <motion.div
              key="gift-panel"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              transition={{ duration: 0.2 }}
            >
              <LottoGiftModule 
                currentUser={activeUser}
                onCoinsUpdated={(newCoins) => {
                  setActiveUser(prev => ({ ...prev, goldenCoins: newCoins }));
                }}
              />
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      <style>{`
        @keyframes marquee {
          0% { transform: translateX(0%); }
          100% { transform: translateX(-33.33%); }
        }
        .animate-marquee {
          display: flex;
          gap: 2rem;
          animation: marquee 20s linear infinite;
        }
        .animate-marquee-wrapper {
          display: flex;
          width: 100%;
          overflow: hidden;
        }
      `}</style>
    </div>
  );
};

export default LottoService;


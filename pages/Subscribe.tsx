import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { API_BASE } from '../services/mongoService';
import RevealPacks from '../components/RevealPacks';
import { SupportLink } from '../components/SupportLink';

// Subscribe page (2026-12-24 swap): Coin & Ball Reveal Packs live
// here now. The FriendsBD Elite membership pack moved to the
// Profile Shop (/shop) — non-Elite members buy Elite there first,
// then subscribe to a Reveal Pack here.
const Subscribe: React.FC = () => {
  const navigate = useNavigate();
  const [user, setUser] = useState<any>(() => {
    try {
      const saved = localStorage.getItem('user_session');
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  });

  // Refresh the user record from the server (GET /auth/me returns the
  // sanitized user with server-computed isPremium and reveal expiry).
  // The session copy in localStorage can be stale, so balances and
  // Elite/Reveal state come from here.
  useEffect(() => {
    let cancelled = false;
    const refreshUser = async () => {
      try {
        const token = localStorage.getItem('auth_token');
        if (!token) return;
        const res = await fetch(`${API_BASE}/auth/me`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok) return;
        const me = await res.json();
        if (cancelled || !me || typeof me !== 'object') return;
        setUser(me);
      } catch {
        // Keep the localStorage session copy on any failure.
      }
    };
    refreshUser();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="min-h-screen bg-[#f0f7ff] font-sans pb-4 sm:pb-20 pt-6 px-4 overflow-x-hidden">
      <div className="max-w-4xl mx-auto space-y-4 sm:space-y-6">
        {/* Header */}
        <div className="flex flex-wrap items-center gap-4">
          <button
            onClick={() => navigate(-1)}
            className="w-10 h-10 bg-blue-50 border border-[#cfe0f5] rounded-xl flex items-center justify-center text-slate-500 hover:bg-blue-100 hover:text-slate-900 transition-all"
            aria-label="Back"
          >
            ←
          </button>
          <div>
            <h1 className="text-xl sm:text-2xl font-black text-[#1e3a8a]">Subscribe</h1>
            <p className="text-xs sm:text-sm font-bold text-slate-600 uppercase tracking-[0.2em] mt-1">
              Coin & Ball Reveal Packs
            </p>
          </div>
        </div>

        <RevealPacks user={user} onUserUpdate={setUser} />

        <button onClick={() => navigate('/shop')} className="w-full bg-white border border-amber-300 text-amber-800 text-sm font-black py-3 min-h-[44px] rounded-2xl hover:bg-amber-50 transition-all">👑 FriendsBD Elite Pack — Shop page →</button>
        <div className="text-center">
          <SupportLink label="Payment problem? Contact Support" category="Payment" subject="Subscribe payment problem" />
        </div>
      </div>
    </div>
  );
};

export default Subscribe;

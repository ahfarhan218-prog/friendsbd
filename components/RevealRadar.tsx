import React from 'react';
import { useNavigate } from 'react-router-dom';

// Coin & Ball Reveal (2026-12-24): Elite-only subscriptions reveal
// the exact next-drop countdown — Combo Pack (RP) for all three
// games, or a Single Pack (Plusses) for one game. Shared radar card
// for all three game pages.
// Entitlement is server-decided (nextSpawnTime is stripped from the
// API payload without it); this only renders the state:
//  - subscribed + event open  -> live mm:ss countdown
//  - subscribed + closed      -> active note (countdown in window)
//  - Elite, not subscribed    -> blurred teaser + Subscribe (Shop)
//  - non-Elite                -> blurred teaser + Get Elite (locked)
export type RevealGameId = 'golden_coin' | 'silver_coin' | 'color_ball';
const REVEAL_FIELD: Record<RevealGameId, string> = {
  golden_coin: 'goldenRevealUntil',
  silver_coin: 'silverRevealUntil',
  color_ball: 'colorRevealUntil',
};
// Per-game expiry: that game's Single field vs the Combo field.
// Without a gameId, the latest across all games.
export const revealUntilOf = (u: any, gameId?: RevealGameId): number => {
  const combo = Number(u?.ballRevealUntil) || 0;
  if (gameId) return Math.max(combo, Number(u?.[REVEAL_FIELD[gameId]]) || 0);
  return Math.max(combo, ...Object.values(REVEAL_FIELD).map((f) => Number(u?.[f]) || 0));
};

export const hasRevealOf = (u: any, gameId?: RevealGameId): boolean =>
  revealUntilOf(u, gameId) > Date.now();

interface Props {
  gameLabel: string; // e.g. 'Golden Coin'
  icon: string;
  eventOpen: boolean;
  isActive: boolean;
  nextSpawn: number | null;
  isElite: boolean;
  hasReveal: boolean;
  dropText: string; // e.g. 'Drops every 13–18 min'
}

const RevealRadar: React.FC<Props> = ({ gameLabel, icon, eventOpen, isActive, nextSpawn, isElite, hasReveal, dropText }) => {
  const navigate = useNavigate();
  const countdown = (() => {
    if (isActive) return null;
    if (nextSpawn && nextSpawn > Date.now()) {
      const diff = Math.floor((nextSpawn - Date.now()) / 1000);
      const m = Math.floor(diff / 60);
      const sec = diff % 60;
      return `${m.toString().padStart(2, '0')}:${sec.toString().padStart(2, '0')}`;
    }
    return 'Calculating...';
  })();

  return (
    <div className="bg-white/80 backdrop-blur-xl p-4 sm:p-6 rounded-[2.5rem] shadow-xl border border-[#cfe0f5]">
      <h4 className="text-xs sm:text-sm font-black text-slate-500 uppercase tracking-widest mb-4 flex flex-wrap items-center gap-2">
        <span className="text-lg drop-shadow-[0_0_10px_rgba(37, 99, 235,0.2)]">📡</span>
        {hasReveal ? 'Live Countdown' : `${gameLabel} Drop Radar`}
        <span className="text-[10px] font-black uppercase tracking-widest px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-300">👑 Elite Only</span>
      </h4>
      {hasReveal && eventOpen ? (
        <div className="p-5 bg-amber-50 rounded-2xl border border-amber-300 shadow-[0_0_20px_rgba(251,191,36,0.15)] flex items-center justify-between">
          <div>
            <p className="text-xs sm:text-sm font-black uppercase text-amber-700/80 mb-1">Next Drop In</p>
            <p className="text-xl sm:text-2xl font-black tracking-widest text-slate-900 drop-shadow-md">
              {isActive ? (
                <span className="text-amber-700 font-bold animate-pulse text-sm">{icon} ACTIVE NOW!</span>
              ) : countdown}
            </p>
            <p className="text-sm text-amber-700 mt-1">{dropText}</p>
          </div>
          <div className="text-3xl animate-pulse drop-shadow-[0_0_15px_rgba(251,191,36,0.5)]">🎯</div>
        </div>
      ) : hasReveal ? (
        <div className="p-5 bg-emerald-50 rounded-2xl border border-emerald-200 text-center space-y-1">
          <p className="text-sm font-black text-emerald-700">✅ Reveal active</p>
          <p className="text-sm font-bold text-slate-500">The live {gameLabel} countdown appears here when the event opens. {dropText}.</p>
        </div>
      ) : (
        <div className="p-5 bg-blue-50 rounded-2xl border border-[#cfe0f5] text-center space-y-3">
          <p className="text-2xl font-black tracking-widest text-slate-900 blur-[3.5px] select-none">07:••</p>
          <p className="text-sm font-bold text-slate-500">
            {isElite
              ? `Subscribe to a ${gameLabel} Single Pack (Plusses) or the Combo Pack (RP, all three games) to see the exact next drop.`
              : 'The exact next-drop countdown is Elite only. Get Elite, then subscribe to a Single or Combo Reveal Pack.'}
          </p>
          <div className="flex flex-col sm:flex-row gap-2 justify-center">
            {isElite ? (
              <button onClick={() => navigate('/subscribe')} className="text-xs sm:text-sm font-black uppercase tracking-widest text-amber-700 bg-amber-500/10 px-5 py-2.5 min-h-[44px] rounded-xl hover:bg-amber-500/20 transition-colors border border-amber-500/30">
                🎁 Subscribe Reveal Pack
              </button>
            ) : (
              <button onClick={() => navigate('/shop')} className="text-xs sm:text-sm font-black uppercase tracking-widest text-white bg-blue-600 px-5 py-2.5 min-h-[44px] rounded-xl hover:bg-blue-500 transition-colors shadow-[0_0_15px_rgba(37, 99, 235,0.4)] border border-blue-400">
                👑 Get Elite
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default RevealRadar;

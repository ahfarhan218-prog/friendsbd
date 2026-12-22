import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { API_BASE } from '../services/mongoService';

interface GameHubProps { game: string; icon: string; color: string; }

const GameHub: React.FC<GameHubProps> = ({ game, icon }) => {
  const navigate = useNavigate();
  const [onlineCount, setOnlineCount] = useState<number | null>(null);
  useEffect(() => {
    fetch(`${API_BASE}/users`).then(r => r.json())
      .then(users => setOnlineCount(Array.isArray(users) ? users.filter((u: any) => u.isOnline).length : null))
      .catch(() => setOnlineCount(null));
  }, []);
  return (
    <div className="min-h-screen bg-[#f0f7ff] overflow-x-hidden">
      <header className="bg-gradient-to-br from-[#1e3a8a] to-[#2563eb] text-white p-4 sm:p-6 pb-16 rounded-b-[4rem]">
        <button onClick={() => navigate(-1)} className="p-3 bg-black/20 rounded-2xl border border-[#cfe0f5]" aria-label="Back">←</button>
        <div className="flex flex-col items-center mt-6">
          <div className="w-24 h-24 bg-blue-100 rounded-[2rem] flex items-center justify-center text-5xl mb-4">{icon}</div>
          <h2 className="text-2xl font-black uppercase">{game}</h2>
          {onlineCount !== null && <p className="text-sm font-bold text-white/80 mt-2">{onlineCount.toLocaleString()} members online</p>}
        </div>
      </header>
      <div className="px-5 -mt-6 relative z-10 pb-12">
        <div className="bg-white p-8 rounded-[3rem] border border-[#cfe0f5] shadow-lg text-center">
          <h3 className="text-lg font-black text-slate-900 uppercase mb-1">Not available yet</h3>
          <p className="text-sm text-slate-500 font-bold">This game is not open yet. Please check back later.</p>
        </div>
      </div>
    </div>
  );
};
export default GameHub;

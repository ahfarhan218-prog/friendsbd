import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { rpService } from '../services/rpService';
import Avatar from '../components/Avatar';

/**
 * Past champions gallery — seasons with champions + monthly champions
 * from GET /api/rp/champions.
 */
const RpChampions: React.FC = () => {
  const navigate = useNavigate();
  const [champions, setChampions] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    rpService.getChampions()
      .then(list => { if (!cancelled) setChampions(list); })
      .catch(err => { if (!cancelled) setError(err?.message || 'Could not load champions.'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, []);

  return (
    <div className="min-h-screen bg-[#f0f7ff] text-[#0f172a] font-sans antialiased pb-4 sm:pb-24 overflow-x-hidden">
      <header className="p-4 sm:p-6 border-b border-[#cfe0f5]/50 bg-[#f0f7ff]/20 backdrop-blur-md">
        <div className="max-w-full max-w-5xl mx-auto px-4 sm:px-6 mx-auto flex flex-wrap items-center gap-4">
          <button onClick={() => navigate(-1)} className="p-3 text-slate-500 hover:text-[#1e3a8a] bg-white hover:bg-slate-100 border border-[#cfe0f5] rounded-2xl transition-all">
            <svg width="20" height="20" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M10 19l-7-7m0 0l7-7m-7 7h18" />
            </svg>
          </button>
          <div>
            <h1 className="text-xl sm:text-2xl font-black text-transparent bg-clip-text bg-gradient-to-r from-[#1e3a8a] to-[#2563eb] tracking-tight">🏆 Champions Gallery</h1>
            <p className="text-sm text-slate-600 mt-1">Past season and monthly champions.</p>
          </div>
        </div>
      </header>

      <main className="p-4 sm:p-6 max-w-full max-w-5xl mx-auto px-4 sm:px-6 mx-auto">
        {loading ? (
          <div className="flex items-center justify-center py-10 sm:py-20 gap-2">
            <div className="w-8 h-8 border-2 border-blue-500/30 border-t-blue-500 rounded-full animate-spin" />
            <span className="text-sm font-bold text-slate-500">Loading champions…</span>
          </div>
        ) : error ? (
          <div className="py-8 sm:py-16 bg-white border border-[#cfe0f5] rounded-[2rem] text-center">
            <span className="text-3xl block mb-2">⚠️</span>
            <p className="text-sm font-black text-slate-900">{error}</p>
          </div>
        ) : champions.length === 0 ? (
          <div className="py-8 sm:py-16 bg-white border border-[#cfe0f5] rounded-[2rem] text-center space-y-2">
            <span className="text-3xl block">🏆</span>
            <p className="text-sm font-black text-slate-900">No champions yet</p>
            <p className="text-sm text-slate-500">Season and monthly champions will appear here once a season or month ends.</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {champions.map((c, i) => (
              <button
                key={c.id || i}
                onClick={() => c.userId && navigate(`/profile/${c.userId}`)}
                className="bg-white border border-[#cfe0f5] rounded-[2rem] p-5 text-left hover:border-blue-300 transition-all"
              >
                <div className="flex items-center gap-3">
                  <Avatar src={c.avatar} name={c.username || c.name} className="w-14 h-14 rounded-2xl object-cover border border-[#cfe0f5] shrink-0" />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-black text-slate-900 truncate">
                      {c.kind === 'monthly' ? '🌟' : '👑'} {c.username || c.name}
                    </p>
                    <p className="text-xs text-slate-500 font-bold truncate">
                      {c.seasonName || c.season || c.month || 'Champion'} · {c.rp || c.totalRp || 0} RP
                    </p>
                    {c.title && <p className="text-xs font-black text-[#2563eb] mt-0.5">🏅 {c.title}</p>}
                  </div>
                  <span className="text-2xl shrink-0">{c.kind === 'monthly' ? '🌟' : '👑'}</span>
                </div>
                {c.endedAt && (
                  <p className="text-xs text-slate-400 mt-3">Ended {new Date(c.endedAt).toLocaleDateString()}</p>
                )}
              </button>
            ))}
          </div>
        )}
      </main>
    </div>
  );
};

export default RpChampions;

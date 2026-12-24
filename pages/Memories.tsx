import { BBCodeParser } from '../components/BBCodeParser';
import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { memoriesApi, sfErr, MemoryItem } from '../services/siteFeatures';

const Memories: React.FC = () => {
  const navigate = useNavigate();
  const [items, setItems] = useState<MemoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const data = await memoriesApi.mine();
      setItems(Array.isArray(data) ? data : []);
    } catch (e: any) {
      setError(sfErr(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  return (
    <div className="min-h-screen bg-[#f0f7ff] pb-24 overflow-x-hidden">
      <header className="bg-gradient-to-br from-[#1e3a8a] via-[#2563eb] to-[#1d4ed8] text-white p-4 sm:p-6 pb-16 rounded-b-[2rem] shadow-lg shadow-blue-900/30">
        <div className="max-w-5xl mx-auto flex items-center gap-3">
          <button onClick={() => navigate(-1)} className="p-2.5 bg-white/15 rounded-xl hover:bg-white/25 active:scale-90 transition-all border border-white/20 shrink-0" aria-label="Back">
            <svg width="20" height="20" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M10 19l-7-7m0 0l7-7m-7 7h18" /></svg>
          </button>
          <div>
            <h1 className="text-xl font-black tracking-tight">🕰️ Memories</h1>
            <p className="text-xs text-blue-100 font-medium">Your shouts & photos from this day in past years</p>
          </div>
        </div>
      </header>

      <div className="max-w-5xl mx-auto px-4 sm:px-6 -mt-6 space-y-3">
        {loading ? (
          <div className="bg-white rounded-2xl border border-[#cfe0f5] p-12 text-center">
            <div className="w-8 h-8 mx-auto border-2 border-blue-500/30 border-t-blue-500 rounded-full animate-spin" />
            <p className="text-sm font-black text-slate-500 uppercase tracking-widest mt-3">Loading memories…</p>
          </div>
        ) : error ? (
          <div className="bg-white rounded-2xl border border-red-200 p-6 text-center">
            <p className="text-sm font-bold text-red-600">{error}</p>
            <button onClick={load} className="mt-3 bg-[#2563eb] text-white font-bold text-sm px-6 py-2.5 min-h-[44px] rounded-xl">Retry</button>
          </div>
        ) : items.length === 0 ? (
          <div className="bg-white rounded-2xl border border-[#cfe0f5] p-12 text-center">
            <p className="text-4xl mb-3">🕰️</p>
            <p className="text-sm font-black text-slate-500 uppercase tracking-widest">No memories today</p>
            <p className="text-sm text-slate-500 mt-1">Nothing from this day in previous years — check back tomorrow, or post something today to start a memory!</p>
            <button onClick={() => navigate('/home')} className="mt-4 bg-[#2563eb] text-white font-black text-sm px-6 py-3 min-h-[44px] rounded-xl">Post a Shout</button>
          </div>
        ) : (
          items.map(item => (
            <div key={`${item.kind}-${item.id}`} className="bg-white rounded-2xl border border-[#cfe0f5] p-4 shadow-sm">
              <div className="flex items-center gap-2 mb-2">
                <span className="text-lg">{item.kind === 'photo' ? '📸' : '📣'}</span>
                <span className="text-xs font-black uppercase tracking-widest text-blue-700 bg-blue-50 border border-blue-100 px-2 py-1 rounded-full">
                  {item.yearsAgo} {item.yearsAgo === 1 ? 'year' : 'years'} ago
                </span>
                <span className="text-xs text-slate-500 ml-auto">{item.createdAt ? new Date(item.createdAt).toLocaleDateString() : ''}</span>
              </div>
              {item.kind === 'photo' && item.image && (
                <img src={item.image} alt="Memory" className="w-full max-h-72 object-cover rounded-xl border border-[#cfe0f5] mb-2" loading="lazy" />
              )}
              {item.text && <div className="text-sm text-slate-700 leading-relaxed break-words bbcode-render"><BBCodeParser rawText={item.text} /></div>}
            </div>
          ))
        )}
      </div>
    </div>
  );
};

export default Memories;

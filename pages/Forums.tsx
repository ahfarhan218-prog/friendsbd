import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { API_BASE } from '../services/mongoService';
import { fetchWithTimeout, PAGE_LOAD_TIMEOUT_MS } from '../utils/loadTimeout';

const Forums: React.FC = () => {
  const navigate = useNavigate();
  const [categories, setCategories] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  // FIX-21: the fetch had no deadline and no error state — a slow or
  // dead backend left "Loading forums..." on screen forever, and a
  // genuinely empty forum looked identical to a failed load. 5s timeout,
  // a real error state with retry, and a distinct empty state.
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    fetchWithTimeout(`${API_BASE}/forum/categories`, undefined, PAGE_LOAD_TIMEOUT_MS)
      .then(r => {
        if (!r.ok) throw new Error(`Forums failed (HTTP ${r.status})`);
        return r.json();
      })
      .then(data => {
        if (cancelled) return;
        setCategories(Array.isArray(data) ? data : []);
        setLoading(false);
      })
      .catch((e: any) => {
        if (cancelled) return;
        console.error('Failed to load forums:', e);
        setLoadError(e?.name === 'AbortError' ? 'Forums took too long to load. Check your connection and try again.' : 'Could not load forums. Please try again.');
        setLoading(false);
      });
    return () => { cancelled = true; };
  }, [reloadKey]);

  return (
    <div className="min-h-screen bg-[#f0f7ff] font-inter pb-24 overflow-x-hidden">
      <header className="relative overflow-hidden bg-gradient-to-br from-[#1e3a8a] via-[#2563eb] to-[#1d4ed8] text-white p-4 sm:p-6 pb-20 rounded-b-[3rem] shadow-lg shadow-blue-900/30">
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_60%_0%,_#2563eb33,_transparent_70%)]" />
        <div className="absolute bottom-0 left-0 right-0 h-12 bg-gradient-to-t from-[#f0f7ff] to-transparent" />
        <div className="absolute top-8 right-4 w-24 h-24 bg-blue-600/10 rounded-full blur-3xl" />
        <div className="relative z-10 flex items-center justify-between flex-wrap gap-2">
          <div className="flex flex-wrap items-center gap-4">
            <button onClick={() => navigate(-1)} className="p-2 bg-black/20 rounded-full active:scale-90 backdrop-blur-sm">
              <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 19l-7-7m0 0l7-7m-7 7h18"/></svg>
            </button>
            <h2 className="text-2xl font-black">Community Forums</h2>
          </div>
          <button onClick={() => navigate('/forum/create')} className="w-10 h-10 bg-blue-100 backdrop-blur-sm rounded-xl flex items-center justify-center text-xl border border-[#cfe0f5] hover:bg-blue-100 transition-all">📝</button>
        </div>
      </header>

      <div className="px-5 -mt-12 space-y-4 pb-24">
        <div className="bg-white p-4 rounded-2xl flex flex-wrap items-center gap-3 border border-[#cfe0f5] focus-within:border-blue-500/30 transition-colors">
          <span className="text-slate-900/60">🔍</span>
          <input placeholder="Search topics..." className="w-full bg-transparent border-none text-sm font-bold outline-none text-slate-900/80 placeholder-slate-400/20" />
        </div>

        {loading && (
          <div className="text-center py-12">
            <p className="text-sm font-black text-gray-500 uppercase tracking-widest">Loading forums...</p>
          </div>
        )}

        {loadError && (
          <div className="text-center py-12 space-y-3">
            <p className="text-sm font-black text-slate-700 uppercase tracking-widest">{loadError}</p>
            <button onClick={() => setReloadKey(k => k + 1)} className="bg-blue-600 text-white font-bold text-sm px-6 py-3 rounded-xl hover:bg-blue-500">Retry</button>
          </div>
        )}

        {!loading && !loadError && categories.length === 0 && (
          <div className="text-center py-12">
            <p className="text-sm font-black text-gray-500 uppercase tracking-widest">No forum categories yet</p>
          </div>
        )}

        {categories.map((cat) => {
          const colorMap: Record<string, string> = { indigo: 'bg-indigo-600', blue: 'bg-blue-600', orange: 'bg-orange-600', rose: 'bg-rose-600', teal: 'bg-teal-600', amber: 'bg-amber-600', violet: 'bg-blue-600', green: 'bg-green-600' };
          return (
            <motion.button key={cat.id} whileTap={{ scale: 0.98 }}
              onClick={() => navigate(`/topic/list?categoryId=${cat.id}&categoryName=${encodeURIComponent(cat.name)}`)}
              className="w-full bg-white p-5 rounded-[2rem] border border-[#cfe0f5] flex flex-wrap items-center gap-5 hover:border-blue-500/30 transition-all text-left shadow-md">
              <div className={`w-14 h-14 rounded-2xl flex items-center justify-center text-2xl text-white shadow-lg ${colorMap[cat.color] || 'bg-blue-600'}`}>
                {cat.icon || '💬'}
              </div>
              <div className="flex-1 min-w-0">
                <h3 className="text-sm font-black text-slate-900">{cat.name}</h3>
                <p className="text-xs sm:text-sm text-slate-900/50 font-bold truncate">{cat.description}</p>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <span className="text-sm font-black bg-blue-500/20 text-blue-700 px-2 py-0.5 rounded-full uppercase tracking-widest">Active</span>
                  <span className="text-sm font-black text-slate-900/40 uppercase tracking-widest">• OPEN</span>
                </div>
              </div>
              <span className="text-slate-900/40 group-hover:text-blue-600 transition-colors">→</span>
            </motion.button>
          );
        })}

        <div className="bg-[#f0f7ff]/80 backdrop-blur-xl border border-[#cfe0f5] shadow-xl shadow-blue-900/10 rounded-[2.5rem] p-4 sm:p-8 text-slate-900 relative overflow-hidden">
          <div className="absolute top-0 right-0 p-16 bg-blue-500/10 rounded-full blur-3xl" />
          <h4 className="text-sm font-black uppercase tracking-widest mb-2 relative z-10 text-transparent bg-clip-text bg-gradient-to-r from-blue-400 to-blue-500">Start a Thread</h4>
          <p className="text-xs sm:text-sm text-slate-900/50 leading-relaxed mb-6 relative z-10">Have something interesting to share with the whole community? Create your own public thread now.</p>
          <button onClick={() => navigate('/forum/create')} className="w-full bg-gradient-to-r from-blue-600 to-indigo-600 text-white font-black py-4 rounded-2xl text-xs sm:text-sm uppercase tracking-widest shadow-xl shadow-blue-900/40 relative z-10 hover:opacity-90 transition-all active:scale-[0.98]">New Discussion 🚀</button>
        </div>
      </div>
    </div>
  );
};

export default Forums;


// Moderator Tools page (P1, 2026-12-09).
//
// Page shell only: it renders exactly the tools GET /api/mod-tools
// returns for this staff member — search + category filter run on that
// permitted set, never on a wider list. The server is the source of
// truth: a moderator with 10 of 26 permissions sees exactly those 10
// cards, and the other 16 leave no trace (no names, no counts, no locked
// cards). A moderator with zero permitted tools gets the empty state, not
// an error. Non-staff never get here (protectStaff on the route) and get
// the denied state if the list endpoint 403s anyway.

import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { fetchModTools, ModTool } from '../services/modTools';
import { StaffPinSelfService } from '../components/StaffPinManager';
import { triggerToast } from '../components/NotificationToast';
import { QUIZ_SYSTEM_HIDDEN } from '../utils/quizVisibility';

const ModTools: React.FC = () => {
  const navigate = useNavigate();
  const [tools, setTools] = useState<ModTool[]>([]);
  const [loading, setLoading] = useState(true);
  const [denied, setDenied] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('All');
  // Admin-only entry to the permission tick-list; tasks are for every
  // staff member. Buttons, not links — the tool cards stay the only
  // links on this page. Role comes from the session (the server still
  // enforces both destinations).
  const [isAdmin] = useState(() => {
    try {
      return (JSON.parse(localStorage.getItem('user_session') || '{}') as any)?.role === 'admin';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const list = await fetchModTools();
        if (!cancelled) {
          setTools(QUIZ_SYSTEM_HIDDEN ? list.filter((t: ModTool) => t.key !== 'quiz-question-review' && t.key !== 'live-quiz-manage') : list);
          setLoading(false);
        }
      } catch (err: any) {
        if (cancelled) return;
        if (err?.status === 403) setDenied(true);
        else setLoadError(err?.message || 'Could not load Moderator Tools.');
        setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  // Categories come from the permitted tools only — a category with no
  // permitted tool never appears as a filter chip.
  const categories = useMemo(() => {
    const seen = new Set<string>();
    for (const t of tools) seen.add(t.category);
    return ['All', ...Array.from(seen).sort()];
  }, [tools]);

  const visibleTools = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tools.filter((t) => {
      if (category !== 'All' && t.category !== category) return false;
      if (!q) return true;
      return t.label.toLowerCase().includes(q) || t.description.toLowerCase().includes(q);
    });
  }, [tools, search, category]);

  if (loading) {
    return (
      <div className="min-h-screen bg-[#f0f7ff] flex items-center justify-center text-slate-900 font-black animate-pulse">
        LOADING MODERATOR TOOLS...
      </div>
    );
  }

  if (denied) {
    return (
      <div className="min-h-screen bg-[#f0f7ff] flex flex-col items-center justify-center p-4 text-center text-slate-900">
        <div className="text-5xl mb-4">🛡️</div>
        <h1 className="text-xl sm:text-2xl font-black uppercase tracking-tight mb-2">Staff Only</h1>
        <p className="text-slate-600 text-sm max-w-xs">Moderator Tools is only available to admins and moderators.</p>
        <button onClick={() => navigate('/home')} className="mt-5 px-5 py-3 rounded-xl bg-blue-600 text-white font-black text-sm min-h-[48px]">Back to Home</button>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="min-h-screen bg-[#f0f7ff] flex flex-col items-center justify-center p-4 text-center text-slate-900">
        <div className="text-5xl mb-4">⚠️</div>
        <h1 className="text-xl sm:text-2xl font-black uppercase tracking-tight mb-2">Could Not Load Tools</h1>
        <p className="text-slate-600 text-sm max-w-xs">{loadError}</p>
        <button onClick={() => window.location.reload()} className="mt-5 px-5 py-3 rounded-xl bg-blue-600 text-white font-black text-sm min-h-[48px]">Try Again</button>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#f0f7ff] text-slate-900 pb-4 sm:pb-28 font-inter w-full overflow-x-hidden">
      <header className="relative overflow-hidden bg-gradient-to-br from-blue-900 via-blue-700 to-blue-500 pt-6 pb-16 sm:pt-10 sm:pb-20 px-4 sm:px-6">
        <div className="relative z-10 max-w-5xl mx-auto">
          <button onClick={() => navigate('/home')} className="text-sm font-black text-blue-100 hover:text-white uppercase tracking-widest">← Home</button>
          <h1 className="text-xl sm:text-3xl font-black text-white tracking-tight mt-2">🛡️ Moderator Tools</h1>
          <p className="text-xs sm:text-sm text-blue-100/90 font-medium mt-1">The tools you have permission to use — nothing else is listed here.</p>
        </div>
      </header>

      <div className="px-3 sm:px-4 -mt-6 space-y-4 relative z-10 max-w-5xl mx-auto w-full">
        <StaffPinSelfService onMessage={(msg) => triggerToast({ id: 'pin-' + Date.now(), senderId: 'admin', senderName: 'Admin', senderAvatar: '', type: 'SYSTEM', message: msg, timestamp: Date.now(), isRead: false } as any)} />
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => navigate('/mod-tools/tasks')} className="px-3 py-2 rounded-xl bg-white border border-[#cfe0f5] text-slate-700 font-black text-xs uppercase tracking-wider min-h-[40px] shadow-sm">📋 My Tasks</button>
          {isAdmin ? <button type="button" onClick={() => navigate('/mod-tools/permissions')} className="px-3 py-2 rounded-xl bg-white border border-[#cfe0f5] text-slate-700 font-black text-xs uppercase tracking-wider min-h-[40px] shadow-sm">🔑 Manage Permissions</button> : null}
        </div>
        {tools.length === 0 ? (
          <div className="bg-white border border-[#cfe0f5] rounded-2xl p-6 shadow-sm text-center">
            <p className="text-4xl mb-3">🛡️</p>
            <h2 className="text-lg font-black text-slate-900">No tools assigned yet</h2>
            <p className="text-sm text-slate-600 mt-1 max-w-sm mx-auto">An admin has not assigned any Moderator Tools to your account yet. Ask an admin to assign the tools you need.</p>
          </div>
        ) : (
          <>
            <div className="bg-white border border-blue-100 rounded-2xl p-3.5 shadow-sm shadow-blue-200/40">
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search tools..."
                className="w-full bg-transparent border border-blue-100 rounded-xl px-3 py-2.5 text-sm text-slate-800 placeholder-slate-400 outline-none font-medium"
              />
              <div className="flex gap-1.5 mt-2.5 overflow-x-auto no-scrollbar">
                {categories.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setCategory(c)}
                    className={`px-2.5 py-1 rounded-lg text-sm font-black uppercase tracking-wider shrink-0 transition-all ${category === c ? 'bg-blue-600 text-white' : 'bg-blue-50 text-slate-600 hover:bg-blue-100'}`}
                  >
                    {c}
                  </button>
                ))}
              </div>
            </div>

            {visibleTools.length === 0 ? (
              <div className="bg-white border border-[#cfe0f5] rounded-2xl p-6 shadow-sm text-center">
                <p className="text-sm font-bold text-slate-600">No tools match your search.</p>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {visibleTools.map((tool) => (
                  <Link
                    key={tool.key}
                    to={tool.href}
                    className="bg-white border border-[#cfe0f5] rounded-2xl p-4 shadow-sm text-left hover:border-blue-300 active:scale-[0.99] transition-all flex items-start gap-3"
                  >
                    <span className="text-2xl shrink-0" aria-hidden="true">{tool.icon}</span>
                    <span className="min-w-0">
                      <span className="block text-sm font-black text-slate-900">{tool.label}</span>
                      <span className="block text-xs text-slate-500 font-medium mt-0.5">{tool.description}</span>
                      <span className="inline-block mt-2 text-[11px] font-black uppercase tracking-widest text-blue-700 bg-blue-50 px-2 py-0.5 rounded-full">{tool.category}</span>
                    </span>
                  </Link>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
};

export default ModTools;

import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { BBCodeParser } from '../components/BBCodeParser';
import { API_BASE, getAuthHeaders } from '../services/mongoService';

// BBCode Guide (2026-12-24 redesign): normal tags visible to every
// member; the Rules category + short quiz-rule codes are staff/admin
// only and stripped server-side for members (server/routes/bbGuide.js),
// so they never reach a member's browser. Search + category tabs +
// copy button + live preview per card, mobile + PC.
const BBCodeGuide: React.FC = () => {
  const navigate = useNavigate();
  const [copied, setCopied] = useState('');
  const [categories, setCategories] = useState<any[]>([]);
  const [quizRules, setQuizRules] = useState<string[][]>([]);
  const [isStaff, setIsStaff] = useState(false);
  const [state, setState] = useState<'loading' | 'ok' | 'denied' | 'error'>('loading');
  const [query, setQuery] = useState('');
  const [tab, setTab] = useState('all');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`${API_BASE}/bb-guide`, { headers: getAuthHeaders() });
        if (res.status === 401 || res.status === 403) { if (!cancelled) setState('denied'); return; }
        if (!res.ok) throw new Error('load failed');
        const data = await res.json();
        if (cancelled) return;
        setCategories(Array.isArray(data.categories) ? data.categories : []);
        setQuizRules(Array.isArray(data.quizRules) ? data.quizRules : []);
        setIsStaff(!!data.isStaff);
        setState('ok');
      } catch { if (!cancelled) setState('error'); }
    })();
    return () => { cancelled = true; };
  }, []);

  const copyCode = async (code: string) => {
    try { await navigator.clipboard.writeText(code); setCopied(code); setTimeout(() => setCopied(''), 1500); } catch { /* clipboard unavailable */ }
  };

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return categories
      .filter((c) => tab === 'all' || c.id === tab)
      .map((c) => ({
        ...c,
        tags: (c.tags || []).filter((t: any) =>
          !q || `${t.name} ${t.tag} ${t.desc}`.toLowerCase().includes(q)),
      }))
      .filter((c) => c.tags.length > 0);
  }, [categories, query, tab]);

  const totalTags = categories.reduce((n, c) => n + (c.tags?.length || 0), 0);

  return (
    <div className="min-h-screen bg-[#f0f7ff] pb-4 sm:pb-24 font-inter overflow-x-hidden">
      <header className="bg-gradient-to-br from-[#1e3a8a] via-[#2563eb] to-[#1d4ed8] text-white p-4 sm:p-6 pb-16 sm:pb-20 rounded-b-[2rem] sm:rounded-b-[3.5rem]">
        <div className="flex items-center gap-4 flex-wrap">
          <button onClick={() => navigate(-1)} aria-label="Back" className="p-2 bg-white/20 rounded-xl shrink-0">
            <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M15 19l-7-7 7-7"/></svg>
          </button>
          <div className="min-w-0">
            <h2 className="text-xl sm:text-2xl font-black italic tracking-tighter">BBCODE GUIDE</h2>
            <p className="text-xs sm:text-sm font-black uppercase text-blue-100">
              {totalTags} tags · tap Copy, paste anywhere
              {isStaff && <span className="ml-2 bg-white/25 rounded-full px-2 py-0.5 normal-case">🔒 Staff view</span>}
            </p>
          </div>
        </div>
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="🔍 Search BBCode… (bold, clr, user, fbdmember)"
          className="mt-4 w-full rounded-2xl bg-white text-slate-800 font-bold px-4 py-3 text-sm outline-none focus:ring-4 focus:ring-white/40 placeholder:text-slate-400"
        />
      </header>

      <div className="px-4 sm:px-5 -mt-8 space-y-4 sm:space-y-6 max-w-5xl mx-auto w-full">
        {state === 'loading' && (
          <div className="space-y-3" aria-label="Loading guide">
            {[0, 1, 2].map((i) => <div key={i} className="bg-white rounded-[2rem] border border-[#cfe0f5] p-6 animate-pulse"><div className="h-4 bg-blue-100 rounded w-1/3 mb-3" /><div className="h-4 bg-blue-50 rounded w-2/3" /></div>)}
          </div>
        )}
        {state === 'denied' && <div className="bg-white rounded-[2.5rem] shadow-xl border border-[#cfe0f5] p-8 text-center font-black text-slate-600">🔒 Please log in to see the BBCode Guide.</div>}
        {state === 'error' && <div className="bg-white rounded-[2.5rem] shadow-xl border border-[#cfe0f5] p-8 text-center font-black text-slate-600">Could not load the guide. Please try again.</div>}

        {state === 'ok' && (<>
          <div className="flex gap-2 overflow-x-auto pb-1 -mx-1 px-1">
            {[{ id: 'all', label: '✨ All' }, ...categories].map((c: any) => (
              <button key={c.id} onClick={() => setTab(c.id)}
                className={`shrink-0 px-4 py-2.5 min-h-[44px] rounded-full text-xs sm:text-sm font-black transition-all ${tab === c.id ? 'bg-[#2563eb] text-white shadow-lg shadow-blue-900/25' : 'bg-white text-[#1e3a8a] border border-[#cfe0f5]'}`}>
                {c.label}
              </button>
            ))}
          </div>

          {visible.length === 0 && (
            <div className="bg-white rounded-[2.5rem] border border-[#cfe0f5] p-8 text-center font-black text-slate-500">
              No BBCode found for “{query}”.
            </div>
          )}

          {visible.map((cat: any) => (
            <section key={cat.id}>
              <h3 className="text-sm font-black uppercase tracking-widest text-[#1e3a8a] mb-2 px-1">{cat.label}</h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {cat.tags.map((item: any) => (
                  <div key={item.tag} className="bg-white rounded-[1.75rem] shadow-md border border-[#cfe0f5] p-4 flex flex-col gap-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-black text-slate-800">{item.name}</p>
                        <p className="text-xs font-bold text-slate-500">{item.desc}</p>
                      </div>
                      <button onClick={() => copyCode(item.example)}
                        className="shrink-0 px-3 py-2 min-h-[40px] rounded-xl bg-[#2563eb] text-white text-xs font-black active:scale-95 transition-all">
                        {copied === item.example ? 'Copied ✓' : 'Copy'}
                      </button>
                    </div>
                    <code className="text-xs sm:text-sm font-bold text-blue-700 bg-blue-50 border border-[#cfe0f5] px-2.5 py-1.5 rounded-xl break-all whitespace-pre-wrap">{item.example}</code>
                    <div className="text-sm text-slate-700 bg-[#f0f7ff]/50 rounded-xl px-2.5 py-1.5">
                      <span className="text-[10px] font-black uppercase tracking-widest text-slate-400 block">Preview</span>
                      <BBCodeParser rawText={item.example} />
                    </div>
                  </div>
                ))}
              </div>
            </section>
          ))}

          {isStaff && quizRules.length > 0 && (
            <div className="bg-white rounded-[2.5rem] shadow-xl border border-[#cfe0f5] p-4 sm:p-6">
              <h4 className="text-sm font-black uppercase tracking-widest text-[#1e3a8a] mb-1">🧠 Specific Quiz Rules — copy &amp; paste 🔒 Staff only</h4>
              <p className="text-sm text-slate-500 font-bold mb-4">Short code, no URL needed. Members cannot see this section.</p>
              <div className="space-y-2">
                {quizRules.map(([name, code]) => (
                  <div key={code} className="flex flex-wrap items-center gap-2 bg-blue-50/60 border border-[#cfe0f5] rounded-2xl px-3 py-2.5">
                    <span className="text-sm font-black text-slate-700 min-w-[130px]">{name}</span>
                    <code className="text-xs sm:text-sm font-bold text-blue-700 break-all flex-1">{code}</code>
                    <BBCodeParser rawText={code} />
                    <button onClick={() => copyCode(code)} className="shrink-0 px-3 py-2 min-h-[40px] rounded-xl bg-[#2563eb] text-white text-xs font-black">
                      {copied === code ? 'Copied ✓' : 'Copy'}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="bg-amber-50 border border-amber-200 rounded-[2rem] p-4 sm:p-5 text-sm font-bold text-amber-800">
            🚫 External website links are blocked to stop spam. Only FriendsBD internal links work.
          </div>

          <button onClick={() => navigate('/bb-editor')} className="w-full bg-[#2563eb] text-white font-black py-4 rounded-2xl text-xs sm:text-sm uppercase tracking-widest shadow-xl active:scale-[0.99] transition-all">
            Try Editor Now 🚀
          </button>
        </>)}
      </div>
    </div>
  );
};

export default BBCodeGuide;

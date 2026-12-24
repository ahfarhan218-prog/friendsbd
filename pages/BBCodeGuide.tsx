import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { BBCodeParser } from '../components/BBCodeParser';
import { API_BASE, getAuthHeaders } from '../services/mongoService';

// Staff/admin ONLY (2026-12-24): guide content (incl. short quiz-rule
// codes) is fetched from the staff-only API — it is not in the
// frontend bundle, so normal users cannot see it. Route is also
// role-gated in App.tsx; member/guest direct API calls get 401/403.
// [rule]/[rules] tags still render for everyone; Rules page public.
const BBCodeGuide: React.FC = () => {
  const navigate = useNavigate();
  const [copied, setCopied] = useState('');
  const [tags, setTags] = useState<any[]>([]);
  const [quizRules, setQuizRules] = useState<string[][]>([]);
  const [state, setState] = useState<'loading' | 'ok' | 'denied' | 'error'>('loading');
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`${API_BASE}/bb-guide`, { headers: getAuthHeaders() });
        if (res.status === 401 || res.status === 403) { if (!cancelled) setState('denied'); return; }
        if (!res.ok) throw new Error('load failed');
        const data = await res.json();
        if (cancelled) return;
        setTags(Array.isArray(data.tags) ? data.tags : []);
        setQuizRules(Array.isArray(data.quizRules) ? data.quizRules : []);
        setState('ok');
      } catch { if (!cancelled) setState('error'); }
    })();
    return () => { cancelled = true; };
  }, []);
  const copyCode = async (code: string) => {
    try { await navigator.clipboard.writeText(code); setCopied(code); setTimeout(() => setCopied(''), 1500); } catch { /* clipboard unavailable */ }
  };

  return (
    <div className="min-h-screen bg-[#f0f7ff] pb-4 sm:pb-24 font-inter overflow-x-hidden">
      <header className="bg-gradient-to-br from-[#1e3a8a] via-[#2563eb] to-[#1d4ed8] text-white p-4 sm:p-6 pb-16 sm:pb-20 rounded-b-[2rem] sm:rounded-b-[3.5rem] flex items-center gap-4 flex-wrap">
        <button onClick={() => navigate(-1)} className="p-2 bg-white/20 rounded-xl">
          <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M15 19l-7-7 7-7"/></svg>
        </button>
        <div>
          <h2 className="text-xl font-black italic tracking-tighter">BBCODE GUIDE</h2>
          <p className="text-sm font-black uppercase text-blue-100">Master the formatting</p>
        </div>
      </header>

      <div className="px-5 -mt-6 space-y-3 sm:space-y-6">
        {state === 'loading' && <div className="bg-white rounded-[2.5rem] shadow-xl border border-[#cfe0f5] p-8 text-center font-black text-[#1e3a8a] animate-pulse">Loading guide…</div>}
        {state === 'denied' && <div className="bg-white rounded-[2.5rem] shadow-xl border border-[#cfe0f5] p-8 text-center font-black text-slate-600">🔒 Staff only. This guide is visible to staff and admins only.</div>}
        {state === 'error' && <div className="bg-white rounded-[2.5rem] shadow-xl border border-[#cfe0f5] p-8 text-center font-black text-slate-600">Could not load the guide. Please try again.</div>}
        {state === 'ok' && (<>
        <div className="bg-white rounded-[2.5rem] shadow-xl border border-[#cfe0f5] overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <thead className="bg-[#f0f7ff] text-sm font-black uppercase tracking-widest text-slate-500">
                <tr>
                  <th className="p-5">BBCode Tag</th>
                  <th className="p-5">Result</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#cfe0f5]">
                {tags.map((item, idx) => (
                  <tr key={idx}>
                    <td className="p-5">
                      <code className="text-xs sm:text-sm font-bold text-blue-600 bg-blue-50 px-2 py-1 rounded-md">{item.tag}</code>
                      <p className="text-sm text-slate-500 mt-1 uppercase font-bold">{item.desc}</p>
                    </td>
                    <td className="p-5">
                      <div className="text-xs sm:text-sm font-medium text-slate-700">
                        <BBCodeParser rawText={item.example} />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="bg-white rounded-[2.5rem] shadow-xl border border-[#cfe0f5] p-4 sm:p-6">
          <h4 className="text-sm font-black uppercase tracking-widest text-[#1e3a8a] mb-1">🧠 Specific Quiz Rules — copy &amp; paste</h4>
          <p className="text-sm text-slate-500 font-bold mb-4">Short code, no URL needed. Tap Copy, paste in your topic — it opens that rule directly.</p>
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

        <div className="bg-amber-50 border border-amber-200 rounded-[2rem] p-4 sm:p-5 text-sm font-bold text-amber-800">
           🚫 External website links are blocked to stop spam. Only FriendsBD internal links work — use [rules]FriendsBD Rules[/rules] instead of a URL.
         </div>
        <div className="bg-white rounded-[2.5rem] p-4 sm:p-8 text-slate-900 relative overflow-hidden border border-[#cfe0f5]">
           <div className="absolute -top-10 -right-10 w-48 h-48 bg-[#2563eb]/10 rounded-full blur-3xl" />
           <h4 className="text-sm font-black uppercase tracking-widest mb-2 relative z-10 text-[#1e3a8a]">Complex Example</h4>
           <div className="bg-blue-50 border border-[#cfe0f5] rounded-2xl p-4 mb-6 relative z-10">
              <p className="text-xs sm:text-sm font-mono text-blue-700 mb-4 whitespace-pre-wrap">
                [center][b][size=20px]GRAND TOURNAMENT![/size][/b][/center]
                [quote]Join the battle this weekend and win [color=#FFD700]GOLD COINS![/color][/quote]
              </p>
              <div className="bg-white p-4 rounded-xl text-slate-800 text-xs sm:text-sm">
                <BBCodeParser rawText="[center][b][size=18px]GRAND TOURNAMENT![/size][/b][/center]\n[quote]Join the battle this weekend and win [color=#FFD700]GOLD COINS![/color][/quote]" />
              </div>
           </div>
           <button onClick={() => navigate('/bb-editor')} className="w-full bg-[#2563eb] text-white font-black py-4 rounded-2xl text-xs sm:text-sm uppercase tracking-widest shadow-xl">Try Editor Now 🚀</button>
        </div>
        </>)}
      </div>
    </div>
  );
};

export default BBCodeGuide;


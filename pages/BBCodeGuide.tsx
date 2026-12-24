import React, { useEffect, useMemo, useRef, useState } from 'react';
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
  const searchRef = useRef<HTMLInputElement>(null);

  // Demo header search shortcut: "/" focuses the search bar.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (e.key === '/' && target && !['INPUT', 'TEXTAREA'].includes(target.tagName)) {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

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

  return (
    <div className="min-h-screen bg-[#f0f7ff] pb-4 sm:pb-24 font-inter overflow-x-hidden">
      {/* Header ported verbatim from the approved demo inner hero:
          140deg navy gradient, watermark brackets, member/staff pills,
          eyebrow, mono-bracket title, subtitle, in-hero search.
          Badge/subtitle scope follows the final rule: all Rules
          BBCode is staff/admin only. */}
      <header
        className="relative mx-auto w-full max-w-[1232px] overflow-hidden text-white lg:rounded-3xl shadow-lg"
        style={{ background: 'linear-gradient(140deg,#0f2560 0%,#1e3a8a 46%,#2563eb 100%)' }}
      >
        <div aria-hidden="true" className="pointer-events-none absolute select-none font-mono font-black leading-none" style={{ right: -18, top: -34, fontSize: 150, color: 'rgba(255,255,255,.09)', transform: 'rotate(10deg)' }}>[ ]</div>
        <div aria-hidden="true" className="pointer-events-none absolute select-none font-mono font-black leading-none" style={{ right: 118, bottom: -16, fontSize: 64, color: 'rgba(255,255,255,.09)', transform: 'rotate(-8deg)' }}>[b]</div>
        <div className="relative px-5 pt-[26px] pb-5 sm:px-[34px] sm:pt-8 sm:pb-6">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-full px-[11px] py-1.5 text-[11px] font-extrabold uppercase shadow-[0_6px_14px_rgba(0,0,0,.25)]" style={{ background: 'linear-gradient(135deg,#047857,#10b981)', letterSpacing: '.07em' }}>👥 All Members</span>
            <span className="rounded-full px-[11px] py-1.5 text-[11px] font-extrabold uppercase shadow-[0_6px_14px_rgba(0,0,0,.25)]" style={{ background: 'linear-gradient(135deg,#b45309,#f59e0b)', letterSpacing: '.07em' }}>🔒 Rules: Staff Only</span>
            <span className="text-[11px] font-extrabold uppercase text-[#bfdbfe]" style={{ letterSpacing: '.14em' }}>FriendsBD · BBCode Guide</span>
            {state === 'loading'
              ? <span aria-label="Loading tag count" className="h-6 w-28 animate-pulse rounded-full bg-white/25" />
              : state === 'ok' && <span className="rounded-full bg-white/15 px-3 py-1 text-[11px] font-extrabold uppercase">{categories.reduce((n, c) => n + (c.tags?.length || 0), 0)} tags · {categories.length} categories</span>}
          </div>

          <h2 className="mt-3 mb-1.5 text-[30px] sm:text-[38px] font-black leading-tight" style={{ letterSpacing: '-.02em' }}>
            <span className="font-mono text-[#93c5fd]">[</span>BBCode<span className="font-mono text-[#93c5fd]">]</span> Guide
          </h2>
          <p className="max-w-[520px] text-[13.5px] font-semibold leading-[1.55] text-[#dbeafe]">
            Shout, forum ar conference — sob jaygay kaj kore. Code copy kore bosao, preview te dekho kemon dekhabe. Member-ra sob dekhte parbe — sudhu Rules link Staff/Admin er jonno.
          </p>

          <div className="relative mt-4 max-w-[560px]">
            <span aria-hidden="true" className="absolute left-3.5 top-1/2 -translate-y-1/2 text-base">🔍</span>
            <input
              ref={searchRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Tag khujo… jemon: rule, color, bold"
              className="h-12 w-full rounded-[14px] bg-white pl-11 pr-12 text-sm font-bold text-slate-800 shadow-[0_12px_24px_rgba(6,20,55,.28)] outline-none focus:ring-4 focus:ring-white/40 placeholder:text-slate-400"
            />
            <kbd aria-hidden="true" className="absolute right-3 top-1/2 -translate-y-1/2 rounded-md bg-[#eef4ff] px-2 py-0.5 font-mono text-[11px] font-bold text-[#1e3a8a]">/</kbd>
          </div>
        </div>
      </header>

      {state === 'ok' && (
        <div className="relative z-10 mt-4">
          <div className="mx-auto flex w-full max-w-[1232px] gap-2 overflow-x-auto px-4 py-1 sm:px-5 lg:px-0">
            {[{ id: 'all', label: '✨ All' }, ...categories].map((c: any) => (
              <button key={c.id} onClick={() => setTab(c.id)}
                className={`min-h-[44px] shrink-0 rounded-full px-4 py-2.5 text-xs font-black transition-all sm:text-sm ${tab === c.id ? 'bg-[#2563eb] text-white shadow-lg shadow-blue-900/25' : 'border border-[#cfe0f5] bg-white text-[#1e3a8a]'}`}>
                {c.label}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="mx-auto mt-4 w-full max-w-[1232px] space-y-4 px-4 sm:mt-6 sm:space-y-6 sm:px-5 lg:px-0">
        {state === 'loading' && (
          <div className="space-y-3" aria-label="Loading guide">
            {[0, 1, 2].map((i) => <div key={i} className="bg-white rounded-[2rem] border border-[#cfe0f5] p-6 animate-pulse"><div className="h-4 bg-blue-100 rounded w-1/3 mb-3" /><div className="h-4 bg-blue-50 rounded w-2/3" /></div>)}
          </div>
        )}
        {state === 'denied' && <div className="bg-white rounded-[2.5rem] shadow-xl border border-[#cfe0f5] p-8 text-center font-black text-slate-600">🔒 Please log in to see the BBCode Guide.</div>}
        {state === 'error' && <div className="bg-white rounded-[2.5rem] shadow-xl border border-[#cfe0f5] p-8 text-center font-black text-slate-600">Could not load the guide. Please try again.</div>}

        {state === 'ok' && (<>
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

          {isStaff && (
            <div className="bg-amber-50 border border-amber-200 rounded-[2rem] p-4 sm:p-5 text-sm font-bold text-amber-800">
              🚫 External website links are blocked to stop spam. Only FriendsBD internal links work.
            </div>
          )}

          <button onClick={() => navigate('/bb-editor')} className="w-full bg-[#2563eb] text-white font-black py-4 rounded-2xl text-xs sm:text-sm uppercase tracking-widest shadow-xl active:scale-[0.99] transition-all">
            Try Editor Now 🚀
          </button>
        </>)}
      </div>
    </div>
  );
};

export default BBCodeGuide;

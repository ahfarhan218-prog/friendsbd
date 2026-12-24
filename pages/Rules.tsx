import React, { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { API_BASE } from '../services/mongoService';

// FriendsBD Rules page (2026-12-24): Site / Quiz / Winner rules in
// English + Bangla, admin-editable from Admin Panel → Rules. Content
// comes from GET /api/rules (public, active rules only) — nothing is
// hardcoded here, so an admin edit shows without a deploy.
type RuleTab = 'site' | 'quiz' | 'winner' | 'newbie';
type Lang = 'en' | 'bn';
interface Rule {
  id: string; slug: string; tab: RuleTab; category: string; icon: string;
  titleEn: string; titleBn: string; bodyEn: string; bodyBn: string;
  order: number; active: boolean; link?: string; updatedAt?: number;
}

const TABS: { id: RuleTab; icon: string; en: string; bn: string }[] = [
  { id: 'site', icon: '🏠', en: 'Site Rules', bn: 'সাইট নিয়ম' },
  { id: 'quiz', icon: '🧠', en: 'Quiz Rules', bn: 'কুইজ নিয়ম' },
  { id: 'winner', icon: '🏆', en: 'Winner & Rewards', bn: 'বিজয়ী ও রিওয়ার্ড' },
  { id: 'newbie', icon: '🌱', en: 'Newbie Guide', bn: 'নতুনদের গাইড' },
];

const Rules: React.FC = () => {
  const [params, setParams] = useSearchParams();
  const initialTab = (['site', 'quiz', 'winner', 'newbie'].includes(params.get('tab') || '')
    ? params.get('tab') : 'site') as RuleTab;
  const [tab, setTab] = useState<RuleTab>(initialTab);
  const [lang, setLang] = useState<Lang>(() => {
    const q = params.get('lang');
    if (q === 'bn' || q === 'en') return q;
    try { return localStorage.getItem('rules_lang') === 'bn' ? 'bn' : 'en'; } catch { return 'en'; }
  });
  const [rules, setRules] = useState<Rule[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('all');
  const [openId, setOpenId] = useState<string | null>(null);

  const load = async () => {
    setError('');
    try {
      const res = await fetch(`${API_BASE}/rules`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not load rules');
      setRules(Array.isArray(data.rules) ? data.rules : []);
    } catch (e: any) {
      setError(e?.message || 'Could not load rules. Please try again.');
    } finally { setLoaded(true); }
  };
  useEffect(() => { load(); }, []);
  // [rule=slug] deep link: open that rule, switch to its tab, scroll to it.
  useEffect(() => {
    const slug = (params.get('rule') || '').toLowerCase();
    if (!slug || rules.length === 0) return;
    const found = rules.find(r => r.slug.toLowerCase() === slug);
    if (!found) return;
    setTab(found.tab); setCategory('all'); setOpenId(found.id);
    requestAnimationFrame(() => document.getElementById(`rule-${found.slug}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  }, [rules, params]);

  const pickTab = (t: RuleTab) => {
    setTab(t); setCategory('all'); setOpenId(null);
    setParams({ tab: t, lang }, { replace: true });
  };
  const pickLang = (l: Lang) => {
    setLang(l);
    try { localStorage.setItem('rules_lang', l); } catch { /* private mode */ }
    setParams({ tab, lang: l }, { replace: true });
  };

  const title = (r: Rule) => (lang === 'bn' ? (r.titleBn || r.titleEn) : (r.titleEn || r.titleBn));
  const body = (r: Rule) => (lang === 'bn' ? (r.bodyBn || r.bodyEn) : (r.bodyEn || r.bodyBn));

  const tabRules = useMemo(
    () => rules.filter(r => r.tab === tab).sort((a, b) => a.order - b.order),
    [rules, tab],
  );
  const categories = useMemo(
    () => [...new Set(tabRules.map(r => r.category || 'General'))],
    [tabRules],
  );
  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tabRules.filter(r => {
      if (category !== 'all' && (r.category || 'General') !== category) return false;
      if (!q) return true;
      return [r.titleEn, r.titleBn, r.bodyEn, r.bodyBn, r.category]
        .join(' ').toLowerCase().includes(q);
    });
  }, [tabRules, category, search]);

  // Search auto-opens the first match so the answer is visible at once.
  useEffect(() => {
    if (search.trim() && visible.length > 0) setOpenId(visible[0].id);
  }, [search, visible]);

  return (
    <div className="min-h-screen bg-[#f0f7ff] pb-24 sm:pb-10">
      <div className="mx-auto w-full max-w-[1232px] space-y-4 px-4 pt-5 sm:px-6 lg:px-0">
        {/* Hero */}
        <header className="rounded-3xl p-5 sm:p-7 text-white shadow-lg bg-gradient-to-r from-[#1e3a8a] to-[#2563eb]">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h1 className="text-2xl sm:text-3xl font-black">{tab === 'newbie' ? '🌱' : '📜'} {tab === 'newbie'
                ? (lang === 'bn' ? 'FriendsBD নতুনদের গাইড' : 'FriendsBD Newbie Guide')
                : (lang === 'bn' ? 'FriendsBD নিয়মাবলী' : 'FriendsBD Rules')}</h1>
              <p className="text-sm text-blue-100 mt-1">
                {tab === 'newbie'
                  ? (lang === 'bn' ? 'প্রথম ধাপ, সব ফিচার, earn/spend ও সাহায্য — সহজ ভাষায়।' : 'First steps, every feature, earn/spend and help — in simple words.')
                  : (lang === 'bn' ? 'সাইট, কুইজ ও বিজয়ী রিওয়ার্ডের সব নিয়ম এক জায়গায়।' : 'Site, quiz and winner reward rules — all in one place.')}
              </p>
            </div>
            <div className="flex shrink-0 rounded-full bg-white/15 p-1" role="group" aria-label="Language">
              <button onClick={() => pickLang('en')}
                className={`px-4 py-2 min-h-[40px] rounded-full text-sm font-black transition-all ${lang === 'en' ? 'bg-white text-[#1e3a8a]' : 'text-white'}`}>
                English
              </button>
              <button onClick={() => pickLang('bn')}
                className={`px-4 py-2 min-h-[40px] rounded-full text-sm font-black transition-all ${lang === 'bn' ? 'bg-white text-[#1e3a8a]' : 'text-white'}`}>
                বাংলা
              </button>
            </div>
          </div>
          <input
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder={tab === 'newbie' ? (lang === 'bn' ? '🔍 গাইড খুঁজুন…' : '🔍 Search guide…') : (lang === 'bn' ? '🔍 নিয়ম খুঁজুন…' : '🔍 Search rules…')}
            aria-label={lang === 'bn' ? 'নিয়ম খুঁজুন' : 'Search rules'}
            className="mt-4 w-full rounded-2xl px-4 py-3 min-h-[48px] text-sm font-bold text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-4 focus:ring-white/40"
          />
        </header>

        {/* Tabs — one line, scrolls sideways on small phones */}
        <div className="flex gap-2 overflow-x-auto pb-1 -mx-4 px-4 sm:mx-0 sm:px-0">
          {TABS.map(t => (
            <button key={t.id} onClick={() => pickTab(t.id)}
              className={`shrink-0 whitespace-nowrap px-4 py-2.5 min-h-[44px] rounded-full text-sm font-black transition-all ${tab === t.id
                ? 'bg-[#2563eb] text-white shadow'
                : 'bg-white text-slate-600 border border-[#cfe0f5] hover:bg-blue-50'}`}>
              {t.icon} {lang === 'bn' ? t.bn : t.en}
              <span className={`ml-1.5 text-[11px] px-1.5 py-0.5 rounded-full ${tab === t.id ? 'bg-white/25' : 'bg-blue-50 text-[#2563eb]'}`}>
                {rules.filter(r => r.tab === t.id).length}
              </span>
            </button>
          ))}
        </div>

        {/* Category chips */}
        {categories.length > 1 && (
          <div className="flex gap-2 overflow-x-auto pb-1 -mx-4 px-4 sm:mx-0 sm:px-0">
            {['all', ...categories].map(c => (
              <button key={c} onClick={() => setCategory(c)}
                className={`shrink-0 whitespace-nowrap px-3 py-2 min-h-[40px] rounded-full text-xs font-black transition-all ${category === c
                  ? 'bg-[#1e3a8a] text-white'
                  : 'bg-white text-slate-500 border border-[#cfe0f5]'}`}>
                {c === 'all' ? (lang === 'bn' ? 'সব' : 'All') : c}
              </button>
            ))}
          </div>
        )}

        {/* States */}
        {!loaded && (
          <div className="space-y-3" aria-label="Loading rules">
            {[1, 2, 3, 4].map(i => (
              <div key={i} className="bg-white border border-[#cfe0f5] rounded-2xl p-4 animate-pulse">
                <div className="h-4 w-2/5 bg-blue-100 rounded" />
                <div className="h-3 w-3/5 bg-blue-50 rounded mt-2" />
              </div>
            ))}
          </div>
        )}
        {loaded && error && (
          <div className="bg-white border border-red-200 rounded-2xl p-6 text-center">
            <p className="text-sm font-bold text-red-600">{error}</p>
            <button onClick={() => { setLoaded(false); load(); }}
              className="mt-3 px-5 py-2.5 min-h-[44px] rounded-xl bg-[#2563eb] text-white text-sm font-black">
              {lang === 'bn' ? 'আবার চেষ্টা করুন' : 'Try again'}
            </button>
          </div>
        )}
        {loaded && !error && visible.length === 0 && (
          <div className="bg-white border border-[#cfe0f5] rounded-2xl p-8 text-center">
            <p className="text-3xl">📭</p>
            <p className="text-sm font-bold text-slate-500 mt-2">
              {search.trim()
                ? (lang === 'bn' ? 'এই খোঁজে কোনো নিয়ম পাওয়া যায়নি।' : 'No rule matches your search.')
                : (lang === 'bn' ? 'এখানে এখনো কোনো নিয়ম নেই।' : 'No rules here yet.')}
            </p>
            {search.trim() && (
              <button onClick={() => setSearch('')}
                className="mt-3 px-5 py-2.5 min-h-[44px] rounded-xl bg-blue-50 text-[#2563eb] text-sm font-black">
                {lang === 'bn' ? 'খোঁজ মুছুন' : 'Clear search'}
              </button>
            )}
          </div>
        )}


        {loaded && !error && tab === 'newbie' && visible.length > 0 && (
          <div className="space-y-5">
            {!search.trim() && category === 'all' && (
              <section className="bg-white border border-[#cfe0f5] rounded-3xl p-5 shadow-sm">
                <h2 className="text-lg font-black text-[#1e3a8a]">🚀 {lang === 'bn' ? 'প্রথম ৫ ধাপ' : 'First 5 Steps'}</h2>
                <ol className="mt-4 grid grid-cols-1 gap-3 lg:grid-cols-5">
                  {(lang === 'bn'
                    ? ['Profile সাজান', 'Shout Rules পড়ুন', 'প্রথম shout দিন', 'Apps Center দেখুন', 'Quiz ও game চেষ্টা করুন']
                    : ['Complete your profile', 'Read Shout Rules', 'Post your first shout', 'Explore Apps Center', 'Try a quiz and game']
                  ).map((step, i) => (
                    <li key={step} className="rounded-2xl bg-blue-50 p-4 text-sm font-black text-slate-700">
                      <span className="mb-2 flex h-8 w-8 items-center justify-center rounded-full bg-[#2563eb] text-white">{i + 1}</span>{step}
                    </li>
                  ))}
                </ol>
              </section>
            )}
            <section>
              <h2 className="mb-3 text-lg font-black text-[#1e3a8a]">🧭 {lang === 'bn' ? 'সব ফিচার' : 'All Features'}</h2>
              <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
                {visible.filter(r => r.category !== 'FAQ').map(r => (
                  <article key={r.id} id={`rule-${r.slug}`} className="flex flex-col rounded-3xl border border-[#cfe0f5] bg-white p-5 shadow-sm">
                    <div className="flex items-center gap-3">
                      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-blue-50 text-xl">{r.icon || '🌱'}</span>
                      <span className="min-w-0">
                        <h3 className="break-words text-base font-black text-[#1e3a8a]">{title(r)}</h3>
                        <span className="text-[11px] font-black uppercase tracking-widest text-slate-400">{r.category}</span>
                      </span>
                    </div>
                    <p className="mt-3 flex-1 whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-600">{body(r)}</p>
                    {r.link && /^\/[a-z0-9/_?=&%#.-]*$/i.test(r.link) && (
                      <Link to={r.link} className="mt-4 inline-flex min-h-[44px] items-center justify-center rounded-xl bg-[#2563eb] px-4 text-sm font-black text-white">
                        {lang === 'bn' ? 'খুলুন →' : 'Open →'}
                      </Link>
                    )}
                  </article>
                ))}
              </div>
            </section>
            {visible.some(r => r.category === 'FAQ') && (
              <section>
                <h2 className="mb-3 text-lg font-black text-[#1e3a8a]">❓ FAQ</h2>
                <div className="grid grid-cols-1 items-start gap-3 lg:grid-cols-2">
                  {visible.filter(r => r.category === 'FAQ').map(r => {
                    const open = openId === r.id;
                    return (
                      <article key={r.id} id={`rule-${r.slug}`} className="overflow-hidden rounded-2xl border border-[#cfe0f5] bg-white shadow-sm">
                        <button onClick={() => setOpenId(open ? null : r.id)} aria-expanded={open}
                          className="flex min-h-[56px] w-full items-center gap-3 p-4 text-left">
                          <span className="flex-1 break-words text-sm font-black text-[#1e3a8a] sm:text-base">{title(r)}</span>
                          <span className={`font-black text-[#2563eb] transition-transform ${open ? 'rotate-90' : ''}`}>›</span>
                        </button>
                        {open && (
                          <div className="border-t border-blue-50 px-4 pb-5 pt-3 sm:px-5">
                            <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-700">{body(r)}</p>
                            {r.link && /^\/[a-z0-9/_?=&%#.-]*$/i.test(r.link) && (
                              <Link to={r.link} className="mt-3 inline-flex min-h-[44px] items-center rounded-xl bg-blue-50 px-4 text-sm font-black text-[#2563eb]">
                                {lang === 'bn' ? 'খুলুন →' : 'Open →'}
                              </Link>
                            )}
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>
              </section>
            )}
            <section className="rounded-3xl bg-gradient-to-r from-[#1e3a8a] to-[#2563eb] p-5 text-white shadow-lg sm:flex sm:items-center sm:justify-between sm:gap-4">
              <div>
                <h2 className="text-lg font-black">🎧 {lang === 'bn' ? 'সাহায্য লাগবে?' : 'Need help?'}</h2>
                <p className="mt-1 text-sm text-blue-100">{lang === 'bn' ? 'Support ticket খুলুন — Admin বা staff reply দেবেন।' : 'Open a Support ticket — Admin or staff will reply.'}</p>
              </div>
              <Link to="/support" className="mt-4 inline-flex min-h-[44px] shrink-0 items-center rounded-xl bg-white px-5 text-sm font-black text-[#1e3a8a] sm:mt-0">
                {lang === 'bn' ? 'Support খুলুন' : 'Open Support'}
              </Link>
            </section>
            <p className="text-center text-xs font-black uppercase tracking-widest text-[#2563eb]">✅ Approved by Admin</p>
          </div>
        )}

        {/* Accordion cards */}
        {tab !== 'newbie' && (
        <div className="grid items-start gap-3 lg:grid-cols-2">
          {visible.map(r => {
            const open = openId === r.id;
            return (
              <article key={r.id} id={`rule-${r.slug}`} className="bg-white border border-[#cfe0f5] rounded-2xl overflow-hidden shadow-sm">
                <button
                  onClick={() => setOpenId(open ? null : r.id)}
                  aria-expanded={open}
                  className="w-full flex items-center gap-3 p-4 min-h-[56px] text-left active:bg-blue-50/60">
                  <span className="w-10 h-10 shrink-0 rounded-xl bg-blue-50 flex items-center justify-center text-lg">{r.icon || '📜'}</span>
                  <span className="flex-1 min-w-0">
                    <span className="block text-sm sm:text-base font-black text-[#1e3a8a] break-words">{title(r)}</span>
                    <span className="block text-[11px] font-bold uppercase tracking-widest text-slate-400">{r.category}</span>
                  </span>
                  <span className={`shrink-0 text-[#2563eb] font-black transition-transform ${open ? 'rotate-90' : ''}`}>›</span>
                </button>
                {open && (
                  <div className="px-4 sm:px-5 pb-5 pt-1 border-t border-blue-50">
                    <p className="text-sm leading-relaxed text-slate-700 whitespace-pre-wrap break-words">{body(r)}</p>
                    <p className="mt-4 pt-3 border-t border-blue-50 text-xs font-black uppercase tracking-widest text-[#2563eb]">
                      ✅ Approved by Admin
                    </p>
                  </div>
                )}
              </article>
            );
          })}
        </div>
        )}

        <p className="text-center text-xs font-bold text-slate-400 pt-2">
          {lang === 'bn'
            ? 'FriendsBD কর্তৃপক্ষ প্রয়োজনে নিয়ম পরিবর্তন করতে পারেন।'
            : 'FriendsBD authorities may update these rules when necessary.'}
        </p>
      </div>
    </div>
  );
};

export default Rules;

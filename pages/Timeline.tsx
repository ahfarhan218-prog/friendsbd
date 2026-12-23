import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { API_BASE } from '../services/mongoService';
import { fetchWithTimeout, PAGE_LOAD_TIMEOUT_MS } from '../utils/loadTimeout';

// Filter categories derived from the REAL activity messages the app writes
// (see addActivity callers): 'Posted a shout.', forum topic create/reply,
// game grabs/catches, Lotto subscribe, shop purchases. No invented types.
//
// The card badge + icon tile are driven by this category too. The old
// `type` derivation (TOURNAMENT/EVENT/QUIZ/ACTIVITY from the message)
// produced the generic '✨ ACTIVITY' badge for nearly every entry —
// shouts, forum replies, games and shop purchases all fell through to
// ACTIVITY — so it could never show a distinct badge per category.
type Category = 'shout' | 'forum' | 'game' | 'shop' | 'other';

const CATEGORY_STYLE: Record<Category, { label: string; icon: string; tile: string }> = {
  shout: { label: 'Shouts', icon: '📢', tile: 'bg-blue-500' },
  forum: { label: 'Forum', icon: '💬', tile: 'bg-violet-500' },
  game: { label: 'Games', icon: '🎮', tile: 'bg-emerald-500' },
  shop: { label: 'Shop', icon: '🛍️', tile: 'bg-amber-500' },
  other: { label: 'Activity', icon: '✨', tile: 'bg-slate-400' }
};

const CATEGORY_META: Record<Exclude<Category, 'other'>, { label: string; icon: string }> = {
  shout: { label: 'Shouts', icon: '📢' },
  forum: { label: 'Forum', icon: '💬' },
  game: { label: 'Games', icon: '🎮' },
  shop: { label: 'Shop', icon: '🛍️' }
};

function deriveCategory(msg: string, isTopic: boolean): Category {
  const m = msg || '';
  if (m.includes('Posted a shout')) return 'shout';
  if (isTopic || m.includes('forum topic')) return 'forum';
  if (m.includes('purchased') && m.includes('from the shop')) return 'shop';
  if (
    m.includes('grabbed a ') ||
    m.includes('caught a ') ||
    m.includes('subscribed to the weekly Lotto') ||
    m.includes('found treasure')
  ) return 'game';
  return 'other';
}

// Every activity links somewhere. Stored link first (new activities carry
// one since the server stores it); rows written before that have no link,
// so derive the destination from the message/category instead. No fake ids
// are invented: a forum activity without a stored thread id goes to the
// forum list, and an activity with no target object at all goes to the
// actor's profile. All destinations are real routes verified in App.tsx.
function resolveLink(ev: { link?: string; msg?: string; category: Category; username?: string }): string {
  const stored = typeof ev.link === 'string' ? ev.link.trim() : '';
  if (stored.startsWith('/') && !stored.startsWith('//')) {
    // Legacy value that never existed as a route (real route is /colorball).
    if (stored === '/color-game') return '/colorball';
    // Old Mystery Castle removed (2026-12-23) — legacy links go to Magic Mystery Castle.
    if (stored === '/castle') return '/magic-mystery-castle';
    return stored;
  }
  const m = ev.msg || '';
  if (ev.category === 'shout') return '/shouts';
  if (ev.category === 'forum') return '/forum';
  if (ev.category === 'shop') return '/shop';
  if (ev.category === 'game') {
    if (m.includes('Color Ball')) return '/colorball';
    if (m.includes('Golden Coin')) return '/coin-game';
    if (m.includes('Silver Coin')) return '/silver-game';
    if (m.includes('caught a ')) return '/monster-catcher';
    if (m.includes('Mystery Castle')) return '/magic-mystery-castle';
    if (m.includes('Lotto')) return '/lotto';
    return '/apps';
  }
  return ev.username ? `/profile/${encodeURIComponent(ev.username)}` : '/shouts';
}

function timeAgo(ts: number) {
  const diff = Date.now() - ts;
  if (diff < 60000) return 'Just now';
  if (diff < 3600000) return Math.floor(diff / 60000) + 'm ago';
  if (diff < 86400000) return Math.floor(diff / 3600000) + 'h ago';
  return Math.floor(diff / 86400000) + 'd ago';
}

function dayGroup(ts: number): 'Today' | 'Yesterday' | 'Earlier' {
  if (!ts) return 'Earlier';
  const d = new Date(ts);
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfYesterday = startOfToday - 86400000;
  if (d.getTime() >= startOfToday) return 'Today';
  if (d.getTime() >= startOfYesterday) return 'Yesterday';
  return 'Earlier';
}

const GROUP_ORDER: Array<'Today' | 'Yesterday' | 'Earlier'> = ['Today', 'Yesterday', 'Earlier'];

const Timeline: React.FC = () => {
  const navigate = useNavigate();
  const [events, setEvents] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [activeFilter, setActiveFilter] = useState<'all' | Category>('all');

  // FIX-21: the fetch had no deadline and a non-JSON error body crashed
  // the .json() call, leaving the spinner forever. 5s timeout, a real
  // error state, and a retry button — never a permanent spinner.
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    fetchWithTimeout(`${API_BASE}/activities`, undefined, PAGE_LOAD_TIMEOUT_MS)
      .then(r => {
        if (!r.ok) throw new Error(`Timeline failed (HTTP ${r.status})`);
        return r.json();
      })
      .then(data => {
        if (cancelled) return;
        const mapped = (Array.isArray(data) ? data : []).map((a: any) => {
        const category = deriveCategory(a.msg || '', a.isTopic === true);
        const style = CATEGORY_STYLE[category];
        return {
          time: a.timestamp ? timeAgo(a.timestamp) : a.time,
          ts: a.timestamp || 0,
          type: style.label,
          msg: a.msg,
          username: a.username,
          icon: style.icon,
          color: style.tile,
          // Every card links somewhere — stored link, else derived, else profile.
          link: resolveLink({ link: a.link, msg: a.msg, category, username: a.username }),
          topicTitle: a.topicTitle,
          category
        };
      });
      setEvents(mapped);
      setLoading(false);
    }).catch((e: any) => {
      if (cancelled) return;
      console.error('Failed to load timeline:', e);
      setLoadError(e?.name === 'AbortError' ? 'The timeline took too long to load. Check your connection and try again.' : 'Could not load the timeline. Please try again.');
      setLoading(false);
    });
    return () => { cancelled = true; };
  }, [reloadKey]);

  // Filter chips: only categories that actually occur in the loaded feed.
  const chips = useMemo(() => {
    const counts: Record<string, number> = {};
    events.forEach(ev => { counts[ev.category] = (counts[ev.category] || 0) + 1; });
    const list: Array<{ key: 'all' | Category; label: string; icon: string; count: number }> = [
      { key: 'all', label: 'All', icon: '✨', count: events.length }
    ];
    (Object.keys(CATEGORY_META) as Array<Exclude<Category, 'other'>>).forEach(key => {
      if (counts[key]) {
        list.push({ key, label: CATEGORY_META[key].label, icon: CATEGORY_META[key].icon, count: counts[key] });
      }
    });
    return list;
  }, [events]);

  const visibleEvents = useMemo(
    () => (activeFilter === 'all' ? events : events.filter(ev => ev.category === activeFilter)),
    [events, activeFilter]
  );

  const grouped = useMemo(() => {
    const groups: Record<string, any[]> = { Today: [], Yesterday: [], Earlier: [] };
    visibleEvents.forEach(ev => { groups[dayGroup(ev.ts)].push(ev); });
    return GROUP_ORDER.filter(g => groups[g].length > 0).map(g => ({ label: g, items: groups[g] }));
  }, [visibleEvents]);

  const activeChip = chips.find(c => c.key === activeFilter);

  return (
    <div className="min-h-screen bg-[#f0f7ff] font-inter pb-4 sm:pb-24 overflow-x-hidden">
      {/* Sticky header: back, title + Live pulse, refresh. No unbounded
          decorative glow circles — those render as giant shapes when the
          Tailwind Play CDN fails, so the header uses a bounded gradient bar. */}
      <header className="sticky top-0 z-30 bg-[#f0f7ff]/90 backdrop-blur border-b border-[#cfe0f5] shadow-sm">
        <div className="max-w-2xl mx-auto px-3 sm:px-6 pt-3 pb-3">
          <div className="flex items-center justify-between gap-2">
            <button
              onClick={() => navigate(-1)}
              aria-label="Go back"
              className="w-11 h-11 shrink-0 flex items-center justify-center bg-white rounded-2xl active:scale-90 border border-[#cfe0f5] hover:bg-blue-50 transition-colors"
            >
              <svg width="24" height="24" className="w-6 h-6 text-slate-900" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M15 19l-7-7 7-7" /></svg>
            </button>
            <div className="text-center min-w-0">
              <h2 className="text-xl sm:text-2xl font-black uppercase tracking-tighter italic text-[#1e3a8a] truncate">Global Timeline</h2>
              <p className="text-xs font-bold uppercase tracking-widest text-slate-500 flex items-center justify-center gap-1.5">
                <span className="relative flex h-2.5 w-2.5 shrink-0">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                  <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-500" />
                </span>
                Live Activity Feed
              </p>
            </div>
            <button
              onClick={() => setReloadKey(k => k + 1)}
              aria-label="Refresh timeline"
              className="w-11 h-11 shrink-0 flex items-center justify-center bg-white rounded-2xl active:scale-90 border border-[#cfe0f5] hover:bg-blue-50 transition-colors text-xl font-bold text-[#2563eb]"
            >
              ↻
            </button>
          </div>

          {/* Filter chips — horizontal scroll on mobile */}
          <div className="flex gap-2 mt-3 overflow-x-auto pb-1 -mx-1 px-1">
            {chips.map(chip => {
              const active = activeFilter === chip.key;
              return (
                <button
                  key={chip.key}
                  onClick={() => setActiveFilter(chip.key)}
                  className={`h-10 shrink-0 flex items-center gap-1.5 px-4 rounded-full text-sm font-bold border transition-colors ${
                    active
                      ? 'bg-[#2563eb] text-white border-[#2563eb] shadow-md shadow-blue-500/30'
                      : 'bg-white text-slate-700 border-[#cfe0f5] hover:border-blue-400'
                  }`}
                >
                  <span>{chip.icon}</span>
                  <span>{chip.label}</span>
                  <span className={`text-xs font-black px-1.5 py-0.5 rounded-full ${active ? 'bg-white/25 text-white' : 'bg-blue-50 text-blue-600'}`}>
                    {chip.count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
        <div className="h-1 bg-gradient-to-r from-[#2563eb] via-sky-400 to-[#2563eb]" />
      </header>

      <div className="px-3 sm:px-6 max-w-2xl mx-auto pt-4 pb-12 sm:pb-24">
        {loading ? (
          <div className="space-y-3" aria-label="Loading timeline">
            {[0, 1, 2, 3].map(i => (
              <div key={i} className="bg-white border border-[#cfe0f5] rounded-3xl p-4 shadow-sm animate-pulse">
                <div className="flex items-start gap-3">
                  <div className="w-11 h-11 shrink-0 rounded-2xl bg-slate-200" />
                  <div className="flex-1 min-w-0 space-y-2 pt-1">
                    <div className="h-3.5 w-2/5 rounded-full bg-slate-200" />
                    <div className="h-3.5 w-4/5 rounded-full bg-slate-200" />
                    <div className="h-3 w-1/3 rounded-full bg-slate-100" />
                  </div>
                </div>
              </div>
            ))}
          </div>
        ) : loadError ? (
          <div className="bg-white border border-[#cfe0f5] rounded-3xl p-4 sm:p-8 shadow-sm text-center space-y-4">
            <div className="w-14 h-14 mx-auto rounded-full bg-red-50 border border-red-100 flex items-center justify-center text-2xl">⚠️</div>
            <p className="text-sm font-bold text-slate-700 leading-relaxed">{loadError}</p>
            <button onClick={() => setReloadKey(k => k + 1)} className="min-h-[44px] bg-[#2563eb] text-white font-bold text-sm px-6 rounded-xl hover:bg-blue-500 active:scale-95 transition">Retry</button>
          </div>
        ) : events.length === 0 ? (
          <div className="bg-white border border-[#cfe0f5] rounded-3xl p-4 sm:p-8 shadow-sm text-center space-y-3">
            <div className="w-16 h-16 mx-auto rounded-full bg-blue-50 border border-[#cfe0f5] flex items-center justify-center text-3xl">✨</div>
            <p className="text-base font-black text-[#1e3a8a]">No activities yet</p>
            <p className="text-sm font-bold text-slate-500 leading-relaxed">Be the first to make some noise — post a shout, play a game, or start a forum topic.</p>
          </div>
        ) : visibleEvents.length === 0 ? (
          <div className="bg-white border border-[#cfe0f5] rounded-3xl p-4 sm:p-8 shadow-sm text-center space-y-3">
            <div className="w-16 h-16 mx-auto rounded-full bg-blue-50 border border-[#cfe0f5] flex items-center justify-center text-3xl">{activeChip?.icon || '🔍'}</div>
            <p className="text-base font-black text-[#1e3a8a]">No {activeChip?.label || ''} activities yet</p>
            <p className="text-sm font-bold text-slate-500">Nothing in this category for now — try another filter.</p>
            <button onClick={() => setActiveFilter('all')} className="min-h-[44px] bg-[#2563eb] text-white font-bold text-sm px-6 rounded-xl hover:bg-blue-500 active:scale-95 transition">Show all</button>
          </div>
        ) : (
          <div className="space-y-3 sm:space-y-6">
            {grouped.map(group => (
              <section key={group.label}>
                <div className="flex items-center gap-3 mb-3 px-1">
                  <h3 className="text-xs font-black uppercase tracking-widest text-slate-500 shrink-0">{group.label}</h3>
                  <div className="h-px flex-1 bg-[#cfe0f5]" />
                  <span className="text-xs font-bold text-slate-400 shrink-0">{group.items.length}</span>
                </div>
                <div className="space-y-3">
                  {group.items.map((ev, i) => (
                    <motion.div
                      key={`${ev.ts}-${i}`}
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ delay: Math.min(i, 8) * 0.04 }}
                    >
                      <div
                        onClick={() => navigate(ev.link)}
                        className="bg-white border border-[#cfe0f5] p-4 rounded-3xl shadow-sm transition-all cursor-pointer hover:border-blue-400 hover:shadow-md active:scale-[0.99]"
                      >
                        <div className="flex items-start gap-3 min-w-0">
                          <div className={`w-11 h-11 shrink-0 rounded-2xl ${ev.color} flex items-center justify-center text-xl shadow-sm`}>
                            {ev.icon}
                          </div>
                          <div className="flex-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-[11px] font-black text-blue-600 uppercase tracking-widest bg-blue-500/10 border border-blue-500/20 px-2 py-0.5 rounded-lg">
                                {ev.type}
                              </span>
                              <span className="text-xs font-bold text-slate-400 flex items-center gap-1">
                                🕒 {ev.time}
                              </span>
                            </div>
                            <p className="text-sm sm:text-base font-bold text-slate-900/90 leading-relaxed mt-1.5 break-words">
                              {ev.username && <span className="text-blue-600">{ev.username}</span>} {ev.msg}
                              {ev.topicTitle && (
                                <span className="text-amber-600 block mt-1.5 italic text-sm border-l-2 border-amber-500/30 pl-3 break-words">
                                  &ldquo;{ev.topicTitle}&rdquo;
                                </span>
                              )}
                            </p>
                          </div>
                          <span className="shrink-0 w-8 h-8 mt-1 rounded-full bg-blue-50 border border-[#cfe0f5] flex items-center justify-center text-blue-600 text-sm font-black">›</span>
                        </div>
                      </div>
                    </motion.div>
                  ))}
                </div>
              </section>
            ))}
            <p className="text-center text-xs font-bold text-slate-400 pt-2">
              Showing {visibleEvents.length} of {events.length} activities
            </p>
          </div>
        )}
      </div>
    </div>
  );
};

export default Timeline;

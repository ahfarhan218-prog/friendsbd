// components/GlobalSearch.tsx — FIX-20 (P2): one top search for the whole
// site. Search used to exist only inside Forum, Apps and New Message.
//
// Uses the existing public endpoint GET /api/search?q= (server/routes/
// search.js), which returns matching members, public shouts and public
// forum topics. It never returns DM content or private content: the
// endpoint only queries the User (name/username), Shout and ForumThread
// collections, and never matches on email. Results link to the member's
// profile, the Shouts page, or the forum thread.
import Avatar from './Avatar';
import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { API_BASE } from '../services/mongoService';
import { safeText, safeList } from '../utils/safeProfile';
import { PresenceDot, PresenceLabel } from './PresenceDot';

interface SearchResults {
  users: any[];
  shouts: any[];
  forum: any[];
}

const GlobalSearch: React.FC = () => {
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchResults | null>(null);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) { setResults(null); setOpen(false); return; }
    setLoading(true);
    const t = setTimeout(async () => {
      try {
        const r = await fetch(`${API_BASE}/search?q=${encodeURIComponent(q)}`);
        if (r.ok) {
          const data = await r.json();
          // Round-3 crash fix: results render OUTSIDE every ErrorBoundary
          // (Layout), so an object in any result field throws React #310
          // and unmounts the whole app. safeList drops non-array payloads
          // (an object `users` would break .length/.map); the child
          // renders below coerce each field with safeText.
          setResults({ users: safeList(data.users, (x: any) => x), shouts: safeList(data.shouts, (x: any) => x), forum: safeList(data.forum, (x: any) => x) });
          setOpen(true);
        }
      } catch (e) { console.warn('Global search error:', e); }
      finally { setLoading(false); }
    }, 300);
    return () => clearTimeout(t);
  }, [query]);

  // Close the dropdown when clicking outside the search box.
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, []);

  const total = (results?.users.length || 0) + (results?.shouts.length || 0) + (results?.forum.length || 0);

  const go = (path: string) => {
    setOpen(false);
    setQuery('');
    navigate(path);
  };

  // AUDIT-G: was max-w-xl — the placeholder ("Search members, shouts,
  // forum topics…") was cut off at desktop width.
  return (
    <div ref={boxRef} className="relative w-full max-w-2xl mx-auto">
      <div className="flex items-center gap-2 bg-white border border-[#cfe0f5] rounded-2xl px-3 py-2 shadow-sm focus-within:border-[#2563eb] focus-within:ring-2 focus-within:ring-blue-500/20 transition-all">
        <span className="text-slate-400 text-sm" aria-hidden>🔍</span>
        <input
          value={query}
          onChange={e => setQuery(e.target.value)}
          onFocus={() => { if (total > 0) setOpen(true); }}
          onKeyDown={e => { if (e.key === 'Escape') { setOpen(false); setQuery(''); } }}
          placeholder="Search members, shouts, forum topics…"
          aria-label="Search FriendsBD"
          className="flex-1 min-w-0 bg-transparent outline-none text-sm font-medium text-slate-900 placeholder:text-slate-400"
        />
        {loading && <span className="w-4 h-4 border-2 border-blue-500/30 border-t-blue-500 rounded-full animate-spin shrink-0" />}
        {query && (
          <button onClick={() => { setQuery(''); setResults(null); setOpen(false); }} aria-label="Clear search" className="text-slate-400 hover:text-slate-700 text-sm shrink-0 px-1">✕</button>
        )}
      </div>

      {open && results && (
        <div className="absolute z-50 left-0 right-0 mt-2 bg-white border border-[#cfe0f5] rounded-2xl shadow-xl shadow-blue-900/10 overflow-hidden max-h-[70vh] overflow-y-auto">
          {total === 0 ? (
            <p className="text-sm font-bold text-slate-500 text-center py-3 sm:py-6">No results for “{query.trim()}”.</p>
          ) : (
            <>
              {results.users.length > 0 && (
                <div>
                  <p className="text-[11px] font-black uppercase tracking-widest text-[#2563eb] px-4 pt-3 pb-1">Members</p>
                  {results.users.map((u: any) => (
                    <button key={u.id} onClick={() => go(`/profile/${u.id}`)} className="w-full flex items-center gap-3 px-4 py-2 hover:bg-blue-50 text-left">
                      <span className="relative shrink-0"><Avatar src={safeText(u.avatar)} fallbackSrc={safeText(u.avatarThumb)} gender={u.gender} name={safeText(u.name)} className="w-8 h-8 rounded-xl object-cover border border-[#cfe0f5]" /><PresenceDot user={u} className="w-3 h-3" /></span>
                      <span className="min-w-0">
                        <span className="block text-sm font-bold text-slate-900 truncate">{safeText(u.name) || safeText(u.username)}</span>
                        <span className="block text-xs text-slate-500 truncate">@{safeText(u.username)} · <PresenceLabel user={u} /></span>
                      </span>
                    </button>
                  ))}
                </div>
              )}
              {results.shouts.length > 0 && (
                <div>
                  <p className="text-[11px] font-black uppercase tracking-widest text-[#2563eb] px-4 pt-3 pb-1">Shouts</p>
                  {results.shouts.map((s: any) => (
                    <button key={s.id} onClick={() => go('/shouts')} className="w-full flex items-center gap-3 px-4 py-2 hover:bg-blue-50 text-left">
                      <span className="text-lg shrink-0">📣</span>
                      <span className="min-w-0">
                        <span className="block text-sm font-medium text-slate-900 truncate">{safeText(s.content)}</span>
                        <span className="block text-xs text-slate-500 truncate">by {safeText(s.authorName) || 'Unknown'}</span>
                      </span>
                    </button>
                  ))}
                </div>
              )}
              {results.forum.length > 0 && (
                <div>
                  <p className="text-[11px] font-black uppercase tracking-widest text-[#2563eb] px-4 pt-3 pb-1">Forum topics</p>
                  {results.forum.map((t: any) => (
                    <button key={t.id} onClick={() => go(`/forum/thread/${t.id}`)} className="w-full flex items-center gap-3 px-4 py-2 hover:bg-blue-50 text-left">
                      <span className="text-lg shrink-0">💬</span>
                      <span className="min-w-0">
                        <span className="block text-sm font-bold text-slate-900 truncate">{safeText(t.title)}</span>
                        <span className="block text-xs text-slate-500 truncate">by {safeText(t.authorName) || 'Unknown'}</span>
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
};

export default GlobalSearch;

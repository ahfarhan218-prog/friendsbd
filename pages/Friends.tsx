import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { API_BASE, getAuthHeaders } from '../services/mongoService';
import { User } from '../types';
import Avatar from '../components/Avatar';
import { PresenceDot, PresenceLabel } from '../components/PresenceDot';
import { isUserOnline } from '../services/presence';
import { xpBadgeName } from '../utils/xpBadge';

// FIX-05: the Friends page never loaded suggestions. Root causes:
//  1. It fetched GET /users with NO auth headers. Since the security work
//     (H-7) that endpoint requires a JWT, so it 401'd — and the empty
//     .catch(() => {}) swallowed the failure, leaving an empty list with
//     no loading or error state at all.
//  2. It ignored the server's GET /users/:id/suggested endpoint (excludes
//     self, already-followed and bots) and derived suggestions client-side
//     from the (empty) user list.
//  3. Follow posted to /users/<ownId>/follow — the server reads the target
//     from the URL, so it answered 400 "Cannot follow yourself", and again
//     without auth headers it 401'd first. Follow buttons were dead.
// There is no blocked-users field in the User model/API, so there is
// nothing to exclude on that axis; the suggested endpoint already
// excludes self / followed / bots.
const Friends: React.FC = () => {
  const navigate = useNavigate();
  const [allUsers, setAllUsers] = useState<User[]>([]);
  const [suggestions, setSuggestions] = useState<User[]>([]);
  const [followings, setFollowings] = useState<string[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    const raw = localStorage.getItem('user_session');
    if (!raw) return;
    try {
      const session = JSON.parse(raw);
      setCurrentUser(session);
      setFollowings(session.following || []);
    } catch {
      // Corrupt session: leave logged-out state instead of crashing.
    }
  }, []);

  useEffect(() => {
    if (!currentUser) return;
    let cancelled = false;
    setLoading(true);
    setLoadError(null);

    const load = async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      try {
        // Fresh following list from the server (the localStorage copy can
        // be stale — the count must move the moment a follow lands).
        const [usersRes, selfRes, sugRes] = await Promise.all([
          fetch(`${API_BASE}/users`, { headers: getAuthHeaders(), signal: controller.signal }),
          fetch(`${API_BASE}/users/${currentUser.id}`, { headers: getAuthHeaders(), signal: controller.signal }),
          fetch(`${API_BASE}/users/${currentUser.id}/suggested`, { headers: getAuthHeaders(), signal: controller.signal })
        ]);
        if (cancelled) return;
        if (!usersRes.ok) throw new Error(`Could not load members (HTTP ${usersRes.status})`);
        const users = await usersRes.json();
        if (Array.isArray(users)) {
          setAllUsers(users.filter((u: User) => u.id !== currentUser.id));
        }
        if (selfRes.ok) {
          const self = await selfRes.json();
          if (Array.isArray(self.following)) {
            setFollowings(self.following);
            const updated = { ...currentUser, following: self.following };
            setCurrentUser(updated as User);
            localStorage.setItem('user_session', JSON.stringify(updated));
          }
        }
        if (sugRes.ok) {
          const sug = await sugRes.json();
          if (Array.isArray(sug)) setSuggestions(sug);
        }
        setLoadError(null);
      } catch (e: any) {
        if (cancelled) return;
        console.error('Failed to load friends:', e);
        setLoadError(
          e?.name === 'AbortError'
            ? 'Loading friends took too long. Check your connection and try again.'
            : 'Could not load friends. Please try again.'
        );
      } finally {
        clearTimeout(timer);
        if (!cancelled) setLoading(false);
      }
    };

    load();
    return () => { cancelled = true; };
  }, [currentUser?.id, reloadKey]);

  const friends = allUsers.filter(u => followings.includes(u.id));
  const onlineFriends = friends.filter(u => isUserOnline(u));

  const handleAddFriend = async (targetId: string, targetName: string) => {
    if (!currentUser) return;
    try {
      // FIX-05: target is the SUGGESTED user in the URL (was: own id, so
      // the server answered 400 "Cannot follow yourself"), and the JWT
      // header is required (was: missing, so 401). The server takes the
      // follower from the token — no followerId in the body.
      const res = await fetch(`${API_BASE}/users/${targetId}/follow`, {
        method: 'POST',
        headers: getAuthHeaders()
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || `Follow failed (HTTP ${res.status})`);
      }
      const data = await res.json();
      // Use the server-returned following list so the Following count
      // updates immediately and matches the server exactly.
      const nextFollowing: string[] = Array.isArray(data.following)
        ? data.following
        : [...followings, targetId];
      setFollowings(nextFollowing);
      setSuggestions(prev => prev.filter(s => s.id !== targetId));
      const updated = { ...currentUser, following: nextFollowing };
      setCurrentUser(updated);
      localStorage.setItem('user_session', JSON.stringify(updated));
      const { triggerToast } = await import('../components/NotificationToast');
      triggerToast({ id: 'friend-added-' + Date.now(), senderId: 'system', senderName: 'System', senderAvatar: '', type: 'SYSTEM', message: `You are now following ${targetName}!`, timestamp: Date.now(), isRead: false } as any);
    } catch (e: any) {
      console.error(e);
      const { triggerToast } = await import('../components/NotificationToast');
      triggerToast({ id: 'friend-fail-' + Date.now(), senderId: 'system', senderName: 'System', senderAvatar: '', type: 'SYSTEM', message: e?.message || 'Could not follow. Please try again.', timestamp: Date.now(), isRead: false } as any);
    }
  };

  const handleUnfollow = async (targetId: string, targetName: string) => {
    if (!currentUser) return;
    try {
      const res = await fetch(`${API_BASE}/users/${targetId}/follow`, {
        method: 'DELETE',
        headers: getAuthHeaders()
      });
      if (!res.ok) return;
      const data = await res.json().catch(() => ({}));
      const nextFollowing: string[] = Array.isArray(data.following)
        ? data.following
        : followings.filter(id => id !== targetId);
      setFollowings(nextFollowing);
      const updated = { ...currentUser, following: nextFollowing };
      setCurrentUser(updated);
      localStorage.setItem('user_session', JSON.stringify(updated));
    } catch (e) { console.error(e); }
  };

  const filtered = searchQuery ? friends.filter(u =>
    u.name?.toLowerCase().includes(searchQuery.toLowerCase()) ||
    u.username?.toLowerCase().includes(searchQuery.toLowerCase())
  ) : friends;

  return (
    <div className="min-h-screen bg-[#f0f7ff] pb-4 sm:pb-20 overflow-x-hidden">
      <header className="relative overflow-hidden bg-gradient-to-br from-[#1e3a8a] via-[#2563eb] to-[#1d4ed8] text-white p-4 sm:p-6 pb-16 sm:pb-20 rounded-b-[3rem] shadow-lg shadow-blue-900/30">
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_60%_0%,_#2563eb33,_transparent_70%)]" />
        <div className="absolute bottom-0 left-0 right-0 h-12 bg-gradient-to-t from-[#f0f7ff] to-transparent" />
        <div className="absolute top-8 right-4 w-24 h-24 bg-blue-600/10 rounded-full blur-3xl" />
        <div className="relative z-10 flex flex-wrap items-center gap-4">
          <button onClick={() => navigate(-1)} className="p-2 bg-black/20 rounded-full active:scale-90 transition-transform backdrop-blur-sm">
            <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 19l-7-7m0 0l7-7m-7 7h18"/></svg>
          </button>
          <h2 className="text-xl sm:text-2xl font-bold">Friends</h2>
        </div>
      </header>

      <div className="px-4 -mt-6 flex flex-col gap-6 mb-6 sm:mb-24">
        {/* Stats */}
        <div className="bg-white rounded-[2.5rem] p-4 sm:p-6 border border-[#cfe0f5] shadow-lg relative overflow-hidden">
          <div className="absolute -top-10 -right-10 w-40 h-40 bg-blue-500/5 rounded-full" />
          <div className="relative z-10">
            <h3 className="text-lg font-black text-slate-900 mb-4">My Friends</h3>
            <div className="grid grid-cols-1 sm:grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="bg-white rounded-xl p-4 border border-[#cfe0f5]">
                <p className="text-xs sm:text-sm text-slate-500 font-bold uppercase tracking-wider">Following</p>
                <p className="text-2xl sm:text-3xl font-black text-slate-900 mt-1">{friends.length}</p>
              </div>
              <div className="bg-white rounded-xl p-4 border border-[#cfe0f5]">
                <p className="text-xs sm:text-sm text-slate-500 font-bold uppercase tracking-wider">Online Now</p>
                <p className="text-2xl sm:text-3xl font-black text-green-600 mt-1">{onlineFriends.length}</p>
              </div>
            </div>
          </div>
        </div>

        {/* Search */}
        <div className="relative">
          <input type="text" value={searchQuery} onChange={e => setSearchQuery(e.target.value)}
            placeholder="Search friends..." className="w-full bg-white border border-[#cfe0f5] rounded-2xl py-4 px-12 text-sm text-slate-700 focus:outline-none focus:border-blue-500 placeholder-gray-500" />
          <svg className="w-5 h-5 absolute left-4 top-1/2 -translate-y-1/2 text-gray-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"/></svg>
        </div>

        {/* Friends List */}
        <div className="space-y-3">
          {loading && <p className="text-center text-gray-500 text-sm py-4 sm:py-8">Loading friends…</p>}
          {!loading && loadError && (
            <div className="bg-white border border-red-200 rounded-[2rem] p-4 sm:p-6 text-center space-y-3">
              <p className="text-sm font-bold text-slate-900">Couldn&apos;t load friends</p>
              <p className="text-sm text-gray-500">{loadError}</p>
              <button onClick={() => setReloadKey(k => k + 1)} className="px-5 py-2.5 bg-[#2563eb] text-white text-sm font-bold rounded-xl">Try again</button>
            </div>
          )}
          {!loading && !loadError && filtered.length === 0 && searchQuery && <p className="text-center text-gray-500 text-sm py-4 sm:py-8">No friends match your search.</p>}
          {!loading && !loadError && filtered.length === 0 && !searchQuery && <p className="text-center text-gray-500 text-sm py-4 sm:py-8">You&apos;re not following anyone yet. Check suggestions below!</p>}
          {filtered.map(friend => (
            <div key={friend.id} className="bg-white p-5 rounded-[2rem] border border-[#cfe0f5] hover:border-blue-500/30 transition-all cursor-pointer group" onClick={() => navigate(`/profile/${friend.username}`)}>
              <div className="flex flex-wrap items-center gap-4 mb-4">
                <div className="relative">
                  <Avatar src={friend.avatar} name={friend.name} gender={friend.gender} className="w-14 h-14 rounded-2xl object-cover border-2 border-[#cfe0f5] group-hover:border-blue-500/40 transition-all" />
                  <PresenceDot user={friend} className="w-4 h-4" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h4 className="text-base font-black text-slate-700 truncate">{friend.name}</h4>
                    {friend.isVerified && <span className="text-blue-600 text-sm">✓</span>}
                    {friend.isPremium && <span className="text-sm bg-amber-500/10 text-amber-600 px-1.5 py-0.5 rounded-full font-bold">👑</span>}
                  </div>
                  <p className="text-xs sm:text-sm text-gray-500 font-bold">@{friend.username} · {xpBadgeName(friend.points)} · <PresenceLabel user={friend} /></p>
                </div>
                <svg className="w-5 h-5 text-gray-600 group-hover:text-blue-600 transition-colors shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7"/></svg>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-1 sm:grid-cols-2 gap-4 gap-3" onClick={e => e.stopPropagation()}>
                <button onClick={() => navigate(`/inbox?userId=${friend.id}`)} className="bg-[#2563eb] text-white font-bold py-3 rounded-xl shadow-lg shadow-blue-900/30 hover:bg-blue-500 transition-all text-sm flex flex-wrap items-center justify-center gap-2">
                  <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 10h.01M12 10h.01M16 10h.01M9 16H5a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v8a2 2 0 01-2 2h-5l-5 5v-5z"/></svg>
                  Message
                </button>
                <button onClick={() => handleUnfollow(friend.id, friend.name)} className="bg-white text-slate-500 font-bold py-3 rounded-xl hover:bg-red-50 hover:text-red-600 transition-all text-sm border border-[#cfe0f5]">
                  Unfollow
                </button>
              </div>
            </div>
          ))}
        </div>

        {/* Suggestions — FIX-05: always rendered, with loading / error /
            genuine-empty states instead of silently staying blank. */}
        <div className="bg-[#f0f7ff]/80 backdrop-blur-xl border border-[#cfe0f5] shadow-xl shadow-blue-900/10 rounded-[2.5rem] p-4 sm:p-6 relative overflow-hidden">
          <div className="absolute top-0 right-0 w-32 h-32 bg-blue-500/10 rounded-full blur-3xl pointer-events-none" />
          <h4 className="relative z-10 text-xs sm:text-sm font-black text-[#1e3a8a] uppercase tracking-widest mb-4 flex flex-wrap items-center gap-2">
            <span className="text-lg">✨</span> People You May Know
          </h4>
          {loading ? (
            <div className="flex gap-4 overflow-x-auto pb-2">
              {[1, 2, 3].map(i => (
                <div key={i} className="min-w-[130px] bg-white rounded-3xl p-4 flex flex-col items-center border border-[#cfe0f5] animate-pulse">
                  <div className="w-14 h-14 rounded-2xl bg-slate-100 mb-3" />
                  <div className="w-20 h-3 bg-slate-100 rounded mb-3" />
                  <div className="w-full h-8 bg-slate-100 rounded-xl" />
                </div>
              ))}
            </div>
          ) : loadError ? (
            <div className="text-center py-3 sm:py-6 space-y-2">
              <p className="text-sm text-gray-500">{loadError}</p>
              <button onClick={() => setReloadKey(k => k + 1)} className="px-5 py-2.5 bg-[#2563eb] text-white text-sm font-bold rounded-xl">Try again</button>
            </div>
          ) : suggestions.length === 0 ? (
            <p className="text-center text-sm text-gray-500 py-3 sm:py-6">
              No one to suggest right now — you&apos;re already following everyone here. New members will show up here as they join.
            </p>
          ) : (
            <div className="flex flex-wrap gap-4 overflow-x-auto pb-2 no-scrollbar">
              {suggestions.map(sug => (
                <div key={sug.id} className="min-w-[130px] bg-white rounded-3xl p-4 flex flex-col items-center text-center border border-[#cfe0f5] hover:border-blue-500/30 transition-all">
                  {/* Audit C (2026-12-05): the suggestion avatar did nothing
                      on click — same pattern as the friend cards above
                      (navigate to /profile/:username). */}
                  <button onClick={() => navigate(`/profile/${sug.username}`)} title={`View ${sug.name}'s profile`} aria-label={`View ${sug.name}'s profile`} className="cursor-pointer active:scale-95 transition-transform">
                    <Avatar src={sug.avatar} name={sug.name} gender={sug.gender} className="w-14 h-14 rounded-2xl mb-3 object-cover border-2 border-blue-500/30" />
                  </button>
                  <p className="text-xs sm:text-sm font-black text-slate-700 truncate w-full mb-3">{sug.name}</p>
                  <button onClick={() => handleAddFriend(sug.id, sug.name)}
                    className="w-full bg-[#2563eb] text-white text-sm font-black px-4 py-2 rounded-xl hover:bg-blue-500 active:scale-95 transition-all shadow-lg shadow-blue-900/30">
                    FOLLOW
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <style>{`.no-scrollbar::-webkit-scrollbar { display: none; }`}</style>
    </div>
  );
};

export default Friends;

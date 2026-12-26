import React, { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { ConferenceRoom, User } from '../types';
import { API_BASE, getAuthHeaders } from '../services/mongoService';
import { formatSerialUserId } from '../utils/serialUserId';
import { presenceState } from '../services/presence';

// Conference list (2026-12-14 rules, 2026-12-26 compact redesign):
// anyone can create; there is NO join option — only the creator adds
// members, and only members see a conference. Admin sees every one.
const relTime = (ts?: number) => {
  if (!ts) return '';
  const d = Date.now() - ts;
  if (d < 60000) return 'now';
  if (d < 3600000) return `${Math.floor(d / 60000)}m`;
  if (d < 86400000) return `${Math.floor(d / 3600000)}h`;
  if (d < 7 * 86400000) return `${Math.floor(d / 86400000)}d`;
  return new Date(ts).toLocaleDateString([], { day: 'numeric', month: 'short' });
};

const ConferenceList: React.FC = () => {
  const navigate = useNavigate();
  const [rooms, setRooms] = useState<ConferenceRoom[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [newRoomName, setNewRoomName] = useState('');
  const [activeUser, setActiveUser] = useState<User | null>(null);
  const [search, setSearch] = useState('');

  const fetchRooms = useCallback(async () => {
    try {
      const res = await fetch(`${API_BASE}/conference/rooms`, { headers: getAuthHeaders() });
      if (!res.ok) throw new Error('load failed');
      const data = await res.json();
      setRooms(Array.isArray(data) ? data : []);
      setError(false);
    } catch { setError(true); } finally { setLoading(false); }
  }, []);

  useEffect(() => {
    const session = localStorage.getItem('user_session');
    if (!session) { navigate('/login'); return; }
    setActiveUser(JSON.parse(session));
    fetchRooms();
    const interval = setInterval(fetchRooms, 15000);
    return () => clearInterval(interval);
  }, [navigate, fetchRooms]);

  const handleCreateRoom = async () => {
    if (!newRoomName.trim() || !activeUser) return;
    try {
      const res = await fetch(`${API_BASE}/conference/rooms`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        body: JSON.stringify({ name: newRoomName.trim() })
      });
      if (res.ok) {
        const newRoom = await res.json();
        setNewRoomName(''); setShowCreate(false);
        navigate(`/conference/${newRoom.id}`);
      }
    } catch (err) { console.error('Error creating room', err); }
  };

  if (!activeUser) return null;
  const isAdmin = activeUser.role === 'admin';
  const q = search.trim().toLowerCase();
  const visible = rooms
    .filter(r => !q || r.name.toLowerCase().includes(q) || (r.lastMessage || '').toLowerCase().includes(q))
    .sort((a, b) => (b.lastMessageAt || b.createdAt || 0) - (a.lastMessageAt || a.createdAt || 0));
  const myRooms = visible.filter(r => r.members.includes(activeUser.id) || r.creatorId === activeUser.id);
  const otherRooms = isAdmin ? visible.filter(r => !r.members.includes(activeUser.id) && r.creatorId !== activeUser.id) : [];
  const totalUnread = myRooms.reduce((n, r) => n + (r.unreadCount || 0), 0);

  const roomCard = (room: ConferenceRoom, adminView = false) => {
    const profiles = room.memberProfiles || [];
    const online = profiles.filter(p => presenceState(p as any) === 'online').length;
    const unread = room.unreadCount || 0;
    return (
      <button key={room.id} onClick={() => navigate(`/conference/${room.id}`)}
        className={`w-full text-left bg-white hover:bg-blue-50/60 border rounded-2xl px-3.5 py-3 flex items-center gap-3 shadow-sm transition-colors ${unread ? 'border-[#2563eb]/50' : 'border-[#cfe0f5]'}`}>
        <span className="relative shrink-0 flex -space-x-2.5">
          {(profiles.length ? profiles.slice(0, 3) : [{ id: 'x', name: room.name, avatar: '' }]).map((p, i) => (
            p.avatar
              ? <img key={p.id + i} src={p.avatar} alt="" className="w-9 h-9 rounded-full border-2 border-white object-cover bg-blue-50" />
              : <span key={p.id + i} className="w-9 h-9 rounded-full border-2 border-white bg-gradient-to-br from-[#2563eb] to-[#1e3a8a] text-white text-xs font-black flex items-center justify-center">{(p.name || '?').trim().charAt(0).toUpperCase()}</span>
          ))}
          {online > 0 && <span className="absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full bg-emerald-400 border-2 border-white" />}
        </span>
        <span className="flex-1 min-w-0">
          <span className="flex items-center gap-1.5 min-w-0">
            <span className="font-black text-[15px] text-[#1e3a8a] truncate">{room.name}</span>
            {room.creatorId === activeUser.id && <span title="You are the creator">👑</span>}
            {(room.pinnedCount || 0) > 0 && <span className="text-[11px] font-black text-amber-600 shrink-0">📌{room.pinnedCount}</span>}
          </span>
          <span className={`block text-xs truncate mt-0.5 ${unread ? 'font-black text-slate-800' : 'font-bold text-slate-500'}`}>
            {room.lastMessage ? `${room.lastSenderName ? room.lastSenderName + ': ' : ''}${room.lastMessage}` : 'No posts yet'}
          </span>
          <span className="block text-[11px] font-bold text-slate-400 truncate">
            {room.members.length} members{online ? ` · ${online} online` : ''} · Creator: {room.creatorId === activeUser.id ? 'You' : (room.creatorName || formatSerialUserId((room as any).creatorSerialUserId))}
          </span>
        </span>
        <span className="shrink-0 flex flex-col items-end gap-1">
          <span className="text-[11px] font-black text-slate-400">{relTime(room.lastMessageAt || room.createdAt)}</span>
          {unread > 0
            ? <span className="min-w-5 h-5 px-1 rounded-full bg-[#2563eb] text-white text-[11px] font-black flex items-center justify-center">{unread > 99 ? '99+' : unread}</span>
            : <span className={`text-[10px] font-black px-2 py-0.5 rounded-full uppercase ${adminView ? 'bg-rose-50 text-rose-600 border border-rose-200' : 'bg-emerald-50 text-emerald-600 border border-emerald-200'}`}>{adminView ? 'Admin' : room.creatorId === activeUser.id ? 'Owner' : 'Member'}</span>}
        </span>
      </button>
    );
  };

  return (
    <div className="min-h-screen bg-[#f0f7ff] font-inter text-slate-900">
      <div className="max-w-3xl mx-auto px-3 sm:px-4 pt-3 pb-24">
        <header className="rounded-3xl bg-gradient-to-r from-[#1e3a8a] to-[#2563eb] text-white px-4 py-3.5 flex items-center gap-3 shadow-sm">
          <button onClick={() => navigate('/apps')} className="w-9 h-9 shrink-0 rounded-xl bg-white/15 flex items-center justify-center" aria-label="Back">
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M15 19l-7-7 7-7" /></svg>
          </button>
          <div className="flex-1 min-w-0">
            <h2 className="text-lg font-black leading-tight truncate">🛡️ Conference</h2>
            <p className="text-[11px] font-bold text-blue-100 truncate">{myRooms.length} conferences{totalUnread ? ` · ${totalUnread} unread` : ''} · Members only</p>
          </div>
          <button onClick={() => setShowCreate(true)} className="shrink-0 bg-white text-[#1e3a8a] font-black text-sm px-3.5 py-2.5 rounded-2xl shadow-sm">+ New</button>
        </header>

        <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search conferences..."
          className="mt-3 w-full bg-white border border-[#cfe0f5] focus:border-[#2563eb] rounded-2xl px-4 py-2.5 text-sm font-bold outline-none" />

        {loading ? (
          <div className="mt-3 space-y-2" aria-label="Loading conferences">
            {[1, 2, 3].map(i => <div key={i} className="h-[74px] bg-white border border-[#cfe0f5] rounded-2xl animate-pulse" />)}
          </div>
        ) : error && rooms.length === 0 ? (
          <div className="mt-3 bg-white border border-dashed border-[#cfe0f5] rounded-3xl p-8 text-center">
            <p className="font-black text-[#1e3a8a]">Could not load conferences</p>
            <button onClick={() => { setLoading(true); fetchRooms(); }} className="mt-3 bg-[#2563eb] text-white font-black text-sm px-5 py-2.5 rounded-2xl">Retry</button>
          </div>
        ) : (
          <>
            <section className="mt-4 space-y-2">
              <h3 className="text-xs font-black text-[#2563eb] uppercase tracking-widest px-1">My Conferences ({myRooms.length})</h3>
              {myRooms.map(r => roomCard(r))}
              {myRooms.length === 0 && (
                <div className="bg-white border border-dashed border-[#cfe0f5] rounded-3xl p-8 text-center">
                  <div className="text-4xl mb-2">🔒</div>
                  <p className="font-black text-[#1e3a8a]">{q ? 'No conference matches' : 'No conferences yet'}</p>
                  <p className="text-sm text-slate-500 mt-1">Conferences are private — only members can see them. Create one, or ask a creator to add you.</p>
                  {!q && <button onClick={() => setShowCreate(true)} className="mt-4 bg-[#2563eb] text-white font-black text-sm px-5 py-2.5 rounded-2xl">+ Create Conference</button>}
                </div>
              )}
            </section>
            {isAdmin && otherRooms.length > 0 && (
              <section className="mt-5 space-y-2">
                <h3 className="text-xs font-black text-rose-500 uppercase tracking-widest px-1">All Conferences — Admin ({otherRooms.length})</h3>
                {otherRooms.map(r => roomCard(r, true))}
              </section>
            )}
          </>
        )}
      </div>

      {showCreate && (
        <div className="fixed inset-0 z-[1000] flex items-center justify-center p-4">
          <div onClick={() => setShowCreate(false)} className="fixed inset-0 bg-[#0f2040]/60 backdrop-blur-sm" />
          <div className="relative bg-white border border-[#cfe0f5] w-full max-w-sm rounded-3xl p-6 shadow-xl">
            <h3 className="text-xl font-black text-[#1e3a8a] mb-1">Create Conference</h3>
            <p className="text-xs font-bold uppercase tracking-widest text-[#2563eb] mb-5">You will be the owner · You add members</p>
            <input autoFocus value={newRoomName} onChange={e => setNewRoomName(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && handleCreateRoom()} placeholder="Conference name..."
              className="w-full bg-[#f0f7ff] border-2 border-[#cfe0f5] focus:border-[#2563eb] rounded-2xl p-4 text-sm font-bold outline-none mb-5" />
            <div className="flex gap-3">
              <button onClick={() => setShowCreate(false)} className="flex-1 py-3 bg-blue-50 border border-[#cfe0f5] text-slate-600 font-black text-sm rounded-2xl uppercase">Cancel</button>
              <button onClick={handleCreateRoom} disabled={!newRoomName.trim()} className="flex-1 py-3 bg-[#2563eb] hover:bg-blue-700 disabled:opacity-50 text-white font-black text-sm rounded-2xl uppercase">Create</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default ConferenceList;

import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { ConferenceRoom, User } from '../types';
import { API_BASE, getAuthHeaders } from '../services/mongoService';
import { formatSerialUserId } from '../utils/serialUserId';

// Conference list (2026-12-14 rules): anyone can create; there is NO
// join option and no invitations — only the creator adds members, and
// only members see a conference. Admin sees every conference.
const ConferenceList: React.FC = () => {
  const navigate = useNavigate();
  const [rooms, setRooms] = useState<ConferenceRoom[]>([]);
  const [showCreate, setShowCreate] = useState(false);
  const [newRoomName, setNewRoomName] = useState('');
  const [activeUser, setActiveUser] = useState<User | null>(null);
  const [search, setSearch] = useState('');

  useEffect(() => {
    const session = localStorage.getItem('user_session');
    let currentUser: User | null = null;
    if (session) {
      currentUser = JSON.parse(session);
      setActiveUser(currentUser);
    } else {
      navigate('/login');
      return;
    }
    const fetchRooms = async () => {
      try {
        const res = await fetch(`${API_BASE}/conference/rooms`, { headers: getAuthHeaders() });
        if (res.ok) {
          const data = await res.json();
          setRooms(Array.isArray(data) ? data : []);
        }
      } catch (err) {
        console.error('Error fetching rooms', err);
      }
    };
    fetchRooms();
    const interval = setInterval(fetchRooms, 5000);
    return () => clearInterval(interval);
  }, [navigate]);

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
        setNewRoomName('');
        setShowCreate(false);
        navigate(`/conference/${newRoom.id}`);
      }
    } catch (err) {
      console.error('Error creating room', err);
    }
  };

  if (!activeUser) return null;

  const isAdmin = activeUser.role === 'admin';
  const q = search.trim().toLowerCase();
  const visible = rooms.filter(r => !q || r.name.toLowerCase().includes(q));
  const myRooms = visible.filter(r => r.members.includes(activeUser.id) || r.creatorId === activeUser.id);
  const otherRooms = isAdmin
    ? visible.filter(r => !r.members.includes(activeUser.id) && r.creatorId !== activeUser.id)
    : [];

  const roomCard = (room: ConferenceRoom, adminView = false) => (
    <button
      key={room.id}
      onClick={() => navigate(`/conference/${room.id}`)}
      className="w-full bg-white hover:bg-blue-50/60 p-4 sm:p-5 rounded-3xl shadow-sm border border-[#cfe0f5] flex items-center gap-4 text-left transition-colors"
    >
      <div className={`w-12 h-12 shrink-0 rounded-2xl flex items-center justify-center text-2xl ${adminView ? 'bg-rose-50 border border-rose-200' : 'bg-blue-50 border border-[#cfe0f5]'}`}>
        {adminView ? '⚡' : '🔒'}
      </div>
      <div className="flex-1 min-w-0">
        <h4 className="font-black text-[#1e3a8a] break-words">{room.name}</h4>
        <p className="text-xs font-bold text-slate-500 mt-0.5 break-words">
          Creator: {room.creatorId === activeUser.id ? 'You' : (room.creatorName || formatSerialUserId((room as any).creatorSerialUserId))}
          {' · '}{room.members.length} member{room.members.length === 1 ? '' : 's'}
        </p>
      </div>
      <span className={`shrink-0 text-[11px] font-black px-3 py-1 rounded-full uppercase ${adminView ? 'bg-rose-50 text-rose-600 border border-rose-200' : 'bg-emerald-50 text-emerald-600 border border-emerald-200'}`}>
        {adminView ? 'Admin' : room.creatorId === activeUser.id ? 'Owner' : 'Member'}
      </span>
    </button>
  );

  return (
    <div className="min-h-screen bg-[#f0f7ff] font-inter text-slate-900">
      <header className="bg-white/90 backdrop-blur border-b border-[#cfe0f5] p-4 sm:p-6">
        <div className="max-w-4xl mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button onClick={() => navigate('/apps')} className="p-2 bg-blue-50 border border-[#cfe0f5] rounded-xl shrink-0" aria-label="Back">
              <svg width="24" height="24" className="w-6 h-6 text-[#2563eb]" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" /></svg>
            </button>
            <div className="min-w-0">
              <h2 className="text-xl sm:text-2xl font-black text-[#1e3a8a]">Conference</h2>
              <p className="text-xs font-bold uppercase tracking-widest text-[#2563eb]">Members only · No join option</p>
            </div>
          </div>
          <button
            onClick={() => setShowCreate(true)}
            className="shrink-0 bg-[#2563eb] hover:bg-blue-700 text-white font-black text-sm px-4 py-3 rounded-2xl shadow-sm"
          >
            + Create Conference
          </button>
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-4 sm:px-6 py-6 space-y-8 pb-24">
        <input
          value={search}
          onChange={e => setSearch(e.target.value)}
          placeholder="Search conferences..."
          className="w-full bg-white border border-[#cfe0f5] focus:border-[#2563eb] rounded-2xl px-4 py-3 text-sm font-bold outline-none"
        />

        <section className="space-y-3">
          <h3 className="text-sm font-black text-[#2563eb] uppercase tracking-widest">My Conferences ({myRooms.length})</h3>
          {myRooms.map(r => roomCard(r))}
          {myRooms.length === 0 && (
            <div className="bg-white border border-dashed border-[#cfe0f5] rounded-3xl p-8 text-center">
              <div className="text-4xl mb-2">🔒</div>
              <p className="font-black text-[#1e3a8a]">No conferences yet</p>
              <p className="text-sm text-slate-500 mt-1">Conferences are private — only members can see them. Create one, or ask a creator to add you.</p>
              <button onClick={() => setShowCreate(true)} className="mt-4 bg-[#2563eb] text-white font-black text-sm px-5 py-3 rounded-2xl">+ Create Conference</button>
            </div>
          )}
        </section>

        {isAdmin && otherRooms.length > 0 && (
          <section className="space-y-3">
            <h3 className="text-sm font-black text-rose-500 uppercase tracking-widest">All Conferences — Admin ({otherRooms.length})</h3>
            {otherRooms.map(r => roomCard(r, true))}
          </section>
        )}
      </main>

      {showCreate && (
        <div className="fixed inset-0 z-[1000] flex items-center justify-center p-4">
          <div onClick={() => setShowCreate(false)} className="fixed inset-0 bg-[#0f2040]/60 backdrop-blur-sm" />
          <div className="relative bg-white border border-[#cfe0f5] w-full max-w-sm rounded-3xl p-6 shadow-xl">
            <h3 className="text-xl font-black text-[#1e3a8a] mb-1">Create Conference</h3>
            <p className="text-xs font-bold uppercase tracking-widest text-[#2563eb] mb-5">You will be the owner</p>
            <input
              autoFocus
              value={newRoomName}
              onChange={e => setNewRoomName(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && handleCreateRoom()}
              placeholder="Conference name..."
              className="w-full bg-[#f0f7ff] border-2 border-[#cfe0f5] focus:border-[#2563eb] rounded-2xl p-4 text-sm font-bold outline-none mb-5"
            />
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

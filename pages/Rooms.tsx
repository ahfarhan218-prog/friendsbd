import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { roomsApi, sfErr, Room, sessionUser } from '../services/siteFeatures';
import { triggerToast } from '../components/NotificationToast';

const Rooms: React.FC = () => {
  const navigate = useNavigate();
  const me = sessionUser();
  const [rooms, setRooms] = useState<Room[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [name, setName] = useState('');
  const [topic, setTopic] = useState('');
  const [description, setDescription] = useState('');
  const [creating, setCreating] = useState(false);

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const data = await roomsApi.list();
      setRooms(Array.isArray(data) ? data : []);
    } catch (e: any) {
      setError(sfErr(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  const handleCreate = async () => {
    if (!name.trim() || !topic.trim()) return;
    setCreating(true);
    try {
      const room = await roomsApi.create(name.trim(), topic.trim(), description.trim() || undefined);
      triggerToast({ id: 'room-' + Date.now(), senderId: 'system', senderName: 'Rooms', senderAvatar: '', type: 'SYSTEM', message: `Room "${room.name}" created!`, timestamp: Date.now(), isRead: false } as any);
      setShowCreate(false);
      setName(''); setTopic(''); setDescription('');
      navigate(`/rooms/${room.id}`);
    } catch (e: any) {
      triggerToast({ id: 'room-fail-' + Date.now(), senderId: 'system', senderName: 'Rooms', senderAvatar: '', type: 'SYSTEM', message: sfErr(e), timestamp: Date.now(), isRead: false } as any);
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#f0f7ff] pb-24 overflow-x-hidden">
      <header className="bg-gradient-to-br from-[#1e3a8a] via-[#2563eb] to-[#1d4ed8] text-white p-4 sm:p-6 pb-16 rounded-b-[2rem] shadow-lg shadow-blue-900/30">
        <div className="max-w-5xl mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button onClick={() => navigate(-1)} className="p-2.5 bg-white/15 rounded-xl hover:bg-white/25 active:scale-90 transition-all border border-white/20 shrink-0" aria-label="Back">
              <svg width="20" height="20" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M10 19l-7-7m0 0l7-7m-7 7h18" /></svg>
            </button>
            <div className="min-w-0">
              <h1 className="text-xl font-black tracking-tight truncate">💬 Group Chat Rooms</h1>
              <p className="text-xs text-blue-100 font-medium">Open rooms anyone can join</p>
            </div>
          </div>
          <button onClick={() => setShowCreate(!showCreate)} className="px-4 py-2.5 min-h-[44px] bg-white text-[#1e3a8a] font-black text-sm rounded-xl shrink-0">
            {showCreate ? 'Cancel' : '+ New Room'}
          </button>
        </div>
      </header>

      <div className="max-w-5xl mx-auto px-4 sm:px-6 -mt-6 space-y-4">
        {showCreate && (
          <div className="bg-white rounded-2xl border border-[#cfe0f5] p-5 space-y-3 shadow-sm">
            <input className="w-full bg-white border border-[#cfe0f5] rounded-xl px-4 py-3 text-sm outline-none focus:border-[#2563eb]" placeholder="Room name" value={name} onChange={e => setName(e.target.value)} maxLength={60} />
            <input className="w-full bg-white border border-[#cfe0f5] rounded-xl px-4 py-3 text-sm outline-none focus:border-[#2563eb]" placeholder="Topic (e.g. Cricket, Music, Study)" value={topic} onChange={e => setTopic(e.target.value)} maxLength={80} />
            <input className="w-full bg-white border border-[#cfe0f5] rounded-xl px-4 py-3 text-sm outline-none focus:border-[#2563eb]" placeholder="Description (optional)" value={description} onChange={e => setDescription(e.target.value)} maxLength={200} />
            <button onClick={handleCreate} disabled={creating || !name.trim() || !topic.trim()}
              className="w-full bg-[#2563eb] text-white font-black text-sm py-3 min-h-[44px] rounded-xl disabled:opacity-50">
              {creating ? 'Creating…' : 'Create Room'}
            </button>
          </div>
        )}

        {loading ? (
          <div className="bg-white rounded-2xl border border-[#cfe0f5] p-12 text-center">
            <div className="w-8 h-8 mx-auto border-2 border-blue-500/30 border-t-blue-500 rounded-full animate-spin" />
            <p className="text-sm font-black text-slate-500 uppercase tracking-widest mt-3">Loading rooms…</p>
          </div>
        ) : error ? (
          <div className="bg-white rounded-2xl border border-red-200 p-6 text-center">
            <p className="text-sm font-bold text-red-600">{error}</p>
            <button onClick={load} className="mt-3 bg-[#2563eb] text-white font-bold text-sm px-6 py-2.5 min-h-[44px] rounded-xl">Retry</button>
          </div>
        ) : rooms.length === 0 ? (
          <div className="bg-white rounded-2xl border border-[#cfe0f5] p-12 text-center">
            <p className="text-4xl mb-3">💬</p>
            <p className="text-sm font-black text-slate-500 uppercase tracking-widest">No rooms yet</p>
            <p className="text-sm text-slate-500 mt-1">Create the first group chat room!</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {rooms.map(room => (
              <button key={room.id} onClick={() => navigate(`/rooms/${room.id}`)}
                className="bg-white rounded-2xl border border-[#cfe0f5] p-4 text-left shadow-sm hover:border-blue-300 transition-all min-w-0">
                <div className="flex items-start justify-between gap-2">
                  <h3 className="text-base font-black text-slate-900 truncate">{room.name} {room.eliteOnly ? <span className="text-xs font-black px-2 py-0.5 rounded-full bg-amber-100 border border-amber-300 text-amber-800 align-middle">👑 Elite only</span> : null}</h3>
                  <span className="text-xs font-bold text-blue-700 bg-blue-50 border border-blue-100 px-2 py-1 rounded-full shrink-0">👥 {room.memberCount ?? '—'}</span>
                </div>
                <p className="text-sm font-bold text-blue-600 mt-0.5 truncate">{room.topic || 'General'}</p>
                {room.description && <p className="text-sm text-slate-500 mt-1 line-clamp-2">{room.description}</p>}
                <p className="text-xs text-slate-500 mt-2">Host: {room.hostName || '—'}{room.hostId === me?.id ? ' (you)' : ''}</p>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

export default Rooms;

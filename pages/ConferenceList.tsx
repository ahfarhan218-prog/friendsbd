import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { ConferenceRoom, User } from '../types';
import { API_BASE, getAuthHeaders } from '../services/mongoService';

const ConferenceList: React.FC = () => {
  const navigate = useNavigate();
  const [rooms, setRooms] = useState<ConferenceRoom[]>([]);
  const [showCreate, setShowCreate] = useState(false);
  const [newRoomName, setNewRoomName] = useState('');
  const [activeUser, setActiveUser] = useState<User | null>(null);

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
        const res = await fetch(`${API_BASE}/conference/rooms?userId=${currentUser?.id}`, { headers: getAuthHeaders() });
        if (res.ok) {
          const data = await res.json();
          setRooms(data);
        }
      } catch (err) {
        console.error('Error fetching rooms', err);
      }
    };

    fetchRooms();
    const interval = setInterval(fetchRooms, 3000); // Poll every 3s
    return () => clearInterval(interval);
  }, [navigate]);

  const handleCreateRoom = async () => {
    if (!newRoomName.trim() || !activeUser) return;
    try {
      const res = await fetch('${API_BASE}/conference/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        body: JSON.stringify({
          name: newRoomName,
          creatorId: activeUser.id,
          creatorName: activeUser.name
        })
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
  const myRooms = rooms.filter(r => r.members.includes(activeUser.id) || r.creatorId === activeUser.id);
  const invitedRooms = rooms.filter(r => r.invites.includes(activeUser.id) && !r.members.includes(activeUser.id));
  const otherRooms = rooms.filter(r => !r.members.includes(activeUser.id) && !r.invites.includes(activeUser.id));

  return (
    <div className="min-h-screen bg-[#f0f7ff] font-inter text-slate-900 relative overflow-x-hidden" style={{ backgroundImage: 'radial-gradient(ellipse at 50% 0%, rgba(37, 99, 235,0.15) 0%, transparent 70%), linear-gradient(135deg, #1e3a8a 0%, #2563eb 50%, #1d4ed8 100%)' }}>
      {/* Background glow */}
      <div className="absolute top-[-10%] left-[-10%] w-full max-w-sm h-96 bg-blue-600/30 blur-[100px] rounded-full pointer-events-none" />
      <div className="absolute bottom-[-10%] right-[-10%] w-full max-w-sm h-96 bg-indigo-600/20 blur-[100px] rounded-full pointer-events-none" />

      <header className="relative z-10 bg-[#f0f7ff]/80 backdrop-blur-xl border-b border-blue-500/20 p-4 sm:p-6 pb-20 rounded-b-[3rem] flex items-center justify-between shadow-2xl">
         <div className="flex flex-wrap items-center gap-4">
            <button onClick={() => navigate('/apps')} className="p-2 bg-blue-50 border border-[#cfe0f5] rounded-xl active:scale-90 hover:bg-blue-100 transition-colors">
               <svg className="w-6 h-6 text-blue-700" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7"/></svg>
            </button>
            <div>
               <h2 className="text-2xl font-black italic tracking-tighter text-transparent bg-clip-text bg-gradient-to-r from-blue-400 to-indigo-400">Conference Hub</h2>
               <p className="text-sm font-black uppercase tracking-widest text-blue-700/60">Secure Collaboration</p>
            </div>
         </div>
         <button 
           onClick={() => setShowCreate(true)}
           className="w-12 h-12 bg-blue-600/20 hover:bg-blue-600/30 rounded-2xl flex items-center justify-center text-xl backdrop-blur-md border border-blue-500/30 transition-all text-blue-700"
         >
           ➕
         </button>
      </header>

      <div className="relative z-10 px-5 -mt-10 space-y-8 pb-32 max-w-full max-w-4xl mx-auto px-4 sm:px-6 mx-auto">
         {/* MY ACTIVE ROOMS */}
         <section className="space-y-4">
            <h3 className="text-xs sm:text-sm font-black text-blue-600/80 uppercase tracking-widest px-2">My Active Rooms ({myRooms.length})</h3>
            {myRooms.map(room => (
              <motion.button 
                key={room.id}
                whileTap={{ scale: 0.98 }}
                onClick={() => navigate(`/conference/${room.id}`)}
                className="w-full bg-white/60 hover:bg-white/80 backdrop-blur-md p-5 rounded-[2rem] shadow-xl border border-blue-500/20 flex flex-wrap items-center gap-4 text-left transition-all group"
              >
                <div className="w-14 h-14 bg-blue-500/20 group-hover:bg-blue-500/30 rounded-2xl flex items-center justify-center text-2xl border border-blue-500/30 transition-colors">🔒</div>
                <div className="flex-1 min-w-0">
                  <h4 className="text-sm font-black text-slate-900 truncate">{room.name}</h4>
                  <p className="text-sm text-blue-700/60 font-bold uppercase tracking-widest mt-1">Creator: {room.creatorId === activeUser.id ? 'YOU' : room.creatorName}</p>
                </div>
                <div className="bg-emerald-500/10 text-emerald-600 text-sm font-black px-3 py-1 rounded-full border border-emerald-500/20 uppercase shadow-[0_0_10px_rgba(52,211,153,0.2)]">Active</div>
              </motion.button>
            ))}
            {myRooms.length === 0 && (
              <div className="bg-white/30 border border-dashed border-blue-500/20 rounded-[2rem] p-4 sm:p-8 text-center backdrop-blur-sm">
                 <p className="text-xs sm:text-sm font-black text-blue-700/50 uppercase tracking-widest">No active sessions</p>
              </div>
            )}
         </section>

         {/* INVITATIONS */}
         {invitedRooms.length > 0 && (
           <section className="space-y-4">
              <h3 className="text-xs sm:text-sm font-black text-orange-600/80 uppercase tracking-widest px-2">Incoming Invitations ({invitedRooms.length})</h3>
              {invitedRooms.map(room => (
                <div key={room.id} className="bg-white/60 backdrop-blur-md p-5 rounded-[2rem] shadow-xl border border-orange-500/20 flex flex-wrap items-center gap-4">
                  <div className="w-14 h-14 bg-orange-500/20 rounded-2xl flex items-center justify-center text-2xl border border-orange-500/30">📩</div>
                  <div className="flex-1 min-w-0">
                    <h4 className="text-sm font-black text-slate-900 truncate">{room.name}</h4>
                    <p className="text-sm text-orange-700/60 font-bold uppercase mt-1">From: {room.creatorName}</p>
                  </div>
                  <button 
                    onClick={() => navigate(`/conference/${room.id}`)}
                    className="bg-orange-500 text-white text-sm font-black px-4 py-2 rounded-xl shadow-[0_0_15px_rgba(249,115,22,0.4)] hover:bg-orange-600 transition-colors"
                  >
                    JOIN
                  </button>
                </div>
              ))}
           </section>
         )}

         {/* ADMIN OVERRIDE PANEL */}
         {isAdmin && otherRooms.length > 0 && (
           <section className="space-y-4">
              <div className="flex flex-wrap items-center gap-2 px-2">
                 <div className="w-1.5 h-1.5 bg-rose-500 rounded-full animate-pulse"></div>
                 <h3 className="text-xs sm:text-sm font-black text-rose-500 uppercase tracking-widest">Admin Root Access ({otherRooms.length})</h3>
              </div>
              {otherRooms.map(room => (
                <motion.button 
                  key={room.id}
                  whileTap={{ scale: 0.98 }}
                  onClick={() => navigate(`/conference/${room.id}`)}
                  className="w-full bg-[#f0f7ff]/60 backdrop-blur-md p-5 rounded-[2rem] shadow-xl border border-rose-500/20 flex flex-wrap items-center gap-4 text-left group hover:border-rose-500/40 transition-colors"
                >
                  <div className="w-14 h-14 bg-rose-500/10 rounded-2xl flex items-center justify-center text-2xl border border-rose-500/20 group-hover:bg-rose-500/20 transition-colors">⚡</div>
                  <div className="flex-1 min-w-0">
                    <h4 className="text-sm font-black text-slate-900 truncate">{room.name}</h4>
                    <p className="text-sm text-rose-600/50 font-bold uppercase mt-1">Creator ID: {room.creatorId}</p>
                  </div>
                  <div className="bg-rose-500/10 text-rose-600 text-sm font-black px-3 py-1 rounded-full border border-rose-500/20 uppercase shadow-[0_0_10px_rgba(244,63,94,0.2)]">Override</div>
                </motion.button>
              ))}
           </section>
         )}
      </div>

      <AnimatePresence>
        {showCreate && (
          <div className="fixed inset-0 z-[1000] flex items-center justify-center p-4 sm:p-6">
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setShowCreate(false)} className="fixed inset-0 bg-[#0f2040]/70 backdrop-blur-md" />
            <motion.div initial={{ opacity: 0, scale: 0.9, y: 20 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.9, y: 20 }} className="relative bg-[#f0f7ff] border border-blue-500/20 w-full max-w-sm rounded-[3rem] p-4 sm:p-8 shadow-[0_0_50px_rgba(37, 99, 235,0.15)]">
               <h3 className="text-xl font-black text-slate-900 tracking-tighter mb-2">Create Conference</h3>
               <p className="text-xs sm:text-sm text-blue-700/60 font-bold uppercase tracking-widest mb-6">Initialize secure workspace</p>
               <input 
                 autoFocus
                 value={newRoomName}
                 onChange={e => setNewRoomName(e.target.value)}
                 onKeyPress={e => e.key === 'Enter' && handleCreateRoom()}
                 placeholder="Enter Room Name..."
                 className="w-full bg-[#f0f7ff] border-2 border-blue-500/20 focus:border-blue-500/60 rounded-2xl p-4 text-sm font-bold text-slate-900 outline-none transition-all mb-6 placeholder-slate-600"
               />
               <div className="flex flex-wrap gap-3">
                  <button onClick={() => setShowCreate(false)} className="flex-1 py-4 bg-blue-50 hover:bg-blue-100 border border-[#cfe0f5] text-slate-600 font-black text-xs sm:text-sm rounded-2xl uppercase tracking-widest transition-colors">Cancel</button>
                  <button onClick={handleCreateRoom} disabled={!newRoomName.trim()} className="flex-2 py-4 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 disabled:hover:bg-blue-600 text-white font-black text-xs sm:text-sm rounded-2xl uppercase tracking-widest shadow-[0_0_20px_rgba(37, 99, 235,0.3)] transition-all px-4 sm:px-8">Initialize</button>
               </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
};

export default ConferenceList;



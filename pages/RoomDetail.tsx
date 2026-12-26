import { BBCodeParser } from '../components/BBCodeParser';
import React, { useState, useEffect, useRef } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { roomsApi, sfErr, Room, RoomMessage, sessionUser } from '../services/siteFeatures';
import Avatar from '../components/Avatar';
import { triggerToast } from '../components/NotificationToast';

const RoomDetail: React.FC = () => {
  const navigate = useNavigate();
  const { id } = useParams<{ id: string }>();
  const me = sessionUser();
  const [room, setRoom] = useState<Room | null>(null);
  const [messages, setMessages] = useState<RoomMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [joined, setJoined] = useState(false);
  const [joining, setJoining] = useState(false);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);

  const load = async (silent = false) => {
    if (!id) return;
    if (!silent) setLoading(true);
    try {
      const data = await roomsApi.get(id);
      setRoom(data);
      setMessages(Array.isArray(data.messages) ? data.messages : []);
      setError('');
      // Room membership is `memberIds` on the server (older rows used
      // `members`) — accept either so Join state is honest.
      if (me) setJoined(((data as any).members || (data as any).memberIds || []).includes(me.id));
    } catch (e: any) {
      if (!silent) setError(sfErr(e));
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    load();
    const t = setInterval(() => load(true), 5000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  const handleJoin = async () => {
    if (!id) return;
    setJoining(true);
    try {
      await roomsApi.join(id);
      setJoined(true);
      load(true);
    } catch (e: any) {
      triggerToast({ id: 'join-' + Date.now(), senderId: 'system', senderName: 'Rooms', senderAvatar: '', type: 'SYSTEM', message: sfErr(e), timestamp: Date.now(), isRead: false } as any);
    } finally {
      setJoining(false);
    }
  };

  const handleSend = async () => {
    if (!id || !text.trim() || sending) return;
    setSending(true);
    const body = text.trim();
    setText('');
    try {
      const msg = await roomsApi.sendMessage(id, body);
      setMessages(prev => [...prev, msg]);
    } catch (e: any) {
      setText(body);
      triggerToast({ id: 'send-' + Date.now(), senderId: 'system', senderName: 'Rooms', senderAvatar: '', type: 'SYSTEM', message: sfErr(e), timestamp: Date.now(), isRead: false } as any);
    } finally {
      setSending(false);
    }
  };

  const handleDelete = async () => {
    if (!id || !confirm(`Delete room "${room?.name}"? This cannot be undone.`)) return;
    setDeleting(true);
    try {
      await roomsApi.remove(id);
      navigate('/rooms');
    } catch (e: any) {
      triggerToast({ id: 'del-' + Date.now(), senderId: 'system', senderName: 'Rooms', senderAvatar: '', type: 'SYSTEM', message: sfErr(e), timestamp: Date.now(), isRead: false } as any);
    } finally {
      setDeleting(false);
    }
  };

  if (loading) return (
    <div className="min-h-screen bg-[#f0f7ff] flex items-center justify-center">
      <div className="w-10 h-10 border-2 border-blue-500/30 border-t-blue-500 rounded-full animate-spin" />
    </div>
  );
  if (error || !room) return (
    <div className="min-h-screen bg-[#f0f7ff] flex flex-col items-center justify-center gap-4 p-4">
      <p className="text-red-600 font-bold text-sm text-center">{error || 'Room not found.'}</p>
      <button onClick={() => navigate('/rooms')} className="bg-[#2563eb] text-white font-bold text-sm px-6 py-3 min-h-[44px] rounded-xl">Back to Rooms</button>
    </div>
  );

  const canDelete = room.hostId === me?.id || me?.role === 'admin';

  return (
    <div className="min-h-screen bg-[#f0f7ff] pb-40 md:pb-24 overflow-x-hidden flex flex-col">
      <header className="bg-gradient-to-br from-[#1e3a8a] via-[#2563eb] to-[#1d4ed8] text-white p-4 sm:p-6 shadow-lg shadow-blue-900/30">
        <div className="max-w-3xl mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button onClick={() => navigate('/rooms')} className="p-2.5 bg-white/15 rounded-xl hover:bg-white/25 active:scale-90 transition-all border border-white/20 shrink-0" aria-label="Back">
              <svg width="20" height="20" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M10 19l-7-7m0 0l7-7m-7 7h18" /></svg>
            </button>
            <div className="min-w-0">
              <h1 className="text-lg font-black tracking-tight truncate">{room.name} {room.eliteOnly ? <span className="text-xs font-black px-2 py-0.5 rounded-full bg-amber-400 text-amber-950 align-middle">👑 Elite only</span> : null}</h1>
              <p className="text-xs text-blue-100 font-medium truncate">{room.topic || 'General'} · Host: {room.hostName || '—'} · 👥 {room.memberCount ?? '—'}</p>
            </div>
          </div>
          {canDelete && (
            <button onClick={handleDelete} disabled={deleting} className="px-3 py-2.5 min-h-[44px] bg-white/15 text-white font-black text-sm rounded-xl border border-white/20 shrink-0 disabled:opacity-50">
              🗑️ Delete
            </button>
          )}
        </div>
      </header>

      <div className="max-w-3xl mx-auto w-full px-4 sm:px-6 pt-4 flex-1 flex flex-col">
        {!joined && (
          <div className="bg-white rounded-2xl border border-[#cfe0f5] p-4 mb-4 flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm font-bold text-slate-700">Join this room to send messages.</p>
            <button onClick={handleJoin} disabled={joining} className="px-5 py-2.5 min-h-[44px] bg-[#2563eb] text-white font-black text-sm rounded-xl disabled:opacity-50">
              {joining ? 'Joining…' : 'Join Room'}
            </button>
          </div>
        )}

        {messages.length === 0 ? (
          <div className="bg-white rounded-2xl border border-[#cfe0f5] p-12 text-center">
            <p className="text-4xl mb-3">💬</p>
            <p className="text-sm font-black text-slate-500 uppercase tracking-widest">No messages yet</p>
            <p className="text-sm text-slate-500 mt-1">Be the first to say something!</p>
          </div>
        ) : (
          <div className="space-y-3">
            {messages.map(m => {
              const mine = m.userId === me?.id;
              return (
                <div key={m.id} className={`flex items-start gap-2.5 ${mine ? 'flex-row-reverse' : ''}`}>
                  <Avatar src={m.avatar} name={m.userName || m.username} className="w-8 h-8 rounded-lg object-cover border border-blue-100 shrink-0" />
                  <div className={`max-w-[75%] rounded-2xl px-3.5 py-2.5 ${mine ? 'bg-[#2563eb] text-white' : 'bg-white border border-[#cfe0f5] text-slate-800'}`}>
                    <p className={`text-xs font-black ${mine ? 'text-blue-100' : 'text-blue-700'}`}>{m.userName || m.username || 'Member'}</p>
                    <div className="text-sm leading-relaxed break-words bbcode-render"><BBCodeParser rawText={m.text} inverse={mine} /></div>
                    <p className={`text-[11px] mt-0.5 ${mine ? 'text-blue-200' : 'text-slate-400'}`}>{m.timestamp ? new Date(m.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''}</p>
                  </div>
                </div>
              );
            })}
            <div ref={bottomRef} />
          </div>
        )}
      </div>

      <div className="fixed bottom-[calc(70px+env(safe-area-inset-bottom,0px))] md:bottom-0 left-0 right-0 bg-white/95 backdrop-blur border-t border-[#cfe0f5] p-3">
        <div className="max-w-3xl mx-auto flex items-center gap-2">
          <input value={text} onChange={e => setText(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleSend(); } }}
            placeholder={joined ? 'Write a message…' : 'Join the room to chat…'}
            disabled={!joined}
            className="flex-1 bg-[#f0f7ff] border border-[#cfe0f5] rounded-xl px-4 py-3 min-h-[44px] text-sm outline-none focus:border-[#2563eb] disabled:opacity-60" />
          <button onClick={handleSend} disabled={!joined || !text.trim() || sending}
            className="px-5 py-3 min-h-[44px] bg-[#2563eb] text-white font-black text-sm rounded-xl disabled:opacity-50 shrink-0">
            Send
          </button>
        </div>
      </div>
    </div>
  );
};

export default RoomDetail;

import React, { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { connectSocket } from '../services/socketService';

// Inbox circular popup (2026-12-16, user-approved preview):
// a new Inbox message on ANY page shows ONE small circular coin-style
// popup — latest sender avatar + name only (never message text), red
// count number, beep per message. More messages only update the name
// and count; no repeated popups. Tap opens that sender's Inbox
// thread; close dismisses the popup, the unread badge stays.
interface Props { userId: string; unreadCount: number; }

const InboxCircularPopup: React.FC<Props> = ({ userId, unreadCount }) => {
  const navigate = useNavigate();
  const location = useLocation();
  const [sender, setSender] = useState<{ id: string; name: string; avatar: string } | null>(null);
  const [count, setCount] = useState(0);
  const [muted, setMuted] = useState(() => {
    try { return localStorage.getItem('inbox_popup_muted') === '1'; } catch { return false; }
  });
  const audioRef = useRef<AudioContext | null>(null);
  const mutedRef = useRef(muted);
  mutedRef.current = muted;
  const pathnameRef = useRef(location.pathname);
  pathnameRef.current = location.pathname;

  const beep = () => {
    if (mutedRef.current) return;
    try {
      const Ctx = window.AudioContext || (window as any).webkitAudioContext;
      if (!Ctx) return;
      if (!audioRef.current) audioRef.current = new Ctx();
      const ctx = audioRef.current;
      // Autoplay policy: context starts suspended until a user gesture;
      // resume() is a no-op success after the first interaction.
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
      if (ctx.state !== 'running') return;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = 880;
      gain.gain.setValueAtTime(0.12, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.18);
      osc.connect(gain).connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.2);
    } catch { /* sound is best-effort */ }
  };

  useEffect(() => {
    if (!userId) return;
    let socket: any = null;
    try { socket = connectSocket(userId); } catch { return; }
    if (!socket) return;
    const onMsg = (data: any) => {
      if (!data || data.senderId === userId) return;
      beep();
      setSender({
        id: data.senderId,
        name: data.senderName || 'Member',
        avatar: data.senderAvatar || '',
      });
      setCount(c => c + 1);
    };
    socket.on('inbox:message', onMsg);
    return () => { socket.off('inbox:message', onMsg); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  // Opening the Inbox clears the popup (badge is server-driven).
  useEffect(() => {
    if (location.pathname === '/inbox') { setSender(null); setCount(0); }
  }, [location.pathname]);

  if (!sender) return null;
  const shown = Math.max(count, unreadCount);

  return (
    <div className="fixed bottom-24 right-4 sm:bottom-6 sm:right-6 z-[90] flex flex-col items-center gap-1">
      <button
        type="button"
        aria-label={`${sender.name} sent you a message. Open Inbox.`}
        onClick={() => { setSender(null); setCount(0); navigate(`/inbox?userId=${encodeURIComponent(sender.id)}`); }}
        className="relative w-20 h-20 rounded-full bg-gradient-to-br from-amber-300 to-amber-500 border-4 border-amber-200 shadow-xl shadow-amber-900/30 flex flex-col items-center justify-center overflow-visible active:scale-95 transition-transform"
      >
        {sender.avatar ? (
          <img src={sender.avatar} alt="" className="w-9 h-9 rounded-full object-cover border-2 border-white" />
        ) : (
          <span className="w-9 h-9 rounded-full bg-white/80 flex items-center justify-center text-base">💬</span>
        )}
        <span className="max-w-[68px] truncate text-[10px] font-black text-amber-950 leading-tight px-1">
          {sender.name}
        </span>
        {shown > 0 && (
          <span className="absolute -top-1 -right-1 min-w-[22px] h-[22px] px-1 rounded-full bg-red-600 text-white text-[11px] font-black flex items-center justify-center border-2 border-white">
            {shown > 99 ? '99+' : shown}
          </span>
        )}
      </button>
      <div className="flex gap-1">
        <button
          type="button"
          aria-label={muted ? 'Unmute message beep' : 'Mute message beep'}
          onClick={() => {
            const next = !muted;
            setMuted(next);
            try { localStorage.setItem('inbox_popup_muted', next ? '1' : '0'); } catch {}
          }}
          className="w-6 h-6 rounded-full bg-white border border-[#cfe0f5] text-[11px] shadow"
        >{muted ? '🔇' : '🔊'}</button>
        <button
          type="button"
          aria-label="Close message popup"
          onClick={() => { setSender(null); setCount(0); }}
          className="w-6 h-6 rounded-full bg-white border border-[#cfe0f5] text-[11px] font-black text-slate-600 shadow"
        >✕</button>
      </div>
    </div>
  );
};

export default InboxCircularPopup;

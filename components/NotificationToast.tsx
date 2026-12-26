import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { useNavigate } from 'react-router-dom';
import { SiteNotification } from '../types';
import { safeText } from '../utils/safeProfile';
import Avatar from './Avatar';

export const triggerToast = (notif: SiteNotification) => {
  // New inbox messages have their own modern arrival toast
  // (NewMessageArrivalToast). The old generic toast must never render
  // a second copy for the same message.
  if ((notif as any)?.type === 'MESSAGE') return;
  window.dispatchEvent(new CustomEvent('friends-bd-toast', { detail: notif }));
};

// Modern clean toast (2026-12-26): replaces the old blue top banner.
// Unrelated success/error/system toasts keep working through the same
// triggerToast API; only the old UI and MESSAGE duplicates are gone.
const NotificationToast: React.FC = () => {
  const [activeToast, setActiveToast] = useState<SiteNotification | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const navigate = useNavigate();

  useEffect(() => {
    const handleToast = (e: any) => {
      if (!e.detail || e.detail.type === 'MESSAGE') return;
      setActiveToast(e.detail);
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => setActiveToast(null), 5000);
    };
    window.addEventListener('friends-bd-toast', handleToast);
    return () => {
      window.removeEventListener('friends-bd-toast', handleToast);
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  if (!activeToast) return null;

  // This component renders outside every ErrorBoundary, so coerce all
  // payload fields before rendering (object values must never throw).
  const toastMessage = safeText(activeToast.message);
  const toastName = safeText(activeToast.senderName) || 'FriendsBD';
  const toastAvatar = safeText(activeToast.senderAvatar);
  const toastKey = safeText(activeToast.id) || 'toast';
  const isSystem = activeToast.type === 'SYSTEM' || activeToast.senderId === 'system';
  const isSecurity = toastName === 'Security' || /new login/i.test(toastMessage);

  const open = () => {
    if (activeToast.shoutId) navigate(`/shouts?id=${activeToast.shoutId}`);
    else if (activeToast.link) navigate(activeToast.link);
    setActiveToast(null);
  };

  return (
    <div className="pointer-events-none fixed left-3 right-3 top-[76px] z-[110] flex justify-center sm:left-auto sm:right-5 sm:top-auto sm:bottom-5 sm:w-[380px]">
      <AnimatePresence>
        <motion.div
          key={toastKey}
          initial={{ opacity: 0, y: 14, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 8, scale: 0.98 }}
          transition={{ duration: 0.22 }}
          onClick={open}
          className={`pointer-events-auto relative w-full cursor-pointer overflow-hidden rounded-[20px] border p-3.5 shadow-[0_18px_45px_rgba(30,58,138,0.20)] ${isSecurity ? 'border-[#1e3a8a] bg-[#1e3a8a] text-white' : 'border-[#cfe0f5] bg-white'}`}
          role="status"
        >
          <div className="flex items-start gap-3">
            {isSystem ? (
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#1e3a8a] text-lg text-white" aria-hidden="true">
                {isSecurity ? '🛡️' : toastMessage.includes('🏆') ? '🏆' : toastMessage.includes('💎') ? '💎' : '✨'}
              </span>
            ) : (
              <Avatar src={toastAvatar} name={toastName} className="h-11 w-11 shrink-0 rounded-full border border-blue-200 object-cover" />
            )}
            <div className="min-w-0 flex-1">
              <p className={`truncate text-[14.5px] font-black ${isSecurity ? 'text-white' : 'text-slate-900'}`}>{toastName}</p>
              <p className={`mt-0.5 line-clamp-3 text-[13px] font-semibold leading-snug ${isSecurity ? 'text-blue-100' : 'text-slate-600'}`}>
                {toastMessage.replace(/🏆|💎|🥇|✨|🚨/g, '').trim() || toastMessage}
              </p>
              {(activeToast.shoutId || activeToast.link) && (
                <p className={`mt-1.5 text-[11px] font-black uppercase tracking-wider ${isSecurity ? 'text-blue-200' : 'text-[#2563eb]'}`}>{isSecurity ? 'Tap to check Security' : 'Tap to view'}</p>
              )}
            </div>
            <button
              type="button"
              aria-label="Dismiss notification"
              onClick={(e) => { e.stopPropagation(); setActiveToast(null); }}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-blue-50 text-sm font-black text-slate-500 hover:bg-rose-50 hover:text-rose-600"
            >✕</button>
          </div>
          <motion.div
            initial={{ scaleX: 1 }}
            animate={{ scaleX: 0 }}
            transition={{ duration: 5, ease: 'linear' }}
            className="absolute bottom-0 left-0 h-[3px] w-full origin-left bg-[#2563eb]/35"
          />
        </motion.div>
      </AnimatePresence>
    </div>
  );
};

export default NotificationToast;


import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useNavigate } from 'react-router-dom';
import { SiteNotification } from '../types';
import { safeText } from '../utils/safeProfile';

export const triggerToast = (notif: SiteNotification) => {
  const event = new CustomEvent('friends-bd-toast', { detail: notif });
  window.dispatchEvent(event);
};

const NotificationToast: React.FC = () => {
  const [activeToast, setActiveToast] = useState<SiteNotification | null>(null);
  const navigate = useNavigate();

  useEffect(() => {
    const handleToast = (e: any) => {
      setActiveToast(e.detail);
      // Auto-clear toast after 5 seconds
      setTimeout(() => setActiveToast(null), 5000);
    };

    window.addEventListener('friends-bd-toast', handleToast);
    return () => window.removeEventListener('friends-bd-toast', handleToast);
  }, []);

  if (!activeToast) return null;

  // Round-3 crash fix: this component renders OUTSIDE every
  // ErrorBoundary (AppContent mounts it next to <Routes/>), so any
  // throw here unmounts the whole app (blank white page). The toast
  // payload comes from socket / triggerToast callers with only `||`
  // fallbacks, which pass objects through unchanged — an object
  // senderName throws React #310 as a child, and an object message
  // throws TypeError on .includes/.replace. Coerce once, render safe.
  const toastMessage = safeText(activeToast.message);
  const toastName = safeText(activeToast.senderName);
  const toastAvatar = safeText(activeToast.senderAvatar);
  const toastKey = safeText(activeToast.id) || 'toast';

  return (
    <div className="fixed top-6 left-0 right-0 z-[2000] flex justify-center px-4 pointer-events-none">
      <AnimatePresence>
        {activeToast && (
          <motion.div
            key={toastKey}
            initial={{ opacity: 0, y: -50, scale: 0.9 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -20, scale: 0.95 }}
            onClick={() => {
              if (activeToast.shoutId) {
                navigate(`/shouts?id=${activeToast.shoutId}`);
                setActiveToast(null);
              } else if (activeToast.link) {
                navigate(activeToast.link);
                setActiveToast(null);
              }
            }}
            className="pointer-events-auto cursor-pointer max-w-md w-full bg-blue-300 backdrop-blur-xl border border-blue-100 rounded-[2rem] p-4 shadow-[0_20px_40px_rgba(127,0,255,0.15)] flex flex-wrap items-center gap-4 relative overflow-hidden group"
          >
            {/* Progress Bar Timer */}
            <motion.div 
              initial={{ width: '100%' }}
              animate={{ width: '0%' }}
              transition={{ duration: 5, ease: 'linear' }}
              className="absolute bottom-0 left-0 h-1 bg-[#2563eb]/30"
            />

            <div className="relative shrink-0">
              {activeToast.type === 'SYSTEM' ? (
                <div className="w-12 h-12 rounded-2xl shadow-sm border-2 border-white bg-gradient-to-br from-blue-600 to-indigo-600 flex items-center justify-center text-xl">
                  {toastMessage.includes('🏆') ? '🏆' : toastMessage.includes('💎') ? '💎' : toastMessage.includes('🥇') ? '🥇' : '✨'}
                </div>
              ) : (
                <img
                  src={toastAvatar}
                  className="w-12 h-12 rounded-2xl shadow-sm border-2 border-white"
                  alt=""
                />
              )}
              <span className="absolute -bottom-1 -right-1 bg-[#2563eb] text-slate-900 text-xs sm:text-sm w-6 h-6 rounded-full flex items-center justify-center border-2 border-white shadow-lg">
                {activeToast.type === 'REACTION' ? '🔥' : activeToast.type === 'SYSTEM' ? '🎯' : '🔔'}
              </span>
            </div>

            <div className="flex-1 min-w-0">
              <p className="text-[12px] text-slate-700 leading-tight">
                <span className="font-black text-slate-900">{toastName}</span> {toastMessage.replace(/🏆|💎|🥇|✨/g, '')}
              </p>
              {activeToast.shoutId && <p className="text-sm font-black text-[#2563eb] uppercase tracking-[0.2em] mt-1">Tap to View</p>}
            </div>

            <button 
              onClick={(e) => { e.stopPropagation(); setActiveToast(null); }}
              className="w-8 h-8 bg-slate-50 rounded-xl flex items-center justify-center text-slate-400 hover:bg-red-50 hover:text-red-500 transition-colors"
            >
              ✕
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

export default NotificationToast;


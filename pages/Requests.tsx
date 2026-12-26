import { avatarSrc, defaultAvatarUrl } from '../utils/defaultAvatar';
import { stripBBCode } from '../utils/textUtils';
import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { API_BASE, getAuthHeaders } from '../services/mongoService';

const Requests: React.FC = () => {
  const navigate = useNavigate();
  const [reqs, setReqs] = useState<any[]>([]);
  const [currentUser, setCurrentUser] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [actionError, setActionError] = useState('');
  const [actionMessage, setActionMessage] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = async (session: any) => {
    setLoading(true);
    setLoadError('');
    try {
      // The notifications endpoint is private (self only), so the auth
      // header is required — without it the server answers 401 and this
      // page used to show "No pending requests" even when requests
      // were waiting.
      const res = await fetch(`${API_BASE}/notifications/${session.id}`, { headers: getAuthHeaders() });
      const data = await res.json().catch(() => null);
      if (!res.ok || !Array.isArray(data)) {
        throw new Error((data && data.error) || 'Could not load your requests. Please try again.');
      }
      setReqs(data.filter((n: any) =>
        ['FRIEND_REQ', 'SYSTEM'].includes(n.type) && !n.isRead
      ));
    } catch (e: any) {
      setLoadError(e?.message || 'Could not load your requests. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const raw = localStorage.getItem('user_session');
    if (!raw) { setLoading(false); setLoadError('Please log in to see your requests.'); return; }
    let session: any;
    try { session = JSON.parse(raw); } catch { setLoading(false); setLoadError('Please log in to see your requests.'); return; }
    setCurrentUser(session);
    load(session);
  }, []);

  // Accept/reject run server-side in one ownership-checked call:
  // accepting a friend request follows the sender back, rejecting
  // dismisses it. The row is removed only after the server confirms;
  // on failure it stays and the error is shown.
  const handleAction = async (req: any, approved: boolean) => {
    if (!currentUser || busyId) return;
    setBusyId(req.id);
    setActionError('');
    setActionMessage('');
    try {
      const res = await fetch(`${API_BASE}/notifications/${currentUser.id}/${req.id}/respond`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        body: JSON.stringify({ action: approved ? 'accept' : 'reject' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not save your answer. Please try again.');
      setReqs(prev => prev.filter(r => r.id !== req.id));
      setActionMessage(data.message || (approved ? 'Request accepted.' : 'Request rejected.'));
    } catch (e: any) {
      setActionError(e?.message || 'Could not save your answer. Please try again.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="min-h-screen bg-[#f0f7ff] font-inter overflow-x-hidden">
      <header className="relative overflow-hidden bg-gradient-to-br from-[#1e3a8a] via-[#2563eb] to-[#1d4ed8] text-white p-4 sm:p-6 pb-16 sm:pb-20 rounded-b-[2rem] sm:rounded-b-[3rem] shadow-lg shadow-blue-900/30">
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_60%_0%,_#2563eb33,_transparent_70%)]" />
        <div className="absolute bottom-0 left-0 right-0 h-12 bg-gradient-to-t from-[#f0f7ff] to-transparent" />
        <div className="absolute top-8 right-4 w-24 h-24 bg-blue-600/10 rounded-full blur-3xl" />
        <div className="relative z-10 flex items-center justify-between">
          <div className="flex flex-wrap items-center gap-4">
            <button onClick={() => navigate(-1)} className="p-2 bg-black/20 rounded-full backdrop-blur-sm active:scale-90 transition-transform">
              <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 19l-7-7m0 0l7-7m-7 7h18"/></svg>
            </button>
            <h2 className="text-xl sm:text-2xl font-black">Inbox Requests</h2>
          </div>
          <span className="w-10 h-10 bg-blue-100 backdrop-blur-sm rounded-xl flex items-center justify-center text-xl border border-[#cfe0f5]">👤</span>
        </div>
      </header>

      <div className="px-5 -mt-6 space-y-4 pb-12 sm:pb-24">
        {actionMessage && <p className="bg-emerald-50 border border-emerald-200 text-emerald-700 text-sm font-bold rounded-2xl px-4 py-3">{actionMessage}</p>}
        {actionError && <p className="bg-rose-50 border border-rose-200 text-rose-700 text-sm font-bold rounded-2xl px-4 py-3">{actionError}</p>}
        <AnimatePresence mode="popLayout">
          {loading ? (
            <div className="bg-white rounded-[3rem] p-6 sm:p-16 text-center border border-[#cfe0f5] shadow-md">
              <div className="w-10 h-10 border-4 border-blue-600 border-t-transparent rounded-full animate-spin mx-auto" />
              <p className="mt-4 text-sm font-black text-slate-500 uppercase tracking-widest">Loading requests...</p>
            </div>
          ) : loadError ? (
            <div className="bg-white rounded-[3rem] p-6 sm:p-16 text-center border border-red-200 shadow-md">
              <p className="text-sm font-bold text-red-600">{loadError}</p>
              <button onClick={() => currentUser && load(currentUser)} className="mt-4 bg-[#2563eb] text-white font-black text-sm px-6 py-3 min-h-[44px] rounded-xl">Retry</button>
            </div>
          ) : reqs.length > 0 ? reqs.map((r) => (
            <motion.div key={r.id} layout initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, x: 50 }}
              className="bg-white p-5 rounded-[2.5rem] border border-[#cfe0f5] flex flex-wrap items-center gap-4 shadow-md hover:border-blue-500/30 transition-all">
              <img src={avatarSrc(r.senderAvatar)} className="w-14 h-14 rounded-2xl border-2 border-blue-500/30 object-cover" alt="" />
              <div className="flex-1 min-w-0">
                <p className="text-xs sm:text-sm font-black text-blue-600 uppercase tracking-widest mb-1">{r.type === 'FRIEND_REQ' ? 'Friend Request' : 'System Request'}</p>
                <h3 className="text-sm font-black text-slate-900 truncate">{r.senderName}</h3>
                <p className="text-sm text-slate-500 font-bold uppercase truncate">{stripBBCode(r.message)}</p>
              </div>
              <div className="flex flex-col gap-2">
                <button onClick={() => handleAction(r, true)} disabled={busyId === r.id} aria-label="Accept request" title="Accept" className="w-9 h-9 disabled:opacity-50 bg-emerald-600 text-white rounded-xl shadow-lg shadow-emerald-900/30 flex items-center justify-center hover:bg-emerald-500 transition-all active:scale-90">✓</button>
                <button onClick={() => handleAction(r, false)} disabled={busyId === r.id} aria-label="Reject request" title="Reject" className="w-9 h-9 disabled:opacity-50 bg-white text-slate-500 rounded-xl border border-[#cfe0f5] flex items-center justify-center hover:bg-red-50 hover:text-red-600 transition-all active:scale-90">✕</button>
              </div>
            </motion.div>
          )) : (
            <div className="bg-white rounded-[3rem] p-6 sm:p-16 text-center border border-[#cfe0f5] shadow-md">
              <div className="text-5xl mb-4 opacity-30">📭</div>
              <p className="text-sm font-black text-slate-500 uppercase tracking-widest">No pending requests</p>
            </div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
};

export default Requests;


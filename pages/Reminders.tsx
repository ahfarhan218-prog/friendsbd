
import React, { useState, useEffect } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { UserReminder } from '../types';
import { API_BASE, getAuthHeaders } from '../services/mongoService';
import { triggerToast } from '../components/NotificationToast';

const Reminders: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [reminders, setReminders] = useState<UserReminder[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [formError, setFormError] = useState('');
  
  // Form State
  const [title, setTitle] = useState(searchParams.get('title') || '');
  const [description, setDescription] = useState(searchParams.get('desc') || '');
  const [time, setTime] = useState('');

  const userId = (() => {
    try { return JSON.parse(localStorage.getItem('user_session') || '{}').id; }
    catch { return null; }
  })();

  useEffect(() => {
    if (!userId) return;
    fetch(`${API_BASE}/reminders/${userId}`, { headers: getAuthHeaders() })
      .then(res => res.ok ? res.json() : [])
      .then(data => setReminders(data))
      .catch(() => {});
  }, [userId]);

  const handleAddReminder = async () => {
    setFormError('');
    if (!title.trim()) { setFormError('Give the reminder a title.'); return; }
    if (!time) { setFormError('Pick a date and time.'); return; }
    if (!userId) { setFormError('Please log in again.'); return; }
    const dueTime = new Date(time).getTime();
    if (!Number.isFinite(dueTime) || dueTime <= Date.now()) {
      setFormError('Reminder time must be in the future.');
      return;
    }

    try {
      const res = await fetch(`${API_BASE}/reminders`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        body: JSON.stringify({
          userId,
          title: title.trim(),
          description,
          dueTime
        })
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Failed to create reminder');
      }
      const data = await res.json();
      setReminders(prev => [...prev, data.reminder]);
      setShowForm(false);
      setTitle('');
      setDescription('');
      setTime('');
      triggerToast({
        id: 'rem-success-' + Date.now(), senderId: 'system', senderName: 'Reminder System',
        senderAvatar: 'https://picsum.photos/seed/clock/100', type: 'SYSTEM',
        message: 'Reminder saved. The server will notify you when it is due.',
        timestamp: Date.now(), isRead: false
      });
    } catch (err: any) {
      setFormError(err?.message || 'Failed to create reminder. Try again.');
    }
  };

  const deleteReminder = async (id: string) => {
    try {
      const res = await fetch(`${API_BASE}/reminders/${id}`, { method: 'DELETE', headers: getAuthHeaders() });
      if (!res.ok) throw new Error('delete failed');
      // The list is keyed by `id` (the model's toJSON virtual) — filter
      // on the same id the button passed, not `_id`.
      setReminders(prev => prev.filter(r => r.id !== id));
    } catch (err) {
      triggerToast({
        id: 'rem-delete-fail-' + Date.now(), senderId: 'system', senderName: 'Reminder System',
        senderAvatar: '', type: 'SYSTEM',
        message: 'Could not delete that reminder. Try again.',
        timestamp: Date.now(), isRead: false
      });
    }
  };

  const sortedReminders = [...reminders].sort((a, b) => a.dueTime - b.dueTime);

  return (
    <div className="min-h-screen bg-[#f0f7ff] font-inter pb-4 sm:pb-32 overflow-x-hidden">
      <header className="bg-gradient-to-br from-[#1e3a8a] via-[#2563eb] to-[#1d4ed8] text-white p-4 sm:p-6 pb-16 sm:pb-20 rounded-b-[4rem] shadow-2xl relative overflow-hidden">
        <div className="absolute top-0 right-0 p-32 bg-white/10 rounded-full blur-3xl -mr-16 -mt-16" />
            <div className="relative z-10 flex justify-between items-center mb-4 sm:mb-8 flex-wrap gap-3">
           <button onClick={() => navigate('/apps')} className="p-3 bg-white/20 rounded-2xl active:scale-90 border border-white/20">
              <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M15 19l-7-7 7-7"/></svg>
           </button>
           <h2 className="text-xl sm:text-2xl font-black uppercase tracking-tighter italic">Reminders</h2>
           <button onClick={() => setShowForm(true)} className="p-3 bg-white/20 rounded-2xl active:scale-90 border border-white/20 text-xl">
             ➕
           </button>
        </div>

        <div className="relative z-10 text-center space-y-2">
           <p className="text-xs sm:text-sm font-black uppercase tracking-[0.4em] text-blue-100">Reminders</p>
           <h3 className="text-4xl font-black italic tracking-tighter drop-shadow-lg">SESSION TIMERS</h3>
        </div>
      </header>

      <div className="px-5 -mt-6 space-y-3 sm:space-y-6 relative z-10">
        <AnimatePresence>
          {showForm && (
            <motion.div 
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              className="bg-white p-4 sm:p-6 rounded-[2.5rem] shadow-xl border-2 border-[#cfe0f5] overflow-hidden"
            >
               <h4 className="text-sm font-black text-slate-800 uppercase tracking-widest mb-6 px-1">New Reminder</h4>
               <div className="space-y-4">
                  <input 
                    value={title} 
                    onChange={e => setTitle(e.target.value)}
                    placeholder="Reminder Title (e.g. Join Tournament)"
                    className="w-full bg-slate-50 border-none rounded-2xl p-4 text-sm font-bold outline-none focus:ring-2 ring-blue-200"
                  />
                  <textarea 
                    value={description} 
                    onChange={e => setDescription(e.target.value)}
                    placeholder="Detailed Notes..."
                    className="w-full bg-slate-50 border-none rounded-2xl p-4 text-sm font-bold outline-none focus:ring-2 ring-blue-200 resize-none h-24"
                  />
                  <div className="space-y-2">
                    <p className="text-xs sm:text-sm font-black text-slate-500 uppercase tracking-widest px-2">Due Date & Time</p>
                    <input 
                      type="datetime-local" 
                      value={time} 
                      onChange={e => setTime(e.target.value)}
                      className="w-full bg-slate-50 border-none rounded-2xl p-4 text-sm font-bold outline-none focus:ring-2 ring-blue-200"
                    />
                  </div>
                  {formError && (
                    <p className="text-sm font-bold text-rose-600 bg-rose-50 border border-rose-200 rounded-2xl px-4 py-3">{formError}</p>
                  )}
                  <div className="flex flex-wrap gap-2">
                    <button onClick={handleAddReminder} className="flex-1 bg-[#2563eb] text-white font-black py-4 rounded-2xl uppercase text-xs sm:text-sm tracking-widest shadow-xl shadow-blue-200">Establish</button>
                    <button onClick={() => setShowForm(false)} className="px-3 sm:px-6 bg-slate-100 text-slate-500 font-black py-4 rounded-2xl uppercase text-xs sm:text-sm tracking-widest">Abort</button>
                  </div>
               </div>
            </motion.div>
          )}
        </AnimatePresence>

        <div className="space-y-4">
           {sortedReminders.length > 0 ? sortedReminders.map((rem) => {
             const isPast = rem.dueTime < Date.now();
             return (
              <motion.div 
                key={rem.id}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                className={`bg-white p-4 sm:p-6 rounded-[2.5rem] shadow-sm border ${isPast ? 'border-slate-100 opacity-60' : 'border-[#cfe0f5]'} flex flex-wrap items-center gap-5`}
              >
                 <div className={`w-14 h-14 rounded-2xl flex items-center justify-center text-2xl shrink-0 ${isPast ? 'bg-slate-100 grayscale' : 'bg-blue-50 text-[#2563eb]'}`}>
                    ⏰
                 </div>
                 <div className="flex-1 min-w-0">
                    <h4 className="text-sm font-black text-slate-800 tracking-tight truncate">{rem.title}</h4>
                    <p className="text-xs sm:text-sm text-slate-500 font-bold uppercase mt-0.5 truncate">{rem.description || 'No notes added'}</p>
                    <div className="flex flex-wrap items-center gap-2 mt-2">
                       <span className={`text-sm font-black px-2 py-0.5 rounded-full uppercase tracking-widest ${isPast ? 'bg-rose-50 text-rose-500' : 'bg-emerald-50 text-emerald-600'}`}>
                          {isPast ? 'EXPIRED' : 'ACTIVE'}
                       </span>
                       <span className="text-sm font-black text-slate-500 uppercase">{new Date(rem.dueTime).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>
                    </div>
                 </div>
                 <button onClick={() => deleteReminder(rem.id)} className="w-10 h-10 bg-slate-50 text-slate-600 rounded-xl flex items-center justify-center hover:bg-rose-50 hover:text-rose-500 transition-colors">
                    ✕
                 </button>
              </motion.div>
             );
           }) : (
             <div className="py-10 sm:py-20 text-center bg-white rounded-[3rem] border border-dashed border-[#cfe0f5]">
                <div className="text-5xl mb-4 grayscale opacity-20">⏰</div>
                <p className="text-sm font-black text-slate-500 uppercase tracking-widest">No reminders yet</p>
                <button onClick={() => setShowForm(true)} className="mt-4 text-[#2563eb] font-black text-xs sm:text-sm uppercase tracking-widest underline underline-offset-4">Establish Alert</button>
             </div>
           )}
        </div>

        <div className="bg-white rounded-[3rem] p-4 sm:p-8 text-slate-900 relative overflow-hidden shadow-2xl border border-[#cfe0f5]">
           <div className="absolute -top-10 -right-10 w-48 h-48 bg-[#2563eb]/10 rounded-full blur-3xl" />
           <div className="relative z-10">
              <h3 className="text-sm font-black uppercase tracking-[0.3em] text-[#2563eb] mb-4">How Reminders Work</h3>
              <p className="text-xs sm:text-sm text-slate-500 leading-relaxed font-medium">
                Reminders are saved on the server for your account. When the time arrives, the server sends you a
                notification — even if this page is closed — and a pop-up if you are online. A reminder missed by
                more than 24 hours (for example while the server was asleep) is retired quietly instead of
                notifying you a day late.
              </p>
           </div>
        </div>
      </div>
    </div>
  );
};

export default Reminders;


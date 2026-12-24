import { BBCodeParser } from '../components/BBCodeParser';
import React, { useState, useEffect } from 'react';
import { API_BASE, getAuthHeaders } from '../services/mongoService';

const Calendar: React.FC = () => {
  const [events, setEvents] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const session = JSON.parse(localStorage.getItem('user_session') || 'null');
  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState({ title: '', description: '', type: 'other', date: '', maxParticipants: '' });
  const [msg, setMsg] = useState('');

  const loadEvents = async () => {
    try {
      const r = await fetch(`${API_BASE}/events`);
      if (r.ok) setEvents(await r.json());
      else { const e = await r.json().catch(() => ({})); setMsg('❌ ' + (e.error || 'Could not load events.')); }
    } catch (e: any) { setMsg('❌ ' + (e.message || 'Could not load events.')); }
    finally { setLoading(false); }
  };

  useEffect(() => { loadEvents(); }, []);

  const handleCreate = async () => {
    if (!form.title || !form.date || !session) return;
    setMsg('');
    try {
      const r = await fetch(`${API_BASE}/events`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...getAuthHeaders() }, body: JSON.stringify({
        title: form.title, description: form.description, type: form.type,
        date: new Date(form.date).getTime(), maxParticipants: form.maxParticipants ? Number(form.maxParticipants) : undefined, createdBy: session.id
      }) });
      if (r.ok) { setMsg('✅ Event created!'); setShowCreate(false); setForm({ title: '', description: '', type: 'other', date: '', maxParticipants: '' }); loadEvents(); }
      else { const e = await r.json(); setMsg('❌ ' + (e.error || 'Failed')); }
    } catch (e: any) { setMsg('❌ ' + e.message); }
  };

  const handleRegister = async (eventId: string) => {
    if (!session) return;
    try { const r = await fetch(`${API_BASE}/events/${eventId}/register`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...getAuthHeaders() }, body: JSON.stringify({ userId: session.id }) }); if (r.ok) { setMsg('✅ Registered!'); loadEvents(); } else { const e = await r.json(); setMsg('❌ ' + (e.error || 'Failed')); } } catch (e: any) { setMsg('❌ ' + e.message); }
  };

  if (loading) return <div className="min-h-screen bg-[#f0f7ff] flex items-center justify-center overflow-x-hidden"><div className="w-10 h-10 border-2 border-blue-500/30 border-t-blue-500 rounded-full animate-spin" /></div>;

  const grouped: Record<string, any[]> = {};
  events.forEach(e => {
    const key = new Date(e.date).toLocaleDateString();
    if (!grouped[key]) grouped[key] = [];
    grouped[key].push(e);
  });

  return (
    <div className="min-h-screen bg-[#f0f7ff] p-4 sm:p-6 overflow-x-hidden">
      <div className="max-w-full max-w-4xl mx-auto px-4 sm:px-6 mx-auto">
        <div className="flex items-center justify-between mb-6">
          <div>
            <h1 className="text-xl sm:text-2xl font-black text-[#1e3a8a]">📅 Events Calendar</h1>
            <p className="text-sm text-slate-500 mt-1">Upcoming and ongoing events</p>
          </div>
          {session && <button onClick={() => setShowCreate(!showCreate)} className="pf-btn pf-btn-primary">{showCreate ? 'Cancel' : '+ Create Event'}</button>}
        </div>

        {msg && <div className="text-sm text-center mb-4 font-bold text-slate-900/80">{msg}</div>}

        {showCreate && (
          <div className="pf-card p-5 mb-6 space-y-3">
            <input className="pf-input w-full" placeholder="Event title" value={form.title} onChange={e => setForm({ ...form, title: e.target.value })} />
            <input className="pf-input w-full" placeholder="Description" value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} />
            <div className="flex flex-wrap gap-3">
              <select className="pf-input flex-1" value={form.type} onChange={e => setForm({ ...form, type: e.target.value })}>
                <option value="tournament">🏆 Tournament</option>
                <option value="quiz">🧠 Quiz</option>
                <option value="meetup">🤝 Meetup</option>
                <option value="other">Other</option>
              </select>
            </div>
            <div className="flex flex-wrap gap-3">
              <input className="pf-input flex-1" type="datetime-local" value={form.date} onChange={e => setForm({ ...form, date: e.target.value })} />
              <input className="pf-input w-32" type="number" placeholder="Max participants" value={form.maxParticipants} onChange={e => setForm({ ...form, maxParticipants: e.target.value })} />
            </div>
            <button onClick={handleCreate} className="pf-btn pf-btn-primary w-full">Create Event</button>
          </div>
        )}

        {events.length === 0 ? (
          <div className="text-center py-20 text-slate-600">
            <p className="text-5xl mb-4">📅</p>
            <p className="font-bold">No events scheduled</p>
          </div>
        ) : (
          <div className="space-y-3 sm:space-y-6">
            {Object.entries(grouped).map(([date, dayEvents]) => (
              <div key={date}>
                <h2 className="text-sm font-bold text-blue-600 mb-3 uppercase tracking-wider">{date}</h2>
                <div className="space-y-3">
                  {dayEvents.map(e => {
                    const isPast = e.status === 'completed' || (Number(e.endDate) || Number(e.date) || 0) < Date.now();
                    const isRegistered = !!session && (e.participants || []).includes(session.id);
                    return (
                    <div key={e.id} className={`pf-card p-5 ${isPast ? 'opacity-70' : ''}`}>
                      <div className="flex items-center justify-between mb-2">
                        <span className={`text-xs sm:text-sm font-bold px-2 py-1 rounded-full ${isPast ? 'bg-slate-500/10 text-slate-500' : e.status === 'ongoing' ? 'bg-emerald-500/10 text-emerald-700' : 'bg-blue-500/10 text-blue-600'}`}>
                          {isPast ? '🕘 Past' : e.status === 'ongoing' ? '🔴 Live' : '📅 Upcoming'}
                        </span>
                        <span className="text-xs sm:text-sm text-slate-600">{e.type}</span>
                      </div>
                      <h3 className="text-lg font-black text-[#1e3a8a]">{e.title}</h3>
                      <div className="text-sm text-slate-600 mt-1 line-clamp-3 bbcode-render"><BBCodeParser rawText={e.description} /></div>
                      <div className="flex items-center justify-between mt-3">
                        <span className="text-sm text-slate-600">👥 {e.participants?.length || 0}{e.maxParticipants ? ` / ${e.maxParticipants}` : ''}</span>
                        {isPast ? (
                          <span className="text-sm font-bold text-slate-500">Registration closed</span>
                        ) : isRegistered ? (
                          <span className="text-sm font-bold text-emerald-700">✅ Registered</span>
                        ) : session && (
                          <button onClick={() => handleRegister(e.id)} className="pf-btn pf-btn-primary text-sm min-h-[44px]">Register (free)</button>
                        )}
                      </div>
                    </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
      <style>{pfStyles}</style>
    </div>
  );
};

const pfStyles = `
  .pf-card { background:#ffffff; border:1px solid #cfe0f5; border-radius:20px; transition:all .3s; }
  .pf-card:hover { border-color:rgba(37, 99, 235,0.15); }
  .pf-input { background:#ffffff; border:1px solid #cfe0f5; border-radius:12px; padding:10px 14px; color:#1e293b; font-size:0.85rem; outline:none; transition:all .3s; }
  .pf-input:focus { border-color:#2563eb; }
  .pf-btn { padding:8px 20px; border-radius:12px; font-weight:700; font-size:0.75rem; border:none; cursor:pointer; transition:all .3s; }
  .pf-btn-primary { background:linear-gradient(135deg,#2563eb,#2563eb); color:#fff; }
  .pf-btn-primary:hover { transform:translateY(-1px); box-shadow:0 8px 25px rgba(37, 99, 235,0.3); }
  .pf-btn-ghost { background:#eff6ff; color:#2563eb; border:1px solid #93c5fd; }
`;

export default Calendar;


import { BBCodeParser } from '../components/BBCodeParser';
import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { scheduledShoutsApi, sfErr, ScheduledShout } from '../services/siteFeatures';
import { triggerToast } from '../components/NotificationToast';

const ScheduledShouts: React.FC = () => {
  const navigate = useNavigate();
  const [items, setItems] = useState<ScheduledShout[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [text, setText] = useState('');
  const [publishAt, setPublishAt] = useState('');
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const data = await scheduledShoutsApi.mine();
      setItems(Array.isArray(data) ? data : []);
    } catch (e: any) {
      setError(sfErr(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  const handleCreate = async () => {
    if (!text.trim() || !publishAt) return;
    const ts = new Date(publishAt).getTime();
    if (!Number.isFinite(ts) || ts <= Date.now()) {
      triggerToast({ id: 'sched-past-' + Date.now(), senderId: 'system', senderName: 'Scheduled', senderAvatar: '', type: 'SYSTEM', message: 'Pick a future time.', timestamp: Date.now(), isRead: false } as any);
      return;
    }
    setCreating(true);
    try {
      await scheduledShoutsApi.create(text.trim(), ts);
      setText('');
      setPublishAt('');
      load();
      triggerToast({ id: 'sched-ok-' + Date.now(), senderId: 'system', senderName: 'Scheduled', senderAvatar: '', type: 'SYSTEM', message: 'Shout scheduled!', timestamp: Date.now(), isRead: false } as any);
    } catch (e: any) {
      triggerToast({ id: 'sched-fail-' + Date.now(), senderId: 'system', senderName: 'Scheduled', senderAvatar: '', type: 'SYSTEM', message: sfErr(e), timestamp: Date.now(), isRead: false } as any);
    } finally {
      setCreating(false);
    }
  };

  const handleDelete = async (item: ScheduledShout) => {
    setDeleting(item.id);
    try {
      await scheduledShoutsApi.remove(item.id);
      setItems(prev => prev.filter(i => i.id !== item.id));
    } catch (e: any) {
      triggerToast({ id: 'sched-del-' + Date.now(), senderId: 'system', senderName: 'Scheduled', senderAvatar: '', type: 'SYSTEM', message: sfErr(e), timestamp: Date.now(), isRead: false } as any);
    } finally {
      setDeleting(null);
    }
  };

  // The server field is `status` ('pending' | 'published'), not a
  // `published` boolean — reading the wrong field showed every published
  // shout as still pending.
  const pending = items.filter(i => i.status !== 'published');
  const published = items.filter(i => i.status === 'published');

  return (
    <div className="min-h-screen bg-[#f0f7ff] pb-24 overflow-x-hidden">
      <header className="bg-gradient-to-br from-[#1e3a8a] via-[#2563eb] to-[#1d4ed8] text-white p-4 sm:p-6 pb-16 rounded-b-[2rem] shadow-lg shadow-blue-900/30">
        <div className="max-w-5xl mx-auto flex items-center gap-3">
          <button onClick={() => navigate(-1)} className="p-2.5 bg-white/15 rounded-xl hover:bg-white/25 active:scale-90 transition-all border border-white/20 shrink-0" aria-label="Back">
            <svg width="20" height="20" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M10 19l-7-7m0 0l7-7m-7 7h18" /></svg>
          </button>
          <div>
            <h1 className="text-xl font-black tracking-tight">⏰ Scheduled Shouts</h1>
            <p className="text-xs text-blue-100 font-medium">Write now, publish later (up to 30 days ahead)</p>
          </div>
        </div>
      </header>

      <div className="max-w-5xl mx-auto px-4 sm:px-6 -mt-6 space-y-4">
        <div className="bg-white rounded-2xl border border-[#cfe0f5] p-5 space-y-3 shadow-sm">
          <textarea value={text} onChange={e => setText(e.target.value)} rows={3} maxLength={500}
            placeholder="What should go live later?"
            className="w-full bg-white border border-[#cfe0f5] rounded-xl px-4 py-3 text-sm outline-none focus:border-[#2563eb] resize-none" />
          <div className="flex flex-wrap gap-3">
            <input type="datetime-local" value={publishAt} onChange={e => setPublishAt(e.target.value)}
              className="flex-1 min-w-[200px] bg-white border border-[#cfe0f5] rounded-xl px-4 py-3 min-h-[44px] text-sm outline-none focus:border-[#2563eb]" />
            <button onClick={handleCreate} disabled={creating || !text.trim() || !publishAt}
              className="px-6 py-3 min-h-[44px] bg-[#2563eb] text-white font-black text-sm rounded-xl disabled:opacity-50">
              {creating ? 'Scheduling…' : 'Schedule Shout'}
            </button>
          </div>
        </div>

        {loading ? (
          <div className="bg-white rounded-2xl border border-[#cfe0f5] p-12 text-center">
            <div className="w-8 h-8 mx-auto border-2 border-blue-500/30 border-t-blue-500 rounded-full animate-spin" />
            <p className="text-sm font-black text-slate-500 uppercase tracking-widest mt-3">Loading…</p>
          </div>
        ) : error ? (
          <div className="bg-white rounded-2xl border border-red-200 p-6 text-center">
            <p className="text-sm font-bold text-red-600">{error}</p>
            <button onClick={load} className="mt-3 bg-[#2563eb] text-white font-bold text-sm px-6 py-2.5 min-h-[44px] rounded-xl">Retry</button>
          </div>
        ) : items.length === 0 ? (
          <div className="bg-white rounded-2xl border border-[#cfe0f5] p-12 text-center">
            <p className="text-4xl mb-3">⏰</p>
            <p className="text-sm font-black text-slate-500 uppercase tracking-widest">No scheduled shouts</p>
          </div>
        ) : (
          <>
            <h2 className="text-sm font-black text-slate-900 uppercase tracking-widest px-1">Pending ({pending.length})</h2>
            {pending.length === 0 && <p className="text-sm text-slate-500 px-1">Nothing waiting to publish.</p>}
            {pending.map(item => (
              <div key={item.id} className="bg-white rounded-2xl border border-[#cfe0f5] p-4 flex items-start gap-3 shadow-sm">
                <span className="text-2xl shrink-0">⏰</span>
                <div className="flex-1 min-w-0">
                  <div className="text-sm text-slate-800 break-words bbcode-render"><BBCodeParser rawText={item.text} /></div>
                  <p className="text-xs text-slate-500 mt-1">
                    {item.publishAt <= Date.now()
                      ? <span className="font-bold text-amber-700">⏳ Overdue — publishing shortly (was due {new Date(item.publishAt).toLocaleString()})</span>
                      : <>Publishes {new Date(item.publishAt).toLocaleString()}</>}
                  </p>
                </div>
                <button onClick={() => handleDelete(item)} disabled={deleting === item.id}
                  className="px-4 py-2.5 min-h-[44px] bg-white text-rose-600 font-black text-sm rounded-xl border border-rose-200 shrink-0 disabled:opacity-50">
                  Cancel
                </button>
              </div>
            ))}
            {published.length > 0 && (
              <>
                <h2 className="text-sm font-black text-slate-900 uppercase tracking-widest px-1 pt-2">Published ({published.length})</h2>
                {published.map(item => (
                  <div key={item.id} className="bg-white rounded-2xl border border-[#cfe0f5] p-4 flex items-start gap-3">
                    <div className="flex-1 min-w-0">
                      <div className="text-sm text-slate-800 break-words bbcode-render"><BBCodeParser rawText={item.text} /></div>
                      <p className="text-xs text-slate-500 mt-1">✅ Published {new Date(item.publishedAt || item.publishAt).toLocaleString()}</p>
                    </div>
                    {item.shoutId && (
                      <button onClick={() => navigate(`/shouts?id=${item.shoutId}`)}
                        className="px-4 py-2.5 min-h-[44px] bg-blue-50 text-blue-700 font-black text-sm rounded-xl border border-blue-200 shrink-0">
                        View shout
                      </button>
                    )}
                  </div>
                ))}
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
};

export default ScheduledShouts;

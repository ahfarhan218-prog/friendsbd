import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { savedApi, sfErr, SavedItem } from '../services/siteFeatures';
import { triggerToast } from '../components/NotificationToast';

// Only shouts can be saved (the only bookmark button that exists), so
// the tabs are All / Shout. forum/photo stay in KIND_META only so any
// legacy saved row still shows honestly under All and can be removed.
const KIND_META: Record<string, { icon: string; label: string }> = {
  shout: { icon: '📣', label: 'Shout' },
  forum: { icon: '🧵', label: 'Forum post (saved earlier)' },
  photo: { icon: '📸', label: 'Photo (saved earlier)' },
};

const SavedPosts: React.FC = () => {
  const navigate = useNavigate();
  const [items, setItems] = useState<SavedItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<'all' | 'shout'>('all');
  const [removing, setRemoving] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const data = await savedApi.mine();
      setItems(Array.isArray(data) ? data : []);
    } catch (e: any) {
      setError(sfErr(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  const handleRemove = async (id: string) => {
    setRemoving(id);
    try {
      await savedApi.unsave(id);
      setItems(prev => prev.filter(i => i.id !== id));
    } catch (e: any) {
      triggerToast({ id: 'unsave-' + Date.now(), senderId: 'system', senderName: 'Saved', senderAvatar: '', type: 'SYSTEM', message: sfErr(e), timestamp: Date.now(), isRead: false } as any);
    } finally {
      setRemoving(null);
    }
  };

  const openTarget = (item: SavedItem) => {
    if (item.kind === 'shout') navigate(`/shouts?id=${item.targetId}`);
    else if (item.kind === 'forum') navigate(`/forum/thread/${item.targetId}`);
    else navigate('/gallery');
  };

  const filtered = filter === 'all' ? items : items.filter(i => i.kind === filter);
  const counts = (k: string) => items.filter(i => i.kind === k).length;

  return (
    <div className="min-h-screen bg-[#f0f7ff] pb-24 overflow-x-hidden">
      <header className="bg-gradient-to-br from-[#1e3a8a] via-[#2563eb] to-[#1d4ed8] text-white p-4 sm:p-6 pb-16 rounded-b-[2rem] shadow-lg shadow-blue-900/30">
        <div className="max-w-5xl mx-auto flex items-center gap-3">
          <button onClick={() => navigate(-1)} className="p-2.5 bg-white/15 rounded-xl hover:bg-white/25 active:scale-90 transition-all border border-white/20 shrink-0" aria-label="Back">
            <svg width="20" height="20" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M10 19l-7-7m0 0l7-7m-7 7h18" /></svg>
          </button>
          <div>
            <h1 className="text-xl font-black tracking-tight">🔖 Saved Posts</h1>
            <p className="text-xs text-blue-100 font-medium">Shouts you saved with the bookmark button</p>
          </div>
        </div>
      </header>

      <div className="max-w-5xl mx-auto px-4 sm:px-6 -mt-6 space-y-4">
        <div className="flex gap-2 overflow-x-auto pb-1">
          {(['all', 'shout'] as const).map(k => (
            <button key={k} onClick={() => setFilter(k)}
              className={`px-4 py-2.5 min-h-[44px] rounded-xl text-sm font-black whitespace-nowrap transition-all ${filter === k ? 'bg-[#2563eb] text-white shadow-lg shadow-blue-900/30' : 'bg-white text-slate-600 border border-[#cfe0f5] hover:border-blue-300'}`}>
              {k === 'all' ? `All (${items.length})` : `${KIND_META[k].icon} ${KIND_META[k].label} (${counts(k)})`}
            </button>
          ))}
        </div>

        {loading ? (
          <div className="bg-white rounded-2xl border border-[#cfe0f5] p-12 text-center">
            <div className="w-8 h-8 mx-auto border-2 border-blue-500/30 border-t-blue-500 rounded-full animate-spin" />
            <p className="text-sm font-black text-slate-500 uppercase tracking-widest mt-3">Loading saved posts…</p>
          </div>
        ) : error ? (
          <div className="bg-white rounded-2xl border border-red-200 p-6 text-center">
            <p className="text-sm font-bold text-red-600">{error}</p>
            <button onClick={load} className="mt-3 bg-[#2563eb] text-white font-bold text-sm px-6 py-2.5 min-h-[44px] rounded-xl">Retry</button>
          </div>
        ) : filtered.length === 0 ? (
          <div className="bg-white rounded-2xl border border-[#cfe0f5] p-12 text-center">
            <p className="text-4xl mb-3">🔖</p>
            <p className="text-sm font-black text-slate-500 uppercase tracking-widest">Nothing saved yet</p>
            <p className="text-sm text-slate-500 mt-1">Tap the bookmark on any shout to save it here.</p>
          </div>
        ) : (
          <div className="space-y-3">
            {filtered.map(item => (
              <div key={item.id} className="bg-white rounded-2xl border border-[#cfe0f5] p-4 flex items-center gap-3 shadow-sm">
                <span className="text-2xl shrink-0">{KIND_META[item.kind]?.icon || '🔖'}</span>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-black text-slate-900">{KIND_META[item.kind]?.label || item.kind}</p>
                  <p className="text-xs text-slate-500 truncate">Saved {item.createdAt ? new Date(item.createdAt).toLocaleDateString() : ''}</p>
                </div>
                <button onClick={() => openTarget(item)} className="px-4 py-2.5 min-h-[44px] bg-blue-50 text-blue-700 font-black text-sm rounded-xl border border-blue-200 shrink-0">Open</button>
                <button onClick={() => handleRemove(item.id)} disabled={removing === item.id}
                  className="px-4 py-2.5 min-h-[44px] bg-white text-rose-600 font-black text-sm rounded-xl border border-rose-200 shrink-0 disabled:opacity-50">
                  {removing === item.id ? '…' : 'Remove'}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

export default SavedPosts;

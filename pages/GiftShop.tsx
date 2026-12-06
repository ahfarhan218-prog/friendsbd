import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { giftsApi, sfErr, GiftItem, sessionUser } from '../services/siteFeatures';
import { mongoService } from '../services/mongoService';
import { triggerToast } from '../components/NotificationToast';

const GiftShop: React.FC = () => {
  const navigate = useNavigate();
  const me = sessionUser();
  const [catalog, setCatalog] = useState<GiftItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [recipient, setRecipient] = useState('');
  const [selectedGift, setSelectedGift] = useState<GiftItem | null>(null);
  const [sending, setSending] = useState(false);
  const [sentMsg, setSentMsg] = useState('');

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const data = await giftsApi.catalog();
      setCatalog(Array.isArray(data) ? data : []);
    } catch (e: any) {
      setError(sfErr(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  const resolveRecipient = async (name: string): Promise<string | null> => {
    const users = await mongoService.getUsers();
    const found = users.find((u: any) => u.username?.toLowerCase() === name.toLowerCase() || u.name?.toLowerCase() === name.toLowerCase());
    return found ? String(found.id) : null;
  };

  const handleSend = async () => {
    if (!selectedGift || !recipient.trim() || !me) return;
    setSending(true);
    setSentMsg('');
    try {
      const toUserId = await resolveRecipient(recipient.trim());
      if (!toUserId) throw new Error('No member found with that username.');
      if (toUserId === String(me.id)) throw new Error('You cannot send a gift to yourself.');
      await giftsApi.send(toUserId, selectedGift.id);
      setSentMsg(`🎁 ${selectedGift.emoji} ${selectedGift.name} sent to @${recipient.trim()}!`);
      // Refresh session balances from the server's canonical user record.
      const fresh = await mongoService.getUser(me.id);
      if (fresh) {
        localStorage.setItem('user_session', JSON.stringify({ ...me, ...fresh }));
        window.dispatchEvent(new Event('storage'));
      }
      setSelectedGift(null);
    } catch (e: any) {
      triggerToast({ id: 'gift-fail-' + Date.now(), senderId: 'system', senderName: 'Gift Shop', senderAvatar: '', type: 'SYSTEM', message: sfErr(e), timestamp: Date.now(), isRead: false } as any);
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#f0f7ff] pb-24 overflow-x-hidden">
      <header className="bg-gradient-to-br from-[#1e3a8a] via-[#2563eb] to-[#1d4ed8] text-white p-4 sm:p-6 pb-16 rounded-b-[2rem] shadow-lg shadow-blue-900/30">
        <div className="max-w-5xl mx-auto flex items-center gap-3">
          <button onClick={() => navigate(-1)} className="p-2.5 bg-white/15 rounded-xl hover:bg-white/25 active:scale-90 transition-all border border-white/20 shrink-0" aria-label="Back">
            <svg width="20" height="20" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M10 19l-7-7m0 0l7-7m-7 7h18" /></svg>
          </button>
          <div>
            <h1 className="text-xl font-black tracking-tight">🎁 Gift Shop</h1>
            <p className="text-xs text-blue-100 font-medium">Send virtual gifts for golden coins · Your balance: 🪙 {me?.goldenCoins ?? 0}</p>
          </div>
        </div>
      </header>

      <div className="max-w-5xl mx-auto px-4 sm:px-6 -mt-10 space-y-4">
        {sentMsg && (
          <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-4 text-sm font-bold text-emerald-700">{sentMsg}</div>
        )}

        {loading ? (
          <div className="bg-white rounded-2xl border border-[#cfe0f5] p-12 text-center">
            <div className="w-8 h-8 mx-auto border-2 border-blue-500/30 border-t-blue-500 rounded-full animate-spin" />
            <p className="text-sm font-black text-slate-500 uppercase tracking-widest mt-3">Loading gifts…</p>
          </div>
        ) : error ? (
          <div className="bg-white rounded-2xl border border-red-200 p-6 text-center">
            <p className="text-sm font-bold text-red-600">{error}</p>
            <button onClick={load} className="mt-3 bg-[#2563eb] text-white font-bold text-sm px-6 py-2.5 min-h-[44px] rounded-xl">Retry</button>
          </div>
        ) : catalog.length === 0 ? (
          <div className="bg-white rounded-2xl border border-[#cfe0f5] p-12 text-center">
            <p className="text-4xl mb-3">🎁</p>
            <p className="text-sm font-black text-slate-500 uppercase tracking-widest">No gifts in the catalog yet</p>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {catalog.map(g => (
                <button key={g.id} onClick={() => setSelectedGift(g)}
                  className={`bg-white rounded-2xl border p-4 text-center transition-all ${selectedGift?.id === g.id ? 'border-[#2563eb] ring-2 ring-blue-300' : 'border-[#cfe0f5] hover:border-blue-300'}`}>
                  <span className="text-4xl block mb-2">{g.emoji}</span>
                  <p className="text-sm font-black text-slate-900">{g.name}</p>
                  <p className="text-sm font-bold text-amber-700 mt-0.5">🪙 {g.costGolden} golden</p>
                </button>
              ))}
            </div>

            <div className="bg-white rounded-2xl border border-[#cfe0f5] p-5 space-y-3 shadow-sm">
              <h2 className="text-base font-black text-slate-900">Send a gift</h2>
              <input value={recipient} onChange={e => setRecipient(e.target.value)} placeholder="Recipient username (e.g. farhan)"
                className="w-full bg-white border border-[#cfe0f5] rounded-xl px-4 py-3 min-h-[44px] text-sm outline-none focus:border-[#2563eb]" />
              <p className="text-sm text-slate-500">
                {selectedGift ? <>Selected: <span className="font-black text-slate-900">{selectedGift.emoji} {selectedGift.name}</span> — 🪙 {selectedGift.costGolden} golden</> : 'Pick a gift above first.'}
              </p>
              <button onClick={handleSend} disabled={!selectedGift || !recipient.trim() || sending}
                className="w-full bg-[#2563eb] text-white font-black text-sm py-3 min-h-[44px] rounded-xl disabled:opacity-50">
                {sending ? 'Sending…' : 'Send Gift'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
};

export default GiftShop;

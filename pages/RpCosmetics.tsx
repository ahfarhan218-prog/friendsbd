import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { rpService, RpCosmetic } from '../services/rpService';
import { triggerToast } from '../components/NotificationToast';

/**
 * Cosmetic shop — frames, badge colors, titles with RP prices.
 * RP only — no money. Buy via POST /api/rp/cosmetics/buy.
 */
const RpCosmetics: React.FC = () => {
  const navigate = useNavigate();
  const [items, setItems] = useState<RpCosmetic[]>([]);
  const [myRp, setMyRp] = useState<number | null>(null);
  const [owned, setOwned] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [buyingId, setBuyingId] = useState<string | null>(null);

  const sessionUserId = (() => {
    try { return JSON.parse(localStorage.getItem('user_session') || '{}').id; } catch { return null; }
  })();

  const load = () => {
    setLoading(true);
    Promise.all([
      rpService.getCosmetics().catch(() => []),
      sessionUserId ? rpService.getRpProfile(sessionUserId).catch(() => null) : Promise.resolve(null),
    ]).then(([catalog, profile]) => {
      setItems(catalog);
      if (profile) {
        setMyRp(typeof profile.totalRp === 'number' ? profile.totalRp : null);
        setOwned(profile.cosmetics || []);
      }
      setError(null);
    }).catch(err => setError(err?.message || 'Could not load the shop.'))
      .finally(() => setLoading(false));
  };

  useEffect(load, []); // eslint-disable-line react-hooks/exhaustive-deps

  const handleBuy = async (item: RpCosmetic) => {
    if (myRp !== null && item.priceRp > myRp) return;
    setBuyingId(item.id);
    try {
      await rpService.buyCosmetic(item.id);
      setOwned(prev => [...prev, item.id]);
      setMyRp(prev => (prev === null ? null : prev - item.priceRp));
      triggerToast({
        id: 'cosmetic-' + Date.now(), senderId: 'system', senderName: 'RP Shop',
        senderAvatar: '', type: 'REWARD',
        message: `Unlocked ${item.name} for ${item.priceRp} RP! ✨`,
        timestamp: Date.now(), isRead: false,
      } as any);
    } catch (err: any) {
      triggerToast({
        id: 'cosmetic-fail-' + Date.now(), senderId: 'system', senderName: 'RP Shop',
        senderAvatar: '', type: 'SYSTEM',
        message: `Purchase failed: ${err?.message || 'try again'}.`,
        timestamp: Date.now(), isRead: false,
      } as any);
    } finally {
      setBuyingId(null);
    }
  };

  const kindIcon = (kind: string) =>
    kind === 'frame' ? '🖼️' : kind === 'badge' ? '🎖️' : kind === 'title' ? '🏅' : '✨';

  return (
    <div className="min-h-screen bg-[#f0f7ff] text-[#0f172a] font-sans antialiased pb-4 sm:pb-24 overflow-x-hidden">
      <header className="p-4 sm:p-6 border-b border-[#cfe0f5]/50 bg-[#f0f7ff]/20 backdrop-blur-md">
        <div className="max-w-full max-w-5xl mx-auto px-4 sm:px-6 mx-auto flex flex-wrap items-center gap-4">
          <button onClick={() => navigate(-1)} className="p-3 text-slate-500 hover:text-[#1e3a8a] bg-white hover:bg-slate-100 border border-[#cfe0f5] rounded-2xl transition-all">
            <svg width="20" height="20" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M10 19l-7-7m0 0l7-7m-7 7h18" />
            </svg>
          </button>
          <div className="flex-1 min-w-0">
            <h1 className="text-xl sm:text-2xl font-black text-transparent bg-clip-text bg-gradient-to-r from-[#1e3a8a] to-[#2563eb] tracking-tight">✨ RP Cosmetics</h1>
            <p className="text-sm text-slate-600 mt-1">Spend RP on profile frames, badge colors and titles. RP only — no money.</p>
          </div>
          <span className="px-4 py-2.5 rounded-2xl text-sm font-black text-white bg-gradient-to-r from-[#2563eb] to-[#1e3a8a] shrink-0">
            My RP: {myRp === null ? '—' : myRp}
          </span>
        </div>
      </header>

      <main className="p-4 sm:p-6 max-w-full max-w-5xl mx-auto px-4 sm:px-6 mx-auto">
        {loading ? (
          <div className="flex items-center justify-center py-10 sm:py-20 gap-2">
            <div className="w-8 h-8 border-2 border-blue-500/30 border-t-blue-500 rounded-full animate-spin" />
            <span className="text-sm font-bold text-slate-500">Loading the shop…</span>
          </div>
        ) : error ? (
          <div className="py-8 sm:py-16 bg-white border border-[#cfe0f5] rounded-[2rem] text-center">
            <span className="text-3xl block mb-2">⚠️</span>
            <p className="text-sm font-black text-slate-900">{error}</p>
            <button onClick={load} className="mt-4 px-5 py-2.5 min-h-[44px] bg-[#2563eb] text-white text-sm font-black rounded-xl">Try again</button>
          </div>
        ) : items.length === 0 ? (
          <div className="py-8 sm:py-16 bg-white border border-[#cfe0f5] rounded-[2rem] text-center space-y-2">
            <span className="text-3xl block">✨</span>
            <p className="text-sm font-black text-slate-900">Shop is empty for now</p>
            <p className="text-sm text-slate-500">Cosmetics will appear here once the shop is stocked.</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {items.map(item => {
              const isOwned = owned.includes(item.id);
              const afford = myRp === null || item.priceRp <= myRp;
              return (
                <div key={item.id} className="bg-white border border-[#cfe0f5] rounded-[2rem] p-5 flex flex-col gap-3">
                  <div className="flex items-center gap-3">
                    <span className="text-3xl">{item.preview || kindIcon(item.kind)}</span>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-black text-slate-900 truncate">{item.name}</p>
                      <p className="text-xs text-slate-500 font-bold uppercase tracking-wider">{item.kind}</p>
                    </div>
                  </div>
                  {item.description && <p className="text-sm text-slate-600">{item.description}</p>}
                  <div className="flex items-center justify-between mt-auto pt-2">
                    <span className="px-3 py-1.5 rounded-xl text-sm font-black text-white bg-gradient-to-r from-[#2563eb] to-[#1e3a8a]">
                      {item.priceRp} RP
                    </span>
                    {isOwned ? (
                      <span className="px-4 py-2.5 min-h-[44px] text-sm font-black text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl">✓ Owned</span>
                    ) : (
                      <button
                        disabled={!afford || buyingId === item.id}
                        onClick={() => handleBuy(item)}
                        className="px-4 py-2.5 min-h-[44px] bg-[#2563eb] hover:bg-[#1d4ed8] text-white text-sm font-black rounded-xl transition-all disabled:opacity-50"
                      >
                        {buyingId === item.id ? 'Buying…' : afford ? 'Buy' : 'Not enough RP'}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
};

export default RpCosmetics;

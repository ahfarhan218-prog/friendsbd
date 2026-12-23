import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { API_BASE, getAuthHeaders } from '../services/mongoService';
import { marketplaceApi, sfErr } from '../services/siteFeatures';
import { triggerToast } from '../components/NotificationToast';
import { VerifiedTick } from '../components/VerifiedTick';

const toastMsg = (message: string) => triggerToast({ id: 'mp-' + Date.now(), senderId: 'system', senderName: 'Marketplace', senderAvatar: '', type: 'SYSTEM', message, timestamp: Date.now(), isRead: false } as any);

const Marketplace: React.FC = () => {
  const [items, setItems] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const session = JSON.parse(localStorage.getItem('user_session') || 'null');
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ title: '', description: '', price: '', currency: 'goldenCoins', type: 'item' });
  const [purchased, setPurchased] = useState<{ title: string } | null>(null);
  const [buyingId, setBuyingId] = useState<string | null>(null);

  // AUDIT-E (2026-12-05): listings have no image anywhere — the
  // MarketplaceItem model has no image field and the server create route
  // only accepts title/description/price/currency/type — so every listing
  // renders with no product image. Until an image field is added
  // server-side, each card gets a fallback tile (type emoji + title
  // initials). If a future listing does carry an imageUrl/image, it is
  // used, with the tile as the onError fallback.
  const TYPE_EMOJI: Record<string, string> = { item: '📦', badge: '🎖️', service: '🛠️', collectible: '💎' };
  const itemImage = (item: any): string => item.imageUrl || item.image || '';
  const itemInitials = (item: any): string => (item.title || '?').split(/\s+/).map((w: string) => w[0]).filter(Boolean).slice(0, 2).join('').toUpperCase();

  const loadItems = async () => {
    try {
      const res = await fetch(`${API_BASE}/marketplace`);
      if (res.ok) setItems(await res.json());
    } catch (e) { console.warn(e); }
    finally { setLoading(false); }
  };

  useEffect(() => { loadItems(); }, []);

  const handleCreate = async () => {
    if (!form.title || !form.price || !session) return;
    try {
      await fetch(`${API_BASE}/marketplace`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...getAuthHeaders() }, body: JSON.stringify({ ...form, price: Number(form.price), sellerId: session.id, sellerName: session.name }) });
      setShowForm(false); setForm({ title: '', description: '', price: '', currency: 'goldenCoins', type: 'item' }); loadItems();
    } catch (e) { console.warn(e); }
  };

  const handleBuy = async (item: any) => {
    if (!session || buyingId) return;
    setBuyingId(item.id);
    try {
      const res = await fetch(`${API_BASE}/marketplace/${item.id}/buy`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...getAuthHeaders() }, body: JSON.stringify({}) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toastMsg(data?.error || 'Purchase failed. Please try again.');
        return;
      }
      const title = data?.inventoryItem?.itemName || data?.item?.title || item.title || 'Item';
      setPurchased({ title });
      toastMsg(`✅ Purchased "${title}" — added to your Inventory.`);
      loadItems();
    } catch (e) {
      toastMsg('Purchase failed. Please try again.');
    } finally {
      setBuyingId(null);
    }
  };

  const handleCancel = async (itemId: string) => {
    try { await fetch(`${API_BASE}/marketplace/${itemId}`, { method: 'DELETE', headers: getAuthHeaders() }); loadItems(); } catch (e) { console.warn(e); }
  };

  // ── 47 site features: boost your own listing (30 golden / 24h) ──
  const [boostBusy, setBoostBusy] = useState<string | null>(null);
  const [boostedUntil, setBoostedUntil] = useState<Record<string, number>>({});

  const handleBoost = async (itemId: string) => {
    setBoostBusy(itemId);
    try {
      const res = await marketplaceApi.boost(itemId, 24);
      const until = res?.boostUntil ? new Date(res.boostUntil).getTime() : Date.now() + 24 * 3600 * 1000;
      setBoostedUntil(prev => ({ ...prev, [itemId]: until }));
      toastMsg('🚀 Listing boosted for 24 hours!');
    } catch (e: any) {
      toastMsg(sfErr(e));
    } finally {
      setBoostBusy(null);
    }
  };

  const isBoosted = (item: any) => {
    const until = boostedUntil[item.id] || (item.boostUntil ? new Date(item.boostUntil).getTime() : 0);
    return until > Date.now();
  };

  if (loading) return <div className="min-h-screen bg-[#f0f7ff] flex items-center justify-center overflow-x-hidden"><div className="w-10 h-10 border-2 border-blue-500/30 border-t-blue-500 rounded-full animate-spin" /></div>;

  return (
    <div className="min-h-screen bg-[#f0f7ff] p-4 sm:p-6 overflow-x-hidden">
      <div className="max-w-full max-w-5xl mx-auto px-4 sm:px-6 mx-auto">
        <div className="flex items-center justify-between mb-6">
          <div>
            <h1 className="text-xl sm:text-2xl font-black text-[#1e3a8a]">🏪 Marketplace</h1>
            <p className="text-sm text-slate-500 mt-1">Buy & sell items with other members</p>
          </div>
          <button onClick={() => setShowForm(!showForm)} className="pf-btn pf-btn-primary">{showForm ? 'Cancel' : '+ Sell Item'}</button>
        </div>

        {purchased && (
          <div className="pf-card p-4 mb-6 flex flex-wrap items-center justify-between gap-3 border-emerald-300 bg-emerald-50">
            <p className="text-sm font-bold text-emerald-800">✅ &quot;{purchased.title}&quot; purchased and added to your Inventory.</p>
            <Link to="/inventory" className="pf-btn pf-btn-primary text-sm">🎒 Open Inventory</Link>
          </div>
        )}

        {showForm && (
          <div className="pf-card p-5 mb-6 space-y-3">
            <input className="pf-input w-full" placeholder="Title" value={form.title} onChange={e => setForm({ ...form, title: e.target.value })} />
            <input className="pf-input w-full" placeholder="Description" value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} />
            <div className="flex flex-wrap gap-3">
              <input className="pf-input flex-1" type="number" placeholder="Price" value={form.price} onChange={e => setForm({ ...form, price: e.target.value })} />
              <select className="pf-input" value={form.currency} onChange={e => setForm({ ...form, currency: e.target.value })}>
                <option value="goldenCoins">🪙 Golden Coins</option>
                <option value="silverPoints">🔘 Silver Points</option>
                <option value="ap">⚡ AP</option>
              </select>
              <select className="pf-input" value={form.type} onChange={e => setForm({ ...form, type: e.target.value })}>
                <option value="item">Item</option>
                <option value="badge">Badge</option>
                <option value="service">Service</option>
                <option value="collectible">Collectible</option>
              </select>
            </div>
            <button onClick={handleCreate} className="pf-btn pf-btn-primary w-full">List Item</button>
          </div>
        )}

        {items.length === 0 ? (
          <div className="text-center py-10 sm:py-20 text-slate-600">
            <p className="text-5xl mb-4">🏪</p>
            <p className="font-bold">No items listed yet</p>
            <p className="text-sm mt-1">Be the first to sell something!</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-1 sm:grid-cols-2 gap-4 lg:grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
            {items.map(item => (
              <div key={item.id} className="pf-card p-5">
                {/* Product image, or the fallback tile when the listing has
                    none (which is every listing today — see note above). */}
                {itemImage(item) ? (
                  <img src={itemImage(item)} className="w-full h-32 object-cover rounded-xl mb-3 border border-[#cfe0f5]" alt={item.title} loading="lazy" onError={e => { (e.target as HTMLImageElement).style.display = 'none'; (e.target as HTMLImageElement).nextElementSibling?.classList.remove('hidden'); }} />
                ) : null}
                <div className={`w-full h-32 rounded-xl mb-3 border border-[#cfe0f5] bg-blue-50 flex flex-col items-center justify-center gap-1 ${itemImage(item) ? 'hidden' : ''}`}>
                  <span className="text-3xl">{TYPE_EMOJI[item.type] || '📦'}</span>
                  <span className="text-lg font-black text-[#1e3a8a]">{itemInitials(item)}</span>
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">No image</span>
                </div>
                <div className="flex items-start justify-between mb-3">
                  <span className="text-xs sm:text-sm font-bold text-blue-600 uppercase tracking-wider px-2 py-1 rounded-full bg-blue-500/10">{item.type}</span>
                  <span className="text-xs sm:text-sm text-slate-600">{new Date(item.createdAt).toLocaleDateString()}</span>
                </div>
                <h3 className="text-lg font-black text-[#1e3a8a] mb-1">{item.title}</h3>
                <p className="text-sm text-slate-600 mb-4 line-clamp-2">{item.description || 'No description'}</p>
                <div className="flex items-center justify-between">
                  <span className="text-lg font-black text-blue-600">{item.price} {item.currency === 'goldenCoins' ? '🪙' : item.currency === 'silverPoints' ? '🔘' : '⚡'}</span>
                  <div className="flex flex-wrap gap-2">
                    {isBoosted(item) && (
                      <span className="pf-btn text-sm bg-amber-100 text-amber-700 border border-amber-200">🚀 Boosted</span>
                    )}
                    {/* AUDIT-E (2026-12-05): every button used to read
                        "Cancel" — because the viewer (admin) was the seller
                        of the listed items, so the own-listing branch ran
                        for all of them. "Cancel" reads as cancelling an
                        action, not removing a listing, and it hid the fact
                        that Buy exists for other people's items. Own
                        listings now say exactly what they do, are tagged
                        "Your listing", and other people's active listings
                        say Buy. Sold listings (defensive: the list endpoint
                        only returns active ones) show a disabled Sold. */}
                    {item.status && item.status !== 'active' ? (
                      <button disabled className="pf-btn text-sm opacity-50 cursor-not-allowed">Sold</button>
                    ) : item.sellerId === session?.id ? (
                      <>
                        {!isBoosted(item) && (
                          <button onClick={() => handleBoost(item.id)} disabled={boostBusy === item.id} className="pf-btn text-sm bg-amber-500 text-white disabled:opacity-50" title="Boost for 24h — 30 golden">🚀 Boost · 30🪙</button>
                        )}
                        <button onClick={() => handleCancel(item.id)} className="pf-btn pf-btn-ghost text-sm">Remove Listing</button>
                      </>
                    ) : (
                      <button onClick={() => handleBuy(item)} disabled={buyingId === item.id} className="pf-btn pf-btn-primary text-sm disabled:opacity-50">{buyingId === item.id ? 'Buying…' : 'Buy'}</button>
                    )}
                  </div>
                </div>
                <p className="text-xs sm:text-sm text-slate-500 mt-2 flex items-center gap-1 flex-wrap">by {item.sellerName} <VerifiedTick tick={item.sellerVerifiedTick} size={14} />{item.sellerVerifiedTick && <span className={item.sellerVerifiedTick === 'gold' ? 'text-amber-600 font-bold' : 'text-blue-600 font-bold'}>Verified Seller</span>}{item.sellerId === session?.id ? ' · Your listing' : ''}</p>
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
  .pf-input { background:#ffffff; border:1px solid #cfe0f5; border-radius:12px; padding:10px 14px; color:#1e293b; font-size:0.85rem; outline:none; transition:all .3s; width:100%; }
  .pf-input:focus { border-color:#2563eb; }
  .pf-input option { background:#ffffff; color:#1e293b; }
  .pf-btn { padding:8px 20px; border-radius:12px; font-weight:700; font-size:0.75rem; border:none; cursor:pointer; transition:all .3s; }
  .pf-btn-primary { background:linear-gradient(135deg,#2563eb,#2563eb); color:#fff; }
  .pf-btn-primary:hover { transform:translateY(-1px); box-shadow:0 8px 25px rgba(37, 99, 235,0.3); }
  .pf-btn-ghost { background:#eff6ff; color:#2563eb; border:1px solid #93c5fd; }
`;

export default Marketplace;


import React, { useState, useEffect } from 'react';
import { API_BASE, getAuthHeaders } from '../services/mongoService';

const Marketplace: React.FC = () => {
  const [items, setItems] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const session = JSON.parse(localStorage.getItem('user_session') || 'null');
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ title: '', description: '', price: '', currency: 'goldenCoins', type: 'item' });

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

  const handleBuy = async (itemId: string) => {
    if (!session) return;
    try {
      const res = await fetch(`${API_BASE}/marketplace/${itemId}/buy`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...getAuthHeaders() }, body: JSON.stringify({ buyerId: session.id }) });
      if (res.ok) loadItems();
    } catch (e) { console.warn(e); }
  };

  const handleCancel = async (itemId: string) => {
    try { await fetch(`${API_BASE}/marketplace/${itemId}`, { method: 'DELETE', headers: getAuthHeaders() }); loadItems(); } catch (e) { console.warn(e); }
  };

  if (loading) return <div className="min-h-screen bg-[#f0f7ff] flex items-center justify-center overflow-x-hidden"><div className="w-10 h-10 border-2 border-blue-500/30 border-t-blue-500 rounded-full animate-spin" /></div>;

  return (
    <div className="min-h-screen bg-gradient-to-b from-[#f0f7ff] via-[#f0f7ff] to-[#f0f7ff] p-4 sm:p-6 overflow-x-hidden">
      <div className="max-w-full max-w-5xl mx-auto px-4 sm:px-6 mx-auto">
        <div className="flex items-center justify-between mb-6">
          <div>
            <h1 className="text-2xl font-black text-slate-900">🏪 Marketplace</h1>
            <p className="text-sm text-slate-900/40 mt-1">Buy & sell items with other members</p>
          </div>
          <button onClick={() => setShowForm(!showForm)} className="pf-btn pf-btn-primary">{showForm ? 'Cancel' : '+ Sell Item'}</button>
        </div>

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
          <div className="text-center py-20 text-slate-900/60">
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
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">No image</span>
                </div>
                <div className="flex items-start justify-between mb-3">
                  <span className="text-xs sm:text-sm font-bold text-blue-600 uppercase tracking-wider px-2 py-1 rounded-full bg-blue-500/10">{item.type}</span>
                  <span className="text-xs sm:text-sm text-slate-900/60">{new Date(item.createdAt).toLocaleDateString()}</span>
                </div>
                <h3 className="text-lg font-black text-slate-900 mb-1">{item.title}</h3>
                <p className="text-sm text-slate-900/50 mb-4 line-clamp-2">{item.description || 'No description'}</p>
                <div className="flex items-center justify-between">
                  <span className="text-lg font-black text-blue-600">{item.price} {item.currency === 'goldenCoins' ? '🪙' : item.currency === 'silverPoints' ? '🔘' : '⚡'}</span>
                  <div className="flex flex-wrap gap-2">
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
                      <button onClick={() => handleCancel(item.id)} className="pf-btn pf-btn-ghost text-sm">Remove Listing</button>
                    ) : (
                      <button onClick={() => handleBuy(item.id)} className="pf-btn pf-btn-primary text-sm">Buy</button>
                    )}
                  </div>
                </div>
                <p className="text-xs sm:text-sm text-slate-900/40 mt-2">by {item.sellerName}{item.sellerId === session?.id ? ' · Your listing' : ''}</p>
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
  .pf-card { background:#ffffff; border:1px solid rgba(37, 99, 235,0.06); border-radius:20px; transition:all .3s; }
  .pf-card:hover { border-color:rgba(37, 99, 235,0.15); }
  .pf-input { background:rgba(22,27,34,0.8); border:1px solid #cfe0f5; border-radius:12px; padding:10px 14px; color:#fff; font-size:0.85rem; outline:none; transition:all .3s; width:100%; }
  .pf-input:focus { border-color:#93c5fd; }
  .pf-input option { background:#ffffff; color:#fff; }
  .pf-btn { padding:8px 20px; border-radius:12px; font-weight:700; font-size:0.75rem; border:none; cursor:pointer; transition:all .3s; }
  .pf-btn-primary { background:linear-gradient(135deg,#2563eb,#2563eb); color:#fff; }
  .pf-btn-primary:hover { transform:translateY(-1px); box-shadow:0 8px 25px rgba(37, 99, 235,0.3); }
  .pf-btn-ghost { background:rgba(37, 99, 235,0.05); color:#93c5fd; border:1px solid rgba(37, 99, 235,0.2); }
`;

export default Marketplace;


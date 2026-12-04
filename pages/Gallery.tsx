import React, { useState, useEffect } from 'react';
import { API_BASE, getAuthHeaders } from '../services/mongoService';

const Gallery: React.FC = () => {
  const [albums, setAlbums] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const session = JSON.parse(localStorage.getItem('user_session') || 'null');
  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState({ title: '', description: '' });
  const [selectedAlbum, setSelectedAlbum] = useState<string | null>(null);
  const [viewAlbum, setViewAlbum] = useState<string | null>(null);
  const [photoUrl, setPhotoUrl] = useState('');
  const [msg, setMsg] = useState('');

  // AUDIT-E (2026-12-05): a photo URL that fails to load must still show
  // a thumbnail tile. The old onError fell back to placehold.co — another
  // remote host, so when the photo host was unreachable the tile stayed
  // blank too (the "Welcome to FriendsBD" album showed "3 photos" and no
  // thumbnails). This fallback is a self-contained data-URI SVG: it
  // renders with no network at all.
  const FALLBACK_IMG = 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><rect width="400" height="300" fill="#dbeafe"/><text x="200" y="165" font-size="64" text-anchor="middle">📷</text></svg>');
  // Photos arrive as { url, caption } objects; tolerate plain strings and
  // alternate field names so a shape change never blanks the grid again.
  const photoSrc = (p: any): string => {
    if (typeof p === 'string') return p;
    return (p && (p.url || p.imageUrl || p.src)) || '';
  };
  const photoCaption = (p: any): string => (p && typeof p === 'object' ? (p.caption || '') : '');
  const coverSrc = (album: any): string => album.coverUrl || photoSrc(album.photos?.[0]) || '';

  // FIX-14: load ALL community albums, not just the viewer's own.
  // The old call (GET /albums/user/:id) meant a seeded official album was
  // invisible to everyone but its owner, so the page opened empty for
  // every other member. Albums carry no private content.
  const loadAlbums = async () => {
    try { const r = await fetch(`${API_BASE}/albums`); if (r.ok) setAlbums(await r.json()); } catch (e) { console.warn(e); }
    finally { setLoading(false); }
  };

  useEffect(() => { loadAlbums(); }, []);

  const handleCreate = async () => {
    if (!form.title || !session) return;
    try {
      const r = await fetch(`${API_BASE}/albums`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...getAuthHeaders() }, body: JSON.stringify({ ...form, userId: session.id }) });
      if (r.ok) { setMsg('✅ Album created!'); setShowCreate(false); setForm({ title: '', description: '' }); loadAlbums(); }
      else { const e = await r.json(); setMsg('❌ ' + (e.error || 'Failed')); }
    } catch (e: any) { setMsg('❌ ' + e.message); }
  };

  const handleAddPhoto = async () => {
    if (!photoUrl || !selectedAlbum) return;
    try {
      const r = await fetch(`${API_BASE}/albums/${selectedAlbum}/photos`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...getAuthHeaders() }, body: JSON.stringify({ url: photoUrl, caption: '' }) });
      if (r.ok) { setMsg('✅ Photo added!'); setPhotoUrl(''); loadAlbums(); }
      else { const e = await r.json(); setMsg('❌ ' + (e.error || 'Failed')); }
    } catch (e: any) { setMsg('❌ ' + e.message); }
  };

  if (loading) return <div className="min-h-screen bg-[#f0f7ff] flex items-center justify-center overflow-x-hidden"><div className="w-10 h-10 border-2 border-blue-500/30 border-t-blue-500 rounded-full animate-spin" /></div>;

  return (
    <div className="min-h-screen bg-gradient-to-b from-[#f0f7ff] via-[#f0f7ff] to-[#f0f7ff] p-4 sm:p-6 overflow-x-hidden">
      <div className="max-w-full max-w-5xl mx-auto px-4 sm:px-6 mx-auto">
        <div className="flex items-center justify-between mb-6">
          <div>
            <h1 className="text-2xl font-black text-slate-900">📸 Gallery</h1>
            <p className="text-sm text-slate-900/40 mt-1">Community photo albums — create your own and share</p>
          </div>
          <button onClick={() => setShowCreate(!showCreate)} className="pf-btn pf-btn-primary">{showCreate ? 'Cancel' : '+ New Album'}</button>
        </div>

        {msg && <div className="text-sm text-center mb-4 font-bold text-slate-900/80">{msg}</div>}

        {showCreate && (
          <div className="pf-card p-5 mb-6 space-y-3">
            <input className="pf-input w-full" placeholder="Album title" value={form.title} onChange={e => setForm({ ...form, title: e.target.value })} />
            <input className="pf-input w-full" placeholder="Description" value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} />
            <button onClick={handleCreate} className="pf-btn pf-btn-primary w-full">Create Album</button>
          </div>
        )}

        {albums.length === 0 ? (
          <div className="text-center py-20 text-slate-900/60"><p className="text-5xl mb-4">📸</p><p className="font-bold">No albums yet</p><p className="text-sm mt-1">Be the first — tap + New Album above.</p></div>
        ) : (
          <div className="space-y-6">
            {albums.map(album => (
              <div key={album.id} className="pf-card p-4">
                <div className="flex items-center justify-between mb-3 gap-3">
                  {/* AUDIT-E (2026-12-05): the album heading used to be plain
                      text — clicking it did nothing. It is now a button that
                      opens/closes the album view (the photo grid with
                      captions below). The cover thumbnail beside it means
                      the album shows a real photo at a glance instead of
                      only a "N photos" count. */}
                  <button
                    onClick={() => setViewAlbum(viewAlbum === album.id ? null : album.id)}
                    className="flex items-center gap-3 min-w-0 text-left rounded-xl focus:outline-none"
                    aria-expanded={viewAlbum === album.id}
                  >
                    {coverSrc(album) ? (
                      <img src={coverSrc(album)} className="w-14 h-14 shrink-0 object-cover rounded-xl border border-[#cfe0f5]" alt="" onError={e => { const t = e.target as HTMLImageElement; if (t.src !== FALLBACK_IMG) t.src = FALLBACK_IMG; }} />
                    ) : (
                      <span className="w-14 h-14 shrink-0 rounded-xl bg-blue-50 border border-[#cfe0f5] flex items-center justify-center text-2xl">📷</span>
                    )}
                    <span className="min-w-0">
                      <span className="text-lg font-black text-slate-900 block truncate">{album.title} {album.userId === session?.id && <span className="text-xs font-bold text-blue-600 bg-blue-500/10 px-2 py-0.5 rounded-full align-middle">Mine</span>}</span>
                      <span className="text-sm text-slate-900/50 block truncate">{album.description}</span>
                      <span className="text-xs sm:text-sm text-slate-900/60 mt-1 block">{album.photos?.length || 0} photos {viewAlbum === album.id ? '· ▲ Close' : '· ▼ View'}</span>
                    </span>
                  </button>
                  <button onClick={() => setSelectedAlbum(selectedAlbum === album.id ? null : album.id)} className="pf-btn pf-btn-ghost text-sm shrink-0">
                    {selectedAlbum === album.id ? 'Close' : '+ Add Photo'}
                  </button>
                </div>

                {selectedAlbum === album.id && (
                  <div className="flex flex-wrap gap-2 mb-3">
                    <input className="pf-input flex-1" placeholder="Image URL..." value={photoUrl} onChange={e => setPhotoUrl(e.target.value)} />
                    <button onClick={handleAddPhoto} className="pf-btn pf-btn-primary shrink-0">Add</button>
                  </div>
                )}

                {viewAlbum === album.id && (
                  album.photos?.length > 0 ? (
                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
                      {album.photos.map((p: any, i: number) => (
                        <figure key={i} className="rounded-xl overflow-hidden border border-[#cfe0f5] bg-blue-50">
                          <img src={photoSrc(p) || FALLBACK_IMG} className="w-full h-28 object-cover" alt={photoCaption(p) || `Photo ${i + 1}`} loading="lazy" onError={e => { const t = e.target as HTMLImageElement; if (t.src !== FALLBACK_IMG) t.src = FALLBACK_IMG; }} />
                          {photoCaption(p) && <figcaption className="text-xs font-bold text-slate-900/70 px-2 py-1.5 truncate">{photoCaption(p)}</figcaption>}
                        </figure>
                      ))}
                    </div>
                  ) : (
                    <p className="text-sm text-slate-900/50 py-4 text-center">No photos in this album yet — tap + Add Photo to add the first one.</p>
                  )
                )}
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
  .pf-input { background:rgba(22,27,34,0.8); border:1px solid #cfe0f5; border-radius:12px; padding:10px 14px; color:#fff; font-size:0.85rem; outline:none; transition:all .3s; }
  .pf-input:focus { border-color:#93c5fd; }
  .pf-btn { padding:8px 20px; border-radius:12px; font-weight:700; font-size:0.75rem; border:none; cursor:pointer; transition:all .3s; }
  .pf-btn-primary { background:linear-gradient(135deg,#2563eb,#2563eb); color:#fff; }
  .pf-btn-primary:hover { transform:translateY(-1px); box-shadow:0 8px 25px rgba(37, 99, 235,0.3); }
  .pf-btn-ghost { background:rgba(37, 99, 235,0.05); color:#93c5fd; border:1px solid rgba(37, 99, 235,0.2); }
`;

export default Gallery;


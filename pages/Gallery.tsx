import { BBCodeParser } from '../components/BBCodeParser';
import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { API_BASE, getAuthHeaders } from '../services/mongoService';
import Avatar from '../components/Avatar';
import { uploadImageToImgBB } from '../utils/imgbb';

// Gallery redesign (2026-12-14, approved preview port).
// Rules: Gallery lives in Apps Center; profile pictures auto-post here
// (👤 Profile Picture badge); only PUBLIC photos show in the grid and
// the Uploader List; friends/private photos live only in the owner's
// My Photos; download is friends-only (server-enforced), non-friends
// see the locked state.
type Privacy = 'public' | 'friends' | 'private';
interface GPhoto {
  id: string; url: string; caption: string; uploadedBy: string;
  privacy: Privacy; kind: 'gallery' | 'profile';
  likes: number; lovedByMe: boolean; canDownload: boolean;
  downloads?: number; timestamp: number;
  uploader: { id: string; name: string; username: string; avatar: string; isVerified: boolean };
  comments: { id: string; userId: string; text: string; at: number; authorName: string; authorAvatar: string }[];
}
interface Uploader { userId: string; count: number; name: string; username: string; avatar: string; isVerified: boolean }

const FALLBACK_IMG = 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><rect width="400" height="300" fill="#dbeafe"/><text x="200" y="165" font-size="64" text-anchor="middle">📷</text></svg>');
const onImgErr = (e: React.SyntheticEvent<HTMLImageElement>) => {
  const t = e.target as HTMLImageElement;
  if (t.src !== FALLBACK_IMG) t.src = FALLBACK_IMG;
};
const timeAgo = (ts: number) => {
  const s = Math.max(0, (Date.now() - ts) / 1000);
  if (s < 60) return 'Just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
};

const Gallery: React.FC = () => {
  const navigate = useNavigate();
  const session = JSON.parse(localStorage.getItem('user_session') || 'null');
  const [photos, setPhotos] = useState<GPhoto[]>([]);
  const [myPhotos, setMyPhotos] = useState<GPhoto[]>([]);
  const [uploaders, setUploaders] = useState<Uploader[]>([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<'all' | 'mine' | 'loved'>('all');
  const [search, setSearch] = useState('');
  const [uploaderFilter, setUploaderFilter] = useState<Uploader | null>(null);
  const [open, setOpen] = useState<GPhoto | null>(null);
  const [commentText, setCommentText] = useState('');
  const [showUpload, setShowUpload] = useState(false);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [up, setUp] = useState<{ file: File | null; url: string; caption: string; privacy: Privacy; kind: 'gallery' | 'profile' }>(
    { file: null, url: '', caption: '', privacy: 'public', kind: 'gallery' });
  const fileRef = useRef<HTMLInputElement>(null);

  const load = async () => {
    try {
      const r = await fetch(`${API_BASE}/photos/gallery`, { headers: getAuthHeaders() });
      if (r.ok) {
        const d = await r.json();
        setPhotos(d.photos || []); setMyPhotos(d.myPhotos || []); setUploaders(d.uploaders || []);
      }
    } catch (e) { console.warn(e); }
    finally { setLoading(false); }
  };
  useEffect(() => { load(); }, []);

  const patchPhoto = (id: string, fn: (p: GPhoto) => GPhoto) => {
    setPhotos(ps => ps.map(p => (p.id === id ? fn(p) : p)));
    setMyPhotos(ps => ps.map(p => (p.id === id ? fn(p) : p)));
    setOpen(o => (o && o.id === id ? fn(o) : o));
  };

  const toggleLove = async (p: GPhoto) => {
    try {
      const r = await fetch(`${API_BASE}/photos/${p.id}/love`, { method: 'POST', headers: getAuthHeaders() });
      if (r.ok) {
        const d = await r.json();
        patchPhoto(p.id, x => ({ ...x, lovedByMe: d.loved, likes: d.likes }));
      }
    } catch (e) { console.warn(e); }
  };

  const download = async (p: GPhoto) => {
    if (!p.canDownload) { setMsg('🔒 Only friends of the uploader can download this photo.'); return; }
    try {
      const r = await fetch(`${API_BASE}/photos/${p.id}/download`, { headers: getAuthHeaders() });
      if (!r.ok) {
        const e = await r.json().catch(() => ({}));
        setMsg('🔒 ' + (e.error || 'Download not allowed.'));
        return;
      }
      const blob = await r.blob();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `friendsbd-photo-${p.id}`;
      a.click();
      URL.revokeObjectURL(a.href);
    } catch (e: any) { setMsg('❌ ' + e.message); }
  };

  const postComment = async () => {
    if (!open || !commentText.trim()) return;
    try {
      const r = await fetch(`${API_BASE}/photos/${open.id}/comments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        body: JSON.stringify({ text: commentText.trim() }),
      });
      if (r.ok) {
        const d = await r.json();
        patchPhoto(open.id, x => ({ ...x, comments: [...x.comments, d.comment] }));
        setCommentText('');
      }
    } catch (e) { console.warn(e); }
  };

  const publish = async () => {
    if (busy) return;
    setBusy(true); setMsg('');
    try {
      let url = up.url.trim();
      if (up.file) url = await uploadImageToImgBB(up.file);
      if (!url) { setMsg('❌ Choose a photo or paste an image URL.'); return; }
      const r = await fetch(`${API_BASE}/photos`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        body: JSON.stringify({ url, caption: up.caption, privacy: up.privacy, kind: up.kind }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { setMsg('❌ ' + (d.error || 'Upload failed')); return; }
      setMsg(up.kind === 'profile'
        ? '✅ Profile picture updated and posted to Gallery!'
        : up.privacy === 'public' ? '✅ Photo published to Gallery!' : '✅ Saved to My Photos (not public).');
      setShowUpload(false);
      setUp({ file: null, url: '', caption: '', privacy: 'public', kind: 'gallery' });
      if (up.kind === 'profile' && session) {
        localStorage.setItem('user_session', JSON.stringify({ ...session, avatar: url }));
      }
      load();
    } catch (e: any) { setMsg('❌ ' + e.message); }
    finally { setBusy(false); }
  };

  const photoOfWeek = useMemo(
    () => [...photos].sort((a, b) => b.likes - a.likes || b.timestamp - a.timestamp)[0],
    [photos]);

  const visible = useMemo(() => {
    let list = tab === 'mine' ? myPhotos : photos;
    if (tab === 'loved') list = [...list].sort((a, b) => b.likes - a.likes);
    if (uploaderFilter && tab !== 'mine') list = list.filter(p => p.uploadedBy === uploaderFilter.userId);
    const q = search.trim().toLowerCase();
    if (q) list = list.filter(p =>
      (p.caption || '').toLowerCase().includes(q) ||
      p.uploader.name.toLowerCase().includes(q) ||
      p.uploader.username.toLowerCase().includes(q));
    return list;
  }, [tab, photos, myPhotos, uploaderFilter, search]);

  if (loading) return (
    <div className="min-h-screen bg-[#f0f7ff] flex items-center justify-center">
      <div className="w-10 h-10 border-2 border-blue-500/30 border-t-blue-500 rounded-full animate-spin" />
    </div>
  );

  const card = (p: GPhoto) => (
    <article key={p.id} className="bg-white rounded-3xl border border-[#cfe0f5] overflow-hidden shadow-sm hover:shadow-md transition-shadow">
      <button className="block w-full relative" onClick={() => setOpen(p)}>
        <img src={p.url || FALLBACK_IMG} onError={onImgErr} alt={p.caption || 'Gallery photo'}
          className="w-full h-44 sm:h-52 object-cover" loading="lazy" />
        {p.kind === 'profile' && (
          <span className="absolute top-2 left-2 text-[11px] font-black bg-[#1e3a8a]/85 text-white px-2.5 py-1 rounded-full">👤 Profile Picture</span>
        )}
        {tab === 'mine' && p.privacy !== 'public' && (
          <span className="absolute top-2 right-2 text-[11px] font-black bg-amber-500 text-white px-2.5 py-1 rounded-full">
            {p.privacy === 'friends' ? '👥 Friends' : '🔒 Private'}
          </span>
        )}
      </button>
      <div className="p-3">
        <div className="flex items-center gap-2 min-w-0">
          <Avatar src={p.uploader.avatar} name={p.uploader.name} className="w-8 h-8 rounded-full object-cover border border-[#cfe0f5] shrink-0" textClassName="text-[11px]" />
          <div className="min-w-0">
            <p className="text-sm font-black text-[#1e3a8a] truncate">
              {p.uploader.name}{p.uploader.isVerified && <span className="text-[#2563eb]"> ✓</span>}
            </p>
            <p className="text-[11px] text-slate-500">{timeAgo(p.timestamp)}</p>
          </div>
        </div>
        {p.caption && <p className="text-sm text-slate-700 mt-2 break-words">{p.caption}</p>}
        <div className="flex items-center gap-2 mt-3">
          <button onClick={() => toggleLove(p)}
            className={`text-xs font-black px-3 py-1.5 rounded-full border ${p.lovedByMe ? 'bg-rose-500 text-white border-rose-500' : 'bg-rose-50 text-rose-600 border-rose-200'}`}>
            ❤️ {p.likes}
          </button>
          <button onClick={() => setOpen(p)} className="text-xs font-black px-3 py-1.5 rounded-full bg-blue-50 text-[#2563eb] border border-blue-200">
            💬 {p.comments.length}
          </button>
          <button onClick={() => download(p)}
            className={`ml-auto text-xs font-black px-3 py-1.5 rounded-full border ${p.canDownload ? 'bg-[#2563eb] text-white border-[#2563eb]' : 'bg-slate-100 text-slate-500 border-slate-200'}`}>
            {p.canDownload ? '⬇ Download' : '🔒 Friends only'}
          </button>
        </div>
      </div>
    </article>
  );

  return (
    <div className="min-h-screen bg-[#f0f7ff] p-4 sm:p-6 overflow-x-hidden">
      <div className="max-w-5xl mx-auto">
        {/* Apps Center strip */}
        <button onClick={() => navigate('/apps')} className="text-xs font-black text-[#2563eb] mb-3">
          🧩 Apps Center <span className="text-slate-400">›</span> <span className="text-[#1e3a8a]">🖼️ Gallery</span>
        </button>

        <div className="flex items-center justify-between gap-3 mb-4">
          <div>
            <h1 className="text-xl sm:text-2xl font-black text-[#1e3a8a]">🖼️ Gallery</h1>
            <p className="text-sm text-slate-500 mt-1">{photos.length} public photos · {uploaders.length} uploaders</p>
          </div>
          <button onClick={() => setShowUpload(!showUpload)}
            className="shrink-0 bg-[#2563eb] text-white text-sm font-black px-4 py-2.5 rounded-2xl shadow hover:bg-[#1e3a8a] transition-colors">
            {showUpload ? 'Cancel' : '⬆ Upload Photo'}
          </button>
        </div>

        {msg && <div className="text-sm text-center mb-4 font-bold text-[#1e3a8a] bg-white border border-[#cfe0f5] rounded-2xl px-4 py-2.5">{msg}</div>}

        {/* Photo of the Week */}
        {photoOfWeek && photoOfWeek.likes > 0 && tab === 'all' && !uploaderFilter && (
          <button onClick={() => setOpen(photoOfWeek)} className="block w-full text-left mb-5 rounded-3xl overflow-hidden border border-[#cfe0f5] bg-white shadow-sm">
            <div className="relative">
              <img src={photoOfWeek.url || FALLBACK_IMG} onError={onImgErr} alt="" className="w-full h-52 sm:h-64 object-cover" />
              <span className="absolute top-3 left-3 text-xs font-black bg-amber-400 text-[#1e3a8a] px-3 py-1.5 rounded-full">🏆 Photo of the Week</span>
              <span className="absolute bottom-3 left-3 text-xs font-black bg-black/55 text-white px-3 py-1.5 rounded-full">
                {photoOfWeek.uploader.name} · ❤️ {photoOfWeek.likes}
              </span>
            </div>
          </button>
        )}

        {/* Upload sheet */}
        {showUpload && (
          <div className="bg-white rounded-3xl border border-[#cfe0f5] p-5 mb-5 space-y-3 shadow-sm">
            <div className="flex gap-2">
              {([['gallery', '🖼️ Gallery Photo'], ['profile', '👤 Profile Picture']] as const).map(([k, label]) => (
                <button key={k} onClick={() => setUp({ ...up, kind: k })}
                  className={`flex-1 text-sm font-black px-3 py-2.5 rounded-2xl border ${up.kind === k ? 'bg-[#2563eb] text-white border-[#2563eb]' : 'bg-blue-50 text-[#2563eb] border-blue-200'}`}>
                  {label}
                </button>
              ))}
            </div>
            {up.kind === 'profile' && (
              <p className="text-xs font-bold text-slate-500">Your profile picture will also auto-post to the Gallery as a public photo.</p>
            )}
            <input ref={fileRef} type="file" accept="image/*" className="hidden"
              onChange={e => setUp({ ...up, file: e.target.files?.[0] || null })} />
            <button onClick={() => fileRef.current?.click()}
              className="w-full border-2 border-dashed border-[#93c5fd] bg-blue-50 rounded-2xl py-5 text-sm font-black text-[#2563eb]">
              {up.file ? `📷 ${up.file.name}` : '📷 Choose a photo'}
            </button>
            <input className="w-full bg-white border border-[#cfe0f5] rounded-2xl px-4 py-3 text-sm outline-none focus:border-[#2563eb]"
              placeholder="…or paste an image URL" value={up.url} onChange={e => setUp({ ...up, url: e.target.value })} />
            <input className="w-full bg-white border border-[#cfe0f5] rounded-2xl px-4 py-3 text-sm outline-none focus:border-[#2563eb]"
              placeholder="Caption (optional)" value={up.caption} onChange={e => setUp({ ...up, caption: e.target.value })} />
            {up.kind === 'gallery' && (
              <>
                <div className="flex gap-2">
                  {([['public', '🌍 Public'], ['friends', '👥 Friends'], ['private', '🔒 Private']] as const).map(([v, label]) => (
                    <button key={v} onClick={() => setUp({ ...up, privacy: v })}
                      className={`flex-1 text-xs sm:text-sm font-black px-2 py-2.5 rounded-2xl border ${up.privacy === v ? 'bg-[#1e3a8a] text-white border-[#1e3a8a]' : 'bg-blue-50 text-[#2563eb] border-blue-200'}`}>
                      {label}
                    </button>
                  ))}
                </div>
                <p className="text-xs font-bold text-slate-500">
                  {up.privacy === 'public'
                    ? 'Everyone can see it in the Gallery. Friends can download it.'
                    : 'Only you can see it, in My Photos. It will not appear in the Gallery or Uploader List.'}
                </p>
              </>
            )}
            <button onClick={publish} disabled={busy}
              className="w-full bg-[#2563eb] text-white font-black py-3 rounded-2xl disabled:opacity-60">
              {busy ? 'Publishing…' : 'Publish'}
            </button>
          </div>
        )}

        {/* Tabs + search */}
        <div className="flex flex-wrap items-center gap-2 mb-4">
          {([['all', 'All Photos'], ['mine', 'My Photos'], ['loved', '❤️ Most Loved']] as const).map(([t, label]) => (
            <button key={t} onClick={() => { setTab(t); if (t === 'mine') setUploaderFilter(null); }}
              className={`text-sm font-black px-4 py-2 rounded-full border ${tab === t ? 'bg-[#2563eb] text-white border-[#2563eb]' : 'bg-white text-[#2563eb] border-[#cfe0f5]'}`}>
              {label}
            </button>
          ))}
          <input className="flex-1 min-w-[160px] bg-white border border-[#cfe0f5] rounded-full px-4 py-2 text-sm outline-none focus:border-[#2563eb]"
            placeholder="🔍 Search caption or uploader…" value={search} onChange={e => setSearch(e.target.value)} />
        </div>

        {uploaderFilter && tab !== 'mine' && (
          <div className="flex items-center gap-3 bg-white border border-[#cfe0f5] rounded-2xl px-4 py-3 mb-4">
            <Avatar src={uploaderFilter.avatar} name={uploaderFilter.name} className="w-10 h-10 rounded-full object-cover border border-[#cfe0f5]" />
            <p className="text-sm font-black text-[#1e3a8a] flex-1 min-w-0 truncate">
              {uploaderFilter.name}'s photos <span className="text-slate-500 font-bold">· {uploaderFilter.count} public</span>
            </p>
            <button onClick={() => setUploaderFilter(null)} className="text-xs font-black text-[#2563eb] bg-blue-50 border border-blue-200 px-3 py-1.5 rounded-full">✕ All</button>
          </div>
        )}

        {visible.length === 0 ? (
          <div className="text-center py-16 bg-white rounded-3xl border border-[#cfe0f5]">
            <p className="text-5xl mb-3">🖼️</p>
            <p className="font-black text-[#1e3a8a]">{tab === 'mine' ? 'No photos yet' : 'No public photos yet'}</p>
            <p className="text-sm text-slate-500 mt-1">Tap ⬆ Upload Photo to share the first one.</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">{visible.map(card)}</div>
        )}

        {/* Uploader List */}
        <section className="mt-8 bg-white rounded-3xl border border-[#cfe0f5] p-5 shadow-sm">
          <h2 className="text-base font-black text-[#1e3a8a] mb-1">📸 Uploader List</h2>
          <p className="text-xs font-bold text-slate-500 mb-4">Tap a name or count to see all their public photos.</p>
          {uploaders.length === 0 ? (
            <p className="text-sm text-slate-500 text-center py-4">No uploaders yet.</p>
          ) : (
            <ul className="divide-y divide-[#eaf2fd]">
              {uploaders.map(u => (
                <li key={u.userId}>
                  <button className="w-full flex items-center gap-3 py-3 text-left"
                    onClick={() => { setUploaderFilter(u); setTab('all'); window.scrollTo({ top: 0, behavior: 'smooth' }); }}>
                    <Avatar src={u.avatar} name={u.name} gender={u.gender} className="w-11 h-11 rounded-full object-cover border border-[#cfe0f5] shrink-0" />
                    <span className="flex-1 min-w-0">
                      <span className="block text-sm font-black text-[#1e3a8a] truncate">
                        {u.name}{u.isVerified && <span className="text-[#2563eb]"> ✓</span>}
                      </span>
                      {u.username && <span className="block text-xs text-slate-500 truncate">@{u.username}</span>}
                    </span>
                    <span className="shrink-0 min-w-[44px] text-center text-sm font-black bg-[#2563eb] text-white px-3 py-1.5 rounded-full">{u.count}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* Lightbox */}
      {open && (
        <div className="popup-overlay popup-overlay-flush bg-black/70 flex items-end sm:items-center justify-center p-0 sm:p-6" onClick={() => setOpen(null)}>
          <div className="popup-panel bg-white w-full max-w-2xl rounded-t-3xl sm:rounded-3xl" onClick={e => e.stopPropagation()}>
            <div className="relative">
              <img src={open.url || FALLBACK_IMG} onError={onImgErr} alt={open.caption || ''} className="w-full max-h-[55vh] object-contain bg-[#0b1e4b]" />
              <button onClick={() => setOpen(null)} className="absolute top-3 right-3 w-9 h-9 rounded-full bg-black/55 text-white font-black">✕</button>
              {open.kind === 'profile' && (
                <span className="absolute top-3 left-3 text-[11px] font-black bg-[#1e3a8a]/85 text-white px-2.5 py-1 rounded-full">👤 Profile Picture</span>
              )}
            </div>
            <div className="p-5">
              <div className="flex items-center gap-3">
                <Avatar src={open.uploader.avatar} name={open.uploader.name} className="w-11 h-11 rounded-full object-cover border border-[#cfe0f5]" />
                <div className="min-w-0 flex-1">
                  <p className="font-black text-[#1e3a8a] truncate">{open.uploader.name}{open.uploader.isVerified && <span className="text-[#2563eb]"> ✓</span>}</p>
                  <p className="text-xs text-slate-500">{timeAgo(open.timestamp)}</p>
                </div>
                <button onClick={() => toggleLove(open)}
                  className={`text-sm font-black px-4 py-2 rounded-full border ${open.lovedByMe ? 'bg-rose-500 text-white border-rose-500' : 'bg-rose-50 text-rose-600 border-rose-200'}`}>
                  ❤️ {open.likes}
                </button>
                <button onClick={() => download(open)}
                  className={`text-sm font-black px-4 py-2 rounded-full border ${open.canDownload ? 'bg-[#2563eb] text-white border-[#2563eb]' : 'bg-slate-100 text-slate-500 border-slate-200'}`}>
                  {open.canDownload ? '⬇ Download' : '🔒 Friends only'}
                </button>
              </div>
              {open.caption && <p className="text-sm text-slate-700 mt-3 break-words">{open.caption}</p>}
              {!open.canDownload && open.uploadedBy !== session?.id && (
                <p className="text-xs font-bold text-slate-500 mt-2">Add {open.uploader.name} to your friend list to download this photo.</p>
              )}
              <h3 className="text-sm font-black text-[#1e3a8a] mt-5 mb-3">💬 Comments ({open.comments.length})</h3>
              <div className="space-y-3">
                {open.comments.map(c => (
                  <div key={c.id} className="flex gap-2.5">
                    <Avatar src={c.authorAvatar} name={c.authorName} className="w-8 h-8 rounded-full object-cover border border-[#cfe0f5] shrink-0" textClassName="text-[11px]" />
                    <div className="bg-[#f0f7ff] rounded-2xl px-3 py-2 min-w-0">
                      <p className="text-xs font-black text-[#1e3a8a]">{c.authorName} <span className="text-slate-400 font-bold">· {timeAgo(c.at)}</span></p>
                      <div className="text-sm text-slate-700 break-words bbcode-render"><BBCodeParser rawText={c.text} /></div>
                    </div>
                  </div>
                ))}
                {open.comments.length === 0 && <p className="text-sm text-slate-500">No comments yet — be the first.</p>}
              </div>
              <div className="flex gap-2 mt-4">
                <input className="flex-1 bg-white border border-[#cfe0f5] rounded-full px-4 py-2.5 text-sm outline-none focus:border-[#2563eb]"
                  placeholder="Write a comment…" value={commentText}
                  onChange={e => setCommentText(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter') postComment(); }} />
                <button onClick={postComment} className="bg-[#2563eb] text-white text-sm font-black px-5 rounded-full">Post</button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default Gallery;

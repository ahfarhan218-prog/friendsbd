// Smiley page (#/smiley) — gallery, upload, approval, requests, trending.
// Matches the approved sample (5 revisions): light-blue style, hero,
// seasonal banner, Trending as a title-less LIST, gallery tabs
// Default / User Uploads / Favourites with PAGING (20 per page, both
// tabs), upload (100 KB / 128x128 enforced, NO count limits), My Smileys,
// Admin Approval Queue, Smiley Request, Top Creator Leaderboard.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { PageWrapper } from '../components/PageWrapper';
import { API_BASE, getAuthHeaders } from '../services/mongoService';
import { isPremiumActive, isStaffUser } from '../services/membership';
import {
  useSmileys, getSeasonalSmileys, toggleFavourite, isFavourite,
  uploadSmiley, approveSmiley, rejectSmiley, deleteSmiley,
  validateSmileyFile, MAX_FILE_BYTES, MAX_DIM, getSmileyByCode,
  serverSmileyToItem,
} from '../services/smileyService';
import type { SmileyItem } from '../services/smileyService';
import { SmileyFace } from '../components/SmileyFace';
import { triggerToast } from '../components/NotificationToast';

const PAGE_SIZE = 20;

type Tab = 'default' | 'user' | 'fav';

async function api(path: string, options?: RequestInit): Promise<any> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers: { ...getAuthHeaders(), ...(options?.headers || {}) },
  });
  if (!res.ok) {
    let msg = `Request failed: ${res.status}`;
    try {
      const body = await res.json();
      if (body?.error) msg = body.error;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  return res.json();
}

function toast(message: string) {
  triggerToast({
    id: `smiley-${Date.now()}`,
    senderId: 'system',
    senderName: 'FriendsBD',
    senderAvatar: '',
    type: 'SYSTEM',
    message,
    timestamp: Date.now(),
    isRead: false,
  });
}

function Face({ item, size = 44 }: { item: SmileyItem; size?: number }) {
  if (item.src) {
    return (
      <img
        src={item.src}
        alt={`:${item.code}:`}
        width={size}
        height={size}
        style={{ width: size, height: size }}
        className="object-contain"
        loading="lazy"
      />
    );
  }
  if (item.faceSpec) {
    return <SmileyFace spec={item.faceSpec} size={size} title={item.name} />;
  }
  return (
    <span role="img" aria-label={item.name} style={{ fontSize: size, lineHeight: 1 }}>
      🙂
    </span>
  );
}

function rankCircleClass(rank: number): string {
  if (rank === 1) return 'bg-gradient-to-br from-amber-300 to-yellow-500 text-white';
  if (rank === 2) return 'bg-gradient-to-br from-slate-300 to-slate-400 text-white';
  if (rank === 3) return 'bg-gradient-to-br from-orange-300 to-amber-600 text-white';
  return 'bg-[#f0f7ff] text-slate-600 border border-[#cfe0f5]';
}

function Pagination({ page, totalPages, total, onPage }: {
  page: number; totalPages: number; total: number; onPage: (p: number) => void;
}) {
  if (totalPages <= 1) {
    return <p className="text-xs text-slate-400 mt-3">Mot {total} ta · Per page {PAGE_SIZE} ta</p>;
  }
  const start = page * PAGE_SIZE + 1;
  const end = Math.min(total, (page + 1) * PAGE_SIZE);
  const pages: (number | '…')[] = [];
  if (totalPages <= 7) {
    for (let i = 0; i < totalPages; i++) pages.push(i);
  } else {
    pages.push(0, 1);
    if (page > 3) pages.push('…');
    for (let i = Math.max(2, page - 1); i <= Math.min(totalPages - 3, page + 1); i++) pages.push(i);
    if (page < totalPages - 4) pages.push('…');
    pages.push(totalPages - 2, totalPages - 1);
  }
  return (
    <div className="mt-4">
      <div className="flex items-center justify-center gap-1 flex-wrap">
        <button
          onClick={() => onPage(page - 1)}
          disabled={page === 0}
          className="min-w-9 h-9 px-2 rounded-full bg-white border border-[#cfe0f5] text-sm font-bold text-slate-600 disabled:opacity-40 hover:bg-blue-50"
        >
          ← Prev
        </button>
        {pages.map((p, i) =>
          p === '…' ? (
            <span key={`e${i}`} className="px-1 text-slate-400">…</span>
          ) : (
            <button
              key={p}
              onClick={() => onPage(p)}
              aria-current={p === page ? 'page' : undefined}
              className={`min-w-9 h-9 px-2 rounded-full text-sm font-bold transition-all ${
                p === page ? 'bg-blue-600 text-white shadow' : 'bg-white border border-[#cfe0f5] text-slate-600 hover:bg-blue-50'
              }`}
            >
              {p + 1}
            </button>
          )
        )}
        <button
          onClick={() => onPage(page + 1)}
          disabled={page >= totalPages - 1}
          className="min-w-9 h-9 px-2 rounded-full bg-white border border-[#cfe0f5] text-sm font-bold text-slate-600 disabled:opacity-40 hover:bg-blue-50"
        >
          Next →
        </button>
      </div>
      <p className="text-center text-xs text-slate-400 mt-2">
        {start}–{end} dekhano hocche · Mot {total} ta · Per page {PAGE_SIZE} ta · Page {page + 1} / {totalPages}
      </p>
    </div>
  );
}

const Smiley: React.FC = () => {
  const { defaults, uploads, favourites, refresh } = useSmileys();
  const [user, setUser] = useState<any>(null);
  const [tab, setTab] = useState<Tab>('default');
  const [query, setQuery] = useState('');
  const [pages, setPages] = useState<Record<Tab, number>>({ default: 0, user: 0, fav: 0 });
  const [mySmileys, setMySmileys] = useState<any[]>([]);
  const [queue, setQueue] = useState<any[]>([]);
  const [trending, setTrending] = useState<{ code: string; count: number }[]>([]);
  const [leaders, setLeaders] = useState<{ username: string; totalUses: number; smileys: number }[]>([]);
  const [myRequests, setMyRequests] = useState<any[]>([]);
  const [allRequests, setAllRequests] = useState<any[]>([]);
  const [copiedCode, setCopiedCode] = useState('');

  // Upload form
  const [upName, setUpName] = useState('');
  const [upCode, setUpCode] = useState('');
  const [upFile, setUpFile] = useState<File | null>(null);
  const [upInfo, setUpInfo] = useState('');
  const [upError, setUpError] = useState('');
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  // Request form
  const [reqText, setReqText] = useState('');
  const [rejectingId, setRejectingId] = useState('');
  const [rejectReason, setRejectReason] = useState('');
  const [reqActionId, setReqActionId] = useState('');
  const [reqNote, setReqNote] = useState('');

  useEffect(() => {
    try {
      setUser(JSON.parse(localStorage.getItem('user_session') || 'null'));
    } catch {
      setUser(null);
    }
  }, []);

  const isAdmin = user?.role === 'admin';
  const isStaff = isStaffUser(user);
  const canUpload = !!user && (user.role === 'admin' || user.role === 'moderator' || isPremiumActive(user));

  const loadSecondary = async () => {
    try {
      const mine = await api('/smileys/mine');
      setMySmileys(Array.isArray(mine.smileys) ? mine.smileys.map(serverSmileyToItem) : []);
    } catch {
      // ignore
    }
    try {
      const tr = await api('/smileys/trending');
      setTrending(Array.isArray(tr.trending) ? tr.trending : []);
    } catch {
      // ignore
    }
    try {
      const lb = await api('/smileys/leaderboard');
      setLeaders(Array.isArray(lb.leaderboard) ? lb.leaderboard : []);
    } catch {
      // ignore
    }
    try {
      const rq = await api('/smileys/requests/mine');
      setMyRequests(Array.isArray(rq.requests) ? rq.requests : []);
    } catch {
      // ignore
    }
  };

  const loadQueue = async () => {
    if (!isAdmin) return;
    try {
      const q = await api('/smileys/pending');
      setQueue(Array.isArray(q.smileys) ? q.smileys.map(serverSmileyToItem) : []);
    } catch {
      // ignore
    }
    if (isStaff) {
      try {
        const rq = await api('/smileys/requests');
        setAllRequests(Array.isArray(rq.requests) ? rq.requests : []);
      } catch {
        // ignore
      }
    }
  };

  useEffect(() => {
    void loadSecondary();
  }, []);
  useEffect(() => {
    void loadQueue();
  }, [isAdmin, isStaff]);

  const seasonal = useMemo(() => getSeasonalSmileys(), []);

  const galleryPool = tab === 'default' ? defaults : tab === 'user' ? uploads : favourites;
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return galleryPool;
    return galleryPool.filter((i) => i.name.toLowerCase().includes(q) || i.code.includes(q));
  }, [galleryPool, query]);
  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const page = Math.min(pages[tab], totalPages - 1);
  const paged = filtered.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);

  const setPage = (p: number) => {
    setPages((prev) => ({ ...prev, [tab]: Math.max(0, Math.min(totalPages - 1, p)) }));
  };
  const switchTab = (t: Tab) => {
    setTab(t);
    setQuery('');
  };
  const onSearch = (q: string) => {
    setQuery(q);
    setPages((prev) => ({ ...prev, [tab]: 0 }));
  };

  const copyCode = async (code: string) => {
    const text = `:${code}:`;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // clipboard unavailable — still show the code
    }
    setCopiedCode(code);
    toast(`Copied ${text} — paste it in a shout, forum post or message!`);
    setTimeout(() => setCopiedCode(''), 2000);
  };

  const onFile = async (f: File | null) => {
    setUpFile(f);
    setUpError('');
    setUpInfo('');
    if (!f) return;
    const check = await validateSmileyFile(f);
    if (!check.ok) {
      setUpError(check.error || 'Invalid image.');
      return;
    }
    setUpInfo(`${f.name} · ${check.width}x${check.height} px · ${(f.size / 1024).toFixed(1)} KB — OK`);
  };

  const submitUpload = async () => {
    if (!upFile || !upName.trim() || !upCode.trim()) {
      setUpError('Image, name and code are all required.');
      return;
    }
    setUploading(true);
    setUpError('');
    try {
      const res = await uploadSmiley({ name: upName.trim(), code: upCode.trim().toLowerCase(), file: upFile });
      setUpName('');
      setUpCode('');
      setUpFile(null);
      setUpInfo('');
      if (fileRef.current) fileRef.current.value = '';
      setTab('user');
      setPages((prev) => ({ ...prev, user: 0 }));
      await loadSecondary();
      toast(res.status === 'Approved' ? '🎉 Smiley live hoye geche!' : '✅ Uploaded! Admin approve korle live hobe.');
    } catch (e: any) {
      setUpError(e?.message || 'Upload failed.');
    } finally {
      setUploading(false);
    }
  };

  const submitRequest = async () => {
    if (reqText.trim().length < 3) return;
    try {
      await api('/smileys/requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: reqText.trim() }),
      });
      setReqText('');
      const rq = await api('/smileys/requests/mine');
      setMyRequests(Array.isArray(rq.requests) ? rq.requests : []);
      toast('✅ Request pathano hoyeche!');
    } catch (e: any) {
      toast(`❌ ${e?.message || 'Request failed.'}`);
    }
  };

  const tabs: { id: Tab; label: string; count: number }[] = [
    { id: 'default', label: 'Default', count: defaults.length },
    { id: 'user', label: 'User Uploads', count: uploads.length },
    { id: 'fav', label: '★ Favourites', count: favourites.length },
  ];

  return (
    <PageWrapper>
      {/* Hero */}
      <div className="rounded-2xl sm:rounded-[2rem] bg-gradient-to-r from-[#1e3a8a] to-[#2563eb] text-white px-4 sm:px-6 py-5 sm:py-6 mb-4 shadow-md">
        <h1 className="text-2xl sm:text-3xl font-black">😊 Smiley</h1>
        <p className="text-blue-100 text-sm sm:text-base mt-1">
          Shout, forum, inbox — sob jaygay smiley use koro! Code likhlei image dekhabe.
        </p>
        <div className="flex flex-wrap gap-2 mt-3">
          <span className="bg-white/15 border border-white/25 rounded-full px-3 py-1 text-xs font-bold">Mot Smiley: {defaults.length + uploads.length}</span>
          <span className="bg-white/15 border border-white/25 rounded-full px-3 py-1 text-xs font-bold">Default: {defaults.length}</span>
          <span className="bg-white/15 border border-white/25 rounded-full px-3 py-1 text-xs font-bold">User Uploads: {uploads.length}</span>
        </div>
      </div>

      {/* Seasonal banner */}
      {seasonal.season && seasonal.items.length > 0 && (
        <div className="bg-gradient-to-r from-amber-50 to-yellow-50 border border-amber-200 rounded-2xl px-4 py-3 mb-4">
          <p className="text-sm font-black text-amber-700">
            🌙 Seasonal: {seasonal.season === 'eid' ? 'Eid Samne' : 'Pohela Boishakh'}
          </p>
          <div className="flex flex-wrap gap-2 mt-2">
            {seasonal.items.map((s) => (
              <button
                key={s.code}
                onClick={() => copyCode(s.code)}
                title={`${s.name} :${s.code}:`}
                className="bg-white border border-amber-200 rounded-xl px-2 py-1 flex items-center gap-1.5 text-xs font-bold text-slate-700 hover:bg-amber-100"
              >
                <Face item={s} size={22} /> :{s.code}:
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Trending — NO title by user decision (list system, not cards) */}
      <ol aria-label="Trending this week" className="bg-white border border-[#cfe0f5] rounded-2xl divide-y divide-blue-50 mb-4 overflow-hidden">
        {trending.length === 0 ? (
          <li className="px-4 py-4 text-sm text-slate-400 text-center">Ei soptahe ekhono kono smiley use hoy ni.</li>
        ) : (
          trending.map((t, i) => {
            const item = getSmileyByCode(t.code);
            if (!item) return null;
            return (
              <li key={t.code} className="flex items-center gap-3 px-4 py-2.5">
                <span className={`w-8 h-8 shrink-0 rounded-full flex items-center justify-center text-sm font-black ${rankCircleClass(i + 1)}`}>
                  {i + 1}
                </span>
                <Face item={item} size={30} />
                <span className="flex-1 min-w-0">
                  <span className="block text-sm font-bold text-slate-800 truncate">{item.name}</span>
                  <span className="block text-xs text-slate-400 font-mono">:{item.code}:</span>
                </span>
                <span className="text-xs font-bold text-slate-500 shrink-0">Ei soptahe {t.count} bar use</span>
              </li>
            );
          })
        )}
      </ol>

      {/* Gallery */}
      <div className="bg-white border border-[#cfe0f5] rounded-2xl p-3 sm:p-4 mb-4">
        <div className="flex flex-wrap items-center gap-2 mb-3">
          <div className="flex gap-1">
            {tabs.map((t) => (
              <button
                key={t.id}
                onClick={() => switchTab(t.id)}
                aria-pressed={tab === t.id}
                className={`px-3 py-1.5 rounded-full text-xs sm:text-sm font-bold transition-all ${
                  tab === t.id ? 'bg-blue-600 text-white shadow' : 'bg-[#f0f7ff] text-slate-600 hover:bg-blue-100'
                }`}
              >
                {t.label} ({t.count})
              </button>
            ))}
          </div>
          <input
            value={query}
            onChange={(e) => onSearch(e.target.value)}
            placeholder="Search smileys..."
            className="flex-1 min-w-[140px] bg-[#f0f7ff] border border-[#cfe0f5] rounded-full px-3 h-9 text-sm outline-none focus:border-blue-400"
          />
        </div>
        {paged.length === 0 ? (
          <p className="text-center text-sm text-slate-400 py-8">
            {tab === 'fav' ? 'No favourites yet — tap ★ on a smiley to save it here.' : 'No smileys found.'}
          </p>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-5 gap-2 sm:gap-3">
            {paged.map((item) => (
              <div
                key={item.code}
                className="relative bg-[#f0f7ff] border border-[#cfe0f5] rounded-2xl p-3 flex flex-col items-center gap-1 hover:shadow-md hover:-translate-y-0.5 transition-all group"
              >
                <button
                  onClick={() => copyCode(item.code)}
                  title={`Copy :${item.code}:`}
                  className="flex flex-col items-center gap-1 w-full"
                >
                  <Face item={item} size={44} />
                  <span className="text-sm font-bold text-slate-800 text-center leading-tight">{item.name}</span>
                  <span className="text-xs text-slate-400 font-mono">:{item.code}:</span>
                  {item.isSystem && (
                    <span className="text-[10px] font-black bg-blue-100 text-blue-700 px-2 py-0.5 rounded-full">System</span>
                  )}
                  {item.status === 'Pending' && (
                    <span className="text-[10px] font-black bg-amber-100 text-amber-700 px-2 py-0.5 rounded-full">Pending</span>
                  )}
                </button>
                <div className="flex gap-1 mt-1">
                  <button
                    onClick={() => copyCode(item.code)}
                    className="text-[11px] font-bold bg-blue-600 text-white px-2.5 py-1 rounded-full active:scale-95"
                  >
                    {copiedCode === item.code ? 'Copied ✓' : 'Use'}
                  </button>
                  <button
                    onClick={async () => {
                      await toggleFavourite(item.code);
                      await refresh();
                    }}
                    aria-label={isFavourite(item.code) ? 'Remove from favourites' : 'Add to favourites'}
                    className={`text-sm px-2 py-1 rounded-full ${
                      isFavourite(item.code) ? 'text-amber-500' : 'text-slate-300 hover:text-amber-500'
                    }`}
                  >
                    ★
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
        <Pagination page={page} totalPages={totalPages} total={filtered.length} onPage={setPage} />
      </div>

      {/* Upload */}
      {user ? (
        canUpload ? (
          <div className="bg-white border border-[#cfe0f5] rounded-2xl p-4 mb-4">
            <h2 className="text-base font-black text-slate-800 mb-1">📤 Upload Smiley</h2>
            <p className="text-xs text-slate-500 mb-3">
              JPG / PNG / GIF only (animated GIF OK). Max 100 KB, max 128×128 px. No count limit.
              {isAdmin ? ' Admin upload — live immediately.' : ' Upload stays Pending until an Admin approves.'}
            </p>
            <div className="flex flex-col gap-2">
              <input
                ref={fileRef}
                type="file"
                accept="image/jpeg,image/png,image/gif"
                onChange={(e) => void onFile(e.target.files?.[0] || null)}
                className="text-sm text-slate-600 file:mr-2 file:py-2 file:px-3 file:rounded-full file:border-0 file:bg-blue-600 file:text-white file:text-xs file:font-bold"
              />
              {upInfo && <p className="text-xs text-emerald-600 font-bold">{upInfo}</p>}
              <input
                value={upName}
                onChange={(e) => setUpName(e.target.value)}
                placeholder="Smiley name (e.g. Good Morning)"
                maxLength={40}
                className="bg-[#f0f7ff] border border-[#cfe0f5] rounded-xl px-3 h-10 text-sm outline-none focus:border-blue-400"
              />
              <input
                value={upCode}
                onChange={(e) => setUpCode(e.target.value.toLowerCase().replace(/[^a-z0-9]/g, ''))}
                placeholder="code (2–10 lowercase letters/numbers, e.g. gm)"
                maxLength={10}
                className="bg-[#f0f7ff] border border-[#cfe0f5] rounded-xl px-3 h-10 text-sm outline-none focus:border-blue-400 font-mono"
              />
              {upError && <p className="text-xs text-red-600 font-bold">{upError}</p>}
              <button
                onClick={() => void submitUpload()}
                disabled={uploading || !upFile}
                className="bg-gradient-to-r from-blue-600 to-indigo-600 text-white font-black text-sm px-4 py-2.5 rounded-xl active:scale-95 transition-all disabled:opacity-40"
              >
                {uploading ? 'Uploading...' : 'Upload Smiley'}
              </button>
            </div>
          </div>
        ) : (
          <div className="bg-white border border-[#cfe0f5] rounded-2xl p-4 mb-4">
            <p className="text-sm text-slate-500">
              Smiley upload korte Premium, Moderator ba Admin hote hobe. Premium na thakle ekhono gallery theke smiley use korte parbe!
            </p>
          </div>
        )
      ) : (
        <div className="bg-white border border-[#cfe0f5] rounded-2xl p-4 mb-4">
          <p className="text-sm text-slate-500">Smiley upload korte login koro.</p>
        </div>
      )}

      {/* My Smileys */}
      {user && mySmileys.length > 0 && (
        <div className="bg-white border border-[#cfe0f5] rounded-2xl p-4 mb-4">
          <h2 className="text-base font-black text-slate-800 mb-3">My Smileys</h2>
          <div className="flex flex-col gap-2">
            {mySmileys.map((s) => (
              <div key={s.id || s.code} className="flex items-center gap-3 bg-[#f0f7ff] border border-[#cfe0f5] rounded-xl px-3 py-2">
                {s.src ? (
                  <img src={s.src} alt={`:${s.code}:`} width={30} height={30} className="object-contain" />
                ) : (
                  <span style={{ fontSize: 26 }}>🙂</span>
                )}
                <span className="flex-1 min-w-0">
                  <span className="block text-sm font-bold text-slate-800 truncate">{s.name}</span>
                  <span className="block text-xs text-slate-400 font-mono">:{s.code}:</span>
                  {s.status === 'Rejected' && s.rejectReason && (
                    <span className="block text-xs text-red-500">Rejected: {s.rejectReason}</span>
                  )}
                </span>
                <span
                  className={`text-[10px] font-black px-2 py-1 rounded-full shrink-0 ${
                    s.status === 'Approved'
                      ? 'bg-emerald-100 text-emerald-700'
                      : s.status === 'Rejected'
                        ? 'bg-red-100 text-red-700'
                        : 'bg-amber-100 text-amber-700'
                  }`}
                >
                  {s.status}
                </span>
                {s.status === 'Pending' && (
                  <button
                    onClick={async () => {
                      try {
                        await deleteSmiley(s.id);
                        await loadSecondary();
                        await refresh();
                        toast('🗑️ Smiley deleted.');
                      } catch (e: any) {
                        toast(`❌ ${e?.message || 'Delete failed.'}`);
                      }
                    }}
                    className="text-xs font-bold text-red-500 hover:text-red-700 shrink-0"
                  >
                    Delete
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Admin Approval Queue */}
      {isAdmin && queue.length > 0 && (
        <div className="bg-white border border-[#cfe0f5] rounded-2xl p-4 mb-4">
          <h2 className="text-base font-black text-slate-800 mb-3">Admin Approval Queue ({queue.length})</h2>
          <div className="flex flex-col gap-2">
            {queue.map((s) => (
              <div key={s.id || s.code} className="flex flex-col gap-2 bg-[#f0f7ff] border border-[#cfe0f5] rounded-xl px-3 py-2">
                <div className="flex items-center gap-3">
                  {s.src ? (
                    <img src={s.src} alt={`:${s.code}:`} width={30} height={30} className="object-contain" />
                  ) : (
                    <span style={{ fontSize: 26 }}>🙂</span>
                  )}
                  <span className="flex-1 min-w-0">
                    <span className="block text-sm font-bold text-slate-800 truncate">{s.name}</span>
                    <span className="block text-xs text-slate-400 font-mono">
                      :{s.code}: · by @{s.uploadedByUsername || s.uploadedByName || 'user'}
                    </span>
                  </span>
                  <button
                    onClick={async () => {
                      try {
                        await approveSmiley(s.id);
                        await loadQueue();
                        await refresh();
                        toast(`✅ :${s.code}: approved!`);
                      } catch (e: any) {
                        toast(`❌ ${e?.message || 'Approve failed.'}`);
                      }
                    }}
                    className="text-xs font-black bg-emerald-600 text-white px-3 py-1.5 rounded-full active:scale-95"
                  >
                    Approve
                  </button>
                  <button
                    onClick={() => {
                      setRejectingId(rejectingId === s.id ? '' : s.id);
                      setRejectReason('');
                    }}
                    className="text-xs font-black bg-red-600 text-white px-3 py-1.5 rounded-full active:scale-95"
                  >
                    Reject
                  </button>
                </div>
                {rejectingId === s.id && (
                  <div className="flex gap-2">
                    <input
                      value={rejectReason}
                      onChange={(e) => setRejectReason(e.target.value)}
                      placeholder="Reject reason (user will see this)"
                      className="flex-1 min-w-0 bg-white border border-[#cfe0f5] rounded-xl px-3 h-9 text-sm outline-none focus:border-red-400"
                    />
                    <button
                      onClick={async () => {
                        try {
                          await rejectSmiley(s.id, rejectReason);
                          setRejectingId('');
                          await loadQueue();
                          toast(`🚫 :${s.code}: rejected.`);
                        } catch (e: any) {
                          toast(`❌ ${e?.message || 'Reject failed.'}`);
                        }
                      }}
                      className="text-xs font-black bg-red-600 text-white px-3 py-1.5 rounded-full active:scale-95"
                    >
                      Confirm
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Smiley Request */}
      {user && (
        <div className="bg-white border border-[#cfe0f5] rounded-2xl p-4 mb-4">
          <h2 className="text-base font-black text-slate-800 mb-1">💡 Smiley Request</h2>
          <p className="text-xs text-slate-500 mb-3">Kon smiley chai? Request koro — admin/staff baniye debe.</p>
          <div className="flex gap-2">
            <input
              value={reqText}
              onChange={(e) => setReqText(e.target.value)}
              placeholder="e.g. Ekta cricket bat smiley chai"
              maxLength={120}
              className="flex-1 min-w-0 bg-[#f0f7ff] border border-[#cfe0f5] rounded-xl px-3 h-10 text-sm outline-none focus:border-blue-400"
            />
            <button
              onClick={() => void submitRequest()}
              disabled={reqText.trim().length < 3}
              className="bg-blue-600 text-white font-black text-sm px-4 rounded-xl active:scale-95 disabled:opacity-40"
            >
              Request
            </button>
          </div>
          {myRequests.length > 0 && (
            <div className="mt-3 flex flex-col gap-1.5">
              {myRequests.slice(0, 5).map((r) => (
                <div key={r.id} className="flex items-center gap-2 text-sm">
                  <span className="flex-1 truncate text-slate-700">{r.text}</span>
                  <span
                    className={`text-[10px] font-black px-2 py-0.5 rounded-full ${
                      r.status === 'Fulfilled'
                        ? 'bg-emerald-100 text-emerald-700'
                        : r.status === 'Rejected'
                          ? 'bg-red-100 text-red-700'
                          : 'bg-amber-100 text-amber-700'
                    }`}
                  >
                    {r.status}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Requests queue for staff */}
      {isStaff && allRequests.filter((r) => r.status === 'Pending').length > 0 && (
        <div className="bg-white border border-[#cfe0f5] rounded-2xl p-4 mb-4">
          <h2 className="text-base font-black text-slate-800 mb-3">Smiley Requests — Pending</h2>
          <div className="flex flex-col gap-2">
            {allRequests
              .filter((r) => r.status === 'Pending')
              .map((r) => (
                <div key={r.id} className="flex flex-col gap-2 bg-[#f0f7ff] border border-[#cfe0f5] rounded-xl px-3 py-2">
                  <div className="flex items-center gap-2">
                    <span className="flex-1 text-sm text-slate-700">{r.text}</span>
                    <span className="text-xs text-slate-400">@{r.username || 'user'}</span>
                  </div>
                  {reqActionId === r.id ? (
                    <div className="flex gap-2">
                      <input
                        value={reqNote}
                        onChange={(e) => setReqNote(e.target.value)}
                        placeholder="Note (optional)"
                        className="flex-1 min-w-0 bg-white border border-[#cfe0f5] rounded-xl px-3 h-9 text-sm outline-none"
                      />
                      <button
                        onClick={async () => {
                          try {
                            await api(`/smileys/requests/${r.id}`, {
                              method: 'PATCH',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({ status: 'Fulfilled', note: reqNote }),
                            });
                            setReqActionId('');
                            setReqNote('');
                            await loadQueue();
                            toast('✅ Request fulfilled!');
                          } catch (e: any) {
                            toast(`❌ ${e?.message || 'Update failed.'}`);
                          }
                        }}
                        className="text-xs font-black bg-emerald-600 text-white px-3 py-1.5 rounded-full"
                      >
                        Fulfill
                      </button>
                      <button
                        onClick={async () => {
                          try {
                            await api(`/smileys/requests/${r.id}`, {
                              method: 'PATCH',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({ status: 'Rejected', note: reqNote }),
                            });
                            setReqActionId('');
                            setReqNote('');
                            await loadQueue();
                            toast('🚫 Request rejected.');
                          } catch (e: any) {
                            toast(`❌ ${e?.message || 'Update failed.'}`);
                          }
                        }}
                        className="text-xs font-black bg-red-600 text-white px-3 py-1.5 rounded-full"
                      >
                        Reject
                      </button>
                    </div>
                  ) : (
                    <button
                      onClick={() => {
                        setReqActionId(r.id);
                        setReqNote('');
                      }}
                      className="self-start text-xs font-bold text-blue-600 hover:text-blue-800"
                    >
                      Decide →
                    </button>
                  )}
                </div>
              ))}
          </div>
        </div>
      )}

      {/* Top Creator Leaderboard */}
      {leaders.length > 0 && (
        <div className="bg-white border border-[#cfe0f5] rounded-2xl p-4 mb-4">
          <h2 className="text-base font-black text-slate-800 mb-3">🏆 Top Creators</h2>
          <ol className="flex flex-col gap-2">
            {leaders.map((l, i) => (
              <li key={l.username} className="flex items-center gap-3">
                <span className={`w-8 h-8 shrink-0 rounded-full flex items-center justify-center text-sm font-black ${rankCircleClass(i + 1)}`}>
                  {i + 1}
                </span>
                <span className="flex-1 text-sm font-bold text-slate-800 truncate">@{l.username}</span>
                <span className="text-xs font-bold text-slate-500">
                  {l.totalUses} bar use · {l.smileys} ta smiley
                </span>
              </li>
            ))}
          </ol>
        </div>
      )}
    </PageWrapper>
  );
};

export default Smiley;

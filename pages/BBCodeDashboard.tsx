import { avatarSrc, defaultAvatarUrl } from '../utils/defaultAvatar';
import React, { useState, useEffect } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { BBCodeParser } from '../components/BBCodeParser';
import { API_BASE, getAuthHeaders } from '../services/mongoService';
import { triggerToast } from '../components/NotificationToast';

// Real categories: the tag stored on the post (the BB editor's
// category selector writes exactly these tags). Extra tags that exist
// on real posts also become filter chips below.
export const BB_CATEGORIES = [
  { id: 'all', label: 'All Posts' },
  { id: 'shout', label: 'Shouts' },
  { id: 'announcement', label: 'Announcements' },
  { id: 'forum', label: 'Forum' },
];

const BBCodeDashboard: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const session = (() => { try { return JSON.parse(localStorage.getItem('user_session') || 'null'); } catch { return null; } })();
  const isAdmin = session?.role === 'admin';
  const [posts, setPosts] = useState<any[]>([]);
  const [myUnpublished, setMyUnpublished] = useState<any[]>([]);
  const [pendingQueue, setPendingQueue] = useState<any[]>([]);
  const [reviewBusy, setReviewBusy] = useState<string | null>(null);
  const [reviewMessage, setReviewMessage] = useState('');
  const [reviewError, setReviewError] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [filter, setFilter] = useState('all');
  const [likeBusy, setLikeBusy] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setLoadError('');
    try {
      const res = await fetch(`${API_BASE}/blog`, { headers: getAuthHeaders() });
      if (!res.ok) throw new Error('load failed');
      const data = await res.json();
      const all = Array.isArray(data) ? data : [];
      // The feed is published posts only. Pending/rejected posts are
      // never shown as public: the author sees their own status below,
      // and admins get the approval queue (the server only returns
      // other members' unpublished posts to admins).
      setPosts(all.filter((p: any) => !p.status || p.status === 'published'));
      setMyUnpublished(all.filter((p: any) => ['pending', 'rejected'].includes(p.status) && p.authorId === session?.id));
      setPendingQueue(isAdmin ? all.filter((p: any) => p.status === 'pending' && p.authorId !== session?.id) : []);
    } catch (e) {
      setLoadError('Could not load posts. Check your connection and retry.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  const reviewPost = async (post: any, action: 'approve' | 'reject') => {
    if (reviewBusy) return;
    setReviewBusy(post.id);
    setReviewMessage('');
    setReviewError('');
    try {
      const res = await fetch(`${API_BASE}/blog/${post.id}/review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        body: JSON.stringify({ action }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not save the review. Please try again.');
      setReviewMessage(data.message || (action === 'approve' ? 'Approved. The post is now published.' : 'Rejected.'));
      await load();
    } catch (e: any) {
      setReviewError(e?.message || 'Could not save the review. Please try again.');
    } finally {
      setReviewBusy(null);
    }
  };

  const extraTags = [...new Set(posts.flatMap(p => (p.tags || []) as string[]))]
    .filter(t => !BB_CATEGORIES.some(c => c.id === t));
  const categories = [
    ...BB_CATEGORIES,
    ...extraTags.map(t => ({ id: t, label: t.charAt(0).toUpperCase() + t.slice(1) })),
  ];
  const filtered = filter === 'all' ? posts : posts.filter(p => (p.tags || []).includes(filter));

  const toggleLike = async (post: any) => {
    if (likeBusy) return;
    setLikeBusy(post.id);
    try {
      const res = await fetch(`${API_BASE}/blog/${post.id}/like`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        body: '{}',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Like failed');
      setPosts(prev => prev.map(p => p.id === post.id ? { ...p, likes: data.likes, likedByMe: data.liked } : p));
    } catch (e: any) {
      triggerToast({
        id: 'bb-like-fail-' + Date.now(), senderId: 'system', senderName: 'BB Dashboard',
        senderAvatar: '', type: 'SYSTEM', message: e?.message || 'Could not save your like. Try again.',
        timestamp: Date.now(), isRead: false,
      } as any);
    } finally {
      setLikeBusy(null);
    }
  };

  const sharePost = async (post: any) => {
    const url = `${window.location.origin}/blog/view/${post.id}`;
    try {
      await navigator.clipboard.writeText(url);
    } catch (e) {
      const ta = document.createElement('textarea');
      ta.value = url;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    setCopiedId(post.id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  return (
    <div className="min-h-screen bg-[#f0f7ff] pb-4 sm:pb-24 font-inter overflow-x-hidden">
      <header className="relative overflow-hidden bg-gradient-to-br from-[#1e3a8a] via-[#2563eb] to-[#1d4ed8] text-white p-4 sm:p-6 pb-16 sm:pb-20 rounded-b-[3.5rem] shadow-2xl">
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_60%_0%,_#2563eb33,_transparent_70%)]" />
        <div className="absolute bottom-0 left-0 right-0 h-12 bg-gradient-to-t from-[#f0f7ff] to-transparent" />
        <div className="absolute top-8 right-4 w-24 h-24 bg-blue-600/10 rounded-full blur-3xl" />
        <div className="relative z-10 flex justify-between items-center flex-wrap gap-2">
          <button onClick={() => navigate('/apps')} className="p-3 bg-black/20 rounded-2xl active:scale-90 border border-[#cfe0f5] backdrop-blur-sm">
            <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M15 19l-7-7 7-7"/></svg>
          </button>
          <div className="text-center">
            <h1 className="text-xl sm:text-2xl font-black italic tracking-tighter">BB DASHBOARD</h1>
            <p className="text-sm font-black uppercase tracking-widest text-blue-100">Formatted Social Feed</p>
          </div>
          <button onClick={() => navigate('/bb-editor')} className="p-3 bg-black/20 rounded-2xl border border-[#cfe0f5] backdrop-blur-sm active:scale-90 transition-all">✍️</button>
        </div>
      </header>

      <div className="px-5 -mt-6 space-y-3 sm:space-y-6 relative z-10">
        {(location.state as any)?.bbMessage && (
          <p className="bg-emerald-50 border border-emerald-200 text-emerald-700 text-sm font-bold rounded-2xl px-4 py-3">{(location.state as any).bbMessage}</p>
        )}
        {reviewMessage && <p className="bg-emerald-50 border border-emerald-200 text-emerald-700 text-sm font-bold rounded-2xl px-4 py-3">{reviewMessage}</p>}
        {reviewError && <p className="bg-rose-50 border border-rose-200 text-rose-700 text-sm font-bold rounded-2xl px-4 py-3">{reviewError}</p>}
        {myUnpublished.length > 0 && (
          <div className="bg-amber-50 border border-amber-200 rounded-[2rem] p-4 sm:p-6 space-y-3">
            <h2 className="text-sm font-black uppercase tracking-widest text-amber-800">Your posts awaiting approval</h2>
            {myUnpublished.map((post) => (
              <div key={post.id} className="bg-white rounded-2xl border border-amber-200 p-4">
                <p className="text-sm font-black text-slate-900">{post.title}</p>
                <p className="text-sm font-bold text-amber-700 mt-1">
                  {post.status === 'pending'
                    ? 'Pending approval — saved, but not public yet. An admin will approve or reject it.'
                    : 'Rejected by an admin — not public. You can edit and resubmit it from the Blog page.'}
                </p>
              </div>
            ))}
          </div>
        )}
        {isAdmin && pendingQueue.length > 0 && (
          <div className="bg-white border border-amber-300 rounded-[2rem] p-4 sm:p-6 space-y-3 shadow-md">
            <h2 className="text-sm font-black uppercase tracking-widest text-amber-800">Pending approval ({pendingQueue.length})</h2>
            <p className="text-xs font-bold text-slate-500">Member announcements waiting for review. Approving publishes the post; rejecting keeps it saved for the author as rejected.</p>
            {pendingQueue.map((post) => (
              <div key={post.id} className="bg-amber-50 rounded-2xl border border-amber-200 p-4 space-y-2">
                <p className="text-sm font-black text-slate-900">{post.title} <span className="text-slate-500 font-bold">by {post.authorName || post.authorId}</span></p>
                <div className="bg-white p-3 rounded-xl border border-[#cfe0f5] text-[13px] text-slate-700 overflow-hidden"><BBCodeParser rawText={post.content} /></div>
                <div className="flex gap-2">
                  <button onClick={() => reviewPost(post, 'approve')} disabled={reviewBusy === post.id} className="bg-emerald-600 text-white font-black text-sm px-5 py-2.5 min-h-[44px] rounded-xl disabled:opacity-50">Approve</button>
                  <button onClick={() => reviewPost(post, 'reject')} disabled={reviewBusy === post.id} className="bg-white text-red-600 border border-red-200 font-black text-sm px-5 py-2.5 min-h-[44px] rounded-xl disabled:opacity-50">Reject</button>
                </div>
              </div>
            ))}
          </div>
        )}
        <div className="flex flex-wrap gap-3 overflow-x-auto pb-2 no-scrollbar">
          {categories.map((cat) => (
            <button key={cat.id} onClick={() => setFilter(cat.id)}
              className={`whitespace-nowrap px-3 sm:px-6 py-3 min-h-[44px] rounded-2xl text-xs sm:text-sm font-black uppercase tracking-widest transition-all ${filter === cat.id ? 'bg-[#2563eb] text-white shadow-xl shadow-blue-900/30' : 'bg-white text-slate-500 border border-[#cfe0f5]'}`}>
              {cat.label}
            </button>
          ))}
        </div>

        <AnimatePresence>
          {loading ? (
            <div className="py-10 sm:py-20 text-center"><div className="w-10 h-10 border-4 border-blue-600 border-t-transparent rounded-full animate-spin mx-auto"></div></div>
          ) : loadError ? (
            <div className="bg-white rounded-[2.5rem] p-4 sm:p-6 sm:p-12 text-center border border-red-200">
              <p className="text-sm font-bold text-red-600">{loadError}</p>
              <button onClick={load} className="mt-4 bg-[#2563eb] text-white font-black text-sm px-6 py-3 min-h-[44px] rounded-xl">Retry</button>
            </div>
          ) : filtered.length === 0 ? (
            <div className="bg-white rounded-[2.5rem] p-4 sm:p-6 sm:p-12 text-center border border-[#cfe0f5]">
              <p className="text-xs sm:text-sm font-black text-slate-500 uppercase tracking-widest">No posts yet. Create one!</p>
            </div>
          ) : (
            filtered.map((post) => (
              <motion.div key={post.id} initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }}
                className="bg-white rounded-[2.5rem] p-4 sm:p-6 border border-[#cfe0f5] shadow-md hover:border-blue-500/30 transition-all">
                <div className="flex flex-wrap items-center gap-4 mb-5">
                  <img src={avatarSrc(post.authorAvatar)} className="w-12 h-12 rounded-2xl border-2 border-blue-500/30 object-cover" alt="" />
                  <div className="flex-1">
                    <div className="flex justify-between items-start">
                      <h3 className="text-sm font-black text-slate-900">{post.authorName || post.author}</h3>
                      <span className={`text-sm font-black px-2 py-0.5 rounded-full uppercase tracking-widest ${(post.tags || []).includes('announcement') ? 'bg-amber-500/10 text-amber-600' : 'bg-blue-500/10 text-blue-600'}`}>
                        {post.tags?.[0] || 'post'}
                      </span>
                    </div>
                    <p className="text-sm font-bold text-gray-500 uppercase tracking-tighter">
                      {new Date(post.publishedAt || post.createdAt || post.timestamp).toLocaleString([], { hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'short' })}
                    </p>
                  </div>
                </div>

                {post.title && <h2 className="text-base font-black text-slate-700 mb-3">{post.title}</h2>}

                <div className="bg-white p-5 rounded-2xl border border-[#cfe0f5] text-[13px] text-slate-700 leading-relaxed overflow-hidden">
                  <BBCodeParser rawText={post.content} />
                </div>

                <div className="flex justify-between items-center mt-6 pt-4 border-t border-[#cfe0f5]">
                  <div className="flex flex-wrap items-center gap-4">
                    <button onClick={() => toggleLike(post)} disabled={likeBusy === post.id}
                      aria-pressed={!!post.likedByMe}
                      className={`flex items-center gap-1.5 min-h-[44px] px-2 rounded-xl transition-colors disabled:opacity-50 ${post.likedByMe ? 'text-blue-700 bg-blue-50' : 'text-slate-500 hover:text-blue-600'}`}>
                      <span className="text-lg">👍</span>
                      <span className="text-xs sm:text-sm font-black">{post.likes || 0}</span>
                    </button>
                    <span className="flex items-center gap-1.5 text-slate-500" title="Views">
                      <span className="text-lg">👁️</span>
                      <span className="text-xs sm:text-sm font-black">{post.views || 0}</span>
                    </span>
                  </div>
                  <button onClick={() => sharePost(post)} className="text-xs sm:text-sm font-black text-blue-600 uppercase tracking-widest hover:text-blue-700 transition-colors min-h-[44px] px-2">
                    {copiedId === post.id ? 'Link copied ✓' : 'Share 🔗'}
                  </button>
                </div>
              </motion.div>
            ))
          )}
        </AnimatePresence>
      </div>

      <button onClick={() => navigate('/bb-editor')}
        className="fixed bottom-28 md:bottom-8 right-6 md:right-8 w-16 h-16 bg-[#2563eb] text-white rounded-[2rem] shadow-2xl shadow-blue-900/40 flex items-center justify-center text-2xl active:scale-90 transition-transform z-50 border border-white/10">
        ✍️
      </button>
    </div>
  );
};

export default BBCodeDashboard;


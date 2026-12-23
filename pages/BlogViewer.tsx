import React, { useState, useEffect } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { API_BASE, getAuthHeaders } from '../services/mongoService';
import { BBCodeParser } from '../components/BBCodeParser';

const BlogViewer: React.FC = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const session = JSON.parse(localStorage.getItem('user_session') || 'null');
  const [post, setPost] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (!id) return;
    (async () => {
      try {
        const r = await fetch(`${API_BASE}/blog/${id}`, { headers: getAuthHeaders() });
        if (r.ok) setPost(await r.json());
        else if (r.status !== 404) { const e = await r.json().catch(() => ({})); setError(e.error || 'Could not load this post.'); }
      } catch (e: any) { setError(e.message || 'Could not load this post.'); }
      finally { setLoading(false); }
    })();
  }, [id]);

  if (loading) return <div className="min-h-screen bg-[#f0f7ff] flex items-center justify-center overflow-x-hidden"><div className="w-10 h-10 border-2 border-blue-500/30 border-t-blue-500 rounded-full animate-spin" /></div>;
  if (!post) return (
    <div className="min-h-screen bg-[#f0f7ff] p-4 sm:p-6 overflow-x-hidden">
      <div className="max-w-full max-w-3xl mx-auto px-4 sm:px-6 mx-auto text-center py-10 sm:py-20 text-slate-600">
        <p className="text-5xl mb-4">📝</p>
        <p className="font-bold">Post not found</p>
        <button onClick={() => navigate('/blog')} className="pf-btn pf-btn-primary mt-4">Back to Blog</button>
      </div>
      <style>{pfStyles}</style>
    </div>
  );

  const isOwner = session?.id === post.authorId;
  const canManage = isOwner || session?.role === 'admin';

  const handleDelete = async () => {
    if (!window.confirm('Delete this blog post? This cannot be undone.')) return;
    setDeleting(true);
    setError('');
    try {
      const r = await fetch(`${API_BASE}/blog/${post.id}`, { method: 'DELETE', headers: getAuthHeaders() });
      if (r.ok) navigate('/blog');
      else { const e = await r.json().catch(() => ({})); setError(e.error || 'Delete failed.'); }
    } catch (e: any) { setError(e.message || 'Delete failed.'); }
    finally { setDeleting(false); }
  };

  return (
    <div className="min-h-screen bg-[#f0f7ff] p-4 sm:p-6 overflow-x-hidden">
      <div className="max-w-full max-w-3xl mx-auto px-4 sm:px-6 mx-auto">
        <button onClick={() => navigate('/blog')} className="pf-btn pf-btn-ghost mb-4">← Back to Blog</button>
        {error && <div className="text-sm text-center mb-4 font-bold text-red-600">{error}</div>}

        <div className="pf-card p-4 sm:p-6">
          <div className="flex flex-wrap items-center gap-3 mb-4">
            <img src={post.authorAvatar} className="w-12 h-12 rounded-full object-cover border-2 border-blue-500/30" alt="" />
            <div>
              <p className="text-sm font-bold text-slate-900">{post.authorName}</p>
              <p className="text-xs sm:text-sm text-slate-600">{new Date(post.publishedAt || post.createdAt).toLocaleDateString()} · {post.views || 0} views{post.status === 'draft' && <span className="ml-2 px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-700 font-bold">Draft — only you and admins can see this</span>}{post.status === 'pending' && <span className="ml-2 px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-700 font-bold">Pending approval — saved, not public yet</span>}{post.status === 'rejected' && <span className="ml-2 px-2 py-0.5 rounded-full bg-red-500/10 text-red-700 font-bold">Rejected by an admin — not public</span>}</p>
            </div>
          </div>

          <h1 className="text-2xl sm:text-3xl font-black text-[#1e3a8a] mb-4 line-clamp-3">{post.title}</h1>

          {post.tags?.length > 0 && (
            <div className="flex flex-wrap gap-2 mb-4">
              {post.tags.map((tag: string) => (
                <span key={tag} className="text-xs sm:text-sm text-blue-600 px-2 py-1 rounded-full bg-blue-500/10">#{tag}</span>
              ))}
            </div>
          )}

          <div className="max-w-none text-sm text-slate-700 leading-relaxed break-words">
            <BBCodeParser rawText={post.content || ''} />
          </div>

          <div className="flex flex-wrap items-center gap-3 mt-6 pt-4 border-t border-[#cfe0f5]">
            {canManage && (
              <>
                <Link to={`/blog/edit/${post.id}`} className="pf-btn pf-btn-ghost">✏️ Edit</Link>
                <button onClick={handleDelete} disabled={deleting} className="pf-btn pf-btn-danger">{deleting ? 'Deleting...' : '🗑️ Delete'}</button>
              </>
            )}
          </div>
        </div>
      </div>
      <style>{pfStyles}</style>
    </div>
  );
};

const pfStyles = `
  .pf-card { background:#ffffff; border:1px solid #cfe0f5; border-radius:20px; transition:all .3s; }
  .pf-card:hover { border-color:rgba(37, 99, 235,0.15); }
  .pf-btn { padding:8px 20px; border-radius:12px; font-weight:700; font-size:0.75rem; border:none; cursor:pointer; transition:all .3s; }
  .pf-btn-primary { background:linear-gradient(135deg,#2563eb,#2563eb); color:#fff; }
  .pf-btn-primary:hover { transform:translateY(-1px); box-shadow:0 8px 25px rgba(37, 99, 235,0.3); }
  .pf-btn-ghost { background:#eff6ff; color:#2563eb; border:1px solid #93c5fd; }
  .pf-btn-danger { background:#fff1f2; color:#e11d48; border:1px solid #fecdd3; }
`;

export default BlogViewer;


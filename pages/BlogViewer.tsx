import React, { useState, useEffect } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { API_BASE } from '../services/mongoService';

const BlogViewer: React.FC = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const session = JSON.parse(localStorage.getItem('user_session') || 'null');
  const [post, setPost] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!id) return;
    (async () => {
      try {
        const r = await fetch(`${API_BASE}/blog/${id}`);
        if (r.ok) setPost(await r.json());
      } catch (e) { console.warn(e); }
      finally { setLoading(false); }
    })();
  }, [id]);

  if (loading) return <div className="min-h-screen bg-[#f0f7ff] flex items-center justify-center overflow-x-hidden"><div className="w-10 h-10 border-2 border-blue-500/30 border-t-blue-500 rounded-full animate-spin" /></div>;
  if (!post) return (
    <div className="min-h-screen bg-gradient-to-b from-[#f0f7ff] via-[#f0f7ff] to-[#f0f7ff] p-4 sm:p-6 overflow-x-hidden">
      <div className="max-w-full max-w-3xl mx-auto px-4 sm:px-6 mx-auto text-center py-20 text-slate-900/60">
        <p className="text-5xl mb-4">📝</p>
        <p className="font-bold">Post not found</p>
        <button onClick={() => navigate('/blog')} className="pf-btn pf-btn-primary mt-4">Back to Blog</button>
      </div>
      <style>{pfStyles}</style>
    </div>
  );

  return (
    <div className="min-h-screen bg-gradient-to-b from-[#f0f7ff] via-[#f0f7ff] to-[#f0f7ff] p-4 sm:p-6 overflow-x-hidden">
      <div className="max-w-full max-w-3xl mx-auto px-4 sm:px-6 mx-auto">
        <button onClick={() => navigate('/blog')} className="pf-btn pf-btn-ghost mb-4">← Back to Blog</button>

        <div className="pf-card p-4 sm:p-6">
          <div className="flex flex-wrap items-center gap-3 mb-4">
            <img src={post.authorAvatar} className="w-12 h-12 rounded-full object-cover border-2 border-blue-500/30" alt="" />
            <div>
              <p className="text-sm font-bold text-slate-900">{post.authorName}</p>
              <p className="text-xs sm:text-sm text-slate-900/60">{new Date(post.publishedAt).toLocaleDateString()} · {post.views || 0} views</p>
            </div>
          </div>

          <h1 className="text-3xl font-black text-slate-900 mb-4">{post.title}</h1>

          {post.tags?.length > 0 && (
            <div className="flex flex-wrap gap-2 mb-4">
              {post.tags.map((tag: string) => (
                <span key={tag} className="text-xs sm:text-sm text-blue-600 px-2 py-1 rounded-full bg-blue-500/10">#{tag}</span>
              ))}
            </div>
          )}

          <div className="prose prose-invert max-w-none text-sm text-slate-900/70 leading-relaxed whitespace-pre-wrap">
            {post.content}
          </div>

          <div className="flex flex-wrap items-center gap-3 mt-6 pt-4 border-t border-[#cfe0f5]">
            {session?.id === post.authorId && (
              <Link to={`/blog/edit/${post.id}`} className="pf-btn pf-btn-ghost">✏️ Edit</Link>
            )}
          </div>
        </div>
      </div>
      <style>{pfStyles}</style>
    </div>
  );
};

const pfStyles = `
  .pf-card { background:#ffffff; border:1px solid rgba(37, 99, 235,0.06); border-radius:20px; transition:all .3s; }
  .pf-card:hover { border-color:rgba(37, 99, 235,0.15); }
  .pf-btn { padding:8px 20px; border-radius:12px; font-weight:700; font-size:0.75rem; border:none; cursor:pointer; transition:all .3s; }
  .pf-btn-primary { background:linear-gradient(135deg,#2563eb,#2563eb); color:#fff; }
  .pf-btn-primary:hover { transform:translateY(-1px); box-shadow:0 8px 25px rgba(37, 99, 235,0.3); }
  .pf-btn-ghost { background:rgba(37, 99, 235,0.05); color:#93c5fd; border:1px solid rgba(37, 99, 235,0.2); }
`;

export default BlogViewer;


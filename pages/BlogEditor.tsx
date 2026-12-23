import React, { useState, useEffect } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { API_BASE, getAuthHeaders } from '../services/mongoService';

const BlogEditor: React.FC = () => {
  const navigate = useNavigate();
  const { id } = useParams();
  const session = JSON.parse(localStorage.getItem('user_session') || 'null');
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [tags, setTags] = useState('');
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(!!id);
  const [msg, setMsg] = useState('');
  const [status, setStatus] = useState<'published' | 'draft'>('published');

  useEffect(() => {
    if (!id) return;
    (async () => {
      try {
        const r = await fetch(`${API_BASE}/blog/${id}`, { headers: getAuthHeaders() });
        if (r.ok) {
          const p = await r.json();
          setTitle(p.title || '');
          setContent(p.content || '');
          setTags((p.tags || []).join(', '));
          setStatus(p.status === 'draft' ? 'draft' : 'published');
        } else {
          const e = await r.json().catch(() => ({}));
          setMsg('❌ ' + (e.error || 'Post not found, or it is not yours to edit.'));
        }
      } catch (e: any) { setMsg('❌ ' + (e.message || 'Could not load this post.')); }
      finally { setLoading(false); }
    })();
  }, [id]);

  const handleSave = async (saveStatus: 'published' | 'draft') => {
    if (!title || !content || !session) return;
    setSaving(true);
    setMsg('');
    try {
      const body = { title, content, status: saveStatus, tags: tags.split(',').map(t => t.trim()).filter(Boolean) };
      if (id) {
        const r = await fetch(`${API_BASE}/blog/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', ...getAuthHeaders() }, body: JSON.stringify(body) });
        const d = await r.json().catch(() => ({}));
        if (r.ok) { setStatus(d.post?.status === 'draft' ? 'draft' : 'published'); setMsg('✅ ' + (d.message || (saveStatus === 'draft' ? 'Draft saved!' : 'Updated!'))); setTimeout(() => navigate('/blog'), 1500); }
        else { setMsg('❌ ' + (d.error || 'Failed')); }
      } else {
        const r = await fetch(`${API_BASE}/blog`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...getAuthHeaders() }, body: JSON.stringify(body) });
        const d = await r.json().catch(() => ({}));
        if (r.ok && d.post?.id) { setMsg('✅ ' + (d.message || 'Published. Your post is now live.')); setTimeout(() => navigate('/blog'), 1500); }
        else { setMsg('❌ ' + (d.error || 'Publishing failed. Your text is still here — please try again.')); }
      }
    } catch (e: any) { setMsg('❌ ' + e.message); }
    finally { setSaving(false); }
  };

  if (loading) return <div className="min-h-screen bg-[#f0f7ff] flex items-center justify-center overflow-x-hidden"><div className="w-10 h-10 border-2 border-blue-500/30 border-t-blue-500 rounded-full animate-spin" /></div>;

  return (
    <div className="min-h-screen bg-[#f0f7ff] p-4 sm:p-6 overflow-x-hidden">
      <div className="max-w-full max-w-3xl mx-auto px-4 sm:px-6 mx-auto">
        <div className="flex items-center justify-between mb-6">
          <h1 className="text-xl sm:text-2xl font-black text-[#1e3a8a]">{id ? '✏️ Edit Post' : '📝 New Blog Post'}</h1>
          <button onClick={() => navigate('/blog')} className="pf-btn pf-btn-ghost">Back</button>
        </div>
        {msg && <div className="text-sm text-center mb-4 font-bold text-slate-900/80">{msg}</div>}
        <div className="pf-card p-4 sm:p-6 space-y-4">
          <input className="pf-input w-full text-lg" placeholder="Post title..." value={title} onChange={e => setTitle(e.target.value)} />
          <textarea className="pf-input w-full min-h-[180px] sm:min-h-[300px] resize-y" placeholder="Write your content here (BBCode supported)..." value={content} onChange={e => setContent(e.target.value)} />
          <input className="pf-input w-full" placeholder="Tags (comma separated: tech, gaming, news)" value={tags} onChange={e => setTags(e.target.value)} />
          <div className="flex flex-wrap gap-3">
            <button onClick={() => handleSave('draft')} disabled={saving || !title || !content} className="pf-btn pf-btn-ghost flex-1 min-h-[44px]">{saving ? 'Saving...' : 'Save Draft'}</button>
            <button onClick={() => handleSave('published')} disabled={saving || !title || !content} className="pf-btn pf-btn-primary flex-1 min-h-[44px]">{saving ? 'Saving...' : id && status === 'published' ? 'Update Post' : 'Publish'}</button>
          </div>
          <p className="text-xs text-slate-500">Drafts are visible only to you and admins until you publish.</p>
        </div>
      </div>
      <style>{pfStyles}</style>
    </div>
  );
};

const pfStyles = `
  .pf-card { background:#ffffff; border:1px solid #cfe0f5; border-radius:20px; transition:all .3s; }
  .pf-input { background:#ffffff; border:1px solid #cfe0f5; border-radius:12px; padding:10px 14px; color:#1e293b; font-size:0.85rem; outline:none; transition:all .3s; }
  .pf-input:focus { border-color:#2563eb; }
  .pf-btn { padding:8px 20px; border-radius:12px; font-weight:700; font-size:0.75rem; border:none; cursor:pointer; transition:all .3s; }
  .pf-btn-primary { background:linear-gradient(135deg,#2563eb,#2563eb); color:#fff; }
  .pf-btn-primary:hover { transform:translateY(-1px); box-shadow:0 8px 25px rgba(37, 99, 235,0.3); }
  .pf-btn-ghost { background:#eff6ff; color:#2563eb; border:1px solid #93c5fd; }
`;

export default BlogEditor;


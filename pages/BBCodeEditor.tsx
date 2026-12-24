import React, { useState, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { BBCodeParser } from '../components/BBCodeParser';
import { API_BASE, getAuthHeaders } from '../services/mongoService';
import { BB_CATEGORIES } from './BBCodeDashboard';

const BBCodeEditor: React.FC = () => {
  const navigate = useNavigate();
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [previewMode, setPreviewMode] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [category, setCategory] = useState('shout');
  const [publishError, setPublishError] = useState('');
  const [publishMessage, setPublishMessage] = useState('');
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const insertTag = (tag: string, placeholder: string = '', isClosed: boolean = true) => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const selectedText = content.substring(start, end);
    const textToInsert = isClosed ? `[${tag}]${selectedText || placeholder}[/${tag}]` : `[${tag}]`;
    setContent(content.substring(0, start) + textToInsert + content.substring(end));
    setTimeout(() => { textarea.focus(); textarea.setSelectionRange(start + textToInsert.length, start + textToInsert.length); }, 0);
  };

  const insertColor = () => {
    const color = prompt('Enter HEX color (e.g. #2563eb):', '#2563eb');
    if (color) insertTag(`color=${color}`);
  };

  const handlePublish = async () => {
    if (!content.trim() || publishing) return;
    setPublishing(true);
    setPublishError('');
    setPublishMessage('');
    try {
      // Author comes from the login token on the server; the chosen
      // category is stored as the post tag the dashboard filters by.
      // Any logged-in member can publish: normal posts go live at
      // once, and a non-admin announcement is saved as pending for
      // admin approval. Either way the server returns the saved post
      // and its status — nothing is silently lost.
      const res = await fetch(`${API_BASE}/blog`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        body: JSON.stringify({
          title: title.trim() || 'Untitled BBCode Post',
          content,
          tags: [category]
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.post || !data.post.id) {
        throw new Error(data.error || 'Publishing failed. Your text is still here — please try again.');
      }
      if (data.post.status === 'pending') {
        // Saved, but not public yet: say so clearly, clear the editor
        // so it is not submitted twice, and stay here (the dashboard
        // feed only shows published posts).
        setPublishMessage(data.message || 'Saved. Your announcement is waiting for admin approval and is not public yet. You can see its status on the BB Dashboard.');
        setTitle('');
        setContent('');
        return;
      }
      navigate('/bb-dashboard', { state: { bbMessage: data.message || 'Published. Your post is now live.' } });
    } catch (e: any) {
      // Stay in the editor with the text intact and say what failed —
      // never navigate away as if the post had published.
      setPublishError(e?.message || 'Publishing failed. Your text is still here — please try again.');
    } finally {
      setPublishing(false);
    }
  };

  const toolbarButtons = [
    { icon: 'B', tag: 'b', label: 'Bold' },
    { icon: 'I', tag: 'i', label: 'Italic' },
    { icon: 'U', tag: 'u', label: 'Underline' },
    { icon: '🔗', tag: 'url=https://example.com', label: 'URL' },
    { icon: '🖼️', tag: 'img', placeholder: 'https://picsum.photos/400/200', label: 'Image' },
    { icon: '❝', tag: 'quote', label: 'Quote' },
    { icon: '📏', tag: 'size=20px', label: 'Size' },
    { icon: '↔️', tag: 'center', label: 'Center' },
  ];

  return (
    <div className="min-h-screen bg-[#f0f7ff] pb-4 sm:pb-32 font-inter flex flex-col overflow-x-hidden">
      <header className="relative overflow-hidden bg-gradient-to-br from-[#1e3a8a] via-[#2563eb] to-[#1d4ed8] text-white p-4 sm:p-6 pb-16 sm:pb-20 rounded-b-[3.5rem] shadow-xl shrink-0">
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_60%_0%,_#2563eb33,_transparent_70%)]" />
        <div className="absolute bottom-0 left-0 right-0 h-12 bg-gradient-to-t from-[#f0f7ff] to-transparent" />
        <div className="absolute top-8 right-4 w-24 h-24 bg-blue-600/10 rounded-full blur-3xl" />
        <div className="relative z-10 flex items-center gap-4 flex-wrap">
          <button onClick={() => navigate(-1)} className="p-2 bg-black/20 rounded-xl active:scale-90 backdrop-blur-sm">
            <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M15 19l-7-7 7-7"/></svg>
          </button>
          <div>
            <h2 className="text-xl font-black italic tracking-tighter">BB EDITOR</h2>
            <p className="text-sm font-black uppercase tracking-[0.2em] text-blue-100">Creative Workspace</p>
          </div>
        </div>
      </header>

      <div className="px-5 -mt-6 flex-1 space-y-3 sm:space-y-6">
        <div className="bg-white rounded-[2.5rem] border border-[#cfe0f5] shadow-lg flex flex-col">
          {/* Title input */}
          <div className="px-3 sm:px-6 pt-6 pb-2 space-y-3">
            <input value={title} onChange={e => setTitle(e.target.value)} placeholder="Post title (optional)"
              className="w-full bg-white border border-[#cfe0f5] rounded-xl px-4 py-3 text-sm font-bold text-slate-900 outline-none focus:border-blue-500/40 transition-colors placeholder-slate-400" />
            <div className="flex items-center gap-3">
              <label htmlFor="bb-category" className="text-xs sm:text-sm font-black uppercase tracking-widest text-slate-500 shrink-0">Category</label>
              <select id="bb-category" value={category} onChange={e => setCategory(e.target.value)}
                className="flex-1 bg-white border border-[#cfe0f5] rounded-xl px-4 py-3 min-h-[44px] text-sm font-bold text-slate-900 outline-none focus:border-blue-500/40">
                {BB_CATEGORIES.filter(c => c.id !== 'all').map(c => (
                  <option key={c.id} value={c.id}>{c.label}</option>
                ))}
              </select>
            </div>
            {publishError && (
              <p className="text-sm font-bold text-rose-600 bg-rose-50 border border-rose-200 rounded-xl px-4 py-3">{publishError}</p>
            )}
            {publishMessage && (
              <div className="text-sm font-bold text-amber-700 bg-amber-50 border border-amber-200 rounded-xl px-4 py-3">
                <p>{publishMessage}</p>
                <button onClick={() => navigate('/bb-dashboard')} className="mt-2 text-blue-700 underline">View BB Dashboard</button>
              </div>
            )}
            {category === 'announcement' && (
              <p className="text-xs font-bold text-slate-500">Announcements from members are saved for admin approval before they go public. Other categories publish immediately.</p>
            )}
          </div>

          {/* Tab selector */}
          <div className="flex bg-white p-2 mx-6 border border-[#cfe0f5] rounded-xl">
            <button onClick={() => setPreviewMode(false)}
              className={`flex-1 py-2.5 rounded-xl text-xs sm:text-sm font-black uppercase tracking-widest transition-all ${!previewMode ? 'bg-[#2563eb] text-white shadow-lg' : 'text-slate-500'}`}>Write</button>
            <button onClick={() => setPreviewMode(true)}
              className={`flex-1 py-2.5 rounded-xl text-xs sm:text-sm font-black uppercase tracking-widest transition-all ${previewMode ? 'bg-[#2563eb] text-white shadow-lg' : 'text-slate-500'}`}>Preview</button>
          </div>

          {/* Toolbar */}
          {!previewMode && (
            <div className="px-3 sm:px-6 py-3 border-b border-[#cfe0f5] flex flex-wrap gap-2 overflow-x-auto no-scrollbar">
              {toolbarButtons.map(btn => (
                <button key={btn.label} onClick={() => insertTag(btn.tag, btn.placeholder)}
                  className="shrink-0 w-9 h-9 flex items-center justify-center rounded-xl bg-white border border-[#cfe0f5] text-slate-500 text-xs sm:text-sm font-black hover:border-blue-500/30 hover:text-blue-600 transition-all active:scale-90" title={btn.label}>
                  {btn.icon}
                </button>
              ))}
              <button onClick={insertColor}
                className="shrink-0 w-10 h-10 flex items-center justify-center rounded-xl bg-white border border-[#cfe0f5] text-xs sm:text-sm font-black hover:border-blue-500/30 transition-all active:scale-90">🎨</button>
            </div>
          )}

          {/* Editor */}
          <div className="flex-1 relative overflow-y-auto">
            <AnimatePresence mode="wait">
              {previewMode ? (
                <motion.div key="preview" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
                  className="p-4 sm:p-6 text-[13px] text-slate-600 leading-relaxed min-h-full">
                  <BBCodeParser rawText={content || "[i]No content to preview...[/i]"} />
                </motion.div>
              ) : (
                <motion.textarea key="editor" ref={textareaRef} value={content} onChange={e => setContent(e.target.value)}
                  placeholder="Express your thoughts with BBCode... Use buttons above to format!"
                  className="w-full h-full p-4 sm:p-6 text-[14px] font-medium text-slate-700 bg-transparent border-none outline-none resize-none" />
              )}
            </AnimatePresence>
          </div>

          {/* Bottom actions */}
          <div className="p-4 sm:p-6 bg-white border-t border-[#cfe0f5] flex items-center justify-between">
{(() => { try { const r = JSON.parse(localStorage.getItem('user_session') || '{}').role; return r === 'admin' || r === 'moderator'; } catch { return false; } })() && (
            <button onClick={() => navigate('/bb-guide')}
              className="text-sm font-black text-slate-500 uppercase tracking-widest hover:text-blue-600 transition-colors">📖 BBCode Guide</button>
            )}
            <button onClick={handlePublish} disabled={!content.trim() || publishing}
              className="bg-[#2563eb] text-white px-4 sm:px-8 py-3.5 rounded-2xl shadow-xl shadow-blue-900/30 font-black text-xs sm:text-sm uppercase tracking-widest active:scale-95 transition-all disabled:opacity-50 hover:opacity-90">
              {publishing ? 'Publishing...' : 'Publish Post 🚀'}
            </button>
          </div>
        </div>

        {/* Tips */}
        <div className="bg-[#f0f7ff]/80 backdrop-blur-xl border border-[#cfe0f5] shadow-xl shadow-blue-900/10 rounded-[2.5rem] p-4 sm:p-6 relative overflow-hidden">
          <h4 className="text-xs sm:text-sm font-black text-[#1e3a8a] uppercase tracking-[0.2em] mb-4 flex flex-wrap items-center gap-2">
            <span className="text-lg">💡</span> Pro Tip
          </h4>
          <p className="text-xs sm:text-sm text-slate-600 font-medium leading-relaxed">
            You can use the [color] tag to make your posts stand out! Try combinations like
            [b][color=#FF0000]RED TEXT[/color][/b] to grab attention in the feed.
          </p>
        </div>
      </div>
    </div>
  );
};

export default BBCodeEditor;


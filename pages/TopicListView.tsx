import { avatarSrc, defaultAvatarUrl } from '../utils/defaultAvatar';
import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { ForumCategory, ForumThread, User } from '../types';
import { forumService, forumApiErrorMessage } from '../services/forumService';
import { triggerToast } from '../components/NotificationToast';

type SortMode = 'newest' | 'oldest' | 'mostReplies' | 'pinned';

const TOOLBAR_ACTIONS = [
  { label: 'B', title: 'Bold', wrap: ['**', '**'], sample: 'bold text' },
  { label: 'I', title: 'Italic', wrap: ['*', '*'], sample: 'italic text' },
  { label: 'H3', title: 'Header', wrap: ['\n### ', '\n'], sample: 'Header Title' },
  { label: '❝', title: 'Quote', wrap: ['\n> ', '\n'], sample: 'quote text' },
  { label: '</>', title: 'Code', wrap: ['`', '`'], sample: 'code' },
  { label: '🔗', title: 'Link', wrap: ['[', '](https://)'], sample: 'link text' },
];

const TopicListView: React.FC = () => {
  const { slug } = useParams<{ slug: string }>();
  const navigate = useNavigate();

  const [category, setCategory] = useState<ForumCategory | null>(null);
  const [threads, setThreads] = useState<ForumThread[]>([]);
  const [loading, setLoading] = useState(true);
  const [sortMode, setSortMode] = useState<SortMode>('newest');
  const [currentUser, setCurrentUser] = useState<User | null>(null);

  // Modal State
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newContent, setNewContent] = useState('');
  const [newTags, setNewTags] = useState('');
  const [isPinned, setIsPinned] = useState(false);
  const [isLocked, setIsLocked] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const textareaRef = React.useRef<HTMLTextAreaElement>(null);

  // Load user
  useEffect(() => {
    try {
      const sess = localStorage.getItem('user_session');
      if (sess) setCurrentUser(JSON.parse(sess));
    } catch (e) { console.error(e); }
  }, []);

  // Fetch category
  useEffect(() => {
    const fetchCategory = async () => {
      try {
        const cats = await forumService.fetchCategories();
        const found = cats.find(c => c.slug === slug);
        if (found) setCategory(found);
      } catch (err) {
        console.error('Failed to resolve category:', err);
      }
    };
    fetchCategory();
  }, [slug]);

  // Fetch threads (poll)
  const fetchThreads = useCallback(async () => {
    if (!category?.id) return;
    try {
      const data = await forumService.fetchThreads(category.id);
      setThreads(data);
    } catch (err) {
      console.error('Failed to fetch threads:', err);
    } finally {
      setLoading(false);
    }
  }, [category?.id]);

  useEffect(() => {
    if (!category?.id) return;
    setLoading(true);
    fetchThreads();
    const interval = setInterval(fetchThreads, 10000);
    return () => clearInterval(interval);
  }, [fetchThreads]);

  // Sorting
  const sortedThreads = useMemo(() => {
    return [...threads].sort((a, b) => {
      if (sortMode === 'pinned') return (b.isPinned ? 1 : 0) - (a.isPinned ? 1 : 0);
      if (sortMode === 'oldest') return (a.createdAt || 0) - (b.createdAt || 0);
      if (sortMode === 'mostReplies') return (b.replyCount || 0) - (a.replyCount || 0);
      // newest — pinned always first
      if (a.isPinned && !b.isPinned) return -1;
      if (!a.isPinned && b.isPinned) return 1;
      return (b.lastActivity || 0) - (a.lastActivity || 0);
    });
  }, [threads, sortMode]);

  const isStaff = currentUser?.role === 'admin' || currentUser?.role === 'moderator';

  const insertFormat = (wrap: string[], sample: string) => {
    const ta = textareaRef.current;
    if (!ta) return;
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    const selected = newContent.substring(start, end) || sample;
    const replacement = wrap[0] + selected + wrap[1];
    const newVal = newContent.substring(0, start) + replacement + newContent.substring(end);
    setNewContent(newVal);
    setTimeout(() => {
      ta.focus();
      const pos = start + wrap[0].length + selected.length + wrap[1].length;
      ta.setSelectionRange(pos, pos);
    }, 10);
  };

  const handleCreateTopic = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim() || !newContent.trim() || !currentUser) return;
    if (!category?.id) {
      triggerToast({ id: 'nt-cat-' + Date.now(), senderId: 'system', senderName: 'Forums', senderAvatar: '', type: 'SYSTEM', message: '❌ Category is still loading. Please wait a moment and try again.', timestamp: Date.now(), isRead: false } as any);
      return;
    }

    setIsSubmitting(true);
    try {
      const tags = newTags.split(',').map(t => t.trim()).filter(Boolean);
      const threadId = 'T' + Date.now();
      const firstPostId = 'P' + Date.now();
      const newThread: ForumThread = {
        id: threadId,
        categoryId: category?.id || '',
        title: newTitle.trim(),
        tags,
        authorId: currentUser.id,
        authorName: currentUser.username,
        authorAvatar: avatarSrc(currentUser.avatar, currentUser.gender),
        replyCount: 0,
        views: 0,
        isPinned: isPinned && isStaff,
        isLocked: isLocked && isStaff,
        createdAt: Date.now(),
        lastActivity: Date.now()
      };

      await forumService.createThread(
        newThread,
        {
          id: firstPostId,
          threadId,
          authorId: currentUser.id,
          authorName: currentUser.username,
          authorAvatar: avatarSrc(currentUser.avatar, currentUser.gender),
          content: newContent.trim(),
          timestamp: Date.now(),
          reactions: {},
          userReactions: {}
        },
        currentUser.id,
        currentUser.ap || 0,
        currentUser.totalAp || 0
      );

      triggerToast({ id: 'nt-' + Date.now(), senderId: 'system', senderName: 'Forums', senderAvatar: '', type: 'SYSTEM', message: '🚀 Topic created! +15 AP', timestamp: Date.now(), isRead: false } as any);
      setNewTitle(''); setNewContent(''); setNewTags(''); setIsPinned(false); setIsLocked(false);
      setIsModalOpen(false);
      setTimeout(fetchThreads, 500);
    } catch (err) {
      console.error('Failed to create topic:', err);
      triggerToast({ id: 'nt-fail-' + Date.now(), senderId: 'system', senderName: 'Forums', senderAvatar: '', type: 'SYSTEM', message: `❌ Could not create topic: ${forumApiErrorMessage(err)}`, timestamp: Date.now(), isRead: false } as any);
    } finally {
      setIsSubmitting(false);
    }
  };

  const categoryName = category?.name || (slug ? slug.replace(/-/g, ' ').toUpperCase() : 'Forums');
  const catGradient = category?.color ? ({
    indigo: 'from-blue-600 to-blue-500',
    blue:   'from-blue-600 to-cyan-500',
    orange: 'from-orange-500 to-amber-500',
    teal:   'from-teal-500 to-emerald-500',
    rose:   'from-rose-600 to-blue-600',
    green:  'from-green-500 to-emerald-500',
    amber:  'from-amber-500 to-yellow-400',
    violet: 'from-blue-600 to-blue-500',
    red:    'from-red-600 to-rose-500',
    cyan:   'from-cyan-500 to-sky-500',
  } as Record<string,string>)[category.color] || 'from-blue-600 to-blue-500' : 'from-blue-600 to-blue-500';

  const timeAgo = (ts: number) => {
    const diff = Date.now() - ts;
    const m = Math.floor(diff / 60000);
    if (m < 1) return 'just now';
    if (m < 60) return `${m}m ago`;
    const h = Math.floor(m / 60);
    if (h < 24) return `${h}h ago`;
    const d = Math.floor(h / 24);
    return `${d}d ago`;
  };

  return (
    <div className="forum-shell pb-4 sm:pb-32">
      <div className="absolute top-0 right-0 w-full max-w-sm h-96 bg-blue-600/5 rounded-full blur-[120px] pointer-events-none" />
      <div className="absolute bottom-20 left-0 w-full max-w-[20rem] sm:w-80 h-80 bg-blue-600/4 rounded-full blur-[100px] pointer-events-none" />

      {/* HEADER */}
      <header className="sticky top-0 z-40 p-4 w-full max-w-5xl mx-auto px-4 sm:px-6">
        <div className="forum-header px-5 py-4 flex items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <button
              onClick={() => navigate('/forum')}
              className="forum-icon-btn p-2.5"
            >
              <svg width="18" height="18" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M10 19l-7-7m0 0l7-7m-7 7h18" />
              </svg>
            </button>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                {category && (
                  <span className={`forum-icon-tile w-9 h-9 text-sm bg-gradient-to-tr ${catGradient}`}>
                    {category.icon || '📁'}
                  </span>
                )}
                <div>
                  <span className="forum-eyebrow block">Forums › Category</span>
                  <h1 className="text-base font-black text-slate-900 tracking-tight leading-tight">{categoryName}</h1>
                </div>
              </div>
            </div>
          </div>
          <button
            onClick={() => setIsModalOpen(true)}
            className="forum-btn-primary px-4 py-2.5 text-xs sm:text-sm shrink-0"
          >
            <span className="text-sm leading-none">+</span> New Topic
          </button>
        </div>
      </header>

      <main className="w-full max-w-5xl mx-auto px-4 sm:px-6 mt-4 space-y-4">

        {/* Category description */}
        {category?.description && (
          <div className="forum-card bg-gradient-to-r from-white to-[#f0f7ff] px-4 py-3 flex flex-wrap items-center gap-3">
            <span className="forum-icon-tile w-8 h-8 text-sm bg-gradient-to-tr from-[#f0f7ff] to-blue-100 shrink-0">ℹ️</span>
            <p className="text-xs sm:text-sm text-slate-500 font-medium">{category.description}</p>
          </div>
        )}

        {/* Controls bar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs sm:text-sm text-slate-500 font-bold">
              {loading ? '...' : `${sortedThreads.length} topic${sortedThreads.length !== 1 ? 's' : ''}`}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs sm:text-sm text-slate-500 font-bold uppercase">Sort:</span>
            <div className="flex flex-wrap gap-1">
              {(['newest', 'oldest', 'mostReplies', 'pinned'] as SortMode[]).map(mode => (
                <button
                  key={mode}
                  onClick={() => setSortMode(mode)}
                  className={`forum-pill-btn text-sm ${
                    sortMode === mode
                      ? 'bg-gradient-to-r from-[#2563eb] to-[#1e3a8a] border-transparent text-white shadow-[0_12px_26px_-12px_rgba(37,99,235,0.8)]'
                      : 'bg-white border-[#cfe0f5] text-slate-500 hover:text-[#1e3a8a] hover:border-[#93b8ec] hover:bg-[#f0f7ff]'
                  }`}
                >
                  {mode === 'mostReplies' ? '💬' : mode === 'pinned' ? '📌' : mode === 'newest' ? '🆕' : '🕰️'}{' '}
                  {mode === 'mostReplies' ? 'Replies' : mode.charAt(0).toUpperCase() + mode.slice(1)}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Thread list */}
        <div className="forum-card overflow-hidden">
          {loading ? (
            <div className="p-4 sm:p-8 space-y-4">
              {[1,2,3,4].map(i => (
                <div key={i} className="flex flex-wrap items-center gap-4">
                  <div className="w-11 h-11 bg-slate-100 rounded-2xl animate-pulse shrink-0" />
                  <div className="flex-1 space-y-2">
                    <div className="h-3 bg-slate-100 rounded-full animate-pulse w-3/4" />
                    <div className="h-2 bg-slate-100/50 rounded-full animate-pulse w-1/2" />
                  </div>
                </div>
              ))}
            </div>
          ) : sortedThreads.length === 0 ? (
            <div className="py-10 sm:py-20 text-center space-y-4 max-w-xs mx-auto">
              <span className="text-5xl block">💬</span>
              <h3 className="text-sm font-black text-slate-900">No Topics Yet</h3>
              <p className="text-sm text-slate-500 leading-relaxed">Be the first to start a discussion in this category!</p>
              <button
                onClick={() => setIsModalOpen(true)}
                className="forum-btn-primary mx-auto px-3 sm:px-6 py-3 text-sm"
              >
                Start First Topic
              </button>
            </div>
          ) : (
            <div className="divide-y divide-[#cfe0f5]/60">
              <div className="hidden md:flex items-center justify-end gap-6 px-5 py-2.5 bg-[#f0f7ff]/70 border-b border-[#cfe0f5]/60" aria-hidden="true">
                <span className="w-20 text-center forum-eyebrow">Replies</span>
                <span className="w-20 text-center forum-eyebrow">Views</span>
                <span className="w-24 text-center forum-eyebrow">Last Activity</span>
                <span className="w-4" />
              </div>
              {sortedThreads.map((thread, i) => (
                <motion.div
                  key={thread.id}
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  transition={{ delay: i * 0.03 }}
                  onClick={() => navigate(`/forum/thread/${thread.id}`)}
                  className="px-5 py-4 flex items-center justify-between gap-4 cursor-pointer hover:bg-[#f0f7ff] transition-colors group"
                >
                  <div className="flex items-center gap-4 min-w-0 flex-1">
                    {/* Status icon */}
                    <div className={`forum-icon-tile w-11 h-11 text-base group-hover:scale-105 ${
                      thread.isLocked ? 'bg-gradient-to-tr from-rose-100 to-rose-50 text-rose-600' :
                      thread.isPinned ? 'bg-gradient-to-tr from-amber-100 to-amber-50 text-amber-600' :
                      'bg-gradient-to-tr from-[#2563eb] to-[#1e3a8a] text-white'
                    }`}>
                      {thread.isLocked ? '🔒' : thread.isPinned ? '📌' : '💬'}
                    </div>

                    <div className="min-w-0 text-left">
                      <div className="flex items-center gap-1.5 flex-wrap mb-1">
                        {thread.isPinned && (
                          <span className="forum-badge bg-amber-500/15 text-amber-700 border-amber-500/25">Pinned</span>
                        )}
                        {thread.isLocked && (
                          <span className="forum-badge bg-rose-500/15 text-rose-700 border-rose-500/25">Closed</span>
                        )}
                        {(thread.tags || []).slice(0, 2).map(tag => (
                          <span key={tag} className="forum-badge bg-slate-100 text-slate-500 border-[#cfe0f5]">
                            #{tag}
                          </span>
                        ))}
                      </div>
                      <h4 className="text-sm font-black text-slate-900 group-hover:text-[#2563eb] transition-colors truncate leading-snug">
                        {thread.title}
                      </h4>
                      <div className="flex flex-wrap items-center gap-2 mt-1">
                        <p className="text-xs sm:text-sm text-slate-500 font-semibold">
                          by <span className="text-slate-500">@{thread.authorName}</span>
                        </p>
                        <span className="text-slate-700">·</span>
                        <p className="text-xs sm:text-sm text-slate-500 font-semibold">{timeAgo(thread.lastActivity || thread.createdAt)}</p>
                        {thread.lastPostAuthor && thread.lastPostAuthor !== thread.authorName && (
                          <>
                            <span className="text-slate-700">·</span>
                            <p className="text-xs sm:text-sm text-slate-500 font-semibold">last by <span className="text-slate-500">@{thread.lastPostAuthor}</span></p>
                          </>
                        )}
                        {/* Compact stats on mobile (desktop uses stat columns) */}
                        <span className="md:hidden text-slate-700">·</span>
                        <p className="md:hidden text-xs text-slate-500 font-semibold">💬 {thread.replyCount || 0} · 👁️ {thread.views || 0}</p>
                      </div>
                    </div>
                  </div>

                  {/* Desktop stat columns: REPLIES / VIEWS / LAST ACTIVITY */}
                  <div className="hidden md:flex items-center gap-6 shrink-0">
                    <div className="text-center w-20">
                      <span className="text-base font-black text-[#2563eb] block">{thread.replyCount || 0}</span>
                      <span className="text-[10px] font-black text-slate-500 uppercase tracking-widest">Replies</span>
                    </div>
                    <div className="text-center w-20">
                      <span className="text-base font-black text-slate-900 block">{thread.views || 0}</span>
                      <span className="text-[10px] font-black text-slate-500 uppercase tracking-widest">Views</span>
                    </div>
                    <div className="text-center w-24">
                      <span className="text-sm font-black text-[#1e3a8a] block truncate">{timeAgo(thread.lastActivity || thread.createdAt)}</span>
                      <span className="text-[10px] font-black text-slate-500 uppercase tracking-widest">Last Activity</span>
                    </div>
                    <svg className="w-4 h-4 text-slate-400 group-hover:text-[#2563eb] group-hover:translate-x-0.5 transition-all" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M9 5l7 7-7 7" />
                    </svg>
                  </div>
                  <svg className="md:hidden w-4 h-4 shrink-0 text-slate-400 group-hover:text-[#2563eb] transition-all" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M9 5l7 7-7 7" />
                  </svg>
                </motion.div>
              ))}
            </div>
          )}
        </div>
      </main>

      {/* CREATE TOPIC MODAL */}
      <AnimatePresence>
        {isModalOpen && (
          <div className="popup-overlay popup-overlay-flush flex items-end sm:items-center justify-center p-0 sm:p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => !isSubmitting && setIsModalOpen(false)}
              className="absolute inset-0 bg-[#f0f7ff]/80 backdrop-blur-sm"
            />
            <motion.div
              initial={{ y: '100%', opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: '100%', opacity: 0 }}
              transition={{ type: 'spring', damping: 30, stiffness: 400 }}
              className="forum-card rounded-t-3xl sm:rounded-3xl w-full max-w-2xl max-h-[90vh] overflow-y-auto relative z-10"
            >
              {/* Modal Header */}
              <div className="sticky top-0 bg-white border-b border-[#cfe0f5]/60 px-3 sm:px-6 py-4 flex items-center justify-between">
                <div>
                  <h3 className="text-base font-black text-slate-900">🚀 New Discussion Topic</h3>
                  <p className="forum-eyebrow mt-0.5">in {categoryName}</p>
                </div>
                <button onClick={() => !isSubmitting && setIsModalOpen(false)}
                  className="w-8 h-8 rounded-xl bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-500 hover:text-slate-900 transition-all text-sm">✕</button>
              </div>

              <form onSubmit={handleCreateTopic} className="p-4 sm:p-6 space-y-4">
                {/* Title */}
                <div className="space-y-1.5">
                  <label className="text-xs sm:text-sm font-bold text-slate-500 uppercase tracking-widest">Topic Title *</label>
                  <input
                    type="text" required maxLength={100} disabled={isSubmitting}
                    value={newTitle} onChange={e => setNewTitle(e.target.value)}
                    placeholder="Enter a clear and descriptive topic title..."
                    className="forum-input p-3.5 text-sm font-semibold"
                  />
                  <div className="text-right text-sm text-slate-600 font-bold pr-1">{newTitle.length}/100</div>
                </div>

                {/* Markdown toolbar + content */}
                <div className="space-y-1.5">
                  <label className="text-xs sm:text-sm font-bold text-slate-500 uppercase tracking-widest">Content *</label>
                  <div className="flex flex-wrap gap-1 p-1.5 bg-[#f0f7ff] rounded-t-2xl border border-b-0 border-[#cfe0f5]">
                    {TOOLBAR_ACTIONS.map(action => (
                      <button key={action.label} type="button"
                        onClick={() => insertFormat(action.wrap, action.sample)}
                        title={action.title}
                        className="h-7 px-2.5 rounded-lg bg-slate-100 hover:bg-slate-200 border border-[#cfe0f5] text-slate-500 hover:text-slate-900 active:scale-95 transition-all text-xs sm:text-sm font-black"
                      >{action.label}</button>
                    ))}
                  </div>
                  <textarea
                    ref={textareaRef}
                    required rows={7} disabled={isSubmitting}
                    value={newContent} onChange={e => setNewContent(e.target.value)}
                    placeholder="Write your post content here... Markdown formatting supported: **bold**, *italic*, > quote, `code`, [link](url)"
                    className="forum-input rounded-t-none px-4 py-3 text-sm font-medium resize-none leading-relaxed"
                  />
                  <div className="text-right text-sm text-slate-600 font-bold pr-1">{newContent.length} chars</div>
                </div>

                {/* Tags */}
                <div className="space-y-1.5">
                  <label className="text-xs sm:text-sm font-bold text-slate-500 uppercase tracking-widest">Tags <span className="text-slate-600 normal-case">(optional, comma separated)</span></label>
                  <input
                    type="text" disabled={isSubmitting}
                    value={newTags} onChange={e => setNewTags(e.target.value)}
                    placeholder="e.g. cricket, news, discussion"
                    className="forum-input p-3 text-sm font-medium"
                  />
                  {newTags && (
                    <div className="flex flex-wrap gap-1 px-1">
                      {newTags.split(',').map(t => t.trim()).filter(Boolean).map(tag => (
                        <span key={tag} className="forum-chip">#{tag}</span>
                      ))}
                    </div>
                  )}
                </div>

                {/* Staff controls */}
                {isStaff && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-gradient-to-br from-[#f0f7ff] to-white border border-amber-500/20 p-4 rounded-2xl">
                    <label className="flex items-center justify-between cursor-pointer">
                      <span className="text-xs sm:text-sm font-bold text-amber-600 uppercase flex flex-wrap items-center gap-1.5">📌 Pin Topic</span>
                      <div
                        onClick={() => setIsPinned(!isPinned)}
                        className={`w-10 h-6 rounded-full transition-all cursor-pointer relative ${isPinned ? 'bg-amber-500' : 'bg-slate-200'}`}
                      >
                        <div className={`absolute top-1 w-4 h-4 rounded-full bg-white transition-all ${isPinned ? 'left-5' : 'left-1'}`} />
                      </div>
                    </label>
                    <label className="flex items-center justify-between cursor-pointer">
                      <span className="text-xs sm:text-sm font-bold text-rose-600 uppercase flex flex-wrap items-center gap-1.5">🔒 Close Topic</span>
                      <div
                        onClick={() => setIsLocked(!isLocked)}
                        className={`w-10 h-6 rounded-full transition-all cursor-pointer relative ${isLocked ? 'bg-rose-500' : 'bg-slate-200'}`}
                      >
                        <div className={`absolute top-1 w-4 h-4 rounded-full bg-white transition-all ${isLocked ? 'left-5' : 'left-1'}`} />
                      </div>
                    </label>
                  </div>
                )}

                {/* Actions */}
                <div className="flex flex-wrap gap-3 pt-1">
                  <button type="button" disabled={isSubmitting} onClick={() => setIsModalOpen(false)}
                    className="forum-btn-ghost w-1/3 py-3.5 text-sm"
                  >Cancel</button>
                  <button type="submit" disabled={isSubmitting || !newTitle.trim() || !newContent.trim()}
                    className="forum-btn-primary flex-1 py-3.5 text-sm"
                  >
                    {isSubmitting ? (
                      <><div className="w-4 h-4 border-2 border-[#cfe0f5] border-t-white rounded-full animate-spin" /> Publishing...</>
                    ) : '🚀 Publish Topic'}
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
};

export default TopicListView;


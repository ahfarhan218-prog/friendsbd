import { avatarSrc, defaultAvatarUrl } from '../utils/defaultAvatar';
import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { ForumThread, ForumPost, User } from '../types';
import { forumService } from '../services/forumService';
import { API_BASE, getAuthHeaders } from '../services/mongoService';
import { triggerToast } from './NotificationToast';
import { BBCodeParser } from './BBCodeParser';
import { hasPermission } from '../services/permissions';
import RpWinnersSection from './RpWinnersSection';

interface TopicOptionsPaneProps {
  thread: ForumThread;
  mainPost: ForumPost | null;
  currentUser: User | null;
  onUpdateThread: (updates: Partial<ForumThread>) => Promise<void>;
  onUpdateMainPost: (newContent: string) => Promise<void>;
  onDeleteThread: () => Promise<void>;
  onQuote: () => void;
  onClose: () => void;
  /** Share-to-Shout: opens the shared sheet above this pane (z-10000). */
  onShare?: () => void;
  /** Hide/Show replies toggle (topic creator + staff/admin only). */
  onToggleRepliesHidden?: () => void | Promise<void>;
  /** Manual Quiz Winner Selection (Admin / Staff Host, closed quiz only;
   *  parent passes this only when the server says viewer may select). */
  onWinnerSelection?: () => void;
  /** 🏆 Reward tab shows on EVERY topic (decoupled from the Quiz Board);
   *  the Give Reward button inside it is admin/moderator only. */
  canGiveReward?: boolean;
  onGiveReward?: () => void;
  /** Bump after a grant so the winners list in the Reward tab refreshes. */
  winnersRefreshKey?: number;
}

type ActiveTab = 'general' | 'edit' | 'manage' | 'reward' | 'info';

const TOOLBAR_ACTIONS = [
  { label: 'B',    title: 'Bold',    wrap: ['**', '**'],   sample: 'bold text' },
  { label: 'I',    title: 'Italic',  wrap: ['*', '*'],     sample: 'italic text' },
  { label: 'H3',   title: 'Header',  wrap: ['\n### ', '\n'], sample: 'Header' },
  { label: '❝',   title: 'Quote',   wrap: ['\n> ', '\n'],  sample: 'quote' },
  { label: '</>',  title: 'Code',    wrap: ['`', '`'],     sample: 'code' },
  { label: '🔗',   title: 'Link',    wrap: ['[', '](https://)'], sample: 'text' },
  { label: '==',   title: 'Highlight', wrap: ['==', '=='], sample: 'highlight' },
];

const TopicOptionsPane: React.FC<TopicOptionsPaneProps> = ({
  thread,
  mainPost,
  currentUser,
  onUpdateThread,
  onUpdateMainPost,
  onDeleteThread,
  onQuote,
  onClose,
  onShare,
  onToggleRepliesHidden,
  onWinnerSelection,
  canGiveReward,
  onGiveReward,
  winnersRefreshKey,
}) => {
  const navigate = useNavigate();

  const [activeTab, setActiveTab] = useState<ActiveTab>('general');
  const [editedTitle, setEditedTitle]     = useState(thread.title || '');
  const [editedContent, setEditedContent] = useState(mainPost?.content || '');
  const [editedTags, setEditedTags]       = useState((thread.tags || []).join(', '));
  const [previewMode, setPreviewMode]     = useState(false);

  const [reported, setReported]           = useState(false);
  const [isSubmittingReport, setIsSubmittingReport] = useState(false);
  const [reportReason, setReportReason]   = useState('');
  const [showReportForm, setShowReportForm] = useState(false);

  const [isSavingContent, setIsSavingContent] = useState(false);
  const [isSavingMeta, setIsSavingMeta]       = useState(false);
  const [isDeletingThread, setIsDeletingThread] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);

  const [copiedLink, setCopiedLink] = useState(false);

  const textareaRef = React.useRef<HTMLTextAreaElement>(null);

  // The topic page polls every 8s and hands us a brand-new mainPost /
  // thread object each time. Syncing the edit fields from those props
  // unconditionally wiped whatever the user had just typed (text
  // reverted to the old post a few seconds after typing). Only sync a
  // field the user has not touched yet; once they type, their draft
  // wins until they save.
  const contentDirtyRef = React.useRef(false);
  const titleDirtyRef = React.useRef(false);
  const tagsDirtyRef = React.useRef(false);

  useEffect(() => {
    if (mainPost && !contentDirtyRef.current) setEditedContent(mainPost.content);
  }, [mainPost]);

  useEffect(() => {
    if (!titleDirtyRef.current) setEditedTitle(thread.title || '');
    if (!tagsDirtyRef.current) setEditedTags((thread.tags || []).join(', '));
  }, [thread]);

  const role = String((currentUser as any)?.role || (currentUser as any)?.user_role || '').toLowerCase();
  const isAdmin = role === 'admin';
  const isMod   = role === 'moderator' || role === 'senior_staff';
  const isAuthor = !!currentUser && [currentUser.id, currentUser.username, currentUser.name].filter(Boolean).map(String).includes(String(thread.authorId));
  const isStaff = isAdmin || isMod;
  const canEdit = isStaff || isAuthor;
  const canManage = isStaff;
  // Delete needs the Power Checklist `forum.thread.delete` tick — admins
  // hold every power. Pin/lock stay any-moderator (the server allows any
  // moderator to change those fields).
  const canDeleteThread = isAuthor || hasPermission(currentUser, 'forum.thread.delete');

  // Insert markdown into textarea
  const insertFormat = (wrap: string[], sample: string) => {
    const ta = textareaRef.current;
    if (!ta) return;
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    const selected = editedContent.substring(start, end) || sample;
    const replacement = wrap[0] + selected + wrap[1];
    const newVal = editedContent.substring(0, start) + replacement + editedContent.substring(end);
    contentDirtyRef.current = true;
    setEditedContent(newVal);
    setTimeout(() => {
      ta.focus();
      const pos = start + wrap[0].length + selected.length + wrap[1].length;
      ta.setSelectionRange(pos, pos);
    }, 10);
  };

  const handleReport = async () => {
    if (reported || isSubmittingReport || !reportReason.trim()) return;
    setIsSubmittingReport(true);
    try {
      await fetch(`${API_BASE}/notifications`, {
        method: 'POST',
        // POST /notifications requires auth (M5) — send the Bearer token.
        headers: getAuthHeaders(),
        body: JSON.stringify({
          id: 'R' + Date.now(),
          senderId: currentUser?.id || 'anonymous',
          senderName: currentUser?.username || 'anonymous',
          type: 'SYSTEM',
          message: `⚑ Report on thread "${thread.title}": ${reportReason}`,
          timestamp: Date.now(),
          isRead: false
        })
      });
      setReported(true);
      setShowReportForm(false);
      triggerToast({ id: 'report-ok', senderId: 'system', senderName: 'Forums', senderAvatar: '', type: 'SYSTEM', message: '🚨 Report submitted to moderators.', timestamp: Date.now(), isRead: false } as any);
    } catch (err) {
      console.error(err);
    } finally {
      setIsSubmittingReport(false);
    }
  };

  const handleSaveContent = async () => {
    if (!editedContent.trim() || isSavingContent) return;
    setIsSavingContent(true);
    try {
      await onUpdateMainPost(editedContent.trim());
      contentDirtyRef.current = false;
      triggerToast({ id: 'content-ok', senderId: 'system', senderName: 'Forums', senderAvatar: '', type: 'SYSTEM', message: '✅ Post content updated!', timestamp: Date.now(), isRead: false } as any);
    } catch (err) {
      console.error(err);
    } finally {
      setIsSavingContent(false);
    }
  };

  const handleSaveMeta = async () => {
    if (isSavingMeta) return;
    setIsSavingMeta(true);
    try {
      const tags = editedTags.split(',').map(t => t.trim()).filter(Boolean);
      await onUpdateThread({ title: editedTitle.trim(), tags });
      titleDirtyRef.current = false;
      tagsDirtyRef.current = false;
      triggerToast({ id: 'meta-ok', senderId: 'system', senderName: 'Forums', senderAvatar: '', type: 'SYSTEM', message: '✅ Topic details updated!', timestamp: Date.now(), isRead: false } as any);
    } catch (err) {
      console.error(err);
    } finally {
      setIsSavingMeta(false);
    }
  };

  const handleDeleteThread = async () => {
    setIsDeletingThread(true);
    try {
      await onDeleteThread();
    } catch (err) {
      console.error(err);
      setIsDeletingThread(false);
      setShowDeleteConfirm(false);
    }
  };

  const handleCopyLink = () => {
    const url = `${window.location.origin}${window.location.pathname}#/forum/thread/${thread.id}`;
    navigator.clipboard.writeText(url).then(() => {
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    });
  };

  const allTabs: { id: ActiveTab; label: string; icon: string; show: boolean }[] = [
    { id: 'general', label: 'General',  icon: '⚙️', show: true },
    { id: 'edit',    label: 'Edit Post', icon: '✏️', show: !!canEdit && !!mainPost },
    { id: 'manage',  label: 'Manage',    icon: '🛡️', show: !!canManage },
    // 🏆 Reward lives inside Topic Options (user rule 2026-12-13) and
    // shows on EVERY topic — forum rewards are decoupled from the
    // Quiz Board; winners come from this topic's repliers.
    { id: 'reward',  label: 'Reward',    icon: '🏆', show: true },
    { id: 'info',    label: 'Info',      icon: 'ℹ️',  show: true },
  ];
  const TABS = allTabs.filter(t => t.show);

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-[9999]" onClick={onClose}
    >
      <div className="absolute bottom-0 left-0 w-full max-w-[20rem] sm:w-80 h-80 bg-blue-600/5 rounded-full blur-[100px] pointer-events-none" />

      <div onClick={e => e.stopPropagation()} role="menu" aria-label="Topic options"
        className="absolute right-2 top-2 sm:right-5 sm:top-5 w-[min(330px,calc(100vw-16px))] max-h-[min(80dvh,660px)] overflow-y-auto bg-white border border-[#dbe7f5] rounded-xl shadow-[0_12px_32px_rgba(18,35,63,0.22)] p-2 flex flex-col">
      {/* ── TAB NAV ── */}
      <div className="shrink-0 flex flex-wrap gap-[5px] px-0.5 pb-2 border-b border-[#dbe7f5]">
        {TABS.map(tab => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={`flex items-center gap-1 min-h-[34px] px-2.5 py-[5px] rounded-full border text-[11px] font-extrabold uppercase tracking-[0.03em] whitespace-nowrap transition-all ${
              activeTab === tab.id
                ? 'bg-[#e8f1fe] border-[#2563eb] text-[#2563eb]'
                : 'bg-white border-[#dbe7f5] text-[#5b6b84] hover:text-[#2563eb]'
            }`}
          >
            <span>{tab.icon}</span>
            {tab.label}
          </button>
        ))}
      </div>

      {/* ── CONTENT AREA ── */}
      <div className="overflow-y-auto">
        <div className="space-y-2 pt-2">

          {/* ━━━━━ GENERAL TAB ━━━━━ */}
          <AnimatePresence mode="wait">
            {activeTab === 'general' && (
              <motion.div key="general" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="space-y-3">

                {(isStaff || (isAuthor && (!thread.isLocked || thread.lockedBy === currentUser?.id))) && (
                  <button type="button" onClick={() => onUpdateThread({ isLocked: !thread.isLocked })}
                    className="flex w-full items-center justify-between gap-3 rounded-[10px] border border-rose-300 bg-rose-50 px-3 py-2.5 text-left text-rose-700 active:scale-[0.99]">
                    <span className="flex items-center gap-2 text-sm font-black">
                      <span className="text-base">{thread.isLocked ? '🔓' : '🔒'}</span>
                      {thread.isLocked ? 'Reopen Topic' : 'Close Topic'}
                    </span>
                    <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-black uppercase tracking-wide text-rose-600">
                      {thread.isLocked ? 'Closed' : 'Open'}
                    </span>
                  </button>
                )}

                {(isAuthor || isStaff) && onToggleRepliesHidden && (
                  <button type="button" onClick={() => onToggleRepliesHidden()}
                    className="flex w-full items-center justify-between gap-3 rounded-[10px] border border-[#2563eb] bg-[#e8f1fe] px-3 py-2.5 text-left text-[#1e3a8a] active:scale-[0.99]">
                    <span className="flex items-center gap-2 text-sm font-black">
                      <span className="text-base">{thread.repliesHidden ? '👁️' : '🙈'}</span>
                      {thread.repliesHidden ? 'Show Replies' : 'Hide Replies'}
                    </span>
                    <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-black uppercase tracking-wide text-[#2563eb]">
                      {thread.repliesHidden ? 'Hidden' : 'Visible'}
                    </span>
                  </button>
                )}

                {/* Author card */}
                <div className="flex items-center gap-[9px] px-2 pt-1.5 pb-2.5">
                  <img
                    src={avatarSrc(thread.authorAvatar)}
                    alt={thread.authorName}
                    className="w-[38px] h-[38px] rounded-full object-cover shrink-0"
                    onError={e => { (e.target as HTMLImageElement).src = defaultAvatarUrl(); }}
                  />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-bold text-[#12233f] truncate">@{thread.authorName}</p>
                    <p className="text-[11.5px] text-[#5b6b84] leading-[1.35]">Topic Author</p>
                    <p className="text-[11.5px] text-[#5b6b84] leading-[1.35]">
                      Created {new Date(thread.createdAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}
                    </p>
                  </div>
                  <div className="text-right shrink-0 text-[11.5px] text-[#5b6b84] leading-[1.4]">
                    <p><b className="text-[#2563eb]">{thread.replyCount || 0}</b> replies</p>
                    <p><b className="text-[#2563eb]">{thread.views || 0}</b> views</p>
                  </div>
                </div>

                {/* Action buttons grid */}
                <div className="grid grid-cols-2 gap-1.5 p-0.5">
                  <ActionBtn
                    icon="✉️" label="Send PM to Author"
                    onClick={() => { navigate('/inbox', { state: { composeTo: thread.authorName } }); onClose(); }}
                  />
                  <ActionBtn
                    icon="👤" label="View Author Profile"
                    onClick={() => { navigate(`/profile/${thread.authorId}`); onClose(); }}
                  />
                  <ActionBtn
                    icon="❝" label="Quote Main Post" color="amber"
                    onClick={() => { onQuote(); onClose(); }}
                  />
                  <ActionBtn
                    icon={copiedLink ? '✅' : '🔗'} label={copiedLink ? 'Link Copied!' : 'Copy Thread Link'} color="teal"
                    onClick={handleCopyLink}
                  />
                  {currentUser && onShare && (
                    <ActionBtn
                      icon="📢" label="Share" color="indigo"
                      onClick={onShare}
                    />
                  )}
                  {onWinnerSelection && (
                    <ActionBtn
                      icon="🏆" label="Winner Selection" color="amber"
                      onClick={() => { onWinnerSelection(); onClose(); }}
                    />
                  )}
                  {isStaff && (
                    <ActionBtn
                      icon="📌" label={thread.isPinned ? 'Unpin Topic' : 'Pin Topic'} color="amber"
                      onClick={() => onUpdateThread({ isPinned: !thread.isPinned })}
                    />
                  )}
                  <ActionBtn
                    icon="🏠" label="Go to Home"
                    onClick={() => { navigate('/home'); onClose(); }}
                  />
                  <ActionBtn
                    icon="💬" label="Back to Forums"
                    onClick={() => { navigate('/forum'); onClose(); }}
                  />
                </div>

                {/* Report section */}
                <div className="border border-[#dbe7f5] rounded-[10px] overflow-hidden">
                  <div className="px-5 py-4 border-b border-[#cfe0f5]/50">
                    <h3 className="text-xs sm:text-sm font-black text-slate-400 uppercase tracking-widest">Report Topic</h3>
                  </div>
                  {reported ? (
                    <div className="px-5 py-4 flex flex-wrap items-center gap-3">
                      <span className="text-emerald-600 text-lg">✅</span>
                      <p className="text-sm font-bold text-emerald-600">Report submitted successfully. Moderators will review it.</p>
                    </div>
                  ) : showReportForm ? (
                    <div className="p-5 space-y-3">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {['Spam', 'Harassment', 'Misinformation', 'Inappropriate Content', 'Off-topic', 'Other'].map(r => (
                          <button key={r} onClick={() => setReportReason(r)}
                            className={`px-3 py-2 rounded-xl text-xs sm:text-sm font-bold border transition-all text-left ${
                              reportReason === r
                                ? 'bg-rose-500/20 border-rose-500/40 text-rose-600'
                                : 'bg-[#f0f7ff] border-[#cfe0f5] text-slate-400 hover:border-[#cfe0f5]'
                            }`}
                          >
                            {r}
                          </button>
                        ))}
                      </div>
                      <input
                        type="text"
                        value={reportReason}
                        onChange={e => setReportReason(e.target.value)}
                        placeholder="Describe the issue..."
                        className="w-full bg-[#f0f7ff] border border-[#cfe0f5] text-slate-900 focus:outline-none focus:border-rose-500/60 focus:ring-4 focus:ring-rose-500/10 rounded-2xl px-4 py-3 text-sm font-medium transition-colors placeholder-slate-600"
                      />
                      <div className="flex flex-wrap gap-2">
                        <button onClick={() => setShowReportForm(false)}
                          className="flex-1 py-2.5 border border-[#cfe0f5] hover:bg-slate-100 text-slate-400 font-bold text-sm uppercase tracking-widest rounded-2xl transition-all">
                          Cancel
                        </button>
                        <button
                          onClick={handleReport}
                          disabled={isSubmittingReport || !reportReason.trim()}
                          className="flex-1 py-2.5 bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white font-black text-sm uppercase tracking-widest rounded-2xl transition-all"
                        >
                          {isSubmittingReport ? 'Submitting...' : '🚨 Submit Report'}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      onClick={() => setShowReportForm(true)}
                      className="w-full px-5 py-4 flex flex-wrap items-center gap-3 text-rose-600 hover:bg-rose-500/5 transition-colors text-left group"
                    >
                      <span className="text-lg group-hover:scale-110 transition-transform">🚨</span>
                      <div>
                        <p className="text-sm font-black">Report This Topic</p>
                        <p className="text-sm text-slate-500 font-bold">Flag for moderator review</p>
                      </div>
                    </button>
                  )}
                </div>
              </motion.div>
            )}

            {/* ━━━━━ EDIT TAB ━━━━━ */}
            {activeTab === 'edit' && canEdit && mainPost && (
              <motion.div key="edit" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="space-y-4">

                {/* Title edit */}
                <div className="forum-card p-5 space-y-3">
                  <h3 className="text-xs sm:text-sm font-black text-slate-400 uppercase tracking-widest">Topic Title</h3>
                  <input
                    type="text" maxLength={100}
                    value={editedTitle} onChange={e => { titleDirtyRef.current = true; setEditedTitle(e.target.value); }}
                    className="w-full bg-[#f0f7ff] border border-[#cfe0f5] text-slate-900 focus:outline-none focus:border-[#2563eb] focus:ring-4 focus:ring-blue-500/15 rounded-2xl px-4 py-3 text-sm font-semibold transition-colors"
                  />
                  <div className="text-right text-sm text-slate-600 font-bold">{editedTitle.length}/100</div>

                  <h3 className="text-xs sm:text-sm font-black text-slate-400 uppercase tracking-widest mt-1">Tags <span className="text-slate-600 normal-case font-medium">(comma separated)</span></h3>
                  <input
                    type="text"
                    value={editedTags} onChange={e => { tagsDirtyRef.current = true; setEditedTags(e.target.value); }}
                    placeholder="e.g. cricket, news, discussion"
                    className="w-full bg-[#f0f7ff] border border-[#cfe0f5] text-slate-900 focus:outline-none focus:border-[#2563eb] focus:ring-4 focus:ring-blue-500/15 rounded-2xl px-4 py-3 text-sm font-medium transition-colors placeholder-slate-600"
                  />
                  {editedTags && (
                    <div className="flex flex-wrap gap-1">
                      {editedTags.split(',').map(t => t.trim()).filter(Boolean).map(tag => (
                        <span key={tag} className="px-2 py-0.5 bg-blue-500/10 border border-blue-500/20 text-blue-600 text-sm font-black rounded-lg">#{tag}</span>
                      ))}
                    </div>
                  )}

                  <button
                    onClick={handleSaveMeta}
                    disabled={isSavingMeta || !editedTitle.trim()}
                    className="w-full py-3 bg-gradient-to-r from-[#2563eb] to-[#1e3a8a] hover:from-[#1d4ed8] hover:to-[#1e3a8a] disabled:opacity-50 text-white font-black text-sm uppercase tracking-widest rounded-2xl shadow-lg transition-all active:scale-[0.98] flex flex-wrap items-center justify-center gap-2"
                  >
                    {isSavingMeta ? <><div className="w-3.5 h-3.5 border-2 border-[#cfe0f5] border-t-white rounded-full animate-spin" /> Saving...</> : '💾 Save Title & Tags'}
                  </button>
                </div>

                {/* Content edit */}
                <div className="forum-card p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs sm:text-sm font-black text-slate-400 uppercase tracking-widest">Main Post Content</h3>
                    <button
                      onClick={() => setPreviewMode(!previewMode)}
                      className={`px-3 py-1.5 rounded-xl text-sm font-black uppercase tracking-widest border transition-all ${
                        previewMode
                          ? 'bg-blue-500/15 border-blue-500/30 text-blue-600'
                          : 'bg-[#f0f7ff] border-[#cfe0f5] text-slate-500 hover:text-slate-600'
                      }`}
                    >
                      {previewMode ? '✏️ Edit' : '👁 Preview'}
                    </button>
                  </div>

                  {previewMode ? (
                    <div className="min-h-[200px] bg-[#f0f7ff] border border-[#cfe0f5] rounded-2xl p-4 text-sm text-slate-700 leading-relaxed">
                      <BBCodeParser rawText={editedContent} />
                    </div>
                  ) : (
                    <>
                      {/* Toolbar */}
                      <div className="flex flex-wrap gap-1 p-1.5 bg-[#f0f7ff] rounded-2xl border border-[#cfe0f5]/60">
                        {TOOLBAR_ACTIONS.map(action => (
                          <button key={action.label} type="button"
                            onClick={() => insertFormat(action.wrap, action.sample)}
                            title={action.title}
                            className="h-7 px-2.5 rounded-lg bg-slate-100 hover:bg-slate-200 border border-[#cfe0f5] text-slate-400 hover:text-slate-900 active:scale-95 transition-all text-xs sm:text-sm font-black"
                          >{action.label}</button>
                        ))}
                      </div>
                      <textarea
                        ref={textareaRef}
                        value={editedContent}
                        onChange={e => { contentDirtyRef.current = true; setEditedContent(e.target.value); }}
                        rows={10}
                        className="w-full bg-[#f0f7ff] border border-[#cfe0f5] text-slate-900 focus:outline-none focus:border-[#2563eb] focus:ring-4 focus:ring-blue-500/15 rounded-2xl px-4 py-3.5 text-sm font-normal resize-y leading-relaxed transition-colors placeholder-slate-600"
                      />
                      <div className="flex justify-between text-sm text-slate-600 font-bold px-1">
                        <span>Markdown supported: **bold**, *italic*, `code`, &gt; quote</span>
                        <span>{editedContent.length} chars</span>
                      </div>
                    </>
                  )}

                  <button
                    onClick={handleSaveContent}
                    disabled={isSavingContent || !editedContent.trim()}
                    className="w-full py-3 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-black text-sm uppercase tracking-widest rounded-2xl shadow-lg transition-all active:scale-[0.98] flex flex-wrap items-center justify-center gap-2"
                  >
                    {isSavingContent ? <><div className="w-3.5 h-3.5 border-2 border-[#cfe0f5] border-t-white rounded-full animate-spin" /> Saving...</> : '💾 Update Post Content'}
                  </button>
                </div>
              </motion.div>
            )}

            {/* ━━━━━ MANAGE TAB ━━━━━ */}
            {activeTab === 'manage' && canManage && (
              <motion.div key="manage" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="space-y-4">

                {/* Status controls */}
                <div className="border border-[#dbe7f5] rounded-[10px] overflow-hidden">
                  <div className="px-5 py-3.5 border-b border-[#cfe0f5]/50">
                    <h3 className="text-xs sm:text-sm font-black text-slate-400 uppercase tracking-widest">Thread Controls</h3>
                  </div>
                  <div className="divide-y divide-[#cfe0f5]/50">
                    <StaffToggleRow
                      icon="📌" label="Pin Topic"
                      desc={thread.isPinned ? 'Currently pinned at top' : 'Not pinned'}
                      isActive={thread.isPinned}
                      activeColor="amber"
                      onToggle={() => onUpdateThread({ isPinned: !thread.isPinned })}
                    />
                    <StaffToggleRow
                      icon="🔒" label="Close Topic"
                      desc={thread.isLocked ? 'New replies disabled' : 'Replies allowed'}
                      isActive={thread.isLocked}
                      activeColor="rose"
                      onToggle={() => onUpdateThread({ isLocked: !thread.isLocked })}
                    />
                    <StaffToggleRow
                      icon={thread.repliesHidden ? '👁️' : '🙈'} label="Hide Replies"
                      desc={thread.repliesHidden ? 'Replies hidden from members' : 'Replies visible to members'}
                      isActive={!!thread.repliesHidden}
                      activeColor="slate"
                      onToggle={() => onToggleRepliesHidden?.()}
                    />
                  </div>
                </div>

                {/* Staff quick actions */}
                <div className="border border-[#dbe7f5] rounded-[10px] overflow-hidden">
                  <div className="px-5 py-3.5 border-b border-[#cfe0f5]/50">
                    <h3 className="text-xs sm:text-sm font-black text-slate-400 uppercase tracking-widest">Staff Actions</h3>
                  </div>
                  <div className="p-5 grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <ActionBtn icon="✉️" label="Message Author"
                      onClick={() => { navigate('/inbox', { state: { composeTo: thread.authorName } }); onClose(); }} />
                    <ActionBtn icon="👤" label="View Author"
                      onClick={() => { navigate(`/profile/${thread.authorId}`); onClose(); }} />
                    <ActionBtn icon="🏷️" label={thread.isPinned ? 'Unpin Thread' : 'Pin to Top'} color={thread.isPinned ? 'rose' : 'amber'}
                      onClick={() => onUpdateThread({ isPinned: !thread.isPinned })} />
                    <ActionBtn icon={thread.isLocked ? '🔓' : '🔒'} label={thread.isLocked ? 'Reopen Topic' : 'Close Topic'} color="rose"
                      onClick={() => onUpdateThread({ isLocked: !thread.isLocked })} />
                  </div>
                </div>

                {/* Danger zone — only the thread author or a moderator with
                    the `forum.thread.delete` tick sees it. */}
                {canDeleteThread && (
                <div className="bg-rose-500/5 border border-rose-500/20 rounded-3xl overflow-hidden">
                  <div className="px-5 py-3.5 border-b border-rose-500/20">
                    <h3 className="text-xs sm:text-sm font-black text-rose-500/70 uppercase tracking-widest">⚠️ Danger Zone</h3>
                  </div>
                  {!showDeleteConfirm ? (
                    <button
                      onClick={() => setShowDeleteConfirm(true)}
                      className="w-full px-5 py-4 flex flex-wrap items-center gap-3 text-rose-600 hover:bg-rose-500/10 transition-colors text-left group"
                    >
                      <span className="text-lg group-hover:scale-110 transition-transform">🗑️</span>
                      <div>
                        <p className="text-sm font-black">Delete This Topic</p>
                        <p className="text-sm text-slate-500 font-bold">Permanently removes thread and all replies</p>
                      </div>
                    </button>
                  ) : (
                    <div className="p-5 space-y-3">
                      <div className="bg-rose-500/10 border border-rose-500/20 rounded-2xl p-4 text-center">
                        <span className="text-3xl block mb-2">⚠️</span>
                        <p className="text-sm font-black text-rose-600">Are you absolutely sure?</p>
                        <p className="text-xs sm:text-sm text-slate-500 font-bold mt-1">This will delete "{thread.title}" and <strong className="text-rose-600">{thread.replyCount} replies</strong> permanently.</p>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <button onClick={() => setShowDeleteConfirm(false)} disabled={isDeletingThread}
                          className="flex-1 py-3 border border-[#cfe0f5] hover:bg-slate-100 text-slate-400 font-bold text-sm uppercase tracking-widest rounded-2xl transition-all">
                          Cancel
                        </button>
                        <button onClick={handleDeleteThread} disabled={isDeletingThread}
                          className="flex-1 py-3 bg-rose-600 hover:bg-rose-500 disabled:opacity-70 text-white font-black text-sm uppercase tracking-widest rounded-2xl transition-all flex flex-wrap items-center justify-center gap-2">
                          {isDeletingThread ? <><div className="w-3.5 h-3.5 border-2 border-[#cfe0f5] border-t-white rounded-full animate-spin" /> Deleting...</> : '🗑️ Yes, Delete'}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
                )}
              </motion.div>
            )}

            {/* ━━━━━ 🏆 REWARD TAB ━━━━━
                Topic reward + winners live here, not in the thread body
                (user rule 2026-12-13). Shown on EVERY topic — decoupled
                from the Quiz Board, no linked quiz / prize pool here. */}
            {activeTab === 'reward' && (
              <motion.div key="reward" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="space-y-4">
                <div className="forum-card p-4 sm:p-5 space-y-3">
                  <div className="flex flex-wrap items-start gap-3">
                    <span className="forum-icon-tile w-12 h-12 text-2xl bg-gradient-to-tr from-[#1e3a8a] to-[#2563eb]">🏆</span>
                    <div className="flex-1 min-w-0">
                      <p className="forum-eyebrow">Topic Reward</p>
                      <h3 className="text-base font-black text-slate-900 truncate">{thread.title}</h3>
                      <p className="text-sm text-slate-500">
                        Rewards are given manually by Admin/Moderator to members who replied to this topic.
                      </p>
                    </div>
                    {canGiveReward && onGiveReward && (
                      <div className="flex flex-wrap gap-2 shrink-0">
                        <button
                          onClick={onGiveReward}
                          className="forum-btn-primary px-4 py-2.5 min-h-[44px] text-sm normal-case tracking-normal"
                        >
                          🎁 Give Reward
                        </button>
                      </div>
                    )}
                  </div>
                </div>
                <RpWinnersSection
                  key={winnersRefreshKey ?? 0}
                  threadId={thread.id}
                  threadTitle={thread.title}
                />
              </motion.div>
            )}

            {/* ━━━━━ INFO TAB ━━━━━ */}
            {activeTab === 'info' && (
              <motion.div key="info" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="space-y-4">

                <div className="border border-[#dbe7f5] rounded-[10px] overflow-hidden">
                  <div className="px-5 py-3.5 border-b border-[#cfe0f5]/50">
                    <h3 className="text-xs sm:text-sm font-black text-slate-400 uppercase tracking-widest">Thread Information</h3>
                  </div>
                  <div className="divide-y divide-[#cfe0f5]/40">
                    {[
                      { label: 'Thread ID',      value: `#${thread.id}` },
                      { label: 'Author',          value: `@${thread.authorName}` },
                      { label: 'Category ID',     value: thread.categoryId },
                      { label: 'Created',         value: new Date(thread.createdAt).toLocaleString('en-GB') },
                      { label: 'Last Activity',   value: new Date(thread.lastActivity || thread.createdAt).toLocaleString('en-GB') },
                      { label: 'Total Replies',   value: String(thread.replyCount || 0) },
                      { label: 'Total Views',     value: String(thread.views || 0) },
                      { label: 'Status',          value: thread.isLocked ? 'Closed' : 'Open' },
                      { label: 'Pinned',          value: thread.isPinned ? 'Yes' : 'No' },
                      { label: 'Tags',            value: (thread.tags || []).length > 0 ? (thread.tags || []).join(', ') : 'None' },
                    ].map(row => (
                      <div key={row.label} className="px-5 py-3 flex flex-wrap items-center justify-between gap-4">
                        <span className="text-xs sm:text-sm font-bold text-slate-500 uppercase tracking-widest shrink-0">{row.label}</span>
                        <span className="text-xs sm:text-sm font-bold text-slate-700 text-right truncate">{row.value}</span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Quick stats visual */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {[
                    { icon: '💬', value: thread.replyCount || 0, label: 'Replies' },
                    { icon: '👁️', value: thread.views || 0, label: 'Views' },
                    { icon: '🏷️', value: (thread.tags || []).length, label: 'Tags' },
                  ].map(s => (
                    <div key={s.label} className="forum-stat-card p-4 text-center">
                      <span className="text-xl block mb-1">{s.icon}</span>
                      <p className="text-lg font-black text-slate-900">{s.value}</p>
                      <p className="text-sm text-slate-500 font-bold uppercase tracking-widest">{s.label}</p>
                    </div>
                  ))}
                </div>

                {/* Thread permalink */}
                <div className="forum-card p-5 space-y-2">
                  <h3 className="text-xs sm:text-sm font-black text-slate-400 uppercase tracking-widest">Permalink</h3>
                  <div className="flex flex-wrap items-center gap-2 bg-[#f0f7ff] border border-[#cfe0f5] rounded-2xl px-4 py-3">
                    <span className="text-slate-500 text-sm shrink-0">🔗</span>
                    <p className="text-xs sm:text-sm text-slate-400 font-mono truncate flex-1">
                      {window.location.origin}/#/forum/thread/{thread.id}
                    </p>
                    <button onClick={handleCopyLink}
                      className="px-3 py-1 bg-gradient-to-r from-[#2563eb] to-[#1e3a8a] hover:from-[#1d4ed8] hover:to-[#1e3a8a] text-white text-sm font-black uppercase rounded-xl transition-all shrink-0">
                      {copiedLink ? '✅' : 'Copy'}
                    </button>
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>

      {/* ── BOTTOM CLOSE BAR ── */}
      <div className="shrink-0 pt-2">
        <button
          onClick={onClose}
          className="flex items-center justify-center gap-2 w-full min-h-[42px] px-3 rounded-lg border border-[#dbe7f5] bg-white text-sm font-semibold text-[#12233f] hover:bg-[#e8f1fe]"
        >
          <svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M10 19l-7-7m0 0l7-7m-7 7h18" />
          </svg>
          Back to Topic
        </button>
      </div>
      </div>
    </motion.div>
  );
};

// ── Sub-components ──────────────────────────────────

interface ActionBtnProps {
  icon: string;
  label: string;
  color?: 'default' | 'amber' | 'teal' | 'rose' | 'indigo';
  onClick: () => void;
}

const COLOR_MAP: Record<string, string> = {
  default: 'bg-[#f0f7ff] border-[#cfe0f5] text-slate-600 hover:border-[#cfe0f5] hover:text-slate-900',
  amber:   'bg-amber-500/10 border-amber-500/20 text-amber-600 hover:bg-amber-500/20 hover:border-amber-500/40',
  teal:    'bg-teal-500/10 border-teal-500/20 text-teal-600 hover:bg-teal-500/20 hover:border-teal-500/40',
  rose:    'bg-rose-500/10 border-rose-500/20 text-rose-600 hover:bg-rose-500/20 hover:border-rose-500/40',
  indigo:  'bg-blue-500/10 border-blue-500/20 text-blue-700 hover:bg-blue-500/20 hover:border-blue-500/40',
};

const ActionBtn: React.FC<ActionBtnProps> = ({ icon, label, color = 'default', onClick }) => (
  <button
    onClick={onClick}
    className={`flex items-center gap-2 min-h-[44px] px-2.5 py-2 rounded-[10px] border border-[#dbe7f5] bg-white text-left transition-all hover:bg-[#e8f1fe] active:scale-[0.97] group ${color === 'rose' ? 'text-rose-600' : 'text-[#12233f]'}`}
  >
    <span className="text-base shrink-0 group-hover:scale-110 transition-transform">{icon}</span>
    <span className="text-[12.5px] font-bold uppercase leading-[1.3]">{label}</span>
  </button>
);

interface StaffToggleRowProps {
  icon: string;
  label: string;
  desc: string;
  isActive: boolean;
  activeColor: 'amber' | 'rose' | 'slate';
  onToggle: () => void;
  disabled?: boolean;
}

const TOGGLE_COLORS: Record<string, string> = {
  amber: 'bg-amber-500',
  rose:  'bg-rose-500',
  slate: 'bg-slate-600',
};

const StaffToggleRow: React.FC<StaffToggleRowProps> = ({ icon, label, desc, isActive, activeColor, onToggle, disabled }) => (
  <div className={`px-5 py-4 flex flex-wrap items-center justify-between gap-4 ${disabled ? 'opacity-40' : ''}`}>
    <div className="flex flex-wrap items-center gap-3 min-w-0">
      <span className="text-lg shrink-0">{icon}</span>
      <div className="min-w-0">
        <p className="text-sm font-black text-slate-900">{label}</p>
        <p className="text-xs sm:text-sm text-slate-500 font-bold">{desc}</p>
      </div>
    </div>
    <button
      onClick={!disabled ? onToggle : undefined}
      disabled={disabled}
      className={`w-12 h-6 rounded-full transition-all relative shrink-0 ${disabled ? 'cursor-not-allowed' : 'cursor-pointer'} ${isActive ? TOGGLE_COLORS[activeColor] : 'bg-slate-200'}`}
    >
      <div className={`absolute top-1 w-4 h-4 rounded-full bg-white shadow-md transition-all ${isActive ? 'left-7' : 'left-1'}`} />
    </button>
  </div>
);

export default TopicOptionsPane;


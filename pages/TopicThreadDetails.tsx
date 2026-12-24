import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useNavigate, useParams, Link } from 'react-router-dom';
import RpGiveRewardModal from '../components/RpGiveRewardModal';
import { VerifiedTick } from '../components/VerifiedTick';
import { motion, AnimatePresence } from 'framer-motion';
import { ForumThread, ForumPost, User } from '../types';
import { forumService, forumApiErrorMessage } from '../services/forumService';
import { mongoService, API_BASE, getAuthHeaders } from '../services/mongoService';
import { triggerToast } from '../components/NotificationToast';
import { BBCodeParser } from '../components/BBCodeParser';
import TopicOptionsPane from '../components/TopicOptionsPane';
import ShareTopicSheet from '../components/ShareTopicSheet';
import { deriveAuthorStatus, shouldShowPremiumChip } from '../utils/authorStatus';
import { SmileyPicker, SmileySuggest } from '../components/SmileyPicker';
import { extractSmileyCodes, recordUsage } from '../services/smileyService';

const REACTIONS = ['👍','❤️','😂','😮','😢','🔥','🎯','💯'];

const timeAgo = (ts: number) => {
  const diff = Date.now() - ts;
  const m = Math.floor(diff / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  if (d < 30) return `${d}d ago`;
  return new Date(ts).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
};

const formatFull = (ts: number) => {
  const d = new Date(ts);
  return `${d.getDate().toString().padStart(2,'0')}-${(d.getMonth()+1).toString().padStart(2,'0')}-${d.getFullYear()} ${d.getHours().toString().padStart(2,'0')}:${d.getMinutes().toString().padStart(2,'0')}`;
};

interface PostCardProps {
  post: ForumPost;
  index: number;
  isMainPost: boolean;
  currentUser: User | null;
  isStaff: boolean;
  onQuote: (p: ForumPost) => void;
  onEdit: (p: ForumPost) => void;
  onDelete: (p: ForumPost) => void;
  onReact: (postId: string, emoji: string) => void;
}

const PostCard: React.FC<PostCardProps> = ({ post, index, isMainPost, currentUser, isStaff, onQuote, onEdit, onDelete, onReact }) => {
  const [showReactions, setShowReactions] = useState(false);
  const [showPostMenu, setShowPostMenu] = useState(false);
  const reactionRef = useRef<HTMLDivElement>(null);
  const postMenuRef = useRef<HTMLDivElement>(null);

  const userReacted = currentUser ? (post.userReactions?.[currentUser.id] || null) : null;
  const totalReactions = Object.values(post.reactions || {}).reduce((a: number, b) => a + (Number(b) || 0), 0);
  const canEdit = currentUser && (currentUser.id === post.authorId) && !post.is_deleted;
  const canDelete = currentUser && (currentUser.id === post.authorId || isStaff) && !post.is_deleted;
  // Author's actual profile status from the server-enriched post fields
  // (no fabricated usersMap, no OP badge — user rule 2026-12-13).
  const authorStatus = deriveAuthorStatus(post.authorRole, post.authorUserRole, post.authorUsername);
  const profileName = post.authorUsername || post.authorName;

  useEffect(() => {
    const handleClick = (e: MouseEvent) => {
      if (reactionRef.current && !reactionRef.current.contains(e.target as Node)) {
        setShowReactions(false);
      }
      if (postMenuRef.current && !postMenuRef.current.contains(e.target as Node)) {
        setShowPostMenu(false);
      }
    };
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, []);

  if (post.is_deleted) {
    return (
      <div className="forum-card bg-white/60 px-5 py-4 flex flex-wrap items-center gap-3">
        <div className="w-9 h-9 rounded-xl bg-slate-100 flex items-center justify-center shrink-0">🗑️</div>
        <p className="text-xs sm:text-sm text-slate-600 italic font-medium">This post was deleted.</p>
      </div>
    );
  }

  if (post.topicHidden && post._isHiddenFromViewer) {
    return (
      <div className="forum-card bg-white/70 px-3 py-2.5 flex items-center gap-2.5">
        <span className="text-base shrink-0">🙈</span>
        <p className="text-xs sm:text-sm text-slate-600 italic font-medium">This post is hidden.</p>
        <span className="ml-auto text-xs text-slate-400 font-bold">#{index + 1}</span>
      </div>
    );
  }

  if (post.isSystemPost) {
    let editedBy = 'Someone', editedByAvatar = '', editTime = post.timestamp;
    if (post.content.startsWith('__EDIT_LOG__:')) {
      const parts = post.content.split(':');
      editedBy = parts[1] || 'Someone';
      editedByAvatar = parts[2] || '';
      editTime = parseInt(parts[3]) || post.timestamp;
    }
    return (
      <div className="forum-card p-5 relative overflow-hidden">
        <div className="absolute top-0 right-0 w-32 h-32 bg-blue-500/10 blur-[50px] pointer-events-none" />
        <div className="flex flex-wrap items-start gap-4">
          <div className="w-10 h-10 rounded-2xl bg-blue-500/20 border-2 border-blue-500/30 flex items-center justify-center shrink-0 text-xl">
            ⚙️
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-sm font-black text-slate-900">{post.authorName}</span>
            </div>
            <p className="text-sm text-slate-600 mt-1">
              <strong className="text-blue-600">{editedBy}</strong> Edited the topic!
            </p>
            <p className="text-xs sm:text-sm text-slate-500 font-medium mt-1">
              {new Date(editTime).toLocaleString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true, weekday: 'short', day: '2-digit', month: 'short', year: '2-digit' })} <span className="text-emerald-600 font-bold">[+]</span>
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <motion.div
      id={`post-${post.id}`}
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25, delay: Math.min(index * 0.05, 0.3) }}
      className="bg-white border border-[#dbe7f5] rounded-[14px] shadow-[0_1px_3px_rgba(30,58,138,0.08),0_4px_14px_rgba(30,58,138,0.06)] relative"
    >
      <div className="px-3 py-[11px] sm:px-3.5 sm:py-3">
        {/* Post header */}
        <div className="flex items-center gap-2 sm:gap-[9px]">
          {/* Avatar */}
          <Link to={`/profile/${profileName}`} className="relative shrink-0 block cursor-pointer transition-transform hover:scale-105 active:scale-95">
            <img
              src={post.authorAvatar || 'https://picsum.photos/seed/anon/200'}
              alt={post.authorName}
              className="w-[34px] h-[34px] sm:w-[38px] sm:h-[38px] rounded-full object-cover"
              onError={e => { (e.target as HTMLImageElement).src = 'https://picsum.photos/seed/anon/200'; }}
            />
          </Link>

          {/* Author info — demo: name + tick + time/# on row 1, badge pills row 2 */}
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap">
              <Link to={`/profile/${profileName}`} className="text-[14.5px] sm:text-[15px] font-extrabold text-[#12233f] hover:text-[#2563eb] hover:underline transition-colors cursor-pointer leading-tight">{post.authorName}</Link>
              <VerifiedTick tick={post.authorVerifiedTick} />
              <span className="text-xs text-[#5b6b84] whitespace-nowrap">{timeAgo(post.timestamp)} · #{index + 1}</span>
              {post.updated_at && post.updated_at > post.timestamp && (
                <span className="text-xs text-emerald-600 font-bold italic">· edited {timeAgo(post.updated_at)}</span>
              )}
            </div>
            {(authorStatus || shouldShowPremiumChip(authorStatus, post.authorIsPremium) || post.topicHidden || post.authorVerifiedTick) && (
              <div className="flex items-center gap-[5px] flex-nowrap sm:flex-wrap mt-[3px] overflow-hidden">
                {authorStatus && (
                  <span className={`inline-flex items-center px-2 py-[2px] text-[9.5px] sm:text-[10px] font-extrabold uppercase tracking-[0.04em] rounded-full whitespace-nowrap leading-[1.5] ${authorStatus.family === 'admin' ? 'bg-gradient-to-r from-[#7c3aed] to-[#db2777] text-white' : authorStatus.family === 'premium' ? 'bg-[#e8f1fe] text-[#2563eb] border border-[#dbe7f5]' : authorStatus.family === 'member' ? 'bg-[#e8f1fe] text-[#5b6b84] border border-[#dbe7f5]' : authorStatus.className}`}>{authorStatus.label}</span>
                )}
                {shouldShowPremiumChip(authorStatus, post.authorIsPremium) && (
                  <span className="inline-flex items-center px-2 py-[2px] text-[9.5px] sm:text-[10px] font-extrabold uppercase tracking-[0.04em] rounded-full whitespace-nowrap leading-[1.5] bg-[#e8f1fe] text-[#2563eb] border border-[#dbe7f5]">★ Premium</span>
                )}
                {post.topicHidden && (
                  <span className="inline-flex items-center px-2 py-[2px] text-[9.5px] sm:text-[10px] font-extrabold uppercase tracking-[0.04em] rounded-full whitespace-nowrap leading-[1.5] bg-slate-100 text-slate-600 border border-slate-200">🙈 Hidden</span>
                )}
                {post.authorVerifiedTick && (
                  <span className="inline-flex items-center gap-1 px-2 py-[2px] text-[9.5px] sm:text-[10px] font-extrabold uppercase tracking-[0.04em] rounded-full whitespace-nowrap leading-[1.5] bg-[#fff7e6] text-[#b45309] border border-[#f3ddae]">✔ Verified</span>
                )}
              </div>
            )}
          </div>

          {/* Actions menu */}
          <div className="flex items-center gap-[2px] shrink-0">
            {canEdit && (
              <button onClick={() => onEdit(post)}
                className="hidden sm:inline-flex w-[38px] h-[38px] rounded-[9px] hover:bg-[#e8f1fe] text-[#5b6b84] hover:text-[#1e3a8a] items-center justify-center transition-all"
                title="Edit post" aria-label="Edit post"
              >
                <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M17 3a2.8 2.8 0 1 1 4 4L8 20l-5 1 1-5z"/></svg>
              </button>
            )}
            <div className="relative" ref={postMenuRef}>
              <button onClick={() => setShowPostMenu(v => !v)}
                className="inline-flex w-9 h-9 sm:w-[38px] sm:h-[38px] rounded-[9px] hover:bg-[#e8f1fe] text-[#5b6b84] hover:text-[#1e3a8a] items-center justify-center transition-all"
                title="Post options" aria-label="Post options" aria-haspopup="menu"
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="5" r="1.9"/><circle cx="12" cy="12" r="1.9"/><circle cx="12" cy="19" r="1.9"/></svg>
              </button>
              {showPostMenu && (
                <div className="absolute right-0 top-full mt-1 z-30 min-w-[190px] bg-white border border-[#dbe7f5] rounded-xl shadow-[0_12px_32px_rgba(18,35,63,0.22)] p-[5px]">
                  <button onClick={() => { setShowPostMenu(false); onQuote(post); }} className="flex items-center gap-2.5 w-full min-h-[42px] px-3 rounded-lg text-sm font-semibold text-left hover:bg-[#e8f1fe]">💬 Quote</button>
                  {canEdit && (
                    <button onClick={() => { setShowPostMenu(false); onEdit(post); }} className="flex sm:hidden items-center gap-2.5 w-full min-h-[42px] px-3 rounded-lg text-sm font-semibold text-left hover:bg-[#e8f1fe]">✏️ Edit post</button>
                  )}
                  {canDelete && (
                    <>
                      <div className="h-px bg-[#dbe7f5] my-1 mx-1.5" />
                      <button onClick={() => { setShowPostMenu(false); onDelete(post); }} className="flex items-center gap-2.5 w-full min-h-[42px] px-3 rounded-lg text-sm font-semibold text-left text-rose-600 hover:bg-rose-50">🗑️ Delete post</button>
                    </>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Post body */}
        <div className="mt-2">
          <div className="text-[15px] text-[#12233f] leading-[1.45] font-normal max-w-none">
            <BBCodeParser rawText={post.content} />
          </div>

          {post.editedBy && post.editedAt && (
            <div className="mt-4 pt-2 border-t border-[#cfe0f5]/40 flex flex-wrap gap-1 text-xs sm:text-sm text-slate-500 font-medium italic">
              <span>Last Edited: {new Date(post.editedAt).toLocaleString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true, weekday: 'short', day: '2-digit', month: 'short', year: '2-digit' })}</span>
              <span>By: <strong className="text-blue-600">{post.editedBy}</strong></span>
              <span>({timeAgo(post.editedAt)} ago)</span>
            </div>
          )}

          {/* Reactions & actions row */}
          <div className="flex items-center gap-2 mt-3 pt-2.5 border-t border-[#dbe7f5]">
            {/* Reactions display */}
            <div className="flex items-center gap-2 flex-wrap">
              {Object.entries(post.reactions || {}).filter(([, count]) => Number(count) > 0).map(([emoji, count]) => (
                <button
                  key={emoji}
                  onClick={() => currentUser && onReact(post.id, emoji)}
                  className={`inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-[5px] border rounded-full font-bold text-[13.5px] ${
                    userReacted === emoji
                      ? 'bg-gradient-to-r from-[#2563eb] to-[#1e3a8a] border-transparent text-white shadow-[0_10px_22px_-10px_rgba(37,99,235,0.8)]'
                      : 'bg-[#f0f7ff] border-[#cfe0f5] text-slate-600 hover:border-[#93b8ec] hover:bg-white'
                  }`}
                >
                  <span>{emoji}</span>
                  <span className="text-xs sm:text-sm">{count}</span>
                </button>
              ))}

              {/* Add reaction button */}
              <div className="relative" ref={reactionRef}>
                <button
                  onClick={() => setShowReactions(!showReactions)}
                  className={`inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-[5px] border rounded-full font-bold text-[13.5px] ${userReacted ? 'bg-[#fff7e6] border-[#f3ddae] text-[#b45309]' : 'bg-white border-[#dbe7f5] text-[#12233f]'}`}
                >
                  <span aria-hidden="true">{userReacted || '😊'}</span> <span>{totalReactions}</span>
                </button>

                <AnimatePresence>
                  {showReactions && (
                    <motion.div
                      initial={{ opacity: 0, scale: 0.85, y: 8 }}
                      animate={{ opacity: 1, scale: 1, y: 0 }}
                      exit={{ opacity: 0, scale: 0.85, y: 8 }}
                      transition={{ duration: 0.15 }}
                      className="absolute bottom-full left-0 mb-2 bg-white border border-[#cfe0f5] rounded-2xl p-2 flex flex-wrap gap-1 shadow-2xl z-30"
                    >
                      {REACTIONS.map(em => (
                        <button
                          key={em}
                          onClick={() => { if (currentUser) { onReact(post.id, em); setShowReactions(false); } }}
                          className={`w-8 h-8 rounded-xl flex items-center justify-center text-base hover:bg-slate-200 active:scale-90 transition-all ${userReacted === em ? 'bg-blue-500/30 ring-1 ring-blue-500' : ''}`}
                        >{em}</button>
                      ))}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            </div>

            {/* Quote button */}
            <button
              onClick={() => onQuote(post)}
              className="ml-auto inline-flex items-center gap-1.5 min-h-[38px] px-2 text-[12.5px] font-extrabold tracking-[0.05em] text-[#5b6b84] hover:text-[#2563eb] uppercase"
            >
              <svg width="12" height="12" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M3 10h11M3 6h11M3 14h5m5 4l3-3-3-3" />
              </svg>
              QUOTE
            </button>
          </div>
        </div>
      </div>
    </motion.div>
  );
};

// --- Main Component ---

const TopicThreadDetails: React.FC = () => {
  const { threadId } = useParams<{ threadId: string }>();
  const navigate = useNavigate();

  const [thread, setThread] = useState<ForumThread | null>(null);
  const [posts, setPosts] = useState<ForumPost[]>([]);
  const [replyContent, setReplyContent] = useState('');
  const [showSmileyPicker, setShowSmileyPicker] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [showOptions, setShowOptions] = useState(false);
  const [showShare, setShowShare] = useState(false);
  const [winnersRefreshKey, setWinnersRefreshKey] = useState(0);
  const [sending, setSending] = useState(false);

  // Edit post state
  const [editingPost, setEditingPost] = useState<ForumPost | null>(null);
  const [editContent, setEditContent] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  // Delete confirm
  const [deletingPost, setDeletingPost] = useState<ForumPost | null>(null);

  const replyRef = useRef<HTMLDivElement>(null);
  const replyInputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    try {
      const sess = localStorage.getItem('user_session');
      if (sess) setCurrentUser(JSON.parse(sess));
      fetch(`${API_BASE}/auth/me`, { headers: getAuthHeaders() })
        .then(r => r.ok ? r.json() : null)
        .then(data => { const fresh = data?.user || data; if (fresh?.id) setCurrentUser((prev: any) => ({ ...(prev || {}), ...fresh })); })
        .catch(() => {});
    } catch (e) { console.error(e); }
  }, []);

  const loadData = useCallback(async (silent = false) => {
    if (!threadId) return;
    if (!silent) setLoading(true);
    try {
      const [threadData, postsData] = await Promise.all([
        forumService.fetchThread(threadId),
        forumService.fetchPosts(threadId)
      ]);

      if (threadData?.id) {
        setThread(threadData);
        setPosts(postsData.sort((a, b) => a.timestamp - b.timestamp));
        setError(null);
      } else {
        setError('Topic not found.');
      }
    } catch (err) {
      if (!silent) setError('Could not load this topic.');
    } finally {
      if (!silent) setLoading(false);
    }
  }, [threadId]);

  useEffect(() => {
    loadData();
    const interval = setInterval(() => loadData(true), 8000);
    // [refreshqz] BBCode button: soft-refresh thread + replies in place.
    const onRefreshQz = (e: Event) => { e.preventDefault(); loadData(true); };
    window.addEventListener('fbd:refresh-quiz', onRefreshQz);
    return () => { clearInterval(interval); window.removeEventListener('fbd:refresh-quiz', onRefreshQz); };
  }, [loadData]);

  // Increment views once
  useEffect(() => {
    if (!threadId) return;
    forumService.updateThread(threadId, {}).catch(() => {});
    forumService.fetchThread(threadId).then(t => {
      if (t) forumService.updateThread(threadId, { views: (t.views || 0) + 1 }).catch(() => {});
    }).catch(() => {});
  }, [threadId]);

  // ── RP Reward System: forum topic reward ──────────────────────────────
  // Decoupled from the Quiz Board: every topic has a 🏆 Reward tab and
  // winners are picked only from this topic's repliers.
  const [showRewardModal, setShowRewardModal] = useState(false);
  // Manual Forum Quiz (2026-12-24): no quiz banner on the topic page —
  // only the header green dot marks an announcement quiz topic, and
  // Winner Selection lives in the 3-dot menu, passed only when the
  // server says this viewer may select (Admin, or Staff Host) and the
  // quiz is closed. Normal host/member never see it.
  const [manualQuiz, setManualQuiz] = useState<any>(null);
  useEffect(() => {
    if (!threadId) return;
    let active = true;
    fetch(`${API_BASE}/manual-quizzes/by-topic/${encodeURIComponent(threadId)}`, { headers: getAuthHeaders() })
      .then(r => (r.ok ? r.json() : null))
      .then(data => { if (active) setManualQuiz(data?.quiz || null); })
      .catch(() => {});
    return () => { active = false; };
  }, [threadId]);

  const viewerRole = String((currentUser as any)?.role || (currentUser as any)?.user_role || '').toLowerCase();
  const isStaff = viewerRole === 'admin' || viewerRole === 'moderator' || viewerRole === 'senior_staff';

  // Topic rewards are given manually by Admin/Moderator only.
  const canGiveReward = isStaff;

  const mainPost = posts.length > 0 ? posts[0] : null;
  const replies = mainPost ? posts.filter(p => p.id !== mainPost.id) : [];

  // Winner candidates: this topic's reply authors only (the OP author
  // counts only if they also replied), deduped with a reply count.
  // Deleted and system posts never make someone a candidate.
  const repliers = (() => {
    const byAuthor = new Map<string, { userId: string; username: string; avatar?: string; replyCount: number }>();
    for (const reply of replies) {
      if (reply.is_deleted || reply.topicHidden || reply.isSystemPost || !reply.authorId) continue;
      const existing = byAuthor.get(reply.authorId);
      if (existing) {
        existing.replyCount += 1;
      } else {
        byAuthor.set(reply.authorId, {
          userId: reply.authorId,
          username: reply.authorUsername || reply.authorName,
          avatar: reply.authorAvatar,
          replyCount: 1,
        });
      }
    }
    return Array.from(byAuthor.values());
  })();

  const handleSendReply = async () => {
    if (!replyContent.trim() || !threadId || !currentUser) return;
    if (thread?.isLocked && !isStaff) {
      triggerToast({ id: 'locked', senderId: 'system', senderName: 'Forums', senderAvatar: '', type: 'SYSTEM', message: '🔒 This topic is locked.', timestamp: Date.now(), isRead: false } as any);
      return;
    }

    setSending(true);
    try {
      await forumService.createPost(threadId, currentUser, replyContent, currentUser.ap || 0, currentUser.totalAp || 0);
      // Record smiley usage for Trending (fire-and-forget).
      void recordUsage(extractSmileyCodes(replyContent));
      setReplyContent('');
      // Reply-box copy never mentions an AP amount (user rule 2026-12-11):
      // the toast stays a plain success message whether or not the server
      // awarded AP for this reply (e.g. at the 20-posts/day cap).
      triggerToast({ id: 'reply-ok-' + Date.now(), senderId: 'system', senderName: 'Forums', senderAvatar: '', type: 'SYSTEM', message: '💬 Reply posted!', timestamp: Date.now(), isRead: false } as any);
      
      mongoService.addActivity({
        id: 'act_' + Date.now(),
        time: new Date().toLocaleTimeString([], { hour12: true, hour: '2-digit', minute: '2-digit' }),
        username: currentUser.username || currentUser.name,
        msg: `replied to the forum topic "${thread?.title || 'Unknown'}"`,
        timestamp: Date.now(),
        link: `/forum/thread/${threadId}`
      });

      if (thread?.authorId && thread.authorId !== currentUser.id) {
        mongoService.addNotification(thread.authorId, {
          id: 'reply-' + Date.now(),
          type: 'REPLY',
          senderId: currentUser.id,
          senderName: currentUser.username || currentUser.name,
          senderAvatar: currentUser.avatar,
          message: `${currentUser.username || currentUser.name} replied to your topic: ${thread.title}`,
          link: `/forum/thread/${threadId}`,
          timestamp: Date.now(),
          isRead: false
        });
      }

      await loadData(true);
      setTimeout(() => replyRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 300);
    } catch (err) {
      // Show the real reason (rate limit, word filter, network) when the
      // server provides one, instead of the generic message.
      const reason = forumApiErrorMessage(err);
      triggerToast({ id: 'reply-fail', senderId: 'system', senderName: 'Forums', senderAvatar: '', type: 'SYSTEM', message: reason ? `❌ Failed to post reply. ${reason}` : '❌ Failed to post reply.', timestamp: Date.now(), isRead: false } as any);
    } finally {
      setSending(false);
    }
  };

  const handleQuote = (p: ForumPost) => {
    const quote = `> **@${p.authorName} said:**\n> ${p.content.split('\n').join('\n> ')}\n\n`;
    setReplyContent(prev => prev + quote);
    setTimeout(() => {
      replyInputRef.current?.focus();
      replyRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 50);
  };

  const handleEdit = (p: ForumPost) => {
    setEditingPost(p);
    setEditContent(p.content);
  };

  const handleSaveEdit = async () => {
    if (!editingPost || !threadId || !editContent.trim()) return;
    setSavingEdit(true);
    try {
      await forumService.updatePost(threadId, editingPost.id, editContent.trim(), currentUser?.username, currentUser?.avatar, editingPost.id === mainPost?.id);
      // Record smiley usage for Trending (fire-and-forget).
      void recordUsage(extractSmileyCodes(editContent));
      triggerToast({ id: 'edit-ok', senderId: 'system', senderName: 'Forums', senderAvatar: '', type: 'SYSTEM', message: '✏️ Post updated!', timestamp: Date.now(), isRead: false } as any);
      setEditingPost(null);
      await loadData(true);
    } catch (err) {
      alert('Failed to update post.');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDeletePost = async (p: ForumPost) => {
    setDeletingPost(null);
    try {
      await forumService.deletePost(threadId!, p.id);
      triggerToast({ id: 'del-ok', senderId: 'system', senderName: 'Forums', senderAvatar: '', type: 'SYSTEM', message: '🗑️ Post deleted.', timestamp: Date.now(), isRead: false } as any);
      await loadData(true);
    } catch (err) {
      alert('Failed to delete post.');
    }
  };

  const handleToggleRepliesHidden = async () => {
    if (!thread) return;
    const hidden = !thread.repliesHidden;
    try {
      await forumService.toggleThreadRepliesHidden(thread.id, hidden);
      setThread(prev => prev ? { ...prev, repliesHidden: hidden } : prev);
      triggerToast({ id: 'replies-hide-' + Date.now(), senderId: 'system', senderName: 'Forums', senderAvatar: '', type: 'SYSTEM', message: hidden ? '🙈 Replies hidden. Members can still post.' : '👁️ Replies visible again.', timestamp: Date.now(), isRead: false } as any);
      await loadData(true);
    } catch (err) {
      alert(hidden ? 'Failed to hide replies.' : 'Failed to show replies.');
    }
  };

  const handleReact = async (postId: string, emoji: string) => {
    if (!currentUser) return;
    try {
      const result = await forumService.toggleReaction(postId, emoji, currentUser.id);
      setPosts(prev => prev.map(p => {
        if (p.id !== postId) return p;
        return { ...p, reactions: result.reactions, userReactions: result.userReactions };
      }));
    } catch (err) {
      console.error('Reaction failed:', err);
    }
  };

  const handleUpdateThread = async (updates: Partial<ForumThread>) => {
    if (!thread) return;
    try {
      await forumService.updateThread(thread.id, updates);
      setThread(prev => prev ? { ...prev, ...updates } : prev);
    } catch (err) { console.error(err); }
  };

  const handleDeleteThread = async () => {
    if (!thread) return;
    try {
      await forumService.deleteThread(thread.id);
      navigate('/forum');
    } catch (err) { console.error(err); }
  };

  const handleUpdateMainPost = async (content: string) => {
    if (!mainPost) return;
    await forumService.updatePost(threadId!, mainPost.id, content, currentUser?.username, currentUser?.avatar, true);
  };

  // --- Loading / Error states ---
  if (loading) return (
    <div className="forum-shell flex flex-col items-center justify-center gap-4">
      <div className="w-10 h-10 border-2 border-blue-500/20 border-t-blue-500 rounded-full animate-spin" />
      <span className="text-sm text-slate-500 font-bold uppercase tracking-widest">Loading thread...</span>
    </div>
  );

  if (error || !thread) return (
    <div className="forum-shell flex flex-col items-center justify-center gap-4 text-center px-4 sm:px-8">
      <span className="text-4xl">💬</span>
      <h2 className="text-base font-black text-slate-900">{error || 'Topic Not Found'}</h2>
      <p className="text-sm text-slate-500">This topic may have been deleted or moved.</p>
      <button onClick={() => navigate('/forum')} className="forum-btn-primary px-5 py-2.5 text-sm">
        Back to Forums
      </button>
    </div>
  );

  const uniquePosters = Array.from(new Set(posts.map(p => p.authorName)));
  const isTopicCreator = !!currentUser && [currentUser.id, currentUser.username, currentUser.name].filter(Boolean).map(String).includes(String(thread.authorId));
  const canSeeHiddenReplies = isTopicCreator || isStaff;

  return (
    <div className="min-h-screen bg-[#f0f7ff] text-[#12233f] font-sans antialiased relative overflow-x-hidden pb-3 sm:pb-24">
      <div className="absolute bottom-20 left-0 w-full max-w-[20rem] sm:w-80 h-80 bg-blue-600/4 rounded-full blur-[100px] pointer-events-none" />

      <main className="w-full max-w-[880px] mx-auto px-3 sm:px-5 pt-2.5 sm:pt-[18px]">
        {/* Demo topic-head card: back + green dot + title + 3-dot, stats inside */}
        <header className="bg-white border border-[#dbe7f5] rounded-[14px] shadow-[0_1px_3px_rgba(30,58,138,0.08),0_4px_14px_rgba(30,58,138,0.06)] px-3 py-[9px]">
          <div className="flex items-center gap-1.5">
            <button onClick={() => navigate(-1)} aria-label="Back to forum"
              className="inline-flex items-center justify-center w-8 h-9 shrink-0 -ml-1.5 rounded-[9px] text-[#1e3a8a] hover:bg-[#e8f1fe]">
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M15 5l-7 7 7 7"/></svg>
            </button>
            {manualQuiz && (
              <span className="w-2.5 h-2.5 rounded-full bg-[#22c55e] shrink-0 shadow-[0_0_0_3px_rgba(34,197,94,0.20)]"
                title="Announcement topic" aria-label="Announcement topic" role="img" />
            )}
            <h1 className="flex-1 min-w-0 text-[15px] sm:text-[17px] leading-[1.25] font-extrabold text-[#12233f] whitespace-nowrap overflow-hidden text-ellipsis">{thread.title}</h1>
            <button onClick={() => setShowOptions(true)} aria-label="Topic options" aria-haspopup="menu"
              className="inline-flex items-center justify-center min-w-9 h-9 px-2 shrink-0 border border-[#dbe7f5] rounded-[10px] bg-white text-[#12233f] hover:bg-[#e8f1fe]">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="5" r="1.9"/><circle cx="12" cy="12" r="1.9"/><circle cx="12" cy="19" r="1.9"/></svg>
            </button>
          </div>
          <div className="flex flex-wrap gap-x-3.5 gap-y-1 mt-1.5 text-[12.5px] text-[#5b6b84]">
            <span className="inline-flex items-center gap-[5px]" title="Replies" aria-label={`${replies.length} replies`}>💬 <b className="text-[#12233f] font-bold">{replies.length}</b></span>
            <span className="inline-flex items-center gap-[5px]" title="Views" aria-label={`${thread.views || 0} views`}>👁 <b className="text-[#12233f] font-bold">{thread.views || 0}</b></span>
            <span className="inline-flex items-center gap-[5px]" title="Unique posters" aria-label={`${uniquePosters.length} unique posters`}>👤 <b className="text-[#12233f] font-bold">{uniquePosters.length}</b></span>
            {(thread.tags || []).map(tag => (
              <span key={tag} className="inline-flex items-center px-2 py-[1px] rounded-full text-[11px] font-bold border border-[#dbe7f5] bg-[#e8f1fe] text-[#1e3a8a]">#{tag}</span>
            ))}
          </div>
        </header>

        <div className="flex justify-end gap-[18px] px-1 pt-1.5 pb-0.5">
          <button onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
            className="min-h-9 px-1 py-0.5 text-[12.5px] font-extrabold tracking-[0.05em] text-[#2563eb]">↑ FIRST</button>
          <button onClick={() => replyRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })}
            className="min-h-9 px-1 py-0.5 text-[12.5px] font-extrabold tracking-[0.05em] text-[#2563eb]">↓ REPLY</button>
        </div>

        {/* Locked banner */}
        {thread.isLocked && (
          <div className="bg-gradient-to-r from-rose-50 to-white border border-rose-200 rounded-2xl px-3 py-2 flex flex-wrap items-center gap-2">
            <span className="text-rose-600 text-lg shrink-0">🔒</span>
            <div>
              <p className="text-sm font-black text-rose-600">Topic Locked</p>
              <p className="text-xs sm:text-sm text-slate-500 font-medium">New replies are disabled. Only staff can reply.</p>
            </div>
          </div>
        )}

        {/* POSTS */}
        <div className="space-y-2.5">

          {/* Main post */}
          {mainPost && (
            <PostCard
              post={mainPost} index={0} isMainPost
              currentUser={currentUser} isStaff={isStaff}
              onQuote={handleQuote} onEdit={handleEdit}
              onDelete={p => setDeletingPost(p)}
              onReact={handleReact}
            />
          )}

          {thread.repliesHidden && (
            <div className="bg-white border border-dashed border-[#dbe7f5] rounded-xl px-3.5 py-[9px] flex items-center gap-2 text-[13px] text-[#5b6b84]">
              <span className="shrink-0">🙈</span>
              <span>{canSeeHiddenReplies
                ? '👁 Creator view. Posts are hidden for everyone else, but you can see them.'
                : 'Posts hidden. Only the main topic content is visible — you can still post a reply, but posts stay hidden until the creator shows them.'}</span>
            </div>
          )}

          {/* Replies */}
          {(!thread.repliesHidden || canSeeHiddenReplies) && replies.map((reply, i) => (
            <PostCard
              key={reply.id}
              post={reply} index={i + 1} isMainPost={false}
              currentUser={currentUser} isStaff={isStaff}
              onQuote={handleQuote} onEdit={handleEdit}
              onDelete={p => setDeletingPost(p)}
              onReact={handleReact}
            />
          ))}

          {/* Reply box */}
          <div ref={replyRef} className="bg-white border border-[#dbe7f5] rounded-[14px] shadow-[0_1px_3px_rgba(30,58,138,0.08),0_4px_14px_rgba(30,58,138,0.06)] px-3 py-2.5 relative focus-within:ring-2 focus-within:ring-[#2563eb]/40 transition-all">
            {thread.isLocked && !isStaff ? (
              <div className="text-center py-4">
                <p className="text-sm text-slate-500 font-bold">🔒 This topic is locked. New replies are disabled.</p>
              </div>
            ) : currentUser ? (
              <div>
                <div className="flex items-center gap-[9px]">
                  <img
                    src={currentUser.avatar || 'https://picsum.photos/seed/anon/200'}
                    alt={currentUser.username}
                    className="w-8 h-8 rounded-full object-cover shrink-0"
                  />
                  <div>
                    <span className="block text-sm font-bold text-[#12233f] leading-tight">{currentUser.username}</span>
                    <span className="block text-xs text-[#5b6b84] font-medium">Leave a reply</span>
                  </div>
                </div>
                <textarea
                  ref={replyInputRef}
                  value={replyContent}
                  onChange={e => setReplyContent(e.target.value)}
                  disabled={sending}
                  placeholder="Write your reply... Markdown formatting supported: **bold**, *italic*, > quote, `code`"
                  rows={3}
                  className="w-full mt-2 border border-[#dbe7f5] rounded-xl bg-[#f0f7ff] text-[#12233f] px-3 py-2.5 text-[15px] font-normal resize-y min-h-[44px] max-h-[180px] placeholder-slate-500 outline-none focus:outline-2 focus:outline-[#2563eb]"
                />
                <SmileySuggest beforeCaret={replyContent} onPick={(code) => setReplyContent(prev => prev + `:${code}: `)} />
                {showSmileyPicker && (
                  <SmileyPicker onInsert={(code) => setReplyContent(prev => prev + `:${code}: `)} onClose={() => setShowSmileyPicker(false)} />
                )}
                <div className="flex items-center gap-2 mt-2">
                  <span className="text-[12.5px] text-[#5b6b84]">{replyContent.length} chars</span>
                  <div className="flex items-center gap-2 ml-auto">
                    <button
                      type="button"
                      onClick={() => setShowSmileyPicker(v => !v)}
                      disabled={sending}
                      title="Smiley picker"
                      className={`w-[38px] h-[38px] rounded-full flex items-center justify-center text-[17px] active:scale-90 transition-all ${showSmileyPicker ? 'bg-[#2563eb] text-white' : 'bg-[#e8f1fe] hover:bg-blue-100'}`}
                    >
                      😊
                    </button>
                  <button
                    onClick={handleSendReply}
                    disabled={sending || !replyContent.trim()}
                    className="min-h-[42px] px-5 py-[9px] rounded-full bg-[#2563eb] hover:bg-[#1d4ed8] text-white font-extrabold text-[13.5px] tracking-[0.03em] disabled:opacity-45 disabled:cursor-not-allowed inline-flex items-center gap-1.5"
                  >
                    {sending ? (
                      <><div className="w-3.5 h-3.5 border-2 border-[#cfe0f5] border-t-white rounded-full animate-spin" /> Posting...</>
                    ) : 'POST REPLY'}
                  </button>
                  </div>
                </div>
              </div>
            ) : (
              <div className="text-center py-3 sm:py-6 space-y-2">
                <p className="text-sm text-slate-500 font-bold">Login to join the discussion</p>
                <button onClick={() => navigate('/login')} className="forum-btn-primary px-5 py-2.5 text-sm">
                  Sign In
                </button>
              </div>
            )}
          </div>
        </div>

      </main>

      {/* EDIT POST MODAL */}
      <AnimatePresence>
        {editingPost && (
          <div className="popup-overlay popup-overlay-flush flex items-end sm:items-center justify-center p-0 sm:p-4">
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              onClick={() => !savingEdit && setEditingPost(null)}
              className="absolute inset-0 bg-[#f0f7ff]/80 backdrop-blur-sm" />
            <motion.div
              initial={{ y: '100%', opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: '100%', opacity: 0 }}
              transition={{ type: 'spring', damping: 30, stiffness: 400 }}
              className="popup-panel forum-card rounded-t-3xl sm:rounded-3xl w-full max-w-2xl relative z-10"
            >
              <div className="border-b border-[#cfe0f5]/60 px-3 sm:px-6 py-4 flex items-center justify-between">
                <h3 className="text-sm font-black text-slate-900">✏️ Edit Post</h3>
                <button onClick={() => !savingEdit && setEditingPost(null)}
                  className="w-10 h-10 rounded-xl bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-500 hover:text-slate-900 transition-all text-sm">✕</button>
              </div>
              <div className="p-4 sm:p-6 space-y-4">
                <textarea
                  value={editContent} onChange={e => setEditContent(e.target.value)}
                  disabled={savingEdit} rows={8}
                  className="forum-input px-4 py-3.5 text-sm font-normal resize-none placeholder-slate-500 leading-relaxed"
                />
                <SmileySuggest beforeCaret={editContent} onPick={(code) => setEditContent(prev => prev + `:${code}: `)} />
                <div className="flex flex-wrap gap-3">
                  <button disabled={savingEdit} onClick={() => setEditingPost(null)}
                    className="w-1/3 py-3 border border-[#cfe0f5] hover:bg-slate-100 text-slate-500 font-bold text-sm uppercase tracking-widest rounded-2xl transition-all">Cancel</button>
                  <button disabled={savingEdit || !editContent.trim()} onClick={handleSaveEdit}
                    className="forum-btn-primary flex-1 py-3 text-sm">
                    {savingEdit ? <><div className="w-3.5 h-3.5 border-2 border-[#cfe0f5] border-t-white rounded-full animate-spin" /> Saving...</> : '💾 Save Changes'}
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* DELETE CONFIRM MODAL */}
      <AnimatePresence>
        {deletingPost && (
          <div className="popup-overlay flex items-center justify-center p-4">
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              onClick={() => setDeletingPost(null)}
              className="absolute inset-0 bg-[#f0f7ff]/80 backdrop-blur-sm" />
            <motion.div
              initial={{ scale: 0.9, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.9, opacity: 0 }}
              className="forum-card border-rose-300 p-4 sm:p-6 max-w-sm w-full relative z-10 text-center space-y-4"
            >
              <span className="text-4xl block">🗑️</span>
              <h3 className="text-sm font-black text-slate-900">Delete This Post?</h3>
              <p className="text-sm text-slate-500">This action cannot be undone. The post will be marked as deleted.</p>
              <div className="flex flex-wrap gap-3">
                <button onClick={() => setDeletingPost(null)}
                  className="flex-1 py-3 border border-[#cfe0f5] hover:bg-slate-100 text-slate-500 font-bold text-sm uppercase tracking-widest rounded-2xl transition-all">Cancel</button>
                <button onClick={() => handleDeletePost(deletingPost)}
                  className="flex-1 py-3 bg-rose-600 hover:bg-rose-500 text-white font-black text-sm uppercase tracking-widest rounded-2xl transition-all">Delete</button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* OPTIONS PANEL */}
      {showOptions && thread && (
        <TopicOptionsPane
          thread={thread}
          mainPost={mainPost}
          currentUser={currentUser}
          onUpdateThread={handleUpdateThread}
          onUpdateMainPost={handleUpdateMainPost}
          onDeleteThread={handleDeleteThread}
          onQuote={() => mainPost && handleQuote(mainPost)}
          onClose={() => setShowOptions(false)}
          onShare={() => setShowShare(true)}
          onToggleRepliesHidden={handleToggleRepliesHidden}
          onWinnerSelection={manualQuiz?.canSelectWinners && (manualQuiz.rewardStatus === 'none' || manualQuiz.rewardStatus === 'rejected') ? () => navigate(`/manual-quiz?tab=closed&winners=${manualQuiz.id}`) : undefined}
          canGiveReward={canGiveReward}
          onGiveReward={() => setShowRewardModal(true)}
          winnersRefreshKey={winnersRefreshKey}
        />
      )}

      {/* Share-to-Shout sheet — one shared sheet/handler for the Topic Options
          General tab Share action;
          sits above the pane (z-10000 > z-9999). */}
      {showShare && currentUser && (
        <ShareTopicSheet
          thread={thread}
          currentUser={currentUser}
          onClose={() => setShowShare(false)}
        />
      )}

      {/* RP: Give Reward modal for this topic (winner from repliers) */}
      {showRewardModal && thread && currentUser && (
        <RpGiveRewardModal
          topic={{ threadId: thread.id, title: thread.title, repliers }}
          currentUser={currentUser}
          onClose={() => setShowRewardModal(false)}
          onSubmitted={() => {
            // Refresh winners in the 🏆 Reward tab.
            setWinnersRefreshKey(k => k + 1);
          }}
        />
      )}
    </div>
  );
};

export default TopicThreadDetails;


import { avatarSrc, defaultAvatarUrl } from '../utils/defaultAvatar';
import React, { useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { ForumThread, ShoutEntry, User } from '../types';
import { mongoService } from '../services/mongoService';
import { apTransactionService } from '../services/apTransactionService';
import { getSocket } from '../services/socketService';
import { triggerToast } from './NotificationToast';
import { BBCodeParser } from './BBCodeParser';

interface ShareTopicSheetProps {
  thread: Pick<ForumThread, 'id' | 'title'>;
  currentUser: User;
  onClose: () => void;
}

/**
 * Share-to-Shout (user rule 2026-12-13): the forum Share button is only
 * for shouting — sharing a topic auto-posts a shout in the sharer's own
 * name with a beautiful English message containing the topic title and
 * its in-app [topic=…] link. This sheet previews the exact shout (built
 * once, posted verbatim) and reports the honest server outcome:
 * live / held for review / duplicate / rate limit / blocked — never a
 * success toast on failure. AP, activity and mentions fire only when the
 * shout actually goes live (same sequence as the Home shout composer).
 */
const ShareTopicSheet: React.FC<ShareTopicSheetProps> = ({ thread, currentUser, onClose }) => {
  const [posting, setPosting] = useState(false);

  // Built once: previewed below and posted verbatim. Brackets/newlines in
  // the title are sanitised so they cannot break the [topic=…] BBCode.
  const content = useMemo(() => {
    const safeTitle = (thread.title || '')
      .replace(/[\r\n]+/g, ' ')
      .replace(/[[\]]/g, '')
      .replace(/\s+/g, ' ')
      .trim() || 'this discussion';
    return `📢 Check out this discussion: [topic=${thread.id}]${safeTitle}[/topic] — join the conversation and share your thoughts!`;
  }, [thread.id, thread.title]);

  const toast = (message: string) => triggerToast({
    id: 'share-' + Date.now(), senderId: 'system', senderName: 'Forums',
    senderAvatar: '', type: 'SYSTEM', message, timestamp: Date.now(), isRead: false,
  } as any);

  const handlePostShout = async () => {
    if (posting) return;
    setPosting(true);
    // Fresh shout id on every confirm; displayId via the same
    // shout_id_counter pattern as the Home composer.
    const counter = parseInt(localStorage.getItem('shout_id_counter') || '100') + 1;
    localStorage.setItem('shout_id_counter', counter.toString());
    const shout: ShoutEntry = {
      id: `${Date.now()}-${Math.floor(Math.random() * 100000)}`,
      displayId: counter,
      user: currentUser.name,
      username: currentUser.username || currentUser.name.toLowerCase().replace(/\s+/g, ''),
      userId: currentUser.id,
      avatar: currentUser.avatar,
      content,
      time: 'Just now',
      timestamp: Date.now(),
      userReactions: {},
      replies: [],
      isPremium: !!currentUser.isPremium,
      isPinned: false,
      isClosed: false,
    };
    try {
      const res = await mongoService.addShoutStrict(JSON.parse(JSON.stringify(shout)));
      if (res?.held || res?.status === 'pending') {
        // Held for moderator review — not live, so no AP/activity/mentions.
        toast('🕒 Your shout was held for review — it will appear once a moderator approves it.');
        onClose();
        return;
      }
      // Live: mirror the Home shout-create sequence.
      const socket = getSocket();
      if (socket) socket.emit('shout:created', shout);
      apTransactionService.adjustUserAP(currentUser.id, 'SHOUT_POSTED', shout.id)
        .then(({ newBalance }) => {
          const saved = localStorage.getItem('user_session');
          if (saved) {
            const parsed = JSON.parse(saved);
            parsed.ap = newBalance;
            parsed.balance_ap = newBalance;
            localStorage.setItem('user_session', JSON.stringify(parsed));
            window.dispatchEvent(new Event('storage'));
          }
        })
        .catch(err => console.warn('Failed to award shout AP:', err));
      mongoService.addActivity({
        id: 'act_' + Date.now(),
        time: new Date().toLocaleTimeString([], { hour12: true, hour: '2-digit', minute: '2-digit' }),
        username: currentUser.username || currentUser.name,
        msg: `shared the forum topic "${thread.title}"`,
        timestamp: Date.now(),
        link: `/forum/thread/${thread.id}`,
      });
      import('../services/notificationService').then(({ notificationService }) => {
        notificationService.handleMentions(
          content,
          { id: currentUser.id, name: currentUser.name, avatar: currentUser.avatar },
          '/shouts',
          'shout',
        );
      }).catch(err => console.warn('Mentions trigger error:', err));
      toast('📢 Topic shared — your shout is live!');
      onClose();
    } catch (err: any) {
      const status = err?.status;
      const serverMsg = String(err?.body?.error || err?.body?.message || err?.message || '');
      if (status === 409) {
        toast('🕒 You already shared this recently — please wait a bit before sharing again.');
      } else if (status === 429) {
        toast('⏳ Too many shouts — please wait a minute and try again.');
      } else if (serverMsg.includes('blocked-word')) {
        toast('🚫 Your shout was blocked by the word filter.');
      } else if (/restrict|banned|muted|suspended/i.test(serverMsg)) {
        toast(`🚫 ${serverMsg}`);
      } else {
        toast(serverMsg && !serverMsg.startsWith('Shout failed')
          ? `❌ Could not share this topic. ${serverMsg}`
          : '❌ Could not share this topic. Please try again.');
      }
      // Sheet stays open on failure so the member can retry or cancel.
    } finally {
      setPosting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[10000] popup-overlay-flush flex items-end sm:items-center justify-center p-0 sm:p-4">
      <motion.div
        initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
        onClick={() => !posting && onClose()}
        className="absolute inset-0 bg-[#1e3a8a]/50 backdrop-blur-sm"
      />
      <motion.div
        initial={{ y: 40, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 40, opacity: 0 }}
        transition={{ type: 'spring', damping: 30, stiffness: 400 }}
        className="popup-panel forum-card relative z-10 w-full max-w-lg rounded-b-none sm:rounded-b-3xl p-5 sm:p-6 space-y-4"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="forum-eyebrow">Share Topic</p>
            <h2 className="text-base font-black text-slate-900 mt-0.5">Share as a shout</h2>
            <p className="text-xs text-slate-500 font-medium mt-0.5">
              This will be posted as a shout in your name.
            </p>
          </div>
          <button
            onClick={() => !posting && onClose()}
            className="forum-icon-btn w-10 h-10 shrink-0 text-sm font-black"
            aria-label="Close"
          >✕</button>
        </div>

        {/* Exact shout preview */}
        <div className="bg-[#f0f7ff] border border-[#cfe0f5] rounded-3xl p-4">
          <div className="flex items-center gap-3">
            <img
              src={avatarSrc(currentUser.avatar, currentUser.gender)}
              alt={currentUser.username || currentUser.name}
              className="forum-avatar-ring w-10 h-10"
              onError={e => { (e.target as HTMLImageElement).src = defaultAvatarUrl(currentUser.gender); }}
            />
            <div className="min-w-0">
              <p className="text-sm font-black text-slate-900 truncate">
                {currentUser.username || currentUser.name}
              </p>
              <p className="text-xs text-slate-500 font-bold">Just now</p>
            </div>
          </div>
          <div className="text-sm text-slate-700 leading-relaxed mt-3">
            <BBCodeParser rawText={content} />
          </div>
        </div>

        <div className="flex gap-3">
          <button
            onClick={onClose}
            disabled={posting}
            className="forum-btn-ghost flex-1 min-h-[44px] px-5 py-3 text-sm"
          >
            Cancel
          </button>
          <button
            onClick={handlePostShout}
            disabled={posting}
            className="forum-btn-primary flex-1 min-h-[44px] px-5 py-3 text-sm"
          >
            {posting
              ? <><span className="w-3.5 h-3.5 border-2 border-white/40 border-t-white rounded-full animate-spin" /> Posting…</>
              : '📢 Post Shout'}
          </button>
        </div>
      </motion.div>
    </div>
  );
};

export default ShareTopicSheet;

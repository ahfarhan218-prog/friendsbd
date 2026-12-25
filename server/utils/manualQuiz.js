// Manual Forum Quiz (2026-12-24): staff announce a forum-topic quiz;
// the quiz itself is played by replying in the topic. Status is always
// derived from server time + explicit close/cancel stamps, never from
// a client-supplied status. Push claims are atomic flag flips so the
// 60s watcher and lazy route sync can never double-send.
const { ManualQuiz } = require('../models/ManualQuiz');
const { ForumThread, ForumPost } = require('../models/Forum');
const User = require('../models/User');
const Notification = require('../models/Notification');
const { firePush, firePushToAll } = require('./pushSender');

const MIN = 60 * 1000;

function quizStatus(quiz, now = Date.now()) {
  if (!quiz) return 'closed';
  if (quiz.cancelledAt) return 'cancelled';
  if (quiz.closedAt || now >= Number(quiz.endAt || 0)) return 'closed';
  if (now >= Number(quiz.startAt || 0)) return 'running';
  return 'upcoming';
}

function isStaffUser(user) {
  if (!user || (user.role !== 'admin' && user.role !== 'moderator')) return false;
  if (user.role === 'moderator' && user.trialModeratorUntil && Number(user.trialModeratorUntil) <= Date.now()) return false;
  return true;
}

// Winner Selection visibility (user rule 2026-12-24): Admin sees every
// quiz; a Staff Host sees only their own topic; a normal-user host and
// ordinary members never see it. Server-enforced on every endpoint.
function canSelectWinners(user, quiz) {
  if (!user || !quiz) return false;
  if (user.role === 'admin') return true;
  return isStaffUser(user) && quiz.hostId === user.id;
}

function canManageQuiz(user, quiz) {
  if (!user || !quiz) return false;
  if (user.role === 'admin') return true;
  return isStaffUser(user) && (quiz.hostId === user.id || quiz.addedById === user.id);
}

// Participants = distinct reply authors (OP excluded unless they also
// replied), deleted/pending/system posts excluded — same rule as the
// existing forum-topic reward candidate list.
async function topicParticipants(topicId) {
  const posts = await ForumPost.find({ threadId: topicId }).sort({ timestamp: 1 }).lean();
  const byAuthor = new Map();
  for (const post of posts.slice(1)) {
    if (!post.authorId || post.is_deleted === true || post.topicHidden === true || post.status === 'pending' || post.isSystemPost === true) continue;
    const existing = byAuthor.get(post.authorId);
    if (existing) existing.replyCount += 1;
    else byAuthor.set(post.authorId, {
      userId: post.authorId,
      name: post.authorName || post.authorUsername || 'Member',
      username: post.authorUsername || post.authorName || '',
      avatar: post.authorAvatar || '',
      replyCount: 1,
      firstReplyAt: post.timestamp || null,
    });
  }
  const list = Array.from(byAuthor.values());
  // Refresh name/avatar/role from the user records when available.
  const users = await User.find({ id: { $in: list.map(p => p.userId) } }).lean().catch(() => []);
  const byId = new Map(users.map(u => [u.id, u]));
  for (const p of list) {
    const u = byId.get(p.userId);
    if (u) {
      p.name = u.name || u.username || p.name;
      p.username = u.username || p.username;
      p.avatar = u.avatar || p.avatar;
      p.role = u.role || 'user';
    }
  }
  return list.sort((a, b) => b.replyCount - a.replyCount || (a.firstReplyAt || 0) - (b.firstReplyAt || 0));
}

async function notifyAllMembers(quiz, message) {
  try {
    const users = await User.find({ isBanned: { $ne: true } }).select('id').lean();
    const now = Date.now();
    const ops = users
      .filter(u => u.id && u.id !== 'bot_chatgirl')
      .map(u => ({
        updateOne: {
          filter: { userId: u.id, id: `manual-quiz:${quiz.id}:member5` },
          update: { $setOnInsert: {
            id: `manual-quiz:${quiz.id}:member5`, userId: u.id,
            senderId: 'system', senderName: 'FriendsBD', senderAvatar: '',
            type: 'GAME_ALERT', message, timestamp: now, isRead: false,
            link: `/forum/thread/${quiz.topicId}`,
          } },
          upsert: true,
        },
      }));
    if (ops.length) await Notification.bulkWrite(ops, { ordered: false });
  } catch (err) {
    console.warn('[manual-quiz] member notification failed:', err.message);
  }
}

async function claimFlag(quizId, field, now) {
  const claimed = await ManualQuiz.findOneAndUpdate(
    { id: quizId, cancelledAt: { $exists: false }, $or: [{ [field]: { $exists: false } }, { [field]: null }] },
    { $set: { [field]: now, updatedAt: now } },
    { new: true }
  ).lean();
  return claimed;
}

// One sync pass: host push at T-10, member push+notification at T-5,
// Running push at start, auto-close + topic lock at end time. Called
// by the 60s watcher and lazily from the list/topic routes so a slept
// backend still converges on the next request. Never throws.
async function syncManualQuizzes(now = Date.now()) {
  let changed = 0;
  try {
    const quizzes = await ManualQuiz.find({
      cancelledAt: { $exists: false },
      $or: [
        { closedAt: { $exists: false } },
        { hostPushSentAt: { $exists: false } },
        { memberPushSentAt: { $exists: false } },
        { startedPushSentAt: { $exists: false } },
      ],
    }).lean();
    for (const quiz of quizzes) {
      const startAt = Number(quiz.startAt || 0);
      const endAt = Number(quiz.endAt || 0);
      const title = quiz.topicTitle || 'Forum Quiz';
      const url = `/forum/thread/${quiz.topicId}`;

      if (!quiz.hostPushSentAt && now >= startAt - 10 * MIN && now < endAt) {
        if (await claimFlag(quiz.id, 'hostPushSentAt', now)) {
          changed += 1;
          firePush(quiz.hostId, 'live-quiz', {
            title: '🧠 Your quiz starts in 10 minutes',
            body: `${title} — get ready, host!`,
            url, tag: `friendsbd:manual-quiz:${quiz.id}:host`,
          });
        }
      }
      if (!quiz.memberPushSentAt && now >= startAt - 5 * MIN && now < endAt) {
        if (await claimFlag(quiz.id, 'memberPushSentAt', now)) {
          changed += 1;
          const message = `🧠 Quiz starts in 5 minutes: ${title} (Host: ${quiz.hostName || 'Staff'})`;
          firePushToAll('live-quiz', {
            title: '🧠 Quiz starts in 5 minutes',
            body: `${title} — join the forum topic now!`,
            url, tag: `friendsbd:manual-quiz:${quiz.id}:member`,
          });
          await notifyAllMembers(quiz, message);
        }
      }
      if (!quiz.startedPushSentAt && now >= startAt && now < endAt) {
        if (await claimFlag(quiz.id, 'startedPushSentAt', now)) {
          changed += 1;
          firePushToAll('live-quiz', {
            title: '🟢 Quiz is Running',
            body: `${title} has started — reply in the topic to play!`,
            url, tag: `friendsbd:manual-quiz:${quiz.id}:started`,
          });
        }
      }
      if (!quiz.closedAt && now >= endAt) {
        const claimed = await ManualQuiz.findOneAndUpdate(
          { id: quiz.id, cancelledAt: { $exists: false }, $or: [{ closedAt: { $exists: false } }, { closedAt: null }] },
          { $set: { closedAt: endAt, closeReason: 'time', updatedAt: now } },
          { new: true }
        ).lean();
        if (claimed) {
          changed += 1;
          await ForumThread.findOneAndUpdate(
            { id: quiz.topicId },
            { $set: { isLocked: true, lockedBy: 'system', lockedAt: Date.now() } }
          ).catch(() => null);
        }
      }
    }
  } catch (err) {
    console.warn('[manual-quiz] sync failed:', err.message);
  }
  return changed;
}

function startManualQuizWatcher(intervalMs = 60000) {
  syncManualQuizzes().catch(() => {});
  return setInterval(() => syncManualQuizzes().catch(() => {}), intervalMs);
}

// Public card shape. Final info (participants / reward pool) is
// included ONLY after the quiz closes (user rule 2026-12-24); a running
// quiz exposes endAt so Home can show time left (2026-12-25).
function serializeQuiz(quiz, viewer, participantsCount, now = Date.now()) {
  const status = quizStatus(quiz, now);
  const closed = status === 'closed';
  return {
    id: quiz.id,
    serial: quiz.serial,
    quizCode: `Q-${String(quiz.serial).padStart(3, '0')}`,
    topicId: quiz.topicId,
    topicTitle: quiz.topicTitle,
    topicLink: `/forum/thread/${quiz.topicId}`,
    hostId: quiz.hostId,
    hostName: quiz.hostName,
    hostUsername: quiz.hostUsername,
    hostAvatar: quiz.hostAvatar,
    hostRole: quiz.hostRole,
    quizType: quiz.quizType,
    status,
    startAt: quiz.startAt,
    rulesLink: quiz.rulesLink || '/rules?tab=quiz',
    rewardStatus: quiz.rewardStatus || 'none',
    winners: closed ? (quiz.winners || []) : [],
    canManage: canManageQuiz(viewer, quiz),
    canSelectWinners: closed && canSelectWinners(viewer, quiz),
    isAdmin: !!viewer && viewer.role === 'admin',
    createdAt: quiz.createdAt,
    ...(status === 'running' ? { endAt: quiz.endAt } : {}),
    ...(closed ? {
      endAt: quiz.endAt,
      closedAt: quiz.closedAt || quiz.endAt,
      participants: participantsCount != null ? participantsCount : null,
    } : {}),
  };
}

module.exports = {
  quizStatus, isStaffUser, canSelectWinners, canManageQuiz,
  topicParticipants, syncManualQuizzes, startManualQuizWatcher, serializeQuiz,
};

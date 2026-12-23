// Shared RP reward-approval engine (Forum Quiz RP Reward System).
// Used by routes/rewardApprovals.js (manual grant confirm, PATCH /:id,
// approve-all) and the mod queue. Keeps ONE approve path so streaks,
// titles, pool accounting, notifications, shouts and logs can never
// drift apart.
//
// Hard rules enforced here:
// - RP is credited ONLY by the server, on a manual grant/approval.
//   Nothing auto-creates reward approvals anymore (2026-12-13).
// - Status flip is atomic: findOneAndUpdate {id, status:'Pending'} — a
//   double-approve can never credit twice. {_id:false} models are NEVER
//   .create()/.save()d; every write is a findOneAndUpdate upsert.
// - The RP pool is reserved atomically (rpPoolSpent guard) BEFORE the
//   status flip, so an approve can never push a quiz over its pool.
// - Approver != requester is checked by the caller (route) before this.
const crypto = require('crypto');
const RewardApproval = require('../models/RewardApproval');
const User = require('../models/User');
const Quiz = require('../models/Quiz');
const QuizSubmission = require('../models/QuizSubmission');
const Activity = require('../models/Activity');
const { logAdminAction, notifyUser } = require('../middleware/admin');
const rp = require('./rp');
const { recordRpHistory } = require('./rpHistory');
const { firePush } = require('./pushSender');
const { postSystemShout } = require('./systemShout');

function newApprovalId() {
  return `apr_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
}

function trunc(v, max) {
  return typeof v === 'string' ? v.slice(0, max) : '';
}

// Upsert an approval doc ({_id:false} model — never .create()/.save()).
async function upsertApproval(doc) {
  return RewardApproval.findOneAndUpdate(
    { id: doc.id },
    { $set: doc },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  ).lean();
}

// Sum of RP already committed for a quiz (Pending + Approved approvals).
async function committedRpForQuiz(quizId) {
  if (!quizId) return 0;
  const rows = await RewardApproval.find(
    { quiz_id: quizId, status: { $in: ['Pending', 'Approved'] } },
    { rp_amount: 1 }
  ).lean();
  return rows.reduce((s, r) => s + (Number(r.rp_amount) || 0), 0);
}

function isPlacement(approval) {
  return !!approval.quiz_id && !approval.bonusType && approval.position != null;
}

// Forum topic placement grant (2026-12-13): decoupled from the Quiz
// Board — quiz_id is '' and the topic is identified by forum_thread_id.
// Topic grants never touch rpWins/rpStreak (quiz placement only) and
// never post a celebration shout.
function isTopicPlacement(approval) {
  return !!approval.forum_thread_id && !approval.bonusType && approval.position != null;
}

function approvalCategory(approval, quiz) {
  const c = approval.category || (quiz && quiz.category);
  return rp.RP_CATEGORIES.includes(c) ? c : 'general';
}

// Did the user win a placement in the immediately previous quiz they
// submitted to? (Streak rule — see utils/rp.js nextStreak.)
async function wonPreviousQuiz(userId, currentQuizId) {
  const subs = await QuizSubmission.find({ userId }).sort({ timestamp: -1 }).lean();
  const prev = subs.find(s => s.quizId !== currentQuizId);
  if (!prev) return false;
  const win = await RewardApproval.exists({
    target_user_id: userId, quiz_id: prev.quizId,
    status: 'Approved', bonusType: null, position: { $ne: null },
  });
  return !!win;
}

// Create a Pending bonus approval. LEGACY helper: since the manual-RP
// rule (2026-12-13) NO auto path calls this (quiz close, first-win /
// streak, friend challenge and challenge-dispute creation were all
// removed). Kept exported only so nothing breaks if referenced; do not
// wire it back into an automatic flow. Returns the doc, or null when
// one already exists or the quiz pool cannot cover it.
async function createBonusApproval({ target, quiz, groupId, bonusType, rpAmount, reason, requesterId, requesterName, position }) {
  const existing = await RewardApproval.findOne({
    target_user_id: target.id, quiz_id: quiz ? quiz.id : undefined,
    bonusType, status: { $in: ['Pending', 'Approved'] },
  }).lean();
  if (existing) return null;
  if (quiz) {
    const committed = await committedRpForQuiz(quiz.id);
    if (!rp.poolAllows(quiz.rpPool ?? rp.DEFAULT_RP_POOL, committed, rpAmount)) return null;
  }
  const doc = {
    id: newApprovalId(),
    requested_by_id: requesterId || 'system',
    requested_by_username: requesterName || 'System',
    target_user_id: target.id,
    target_username: target.username || target.name || '',
    transaction_type: 'ADD',
    plusses_amount: 0,
    rp_amount: rpAmount,
    reason: trunc(reason, 2000),
    quiz_id: quiz ? quiz.id : '',
    quiz_title: quiz ? quiz.title : '',
    quiz_link: quiz ? (quiz.forumLink || '') : '',
    status: 'Pending',
    approved_by_id: null,
    approved_by_username: null,
    created_at: Date.now(),
    actioned_at: null,
    position: position != null ? position : null,
    difficulty: quiz ? quiz.difficulty : undefined,
    category: quiz ? quiz.category : undefined,
    groupId: groupId || null,
    bonusType,
    flagged: false,
  };
  return upsertApproval(doc);
}

// Winner-list message as a system shout (Chatgirl author, isSystem —
// excluded from Top Shouter/Highlights counts). Deterministic dedupe
// key per approval so a retry never double-posts.
async function postCelebrationShout({ username, position, quizTitle, rpAmount, approvalId, subjectId }) {
  try {
    await postSystemShout({
      content: `🏆 Winner: ${username} won ${rp.ordinal(position)} place in ${quizTitle}!`,
      source: 'winner', subjectId,
      dedupeKey: approvalId ? `winner:${approvalId}` : undefined,
    });
  } catch (err) {
    console.warn('RP celebration shout failed (non-fatal):', err.message);
  }
}

async function postRewardActivity({ username, position, quizTitle, rpAmount, link, isTopic, plussesAmount }) {
  try {
    const id = `act_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const plussesPart = plussesAmount > 0 ? ` + ${plussesAmount} Plusses` : '';
    const msg = isTopic && position != null
      ? `🎉 ${username} finished ${rp.ordinal(position)} in ${quizTitle} — ${rpAmount} RP${plussesPart}!`
      : position != null
        ? `🎉 ${username} finished ${rp.ordinal(position)} in ${quizTitle} — ${rpAmount} RP!`
        : `${username} received ${rpAmount} RP — ${quizTitle || 'reward'}`;
    await Activity.findOneAndUpdate(
      { id },
      { $set: { id, time: '', username, msg, isTopic: false, topicTitle: quizTitle || '', link: link || '', timestamp: Date.now() } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
  } catch (err) {
    console.warn('RP reward activity failed (non-fatal):', err.message);
  }
}

// Approve one Pending approval. Throws {status, message} on failure.
// `approver` = {id, name/username}. Returns {approval, credited}.
async function approveApproval(approval, approver) {
  const now = Date.now();
  const isAdd = approval.transaction_type !== 'MINUS';
  const dRp = (isAdd ? 1 : -1) * (Number(approval.rp_amount) || 0);
  const dPlusses = (isAdd ? 1 : -1) * (Number(approval.plusses_amount) || 0);
  const quiz = approval.quiz_id ? await Quiz.findOne({ id: approval.quiz_id }).lean() : null;
  const placement = isPlacement(approval);
  const topicPlacement = isTopicPlacement(approval);
  const category = approvalCategory(approval, quiz);

  // Pre-check balances for a MINUS so we fail before flipping status.
  const target = await User.findOne({ id: approval.target_user_id }).lean();
  if (!target) throw { status: 404, message: 'Target user not found.' };
  if (!isAdd) {
    if ((target.reputation_points || 0) + dRp < 0 || (target.plusses || 0) + dPlusses < 0) {
      throw { status: 400, message: 'Insufficient balance: the requested deduction exceeds the user’s plusses / RP.' };
    }
  }

  // 1) Reserve pool space atomically (quiz grants only, ADD only).
  //    The filter also matches quizzes whose rpPoolSpent field is missing
  //    (older docs predate the field); $inc creates it.
  let poolReserved = false;
  if (quiz && isAdd && dRp > 0) {
    const pool = Number(quiz.rpPool ?? rp.DEFAULT_RP_POOL);
    const reserved = await Quiz.findOneAndUpdate(
      { id: quiz.id, $or: [{ rpPoolSpent: { $exists: false } }, { rpPoolSpent: { $lte: pool - dRp } }] },
      { $inc: { rpPoolSpent: dRp } },
      { new: true }
    ).lean();
    if (!reserved) throw { status: 409, message: 'Quiz RP pool exhausted — this grant would exceed the quiz prize pool.' };
    poolReserved = true;
  }

  // 2) Atomic status flip (Pending-only guard — double-approve impossible).
  const flipped = await RewardApproval.findOneAndUpdate(
    { id: approval.id, status: 'Pending' },
    { $set: { status: 'Approved', approved_by_id: approver.id, approved_by_username: approver.name || approver.username || 'Admin', actioned_at: now } },
    { new: true }
  ).lean();
  if (!flipped) {
    if (poolReserved) await Quiz.findOneAndUpdate({ id: quiz.id }, { $inc: { rpPoolSpent: -dRp } });
    throw { status: 409, message: `Approval already ${approval.status}.` };
  }

  // 3) Credit the user atomically (streak + wins for placement grants).
  let newStreak = null;
  if (placement && isAdd) {
    const wonPrev = await wonPreviousQuiz(approval.target_user_id, approval.quiz_id);
    newStreak = rp.nextStreak(target.rpStreak, wonPrev);
  }
  const inc = { reputation_points: dRp, rpSeason: dRp, plusses: dPlusses };
  // Wallet audit E1: mirror total_rp on ADDs so the legacy field stops
  // diverging from reputation_points. MINUS grants are mirrored
  // separately below (floored at 0, best-effort) so a historically
  // diverged total_rp can never block the credit itself.
  if (dRp > 0) inc.total_rp = dRp;
  // Same mirror for Plusses: total_plusses is the lifetime mirror of
  // the canonical plusses balance, credited atomically in this $inc.
  if (dPlusses > 0) inc.total_plusses = dPlusses;
  inc[`rpByCategory.${category}`] = dRp;
  if (placement && isAdd) inc.rpWins = 1;
  const set = {};
  if (newStreak !== null) set.rpStreak = newStreak;
  if (placement && isAdd) set.rpLastWinAt = now;
  const creditFilter = { id: approval.target_user_id };
  if (dRp < 0) creditFilter.reputation_points = { $gte: -dRp };
  if (dPlusses < 0) creditFilter.plusses = { $gte: -dPlusses };
  const credited = await User.findOneAndUpdate(creditFilter, { $inc: inc, $set: set }, { new: true }).lean();
  if (!credited) {
    // Should not happen (pre-checked), but never leave a flipped approval
    // with no credit unnoticed — log loudly; admin can revoke/retry.
    console.warn(`RP approve: credit failed after flip for approval ${approval.id}`);
    throw { status: 400, message: 'Credit failed: insufficient balance.' };
  }

  if (dRp < 0 || dPlusses < 0) {
    // Wallet audit E1: mirror the MINUS onto legacy total_rp (and
    // total_plusses for a Plusses deduction), floored at 0
    // (best-effort — a diverged legacy value must not fail the
    // approval). Historical divergence still needs a live backfill.
    const mirror = {};
    if (dRp < 0) mirror.total_rp = { $max: [0, { $add: [{ $ifNull: ['$total_rp', 0] }, dRp] }] };
    if (dPlusses < 0) mirror.total_plusses = { $max: [0, { $add: [{ $ifNull: ['$total_plusses', 0] }, dPlusses] }] };
    await User.updateOne({ id: approval.target_user_id }, [{ $set: mirror }]).catch(() => {});
  }

  // 4) Auto-grant titles whose threshold the new all-time total crosses.
  const earnedTitles = rp.titlesForRp(credited.reputation_points);
  if (earnedTitles.length) {
    await User.findOneAndUpdate(
      { id: approval.target_user_id },
      { $addToSet: { rpTitles: { $each: earnedTitles } } }
    );
  }

  // 5) NO bonus auto-creation (manual RP only, user rule 2026-12-13):
  //    first-win / streak bonuses are no longer auto-created here.
  //    Streak + win counters above still update; any extra RP must be
  //    given manually by admin/host like every other reward.

  // 6) Notify + celebrate + activity + audit log.
  const approverName = approver.name || approver.username || 'Admin';
  if (placement) {
    await notifyUser(
      approval.target_user_id,
      `You finished ${rp.ordinal(approval.position)} and received ${approval.rp_amount} RP (${approval.quiz_title || 'quiz'})`,
      approval.quiz_link || undefined
    );
    // Browser push: quiz result / RP approval (fire-and-forget).
    firePush(approval.target_user_id, 'quiz-result', {
      title: `🏆 You placed ${rp.ordinal(approval.position)} — +${approval.rp_amount} RP!`,
      body: `${approval.quiz_title || 'Quiz'}: your reward was approved.`,
      url: approval.quiz_link || '/quiz',
      tag: `friendsbd:quiz-result:${approval.id}`,
    });
    await postCelebrationShout({
      username: approval.target_username, position: approval.position,
      quizTitle: approval.quiz_title || 'quiz', rpAmount: approval.rp_amount,
      approvalId: approval.id, subjectId: approval.target_user_id,
    });
  } else if (topicPlacement && isAdd) {
    // Forum topic grant: notify + push + winner system shout, but no
    // rpWins/rpStreak change. The link is
    // built from forum_thread_id — quiz_link stays empty on topic
    // grants so nothing quiz-shaped leaks into the topic path.
    const topicTitle = approval.forum_thread_title || 'forum topic';
    const topicLink = `/forum/thread/${approval.forum_thread_id}`;
    const plussesPart = approval.plusses_amount > 0 ? ` + ${approval.plusses_amount} Plusses` : '';
    await notifyUser(
      approval.target_user_id,
      `You finished ${rp.ordinal(approval.position)} and received ${approval.rp_amount} RP${plussesPart} (${topicTitle})`,
      topicLink
    );
    firePush(approval.target_user_id, 'quiz-result', {
      title: `🏆 You placed ${rp.ordinal(approval.position)} — +${approval.rp_amount} RP${plussesPart}!`,
      body: `${topicTitle}: your reward was approved.`,
      url: topicLink,
      tag: `friendsbd:quiz-result:${approval.id}`,
    });
    await postCelebrationShout({
      username: approval.target_username, position: approval.position,
      quizTitle: topicTitle, rpAmount: approval.rp_amount,
      approvalId: approval.id, subjectId: approval.target_user_id,
    });
  } else if (isAdd) {
    await notifyUser(
      approval.target_user_id,
      `Your reward request was approved: +${approval.plusses_amount} plusses, +${approval.rp_amount} RP.`
    );
    // Browser push: non-placement reward approval (fire-and-forget).
    firePush(approval.target_user_id, 'quiz-result', {
      title: '✅ Your reward was approved!',
      body: `+${approval.plusses_amount} plusses, +${approval.rp_amount} RP.`,
      url: '/rewards',
      tag: `friendsbd:quiz-result:${approval.id}`,
    });
  }
  if (topicPlacement) {
    await postRewardActivity({
      username: approval.target_username, position: approval.position,
      quizTitle: approval.forum_thread_title || 'forum topic',
      rpAmount: approval.rp_amount, plussesAmount: approval.plusses_amount,
      link: `/forum/thread/${approval.forum_thread_id}`, isTopic: true,
    });
  } else {
    await postRewardActivity({
      username: approval.target_username, position: placement ? approval.position : null,
      quizTitle: approval.quiz_title, rpAmount: approval.rp_amount, link: approval.quiz_link,
    });
  }
  if (dRp !== 0) {
    const sourceType = topicPlacement ? 'forum_reward' : placement ? 'quiz_reward' : 'manual_reward';
    await recordRpHistory({
      userId: approval.target_user_id, amount: dRp, sourceType,
      reason: approval.reason || approval.quiz_title || approval.forum_thread_title || 'Manual RP reward',
      actorId: approver.id, actorName: approverName,
      balanceAfter: credited.reputation_points, referenceId: approval.id,
      idempotencyKey: `reward-approval:${approval.id}:approve`, createdAt: now,
    });
  }
  await logAdminAction({
    byId: approver.id, byName: approverName,
    action: 'Reward Approval Approved',
    targetId: approval.target_user_id, targetType: 'user',
    details: `${approval.transaction_type} ${approval.plusses_amount} plusses / ${approval.rp_amount} RP — ${approval.reason || ''} (request ${approval.id})`,
  });

  return { approval: flipped, credited: { plusses: credited.plusses, total_plusses: credited.total_plusses, reputation_points: credited.reputation_points, rpSeason: credited.rpSeason, rpStreak: credited.rpStreak, rpWins: credited.rpWins } };
}

// Reject one Pending approval (atomic Pending-only flip + note + log).
async function rejectApproval(approval, approver, note) {
  const flipped = await RewardApproval.findOneAndUpdate(
    { id: approval.id, status: 'Pending' },
    { $set: { status: 'Rejected', approved_by_id: approver.id, approved_by_username: approver.name || approver.username || 'Admin', actioned_at: Date.now(), adminNote: trunc(note, 1000) || '' } },
    { new: true }
  ).lean();
  if (!flipped) throw { status: 409, message: `Approval already ${approval.status}.` };
  await logAdminAction({
    byId: approver.id, byName: approver.name || approver.username || 'Admin',
    action: 'Reward Approval Rejected',
    targetId: approval.target_user_id, targetType: 'user',
    details: `${approval.rp_amount} RP — ${note || approval.reason || ''} (request ${approval.id})`,
  });
  return flipped;
}

module.exports = {
  newApprovalId, trunc, upsertApproval, committedRpForQuiz,
  isPlacement, isTopicPlacement, approvalCategory, createBonusApproval,
  approveApproval, rejectApproval,
};

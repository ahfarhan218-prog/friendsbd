// Unified moderation queue (site-features build, 2026-12-06).
// GET /api/mod-queue — moderator+ (kind-aware guard, P2 — see
// requireModQueueAccess below), filter by ?kind= & ?status=. Items filed by active Elite
// members carry priority=true and sort first (priority desc, then
// newest first — Phase 4). POST /:kind/:refId/action
// executes the underlying action (delete content, warn, approve an
// anonymous shout, resolve a report/appeal, …) + AdminLog.
const express = require('express');
const router = express.Router();
const ModQueue = require('../models/ModQueue');
const Shout = require('../models/Shout');
const { ForumThread, ForumPost } = require('../models/Forum');
const Report = require('../models/Report');
const Appeal = require('../models/Appeal');
const RewardApproval = require('../models/RewardApproval');
const Verification = require('../models/Verification');
const Duel = require('../models/Duel');
const RpChallenge = require('../models/RpChallenge');
const User = require('../models/User');
const { awardDuelWinner } = require('../utils/economyCaps');
const { authenticateToken } = require('../middleware/auth');
const { hasModTool, hasPermission, logAdminAction, notifyUser } = require('../middleware/admin');
const { isActiveModerator } = require('../utils/modTools');
const { applyStrike } = require('../utils/moderation');
const { approveApproval, rejectApproval } = require('../utils/approveReward');
const { checkStaffPinUnlock } = require('../utils/staffPin');

const MOD_KINDS = ['report', 'appeal', 'reward-approval', 'anon-shout', 'spam-flag', 'verification', 'dispute'];

// Tool key that opens one kind for a moderator without the legacy
// `report.review` power or the umbrella `mod-queue` tool. Disputes have
// two tools (duels vs challenges) — see DISPUTE_TOOLS below.
const KIND_TOOLS = { report: ['report-dashboard'], verification: ['verified-review'] };
const DISPUTE_TOOLS = { duel: 'duel-dispute-settlement', challenge: 'challenge-dispute-review' };

function modQueueUserCan(user, kind) {
  if (!user) return false;
  if (user.role === 'admin') return true;
  if (!isActiveModerator(user)) return false;
  if (hasPermission(user, 'report.review')) return true;
  if (hasModTool(user, 'mod-queue')) return true;
  if (kind === 'dispute') {
    return hasModTool(user, DISPUTE_TOOLS.duel) || hasModTool(user, DISPUTE_TOOLS.challenge);
  }
  const tools = KIND_TOOLS[kind];
  return !!tools && tools.some((t) => hasModTool(user, t));
}

function requireModQueueAccess(req, res, next) {
  (async () => {
    try {
      const user = await User.findOne({ id: req.user.id }).lean();
      const kind = req.params.kind || req.query.kind;
      if (!user || !modQueueUserCan(user, kind)) {
        return res.status(403).json({ error: 'This tool has not been assigned to you.' });
      }
      const pinCheck = checkStaffPinUnlock(req, user);
      if (!pinCheck.ok) return res.status(pinCheck.status).json({ error: pinCheck.error, code: pinCheck.code, lockUntil: pinCheck.lockUntil });
      req.adminUser = user;
      next();
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  })();
}

router.get('/', authenticateToken, requireModQueueAccess, async (req, res) => {
  try {
    const filter = {};
    if (req.query.kind) {
      if (!MOD_KINDS.includes(req.query.kind)) return res.status(400).json({ error: 'Unknown kind.' });
      filter.kind = req.query.kind;
    }
    if (req.query.status) {
      if (!['pending', 'resolved', 'dismissed'].includes(req.query.status)) {
        return res.status(400).json({ error: 'Unknown status.' });
      }
      filter.status = req.query.status;
    }
    let items = await ModQueue.find(filter).sort({ priority: -1, createdAt: -1 }).limit(200).lean();
    // A moderator holding only one dispute tool must not see the other
    // tool's disputes: filter kind=dispute rows to the sources they hold.
    // Admins, `report.review` holders and `mod-queue` holders see all.
    if (filter.kind === 'dispute') {
      const me = req.adminUser;
      const canAll = me.role === 'admin' || hasPermission(me, 'report.review') || hasModTool(me, 'mod-queue');
      if (!canAll) {
        const allowed = new Set();
        if (hasModTool(me, DISPUTE_TOOLS.duel)) allowed.add('duel');
        if (hasModTool(me, DISPUTE_TOOLS.challenge)) allowed.add('challenge');
        items = items.filter((it) => allowed.has((it.meta && it.meta.source) || 'duel'));
      }
    }
    res.json(items);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

async function resolveQueueItem(item, actor, action, note) {
  await ModQueue.findOneAndUpdate(
    { id: item.id },
    { $set: { status: action === 'reject' ? 'dismissed' : 'resolved', resolvedBy: actor.id, resolvedAt: Date.now(), note: note || '' } }
  );
}

// POST /api/mod-queue/:kind/:refId/action {action, note?, winnerId?}
// - approve: publish held content (anon shout / spam-flag), resolve a
//   report, approve an appeal (unban), approve a reward approval,
//   approve a verification (User.isVerified=true), settle a dispute
//   (winnerId required — awards the winner).
// - reject: delete held content / dismiss the report / reject the
//   appeal, reward approval, verification, or dispute.
// - delete: delete the underlying content outright.
// - warn: send the author a system warning (+ strike for spam-flag).
router.post('/:kind/:refId/action', authenticateToken, requireModQueueAccess, async (req, res) => {
  try {
    const { kind, refId } = req.params;
    const { action, note, winnerId } = req.body || {};
    if (!MOD_KINDS.includes(kind)) return res.status(400).json({ error: 'Unknown kind.' });
    if (!['approve', 'reject', 'delete', 'warn'].includes(action)) {
      return res.status(400).json({ error: "action must be 'approve', 'reject', 'delete' or 'warn'." });
    }
    const item = await ModQueue.findOne({ kind, refId }).lean();
    if (!item) return res.status(404).json({ error: 'Queue item not found.' });
    if (item.status !== 'pending') return res.status(409).json({ error: 'This queue item is already resolved.' });
    const actor = { id: req.user.id, name: req.adminUser?.name || req.adminUser?.username || 'Moderator' };
    const meta = item.meta || {};
    let duelReward = null; // set when a duel dispute settlement pays/caps a reward

    if (kind === 'anon-shout' || kind === 'spam-flag') {
      // Underlying content is a Shout, a ForumThread or a ForumPost.
      const shout = await Shout.findOne({ id: refId }).lean();
      const thread = !shout ? await ForumThread.findOne({ id: refId }).lean() : null;
      const post = !shout && !thread ? await ForumPost.findOne({ id: refId }).lean() : null;
      const target = shout || thread || post;
      if (!target) return res.status(404).json({ error: 'Underlying content not found.' });
      const authorId = (shout && (shout.anonAuthorId || shout.userId)) || thread?.authorId || post?.authorId;
      if (action === 'approve') {
        if (shout) await Shout.findOneAndUpdate({ id: refId }, { $set: { status: 'live' } });
        if (thread) await ForumThread.findOneAndUpdate({ id: refId }, { $set: { status: 'live' } });
        if (post) await ForumPost.findOneAndUpdate({ id: refId }, { $set: { status: 'live' } });
        if (authorId && authorId !== 'anonymous') {
          await notifyUser(authorId, `Your ${kind === 'anon-shout' ? 'anonymous shout' : 'post'} was approved by a moderator and is now visible.`);
        }
      } else if (action === 'reject' || action === 'delete') {
        if (shout) await Shout.findOneAndDelete({ id: refId });
        if (thread) {
          await ForumThread.findOneAndDelete({ id: refId });
          await ForumPost.deleteMany({ threadId: refId });
        }
        if (post) await ForumPost.findOneAndUpdate({ id: refId }, { $set: { is_deleted: true } });
        if (authorId && authorId !== 'anonymous') {
          await notifyUser(authorId, `Your ${kind === 'anon-shout' ? 'anonymous shout' : 'post'} was removed by a moderator. Reason: ${note || 'Community guidelines violation'}.`);
        }
      } else if (action === 'warn') {
        if (authorId && authorId !== 'anonymous') {
          await notifyUser(authorId, `Warning from a moderator: ${note || 'Please follow the community guidelines.'}`);
          await applyStrike(authorId, { reason: note || 'Moderator warning from queue', by: actor });
        }
      }
    } else if (kind === 'report') {
      const report = await Report.findOne({ id: refId }).lean();
      if (!report) return res.status(404).json({ error: 'Report not found.' });
      if (action === 'approve') {
        await Report.findOneAndUpdate({ id: refId }, { $set: { status: 'resolved', resolvedBy: actor.id, resolvedAt: Date.now() } });
      } else if (action === 'reject' || action === 'delete') {
        await Report.findOneAndUpdate({ id: refId }, { $set: { status: 'dismissed', resolvedBy: actor.id, resolvedAt: Date.now() } });
      } else if (action === 'warn' && report.targetId) {
        await notifyUser(report.targetId, `Warning from a moderator: ${note || 'Your content was reported. Please follow the community guidelines.'}`);
      }
    } else if (kind === 'appeal') {
      const appeal = await Appeal.findOne({ id: refId }).lean();
      if (!appeal) return res.status(404).json({ error: 'Appeal not found.' });
      if (action === 'approve') {
        await Appeal.findOneAndUpdate({ id: refId }, { $set: { status: 'approved', reviewedBy: actor.id, reviewedByName: actor.name, reviewedAt: Date.now(), reviewNote: note || '' } });
        await User.findOneAndUpdate({ id: appeal.userId }, { $set: { isBanned: false, strikes: 0 }, $inc: { tokenVersion: 1 } });
        await notifyUser(appeal.userId, 'Your ban appeal was approved. Your account has been unbanned.');
      } else if (action === 'reject') {
        await Appeal.findOneAndUpdate({ id: refId }, { $set: { status: 'rejected', reviewedBy: actor.id, reviewedByName: actor.name, reviewedAt: Date.now(), reviewNote: note || '' } });
        await notifyUser(appeal.userId, `Your ban appeal was rejected. ${note || ''}`);
      } else if (action === 'warn') {
        await notifyUser(appeal.userId, `Warning from a moderator: ${note || 'Please follow the community guidelines.'}`);
      } else if (action === 'delete') {
        await Appeal.findOneAndUpdate({ id: refId }, { $set: { status: 'rejected', reviewedBy: actor.id, reviewedByName: actor.name, reviewedAt: Date.now(), reviewNote: note || 'Deleted by moderator' } });
      }
    } else if (kind === 'reward-approval') {
      const approval = await RewardApproval.findOne({ id: refId }).lean();
      if (!approval) return res.status(404).json({ error: 'Reward approval not found.' });
      if (action === 'approve') {
        // Approver must NOT be the requester (same rule as
        // PATCH /reward-approvals/:id — was missing here).
        if (approval.requested_by_id === req.user.id) {
          return res.status(403).json({ error: 'The requester cannot approve their own request.' });
        }
        try {
          await approveApproval(approval, actor);
        } catch (e) {
          return res.status(e.status || 500).json({ error: e.message || 'Approve failed.' });
        }
      } else if (action === 'reject') {
        await rejectApproval(approval, actor, note || '');
      } else if (action === 'warn') {
        await notifyUser(approval.target_user_id, `Warning from a moderator: ${note || 'Please follow the community guidelines.'}`);
      } else if (action === 'delete') {
        await rejectApproval(approval, actor, note || 'Deleted by moderator');
      }
    } else if (kind === 'verification') {
      const ver = await Verification.findOne({ id: refId }).lean();
      if (!ver) return res.status(404).json({ error: 'Verification application not found.' });
      if (action === 'approve') {
        await Verification.findOneAndUpdate({ id: refId }, { $set: { status: 'approved', reviewedBy: actor.id, reviewedByName: actor.name, reviewedAt: Date.now(), note: note || '' } });
        await User.findOneAndUpdate({ id: ver.userId }, { $set: { isVerified: true, verifiedBlueApplied: true, verifiedBlueSince: Date.now() } });
        await notifyUser(ver.userId, 'Your verification application was approved — you are now a verified member! 🎉');
      } else if (action === 'reject' || action === 'delete') {
        await Verification.findOneAndUpdate({ id: refId }, { $set: { status: 'rejected', reviewedBy: actor.id, reviewedByName: actor.name, reviewedAt: Date.now(), note: note || '' } });
        await notifyUser(ver.userId, `Your verification application was rejected. ${note || ''}`);
      } else if (action === 'warn') {
        await notifyUser(ver.userId, `Warning from a moderator: ${note || 'Please follow the community guidelines.'}`);
      }
    } else if (kind === 'dispute') {
      // Per-item re-check: the gate above admits either dispute tool for
      // kind=dispute, but a duel-only moderator must not settle a
      // challenge dispute (and vice versa).
      const source = (meta && meta.source) || 'duel';
      const canSettle = req.adminUser.role === 'admin'
        || hasPermission(req.adminUser, 'report.review')
        || hasModTool(req.adminUser, 'mod-queue')
        || hasModTool(req.adminUser, DISPUTE_TOOLS[source]);
      if (!canSettle) {
        return res.status(403).json({ error: 'This tool has not been assigned to you.' });
      }
      if (source === 'challenge') {
        // Challenge dispute (P2): filed via POST /api/mod-tools/
        // challenge-disputes. Approve = force-complete the challenge
        // (manual RP only, 2026-12-13: NO +10 RP bonus approvals are
        // auto-created); reject = dismiss, challenge unchanged.
        const challenge = await RpChallenge.findOne({ id: refId }).lean();
        if (!challenge) return res.status(404).json({ error: 'Challenge not found.' });
        if (action === 'approve') {
          await RpChallenge.findOneAndUpdate({ id: refId }, { $set: { status: 'Completed', bonusGranted: false, completed_at: Date.now() } });
          await notifyUser(challenge.challengerId, 'A moderator settled your challenge dispute: the challenge is marked completed.');
          await notifyUser(challenge.friendId, 'A moderator settled your challenge dispute: the challenge is marked completed.');
        } else if (action === 'warn') {
          const targetId = meta.reportedBy || meta.authorId || challenge.challengerId;
          await notifyUser(targetId, `Warning from a moderator: ${note || 'Please follow the community guidelines.'}`);
        }
        await resolveQueueItem(item, actor, action, note);
        await logAdminAction({
          byId: actor.id, byName: actor.name,
          action: `Mod Queue ${action}: dispute (challenge)`,
          targetId: refId, targetType: 'mod-queue:dispute',
          details: note || '',
        });
        return res.json({ success: true, kind, refId, action });
      }
      const duel = await Duel.findOne({ id: refId }).lean();
      if (!duel) return res.status(404).json({ error: 'Duel not found.' });
      if (action === 'approve') {
        if (!winnerId || ![duel.challengerId, duel.opponentId].includes(winnerId)) {
          return res.status(400).json({ error: 'winnerId (one of the two duelists) is required to settle a dispute.' });
        }
        const settledDuel = await Duel.findOneAndUpdate({ id: refId, status: 'disputed' }, { $set: { status: 'completed', winnerId, completedAt: Date.now() } }, { new: true }).lean();
        if (!settledDuel) return res.status(409).json({ error: 'Duel was already settled.' });
        // Elite duels pay double on settlement too (Phase 4: +40 RP +
        // 20 golden vs the normal +20 RP + 10 golden). Economy caps
        // (2026-12-23) apply here exactly as on the agreed-result path:
        // max 3 rewarded wins/day, same pair once/day, idempotent per
        // duel — shared utils/economyCaps.awardDuelWinner.
        const eliteDuel = duel.eliteOnly === true;
        const reward = await awardDuelWinner(duel, winnerId, {
          rp: eliteDuel ? 40 : 20,
          golden: eliteDuel ? 20 : 10,
          actorId: actor.id, actorName: actor.name,
          settledByMod: true,
        });
        duelReward = reward;
        if (reward.awarded) {
          await notifyUser(winnerId, `A moderator settled your disputed${eliteDuel ? ' 👑 Elite' : ''} duel in your favour: +${reward.rp} RP, +${reward.golden} golden. 🏆`);
        } else {
          await notifyUser(winnerId, `A moderator settled your disputed${eliteDuel ? ' 👑 Elite' : ''} duel in your favour! 🏆 No reward this time — ${reward.message || 'daily duel reward limit reached'}. The win still counts.`);
        }
        const loserId = winnerId === duel.challengerId ? duel.opponentId : duel.challengerId;
        await notifyUser(loserId, 'A moderator settled your disputed duel. Better luck next time!');
      } else if (action === 'reject' || action === 'delete') {
        await Duel.findOneAndUpdate({ id: refId }, { $set: { status: 'completed', completedAt: Date.now() } });
      } else if (action === 'warn') {
        const targetId = meta.reportedBy || duel.challengerId;
        await notifyUser(targetId, `Warning from a moderator: ${note || 'Please follow the community guidelines.'}`);
      }
    }

    await resolveQueueItem(item, actor, action, note);
    await logAdminAction({
      byId: actor.id, byName: actor.name,
      action: `Mod Queue ${action}: ${kind}`,
      targetId: refId, targetType: `mod-queue:${kind}`,
      details: note || '',
    });
    res.json({ success: true, kind, refId, action, ...(duelReward ? { reward: duelReward } : {}) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;

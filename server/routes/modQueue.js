// Unified moderation queue (site-features build, 2026-12-06).
// GET /api/mod-queue — moderator+ (requirePermission('report.review')
// or admin), filter by ?kind= & ?status=. Items filed by active Elite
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
const User = require('../models/User');
const { authenticateToken } = require('../middleware/auth');
const { requirePermission, logAdminAction, notifyUser } = require('../middleware/admin');
const { applyStrike } = require('../utils/moderation');
const { approveApproval, rejectApproval } = require('../utils/approveReward');

const MOD_KINDS = ['report', 'appeal', 'reward-approval', 'anon-shout', 'spam-flag', 'verification', 'dispute'];

router.get('/', authenticateToken, requirePermission('report.review'), async (req, res) => {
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
    const items = await ModQueue.find(filter).sort({ priority: -1, createdAt: -1 }).limit(200).lean();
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
router.post('/:kind/:refId/action', authenticateToken, requirePermission('report.review'), async (req, res) => {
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
        await approveApproval(approval, actor);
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
        await User.findOneAndUpdate({ id: ver.userId }, { $set: { isVerified: true } });
        await notifyUser(ver.userId, 'Your verification application was approved — you are now a verified member! 🎉');
      } else if (action === 'reject' || action === 'delete') {
        await Verification.findOneAndUpdate({ id: refId }, { $set: { status: 'rejected', reviewedBy: actor.id, reviewedByName: actor.name, reviewedAt: Date.now(), note: note || '' } });
        await notifyUser(ver.userId, `Your verification application was rejected. ${note || ''}`);
      } else if (action === 'warn') {
        await notifyUser(ver.userId, `Warning from a moderator: ${note || 'Please follow the community guidelines.'}`);
      }
    } else if (kind === 'dispute') {
      const duel = await Duel.findOne({ id: refId }).lean();
      if (!duel) return res.status(404).json({ error: 'Duel not found.' });
      if (action === 'approve') {
        if (!winnerId || ![duel.challengerId, duel.opponentId].includes(winnerId)) {
          return res.status(400).json({ error: 'winnerId (one of the two duelists) is required to settle a dispute.' });
        }
        await Duel.findOneAndUpdate({ id: refId }, { $set: { status: 'completed', winnerId, completedAt: Date.now() } });
        // Elite duels pay double on settlement too (Phase 4: +40 RP +
        // 20 golden vs the normal +20 RP + 10 golden).
        const eliteDuel = duel.eliteOnly === true;
        const settleRp = eliteDuel ? 40 : 20;
        const settleGolden = eliteDuel ? 20 : 10;
        await User.findOneAndUpdate({ id: winnerId }, { $inc: { reputation_points: settleRp, goldenCoins: settleGolden } });
        await notifyUser(winnerId, `A moderator settled your disputed${eliteDuel ? ' 👑 Elite' : ''} duel in your favour: +${settleRp} RP, +${settleGolden} golden. 🏆`);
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
    res.json({ success: true, kind, refId, action });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;

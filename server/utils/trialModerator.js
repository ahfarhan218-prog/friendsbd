// Trial moderator demotion (site-features build, 2026-12-06).
// A 5-min interval in server/index.js calls demoteExpiredTrials(): any
// moderator whose trialModeratorUntil has passed is demoted to role
// 'user' with permissions cleared and sessions revoked (tokenVersion
// bump). Expiry is ALSO enforced synchronously in requirePermission
// (middleware/admin.js) so an expired trial can never act even between
// interval runs.
const User = require('../models/User');
const { logAdminAction, notifyUser } = require('../middleware/admin');

async function demoteExpiredTrials(now = Date.now()) {
  const expired = await User.find({
    role: 'moderator',
    trialModeratorUntil: { $ne: null, $lte: now },
  }).lean();
  for (const u of expired) {
    await User.findOneAndUpdate(
      { id: u.id, role: 'moderator', trialModeratorUntil: { $lte: now } },
      { $set: { role: 'user', permissions: [] }, $unset: { trialModeratorUntil: '' }, $inc: { tokenVersion: 1 } }
    );
    await logAdminAction({
      byId: 'system', byName: 'System',
      action: 'Trial Moderator Expired — Demoted',
      targetId: u.id, targetType: 'user',
      details: `Trial ended ${new Date(Number(u.trialModeratorUntil)).toISOString()}`,
    });
    await notifyUser(u.id, 'Your trial moderator period has ended. Your moderator powers have been removed.');
  }
  return expired.length;
}

module.exports = { demoteExpiredTrials };

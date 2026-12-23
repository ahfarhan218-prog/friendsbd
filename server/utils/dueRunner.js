// Shared due-runner (site-features build, 2026-12-06).
// ONE 60s interval in server/index.js calls runDueTasks(): it publishes
// due scheduled announcements (as Announcement + shout) and due user
// scheduled-shouts, and snapshots the weekly digest when the week rolls
// over. Every publish claims its row atomically (pending -> published)
// so two overlapping runs can never publish twice. Pure publish logic
// lives here so the harness can require it without starting a server.
const ScheduledItem = require('../models/ScheduledItem');
const ScheduledShout = require('../models/ScheduledShout');
const Announcement = require('../models/Announcement');
const Shout = require('../models/Shout');
const User = require('../models/User');
const Digest = require('../models/Digest');
const { computeDigest, weekStartDhaka } = require('./digest');
const { firePushToAll } = require('./pushSender');

async function authorInfo(userId) {
  const u = userId ? await User.findOne({ id: userId }).lean() : null;
  if (u) return { name: u.name || u.username || 'Unknown', username: u.username || u.name || 'unknown', avatar: u.avatar || '' };
  return { name: 'System Admin', username: 'admin', avatar: 'https://picsum.photos/seed/admin/200' };
}

async function publishScheduledItems(now = Date.now()) {
  const due = await ScheduledItem.find({ status: 'pending', publishAt: { $lte: now } }).lean();
  for (const item of due) {
    // Atomic claim: only the run that flips pending -> published proceeds.
    const claimed = await ScheduledItem.findOneAndUpdate(
      { id: item.id, status: 'pending' },
      { $set: { status: 'published', publishedAt: now } },
      { new: true }
    ).lean();
    if (!claimed) continue;
    try {
      const author = await authorInfo(item.createdBy);
      if (item.kind === 'announcement') {
        const announcement = new Announcement({
          title: 'Announcement',
          content: String(item.text).slice(0, 10000),
          type: 'info',
          authorId: item.createdBy || 'system',
          authorName: author.name,
        });
        await announcement.save();
      }
      // Both kinds also go out as a shout (contract: announcements publish
      // "as Announcement + shout").
      const shout = {
        id: `sh_sched_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
        userId: item.createdBy || 'admin_user',
        user: author.name,
        username: author.username,
        avatar: author.avatar,
        content: String(item.text).slice(0, 2000),
        timestamp: now,
        userReactions: {},
        replies: [],
        isPremium: false,
        isPinned: false,
        isClosed: false,
        status: 'live',
      };
      await Shout.findOneAndUpdate({ id: shout.id }, { $set: shout }, { upsert: true, new: true, setDefaultsOnInsert: true });
      // Remember the published shout so the scheduled list can link to it.
      await ScheduledItem.findOneAndUpdate({ id: item.id }, { $set: { shoutId: shout.id } });
      // Browser push for scheduled announcements only (fire-and-forget;
      // quiet hours still apply per user). Scheduled shouts are user
      // content, not announcements — no push for those.
      if (item.kind === 'announcement') {
        firePushToAll('announcement', {
          title: '📢 FriendsBD announcement',
          body: String(item.text).slice(0, 300),
          url: '/',
          tag: `friendsbd:sched-ann:${item.id}`,
        });
      }
    } catch (err) {
      console.warn(`Due-runner: publish of scheduled item ${item.id} failed:`, err.message);
      // Roll the claim back so a later run retries.
      await ScheduledItem.findOneAndUpdate({ id: item.id }, { $set: { status: 'pending' }, $unset: { publishedAt: '' } }).catch(() => {});
    }
  }
  return due.length;
}

async function publishScheduledShouts(now = Date.now()) {
  const due = await ScheduledShout.find({ status: 'pending', publishAt: { $lte: now } }).lean();
  for (const item of due) {
    const claimed = await ScheduledShout.findOneAndUpdate(
      { id: item.id, status: 'pending' },
      { $set: { status: 'published', publishedAt: now } },
      { new: true }
    ).lean();
    if (!claimed) continue;
    try {
      const author = await authorInfo(item.userId);
      const shout = {
        id: `sh_sched_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
        userId: item.userId,
        user: author.name,
        username: author.username,
        avatar: author.avatar,
        content: String(item.text).slice(0, 2000),
        timestamp: now,
        userReactions: {},
        replies: [],
        isPremium: false,
        isPinned: false,
        isClosed: false,
        status: 'live',
      };
      await Shout.findOneAndUpdate({ id: shout.id }, { $set: shout }, { upsert: true, new: true, setDefaultsOnInsert: true });
      await ScheduledShout.findOneAndUpdate({ id: item.id }, { $set: { shoutId: shout.id } });
    } catch (err) {
      console.warn(`Due-runner: publish of scheduled shout ${item.id} failed:`, err.message);
      await ScheduledShout.findOneAndUpdate({ id: item.id }, { $set: { status: 'pending' }, $unset: { publishedAt: '' } }).catch(() => {});
    }
  }
  return due.length;
}

// Weekly digest snapshot: once per week (when the stored snapshot is for
// an older week), compute the digest for the current week and store it so
// GET /api/digest/latest is stable.
async function snapshotDigest(now = Date.now()) {
  const weekStart = weekStartDhaka(now);
  const id = `digest_${weekStart}`;
  const existing = await Digest.findOne({ id }).lean();
  if (existing) return false;
  const data = await computeDigest(now);
  await Digest.findOneAndUpdate(
    { id },
    { $set: { id, weekStart, data, createdAt: now } },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
  return true;
}

async function runDueTasks(now = Date.now()) {
  const publishedItems = await publishScheduledItems(now).catch((e) => { console.warn('Due-runner items error:', e.message); return 0; });
  const publishedShouts = await publishScheduledShouts(now).catch((e) => { console.warn('Due-runner shouts error:', e.message); return 0; });
  const snapshotted = await snapshotDigest(now).catch((e) => { console.warn('Due-runner digest error:', e.message); return false; });
  return { publishedItems, publishedShouts, snapshotted };
}

module.exports = { runDueTasks, publishScheduledItems, publishScheduledShouts, snapshotDigest };

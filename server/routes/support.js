// Real Support tickets (2026-12-23). User tickets are owner-private;
// staff access needs the `support.review` Power Checklist key (admins
// hold it implicitly) plus a valid Staff PIN unlock — requirePermission
// enforces both against the fresh DB record, so a moderator without the
// key never sees the tab and direct API calls get 403.
const express = require('express');
const router = express.Router();
const SupportTicket = require('../models/SupportTicket');
const User = require('../models/User');
const { authenticateToken } = require('../middleware/auth');
const { requirePermission, hasPermission, logAdminAction, notifyUser } = require('../middleware/admin');
const { sendChatgirlInboxMessage } = require('../utils/chatgirlMessage');

const CATEGORIES = ['Account', 'Reward', 'Payment', 'Game', 'Report', 'Other'];
const STATUSES = ['open', 'answered', 'closed'];
const MAX_TICKETS_PER_DAY = 5;
const REPLY_COOLDOWN_MS = 30 * 1000;
const MAX_MESSAGES_PER_TICKET = 100;

const uid = (p) => `${p}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
const clean = (v, max) => String(v || '').trim().slice(0, max);
// Screenshots come from POST /api/upload only — never an arbitrary URL.
// Attachment is fully optional: empty is fine, but a non-empty value
// must be our own /uploads/ path (relative, or absolute on this API
// host). An external URL that merely contains /uploads/ is rejected
// with a friendly message instead of being silently dropped.
const cleanAttachment = (v, host) => {
  const url = clean(v, 500);
  if (!url) return { url: '' };
  const pathOk = (path) => /^\/uploads\/[\w.\-\/]+$/.test(path) && !path.includes('..');
  if (url.startsWith('/')) return pathOk(url) ? { url } : { error: true };
  try {
    const parsed = new URL(url);
    if ((parsed.protocol === 'http:' || parsed.protocol === 'https:')
      && host && parsed.host === host && pathOk(parsed.pathname)) {
      return { url };
    }
  } catch { /* fall through to error */ }
  return { error: true };
};
const ATTACHMENT_ERROR = 'Please upload the screenshot again.';
// Raw server errors never reach the member; the real error is logged.
const fail = (res, err, message) => {
  console.error('[support]', err);
  return res.status(500).json({ error: message });
};
// Start of today in Asia/Dhaka as epoch ms (UTC+6, no DST).
function dhakaDayStart(now = Date.now()) {
  const dhaka = new Date(now + 6 * 60 * 60 * 1000);
  dhaka.setUTCHours(0, 0, 0, 0);
  return dhaka.getTime() - 6 * 60 * 60 * 1000;
}
const pub = (t) => ({
  id: t.id, userId: t.userId, username: t.username, name: t.name,
  category: t.category, subject: t.subject, status: t.status,
  assignedTo: t.assignedTo || '', assignedName: t.assignedName || '',
  messages: t.messages || [], unreadForStaff: !!t.unreadForStaff,
  unreadForUser: !!t.unreadForUser, createdAt: t.createdAt,
  updatedAt: t.updatedAt, lastReplyAt: t.lastReplyAt,
});

// ── User: create ticket (max 5/day Dhaka) ─────────────────────────────
router.post('/tickets', authenticateToken, async (req, res) => {
  try {
    const category = CATEGORIES.includes(req.body?.category) ? req.body.category : null;
    const subject = clean(req.body?.subject, 120);
    const message = clean(req.body?.message, 2000);
    if (!category) return res.status(400).json({ error: 'Choose a valid category.' });
    if (subject.length < 3) return res.status(400).json({ error: 'Subject is too short.' });
    if (message.length < 5) return res.status(400).json({ error: 'Message is too short.' });
    const attachment = cleanAttachment(req.body?.attachmentUrl, req.get('host'));
    if (attachment.error) return res.status(400).json({ error: ATTACHMENT_ERROR });
    const todayCount = await SupportTicket.countDocuments({
      userId: req.user.id, createdAt: { $gte: dhakaDayStart() },
    });
    if (todayCount >= MAX_TICKETS_PER_DAY) {
      return res.status(429).json({ error: `Daily support ticket limit reached (${MAX_TICKETS_PER_DAY}/day).` });
    }
    const me = await User.findOne({ id: req.user.id }).select('username name').lean();
    const now = Date.now();
    const ticket = {
      id: uid('sup'), userId: req.user.id,
      username: me?.username || '', name: me?.name || '',
      category, subject, status: 'open', assignedTo: '', assignedName: '',
      messages: [{
        id: uid('msg'), senderId: req.user.id, senderName: me?.name || me?.username || 'Member',
        senderRole: 'user', text: message,
        attachmentUrl: attachment.url || undefined, timestamp: now,
      }],
      unreadForStaff: true, unreadForUser: false,
      createdAt: now, updatedAt: now, lastReplyAt: now,
    };
    // findOneAndUpdate upsert — SupportTicket.create() calls save(),
    // which throws "document must have an _id before saving" on this
    // model's {_id: false} schema (same proven pattern as Appeal /
    // Activity / Notification). That bug failed EVERY new ticket,
    // with or without a screenshot.
    const saved = await SupportTicket.findOneAndUpdate(
      { id: ticket.id },
      { $setOnInsert: ticket },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    ).lean();
    res.json({ success: true, ticket: pub(saved || ticket) });
  } catch (err) { return fail(res, err, 'Could not send ticket. Please try again.'); }
});

// ── User: my tickets ──────────────────────────────────────────────────
router.get('/tickets', authenticateToken, async (req, res) => {
  try {
    const tickets = await SupportTicket.find({ userId: req.user.id })
      .sort({ updatedAt: -1 }).limit(100).lean();
    res.json({ tickets: tickets.map(pub) });
  } catch (err) { return fail(res, err, 'Something went wrong. Please try again.'); }
});

// ── User: one ticket (owner only; reading clears user-unread) ────────
router.get('/tickets/:id', authenticateToken, async (req, res) => {
  try {
    const ticket = await SupportTicket.findOne({ id: req.params.id }).lean();
    if (!ticket || ticket.userId !== req.user.id) {
      return res.status(404).json({ error: 'Ticket not found.' });
    }
    if (ticket.unreadForUser) {
      await SupportTicket.updateOne({ id: ticket.id }, { $set: { unreadForUser: false } });
      ticket.unreadForUser = false;
    }
    res.json({ ticket: pub(ticket) });
  } catch (err) { return fail(res, err, 'Something went wrong. Please try again.'); }
});

// ── User: reply (rate-limited; reopens an answered ticket) ───────────
router.post('/tickets/:id/reply', authenticateToken, async (req, res) => {
  try {
    const text = clean(req.body?.message, 2000);
    if (text.length < 1) return res.status(400).json({ error: 'Message is empty.' });
    const attachment = cleanAttachment(req.body?.attachmentUrl, req.get('host'));
    if (attachment.error) return res.status(400).json({ error: ATTACHMENT_ERROR });
    const ticket = await SupportTicket.findOne({ id: req.params.id }).lean();
    if (!ticket || ticket.userId !== req.user.id) {
      return res.status(404).json({ error: 'Ticket not found.' });
    }
    if (ticket.status === 'closed') {
      return res.status(400).json({ error: 'This ticket is closed. Open a new ticket if you still need help.' });
    }
    if ((ticket.messages || []).length >= MAX_MESSAGES_PER_TICKET) {
      return res.status(429).json({ error: 'This ticket has reached its message limit. Open a new ticket.' });
    }
    const lastMine = [...(ticket.messages || [])].reverse().find((m) => m.senderId === req.user.id);
    if (lastMine && Date.now() - lastMine.timestamp < REPLY_COOLDOWN_MS) {
      return res.status(429).json({ error: 'Please wait a few seconds before replying again.' });
    }
    const now = Date.now();
    const msg = {
      id: uid('msg'), senderId: req.user.id, senderName: ticket.name || ticket.username || 'Member',
      senderRole: 'user', text,
      attachmentUrl: attachment.url || undefined, timestamp: now,
    };
    await SupportTicket.updateOne(
      { id: ticket.id },
      { $push: { messages: msg }, $set: { status: 'open', unreadForStaff: true, updatedAt: now, lastReplyAt: now } },
    );
    const fresh = await SupportTicket.findOne({ id: ticket.id }).lean();
    res.json({ success: true, ticket: pub(fresh) });
  } catch (err) { return fail(res, err, 'Something went wrong. Please try again.'); }
});

// ── User: close own ticket ────────────────────────────────────────────
router.patch('/tickets/:id/close', authenticateToken, async (req, res) => {
  try {
    const r = await SupportTicket.updateOne(
      { id: req.params.id, userId: req.user.id, status: { $ne: 'closed' } },
      { $set: { status: 'closed', unreadForStaff: false, updatedAt: Date.now() } },
    );
    if (!r.matchedCount) return res.status(404).json({ error: 'Ticket not found.' });
    res.json({ success: true });
  } catch (err) { return fail(res, err, 'Something went wrong. Please try again.'); }
});

// ── Staff: unread count for the Admin Panel tab badge ────────────────
router.get('/admin/unread-count', authenticateToken, requirePermission('support.review'), async (req, res) => {
  try {
    const count = await SupportTicket.countDocuments({ unreadForStaff: true, status: { $ne: 'closed' } });
    res.json({ count });
  } catch (err) { return fail(res, err, 'Something went wrong. Please try again.'); }
});

// ── Staff: ticket list with category/status filters ──────────────────
router.get('/admin/tickets', authenticateToken, requirePermission('support.review'), async (req, res) => {
  try {
    const filter = {};
    if (CATEGORIES.includes(req.query.category)) filter.category = req.query.category;
    if (STATUSES.includes(req.query.status)) filter.status = req.query.status;
    const tickets = await SupportTicket.find(filter).sort({ updatedAt: -1 }).limit(200).lean();
    const unreadCount = await SupportTicket.countDocuments({ unreadForStaff: true, status: { $ne: 'closed' } });
    res.json({ tickets: tickets.map(pub), unreadCount });
  } catch (err) { return fail(res, err, 'Something went wrong. Please try again.'); }
});

// ── Staff: reply (notification + inbox popup to the member) ──────────
router.post('/admin/tickets/:id/reply', authenticateToken, requirePermission('support.review'), async (req, res) => {
  try {
    const text = clean(req.body?.message, 2000);
    if (text.length < 1) return res.status(400).json({ error: 'Message is empty.' });
    const attachment = cleanAttachment(req.body?.attachmentUrl, req.get('host'));
    if (attachment.error) return res.status(400).json({ error: ATTACHMENT_ERROR });
    const ticket = await SupportTicket.findOne({ id: req.params.id }).lean();
    if (!ticket) return res.status(404).json({ error: 'Ticket not found.' });
    if ((ticket.messages || []).length >= MAX_MESSAGES_PER_TICKET) {
      return res.status(429).json({ error: 'This ticket has reached its message limit.' });
    }
    const now = Date.now();
    const msg = {
      id: uid('msg'), senderId: req.adminUser.id,
      senderName: req.adminUser.name || req.adminUser.username || 'Support',
      senderRole: 'staff', text,
      attachmentUrl: attachment.url || undefined, timestamp: now,
    };
    await SupportTicket.updateOne(
      { id: ticket.id },
      { $push: { messages: msg }, $set: { status: 'answered', unreadForStaff: false, unreadForUser: true, updatedAt: now, lastReplyAt: now } },
    );
    // Member gets a notification AND a Chatgirl inbox message with the
    // inbox popup. Both best-effort; the reply itself already landed.
    await notifyUser(ticket.userId, `💬 Support replied to your ticket: ${ticket.subject}`, `/support?tab=mine&ticket=${ticket.id}`);
    await sendChatgirlInboxMessage(
      ticket.userId,
      `💬 Support replied to your ticket "${ticket.subject}". Open Help & Support to read the reply. [helpown]`,
      `support_${ticket.id}_${msg.id}`,
      now,
      {
        systemKind: 'support',
        senderName: 'Support',
        actionLink: `/support?tab=mine&ticket=${ticket.id}`,
        ticketId: ticket.id,
      },
    ).catch(() => null);
    await logAdminAction({
      byId: req.adminUser.id, byName: req.adminUser.name || req.adminUser.username,
      action: 'Support Reply', targetId: ticket.id, targetType: 'support-ticket',
      details: `Replied to @${ticket.username || ticket.userId} (${ticket.category}): ${ticket.subject}`,
    });
    const fresh = await SupportTicket.findOne({ id: ticket.id }).lean();
    res.json({ success: true, ticket: pub(fresh) });
  } catch (err) { return fail(res, err, 'Something went wrong. Please try again.'); }
});

// ── Staff: status / assign moderator ──────────────────────────────────
router.patch('/admin/tickets/:id', authenticateToken, requirePermission('support.review'), async (req, res) => {
  try {
    const ticket = await SupportTicket.findOne({ id: req.params.id }).lean();
    if (!ticket) return res.status(404).json({ error: 'Ticket not found.' });
    const set = { updatedAt: Date.now() };
    const changes = [];
    if (req.body?.status !== undefined) {
      if (!STATUSES.includes(req.body.status)) return res.status(400).json({ error: 'Invalid status.' });
      set.status = req.body.status;
      if (req.body.status === 'closed') set.unreadForStaff = false;
      changes.push(`status=${req.body.status}`);
    }
    if (req.body?.assignedTo !== undefined) {
      const assigneeId = clean(req.body.assignedTo, 80);
      if (!assigneeId) {
        set.assignedTo = ''; set.assignedName = '';
        changes.push('unassigned');
      } else {
        const assignee = await User.findOne({ id: assigneeId }).lean();
        if (!assignee || !hasPermission(assignee, 'support.review')) {
          return res.status(400).json({ error: 'Assignee must be an admin or a moderator with the Support permission.' });
        }
        set.assignedTo = assignee.id;
        set.assignedName = assignee.name || assignee.username || '';
        changes.push(`assigned=@${assignee.username || assignee.id}`);
      }
    }
    if (!changes.length) return res.status(400).json({ error: 'Nothing to update.' });
    await SupportTicket.updateOne({ id: ticket.id }, { $set: set });
    await logAdminAction({
      byId: req.adminUser.id, byName: req.adminUser.name || req.adminUser.username,
      action: 'Support Ticket Update', targetId: ticket.id, targetType: 'support-ticket',
      details: `${changes.join(', ')} — @${ticket.username || ticket.userId}: ${ticket.subject}`,
    });
    const fresh = await SupportTicket.findOne({ id: ticket.id }).lean();
    res.json({ success: true, ticket: pub(fresh) });
  } catch (err) { return fail(res, err, 'Something went wrong. Please try again.'); }
});

// ── Staff: mark read (clears the unread badge for this ticket) ───────
router.post('/admin/tickets/:id/read', authenticateToken, requirePermission('support.review'), async (req, res) => {
  try {
    await SupportTicket.updateOne({ id: req.params.id }, { $set: { unreadForStaff: false } });
    res.json({ success: true });
  } catch (err) { return fail(res, err, 'Something went wrong. Please try again.'); }
});

module.exports = router;
module.exports._test = { cleanAttachment, ATTACHMENT_ERROR };

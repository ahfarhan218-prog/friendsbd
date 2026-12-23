const express = require('express');
const router = express.Router();
const Event = require('../models/Event');
const User = require('../models/User');
const { authenticateToken } = require('../middleware/auth');

// Events honest (Apps partial fixes, Group B): there is no prize payout
// and no paid entry/ticket product, so nothing here promises a prize or
// charges coins any more.
//   • A client-sent `prize` is never accepted/stored, and legacy prize /
//     fee / ticket fields on old documents are stripped from responses.
//   • POST /:id/enter and POST /:id/ticket answer 410 Gone and charge
//     nothing (the old Tournament page is dead/unrouted and untouched;
//     this only stops the charging behind it).
//   • Free registration stays, but a past event cannot be registered for.
// Security (C-2): creation/registration are authenticated; the
// creator/registrant is always the token holder.

const EVENT_TYPES = ['tournament', 'quiz', 'giveaway', 'meetup', 'other'];

// Strip every legacy money/prize field before an event leaves the server.
function publicEvent(event) {
  if (!event) return event;
  const { prize, prizePool, entryFeeGolden, ticketPriceGolden, tickets, ...rest } =
    typeof event.toObject === 'function' ? event.toObject() : event;
  return rest;
}

function isPast(event, now = Date.now()) {
  if (!event) return false;
  if (event.status === 'completed') return true;
  const end = Number(event.endDate) || Number(event.date) || 0;
  return end > 0 && end < now;
}

router.get('/', async (req, res) => {
  try {
    const filter = {};
    if (req.query.status) filter.status = req.query.status;
    const events = await Event.find(filter).sort({ date: 1 }).lean();
    res.json(events.map(publicEvent));
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.post('/', authenticateToken, async (req, res) => {
  try {
    // NOTE: `prize` (and any fee/ticket price) is deliberately not read
    // from the body — it is not accepted or stored.
    const { title, description, type, date, endDate, maxParticipants } = req.body || {};
    if (!title || !date) return res.status(400).json({ error: 'title and date required.' });
    const dateMs = Number(date);
    if (!Number.isFinite(dateMs)) return res.status(400).json({ error: 'Invalid date.' });
    const maxP = maxParticipants === undefined ? undefined : Number(maxParticipants);
    if (maxP !== undefined && (!Number.isInteger(maxP) || maxP <= 0)) {
      return res.status(400).json({ error: 'Invalid maxParticipants.' });
    }
    const event = new Event({
      id: `evt_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
      title: String(title).slice(0, 200),
      description: typeof description === 'string' ? description.slice(0, 5000) : '',
      type: EVENT_TYPES.includes(type) ? type : 'other',
      date: dateMs,
      endDate: endDate ? Number(endDate) || undefined : undefined,
      maxParticipants: maxP,
      participants: [], status: dateMs > Date.now() ? 'upcoming' : 'ongoing',
      createdBy: req.user.id, createdAt: Date.now()
    });
    await event.save();
    res.json({ success: true, event: publicEvent(event) });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.post('/:id/register', authenticateToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const event = await Event.findOne({ id: req.params.id });
    if (!event) return res.status(404).json({ error: 'Event not found.' });
    if (isPast(event)) {
      return res.status(400).json({ error: 'This event has already passed. Registration is closed.' });
    }
    if (event.participants.includes(userId)) return res.status(409).json({ error: 'Already registered.' });
    if (event.maxParticipants && event.participants.length >= event.maxParticipants) {
      return res.status(400).json({ error: 'Event full.' });
    }
    event.participants.push(userId);
    await event.save();
    res.json({ success: true, event: publicEvent(event) });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ── Paid entry / tickets: DISABLED (410, no charge) ──────────────────
// These used to deduct golden coins for an entry/ticket with no payout
// or product behind them. They now refuse honestly and never touch a
// balance. Free registration above is the way to join an event.
function paidEntryDisabled(req, res) {
  return res.status(410).json({
    error: 'Paid entry and tickets are no longer available. No coins were charged — use free registration instead.',
    code: 'EVENT_PAID_ENTRY_DISABLED',
  });
}
router.post('/:id/enter', authenticateToken, paidEntryDisabled);
router.post('/:id/ticket', authenticateToken, paidEntryDisabled);

// GET /api/events/:id/entrants — participant user cards (read-only).
router.get('/:id/entrants', authenticateToken, async (req, res) => {
  try {
    const event = await Event.findOne({ id: req.params.id }).lean();
    if (!event) return res.status(404).json({ error: 'Event not found.' });
    const users = await User.find({ id: { $in: event.participants || [] } }).lean().select('id username name avatar level');
    const byId = new Map(users.map(u => [u.id, u]));
    res.json((event.participants || []).filter(id => byId.has(id)).map(id => byId.get(id)));
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// GET /api/events/:id/tickets/mine — legacy read-only: reports a ticket
// bought before paid tickets were disabled; never sells a new one.
router.get('/:id/tickets/mine', authenticateToken, async (req, res) => {
  try {
    const event = await Event.findOne({ id: req.params.id }).lean();
    if (!event) return res.status(404).json({ error: 'Event not found.' });
    const ticket = (event.tickets || []).find(t => t.userId === req.user.id) || null;
    res.json({ hasTicket: !!ticket, ticket });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

module.exports = router;

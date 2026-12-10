const express = require('express');
const router = express.Router();
const Event = require('../models/Event');
const User = require('../models/User');
const { authenticateToken } = require('../middleware/auth');
const { deductBalance } = require('../utils/economy');

// Tournament entry fee and ticket price default to 50 golden each
// (contract defaults); per-event overrides live on the Event doc.
const DEFAULT_ENTRY_FEE_GOLDEN = 50;
const DEFAULT_TICKET_PRICE_GOLDEN = 50;

// Security (C-2): event creation and registration are authenticated; the
// creator/registrant is always the token holder.
router.get('/', async (req, res) => {
  try {
    const filter = {};
    if (req.query.status) filter.status = req.query.status;
    const events = await Event.find(filter).sort({ date: 1 }).lean();
    res.json(events);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.post('/', authenticateToken, async (req, res) => {
  try {
    const { title, description, type, prize, date, endDate, maxParticipants } = req.body;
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
      type: typeof type === 'string' ? type.slice(0, 50) : '',
      prize: typeof prize === 'string' ? prize.slice(0, 200) : prize,
      date: dateMs,
      endDate: endDate ? Number(endDate) || undefined : undefined,
      maxParticipants: maxP,
      participants: [], status: dateMs > Date.now() ? 'upcoming' : 'ongoing',
      createdBy: req.user.id, createdAt: Date.now()
    });
    await event.save();
    res.json({ success: true, event });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.post('/:id/register', authenticateToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const event = await Event.findOne({ id: req.params.id });
    if (!event) return res.status(404).json({ error: 'Event not found.' });
    if (event.participants.includes(userId)) return res.status(409).json({ error: 'Already registered.' });
    if (event.maxParticipants && event.participants.length >= event.maxParticipants) {
      return res.status(400).json({ error: 'Event full.' });
    }
    event.participants.push(userId);
    await event.save();
    res.json({ success: true, event });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ── Site features: paid tournament entry + tickets ───────────────────

// POST /api/events/:id/enter — pay the entry fee (default 50 golden)
// and join the entrants. (Wallet audit E23: no prize-pool accumulation
// any more — there is no winner payout, so no pool is promised.)
router.post('/:id/enter', authenticateToken, async (req, res) => {
  try {
    const event = await Event.findOne({ id: req.params.id }).lean();
    if (!event) return res.status(404).json({ error: 'Event not found.' });
    if ((event.participants || []).includes(req.user.id)) {
      return res.status(409).json({ error: 'Already entered.' });
    }
    if (event.maxParticipants && (event.participants || []).length >= event.maxParticipants) {
      return res.status(400).json({ error: 'Event full.' });
    }
    const fee = Number(event.entryFeeGolden ?? DEFAULT_ENTRY_FEE_GOLDEN);
    const paid = await deductBalance(req.user.id, 'goldenCoins', fee, `Tournament entry: ${event.title}`);
    if (!paid) {
      return res.status(400).json({ error: `Not enough golden coins to enter (entry fee ${fee} golden).` });
    }
    const updated = await Event.findOneAndUpdate(
      { id: event.id, participants: { $ne: req.user.id } },
      // Wallet audit E23: the prize pool is GONE — entry fees used to
      // accumulate in Event.prizePool with no winner payout anywhere,
      // so the pool promised money that was never distributed. Fees are
      // still charged (entry), but nothing accumulates or displays as a
      // payable prize. (The Event.prizePool field stays on the model for
      // old documents; nothing writes it any more.)
      { $addToSet: { participants: req.user.id } },
      { new: true }
    ).lean();
    if (!updated) {
      // Entered concurrently — refund.
      await User.findOneAndUpdate({ id: req.user.id }, { $inc: { goldenCoins: fee } });
      return res.status(409).json({ error: 'Already entered.' });
    }
    res.json({ success: true, event: updated, goldenCoins: paid.goldenCoins });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// GET /api/events/:id/entrants — participant user cards.
router.get('/:id/entrants', authenticateToken, async (req, res) => {
  try {
    const event = await Event.findOne({ id: req.params.id }).lean();
    if (!event) return res.status(404).json({ error: 'Event not found.' });
    const users = await User.find({ id: { $in: event.participants || [] } }).lean().select('id username name avatar level');
    const byId = new Map(users.map(u => [u.id, u]));
    res.json((event.participants || []).filter(id => byId.has(id)).map(id => byId.get(id)));
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// POST /api/events/:id/ticket — buy a ticket (default 50 golden).
// 409 when the user already has one.
router.post('/:id/ticket', authenticateToken, async (req, res) => {
  try {
    const event = await Event.findOne({ id: req.params.id }).lean();
    if (!event) return res.status(404).json({ error: 'Event not found.' });
    if ((event.tickets || []).some(t => t.userId === req.user.id)) {
      return res.status(409).json({ error: 'You already have a ticket for this event.' });
    }
    const price = Number(event.ticketPriceGolden ?? DEFAULT_TICKET_PRICE_GOLDEN);
    const paid = await deductBalance(req.user.id, 'goldenCoins', price, `Event ticket: ${event.title}`);
    if (!paid) {
      return res.status(400).json({ error: `Not enough golden coins for a ticket (${price} golden).` });
    }
    const ticket = { userId: req.user.id, at: Date.now() };
    const updated = await Event.findOneAndUpdate(
      { id: event.id, 'tickets.userId': { $ne: req.user.id } },
      { $push: { tickets: ticket } },
      { new: true }
    ).lean();
    if (!updated) {
      await User.findOneAndUpdate({ id: req.user.id }, { $inc: { goldenCoins: price } });
      return res.status(409).json({ error: 'You already have a ticket for this event.' });
    }
    res.json({ success: true, ticket, goldenCoins: paid.goldenCoins });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// GET /api/events/:id/tickets/mine — the caller's ticket, if any.
router.get('/:id/tickets/mine', authenticateToken, async (req, res) => {
  try {
    const event = await Event.findOne({ id: req.params.id }).lean();
    if (!event) return res.status(404).json({ error: 'Event not found.' });
    const ticket = (event.tickets || []).find(t => t.userId === req.user.id) || null;
    res.json({ hasTicket: !!ticket, ticket });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

module.exports = router;

const express = require('express');
const router = express.Router();
const Event = require('../models/Event');
const { authenticateToken } = require('../middleware/auth');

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

module.exports = router;

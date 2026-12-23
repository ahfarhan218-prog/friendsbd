const mongoose = require('mongoose');

const eventSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  title: String,
  description: String,
  type: { type: String, enum: ['tournament', 'quiz', 'giveaway', 'meetup', 'other'], default: 'other' },
  // Legacy only: prize/fee/ticket fields stay on the schema so old
  // documents load, but nothing writes or returns them any more
  // (routes/events.js strips them; paid entry/tickets answer 410).
  prize: String,
  date: Number,
  endDate: Number,
  maxParticipants: Number,
  participants: [String],
  status: { type: String, enum: ['upcoming', 'ongoing', 'completed'], default: 'upcoming' },
  // ── Site features (2026-12-06): paid tournament entry + tickets.
  entryFeeGolden: { type: Number, default: 50 },
  ticketPriceGolden: { type: Number, default: 50 },
  prizePool: { type: Number, default: 0 }, // golden; grows by entry fees
  tickets: [{
    userId: String,
    at: Number,
  }],
  createdBy: String,
  createdAt: { type: Number, default: () => Date.now() }
});

module.exports = mongoose.model('Event', eventSchema);

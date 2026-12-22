const mongoose = require('mongoose');

// District Conquest BD season state: ONE document, mutated only through
// the version-CAS loop in routes/districtConquest.js so every game
// action is atomic (no partial payment without effect) and idempotent.
const districtConquestSchema = new mongoose.Schema({
  _id: { type: String, required: true },
  version: { type: Number, default: 0 },
  state: { type: mongoose.Schema.Types.Mixed, required: true },
  updatedAt: { type: Number, default: Date.now },
}, {
  // CRITICAL: Mongoose minimize (default true) strips empty objects on
  // document create — a fresh state lost players/squads/idempotency {}
  // and every /state load then crashed (500 "unavailable"). Keep them.
  minimize: false,
});

module.exports = mongoose.model('DistrictConquest', districtConquestSchema);

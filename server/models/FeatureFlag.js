// Feature flags (Elite Member Tools, Phase 4: SOCIAL — early access).
// A minimal server-side flag store: each flag has a key, a human label,
// and two rollout switches — enabledForElite (visible to active Elite
// members only) and enabledForAll (visible to everyone). A flag visible
// to nobody is off. The client checks visibility through
// GET /api/feature-flags/:key and hides gated features; the server
// enforces the same visibility on every gated endpoint, so a client
// that ignores the flag still gets a 403.
// {_id:false} — write via findOneAndUpdate upsert, NEVER .create()/.save().
const mongoose = require('mongoose');

const featureFlagSchema = new mongoose.Schema({
  key: { type: String, required: true, unique: true },
  label: String,
  description: String,
  enabledForElite: { type: Boolean, default: false },
  enabledForAll: { type: Boolean, default: false },
  updatedBy: String,
  updatedAt: { type: Number, default: () => Date.now() },
}, { _id: false });

module.exports = mongoose.model('FeatureFlag', featureFlagSchema);

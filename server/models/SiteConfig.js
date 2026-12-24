// Site-wide config, enforced server-side (Phase 1, 2026-12-01).
// Singleton document (id === 'site'): at most one row ever exists.
// - announcement / announcementStart / announcementEnd: banner text shown
//   while now is inside [start, end] (either bound may be null = open).
// - lockdown: when true, non-admins cannot post new content (shouts,
//   forum threads/posts) — reads still work.
// - maintenance: when true, non-admin authenticated requests to posting
//   routes get 503; the app can show maintenanceMessage instead.
// The old AdminPanel config only wrote these to localStorage, so nothing
// was ever enforced. GET is public so the app can check the flags without
// logging in; PATCH is admin-only.
const mongoose = require('mongoose');

const siteConfigSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true, default: 'site' },
  announcement: { type: String, default: '' },
  announcementStart: { type: Number, default: null },
  announcementEnd: { type: Number, default: null },
  lockdown: { type: Boolean, default: false },
  maintenance: { type: Boolean, default: false },
  maintenanceMessage: { type: String, default: '' },
  // ── Site features (2026-12-06) ──────────────────────────────────────
  bannerText: { type: String, default: '' },
  bannerEnabled: { type: Boolean, default: false },
  joinApprovalRequired: { type: Boolean, default: false },
  // ── Template Shop (2026-12-10) ──────────────────────────────────────
  // templateDefaults: the site-wide default template per slot, set by an
  // admin with PATCH /api/templates/defaults (Admin Panel "Default Set").
  // Users who own nothing see these. Missing keys fall back to the
  // built-in picks in server/utils/templates.js DEFAULT_TEMPLATES.
  templateDefaults: {
    sidebar: String,
    mobileNav: String,
    homeTitle: String,
    homeCard: String,
    homeProfileCard: String,
  },
  updatedBy: String,
  updatedAt: { type: Number, default: () => Date.now() },
  // ── Browser push scheduler (2026-12-10) ────────────────────────────
  // pushLastRun: { [jobKey]: claimValue } — once-per-day (or once-per-
  // event/spawn) dedupe for utils/pushScheduler.js runDuePushes. Keys:
  // birthday / memory / daily-digest / weekly-summary / streak-reminder
  // (Dhaka date or Monday key), event:<eventId> / coin:<game>:<spawnMs>
  // ('sent'). Written only via atomic findOneAndUpdate claims.
  pushLastRun: { type: mongoose.Schema.Types.Mixed, default: {} },
  // ── Special Day auto-wish (2026-12-16) ─────────────────────────────
  // specialDayOverrides: { [dayId]: { enabled, kicker, title, bn,
  // message, channels: {banner, notification, shout}, start, end } } —
  // admin edits over the code catalog in utils/specialDays.js (empty =
  // catalog defaults, so a deploy on a special day works with no seed).
  // specialDayClaims: { [`${dayId}_${occurrenceStart}_${channel}`]:
  // { status: 'claimed'|'done', at, ... } } — atomic once-per-occurrence
  // dedupe for the notification/shout senders. Both are internal: the
  // public GET /api/site-config strips them (routes/siteConfig.js).
  specialDayOverrides: { type: mongoose.Schema.Types.Mixed, default: {} },
  specialDayClaims: { type: mongoose.Schema.Types.Mixed, default: {} },
  // ── Rules page seed marker (2026-12-24) ─────────────────────────────
  // rulesSeedVersion: set to 1 after the one-time rules catalog seed
  // (utils/rulesSeed.js) so admin edits/deletes are never re-seeded.
  // Internal: the public GET /api/site-config strips it.
  rulesSeedVersion: { type: Number, default: 0 },
}, { _id: false });

module.exports = mongoose.model('SiteConfig', siteConfigSchema);

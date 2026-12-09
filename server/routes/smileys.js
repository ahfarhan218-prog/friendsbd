// Smiley system (2026-12-06) — Phase 1 base + Phase 2 picked ideas.
//
// Storage: user-uploaded images live in MongoDB as base64 (never on
// Render disk — disk wipes on redeploy). The 100 system defaults live
// in the CLIENT code (utils/defaultSmileys.ts) and are never in this
// collection; the server only reserves their codes (see
// utils/defaultSmileyCodes.js).
//
// Every write is a findOneAndUpdate upsert — all three models here are
// {_id: false}, so .create()/.save() silently never persist (the bug
// class from PRs #48/#51/#56).
//
// Hard rules (server-enforced, never trusted from the client):
// - Upload: Admin / Moderator / active-Premium only (DB role + premium
//   checked per request). JPG/PNG/GIF only, <= 100 KB, <= 128x128 px
//   (magic bytes + header dimensions, utils/smileyImage.js). Code
//   2-10 lowercase alnum, unique across defaults + uploads.
// - NO count limits (user decision 2026-12-06): no per-user cap, no
//   daily cap. Size/dimension limits DO stay.
// - Approval: Admin uploads go live immediately; Moderator + Premium
//   uploads stay Pending until an Admin approves (reject needs a reason).
// - Usage (:code: in a post) is counted per code per ISO week for the
//   Trending list; per-smiley useCount feeds the Creator Leaderboard.
// - Admin delete makes old usages fall back to plain :code: text —
//   rendering is a live client-side lookup, so nothing stored breaks.
const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const Smiley = require('../models/Smiley');
const SmileyUsage = require('../models/SmileyUsage');
const SmileyRequest = require('../models/SmileyRequest');
const User = require('../models/User');
const { authenticateToken } = require('../middleware/auth');
const { requireAdmin, requireAdminOrMod, requireModTool, logAdminAction, notifyUser } = require('../middleware/admin');
const { isPremiumActive } = require('../utils/membership');
const { validateSmileyImage } = require('../utils/smileyImage');
const { DEFAULT_SMILEY_CODES, ELITE_SMILEY_CODES } = require('../utils/defaultSmileyCodes');

const CODE_RE = /^[a-z0-9]{2,10}$/;
const DEFAULT_CODE_SET = new Set(DEFAULT_SMILEY_CODES);
// ── Elite Member Tools (Phase 4: SOCIAL) ──────────────────────────
// The Elite smiley pack (10 codes, faces in utils/defaultSmileys.ts).
// Only active Elite members may USE these codes (POST /use, favourites)
// or list the pack (GET /elite-pack). Rendering is a live client-side
// lookup, so everyone can still SEE an Elite smiley in someone else's
// post — the gate is on using it, not on seeing it.
const ELITE_CODE_SET = new Set(ELITE_SMILEY_CODES);
const ELITE_PACK = ELITE_SMILEY_CODES.map((code) => ({
  code,
  name: {
    crown: 'Elite Crown', gold: 'Solid Gold', vip: 'VIP', royal: 'Royal',
    gem: 'Gem', champ: 'Champion', legend: 'Legend', elite: 'Elite',
    diamond: 'Diamond', trophy: 'Trophy',
  }[code] || code,
  eliteOnly: true,
}));

function newId(prefix) {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
}
function trunc(s, n) {
  return typeof s === 'string' ? s.slice(0, n) : s;
}

// ISO week key, e.g. '2026-W49'.
function isoWeekKey(d = new Date()) {
  const date = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const day = (date.getUTCDay() + 6) % 7; // Mon = 0
  date.setUTCDate(date.getUTCDate() - day + 3); // Thursday of this week
  const firstThursday = new Date(Date.UTC(date.getUTCFullYear(), 0, 4));
  const fday = (firstThursday.getUTCDay() + 6) % 7;
  firstThursday.setUTCDate(firstThursday.getUTCDate() - fday + 3);
  const week = 1 + Math.round((date.getTime() - firstThursday.getTime()) / (7 * 24 * 3600 * 1000));
  return `${date.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

// DB-record check: admin, any moderator, or active premium. Never the JWT.
async function canUpload(userId) {
  const u = await User.findOne({ id: userId }).lean();
  if (!u) return null;
  if (u.role === 'admin' || u.role === 'moderator') return u;
  if (isPremiumActive(u)) return u;
  return null;
}

function publicSmiley(doc) {
  const d = doc.toObject ? doc.toObject() : doc;
  return {
    id: d.id, code: d.code, name: d.name, mime: d.mime, data: d.data,
    width: d.width, height: d.height, size: d.size,
    uploadedBy: d.uploadedBy, uploadedByUsername: d.uploadedByUsername,
    status: d.status, rejectReason: d.rejectReason || '',
    useCount: d.useCount || 0, createdAt: d.createdAt,
  };
}

// GET /api/smileys — approved user-uploaded smileys (gallery: User Uploads tab).
router.get('/', authenticateToken, async (req, res) => {
  try {
    const docs = await Smiley.find({ status: 'Approved' }).sort({ createdAt: -1 }).limit(200).lean();
    res.json({ smileys: docs.map(publicSmiley) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/smileys/mine — the caller's own uploads, any status.
router.get('/mine', authenticateToken, async (req, res) => {
  try {
    const docs = await Smiley.find({ uploadedBy: req.user.id }).sort({ createdAt: -1 }).lean();
    res.json({ smileys: docs.map(publicSmiley) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/smileys/pending — Admin Approval Queue.
router.get('/pending', authenticateToken, requireModTool('smiley-review'), async (req, res) => {
  try {
    const docs = await Smiley.find({ status: 'Pending' }).sort({ createdAt: 1 }).lean();
    res.json({ smileys: docs.map(publicSmiley) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/smileys/trending — most-used codes this ISO week (top 5).
router.get('/trending', authenticateToken, async (req, res) => {
  try {
    const rows = await SmileyUsage.find({ week: isoWeekKey() }).sort({ count: -1 }).limit(5).lean();
    res.json({ trending: rows.map((r) => ({ code: r.code, count: r.count })) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/smileys/leaderboard — top creators by total uses of their smileys.
router.get('/leaderboard', authenticateToken, async (req, res) => {
  try {
    const rows = await Smiley.aggregate([
      { $match: { status: 'Approved' } },
      { $group: { _id: '$uploadedByUsername', totalUses: { $sum: '$useCount' }, smileys: { $sum: 1 } } },
      { $sort: { totalUses: -1 } },
      { $limit: 10 },
    ]);
    res.json({ leaderboard: rows.map((r) => ({ username: r._id || 'Unknown', totalUses: r.totalUses, smileys: r.smileys })) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/smileys/elite-pack — the Elite-only smiley pack (10 codes).
// Active Elite only (403 otherwise). The faces live in the client
// (utils/defaultSmileys.ts ELITE_SMILEYS); this endpoint is the
// server-side proof of the pack and its gate.
router.get('/elite-pack', authenticateToken, async (req, res) => {
  try {
    const u = await User.findOne({ id: req.user.id }).lean();
    if (!isPremiumActive(u)) {
      return res.status(403).json({ error: 'The Elite smiley pack is for active Elite members.' });
    }
    res.json({ smileys: ELITE_PACK });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/smileys/favourites — the caller's starred codes.
router.get('/favourites', authenticateToken, async (req, res) => {
  try {
    const u = await User.findOne({ id: req.user.id }).lean();
    const favs = Array.isArray(u?.favouriteSmileys) ? u.favouriteSmileys : [];
    // Drop codes that no longer exist (deleted upload) — defaults always exist.
    // Elite pack codes only survive the filter for active Elite callers.
    const approved = await Smiley.find({ status: 'Approved' }, { code: 1 }).lean();
    const known = new Set([...DEFAULT_CODE_SET, ...approved.map((s) => s.code)]);
    if (isPremiumActive(u)) for (const c of ELITE_CODE_SET) known.add(c);
    res.json({ favourites: favs.filter((c) => known.has(c)) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/smileys/favourites/:code — star a smiley.
router.post('/favourites/:code', authenticateToken, async (req, res) => {
  try {
    const code = String(req.params.code || '').toLowerCase();
    if (!CODE_RE.test(code)) return res.status(400).json({ error: 'Invalid code.' });
    // Elite pack codes can only be starred by active Elite members.
    if (ELITE_CODE_SET.has(code)) {
      const u = await User.findOne({ id: req.user.id }).lean();
      if (!isPremiumActive(u)) {
        return res.status(403).json({ error: 'The Elite smiley pack is for active Elite members.' });
      }
    }
    const known = DEFAULT_CODE_SET.has(code) || ELITE_CODE_SET.has(code) || (await Smiley.findOne({ code, status: 'Approved' }).lean());
    if (!known) return res.status(404).json({ error: 'Smiley not found.' });
    await User.findOneAndUpdate({ id: req.user.id }, { $addToSet: { favouriteSmileys: code } });
    res.json({ ok: true, code });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/smileys/favourites/:code — unstar a smiley.
router.delete('/favourites/:code', authenticateToken, async (req, res) => {
  try {
    const code = String(req.params.code || '').toLowerCase();
    await User.findOneAndUpdate({ id: req.user.id }, { $pull: { favouriteSmileys: code } });
    res.json({ ok: true, code });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/smileys — upload a smiley. { name, code, imageData } where
// imageData is a data URL (data:image/png;base64,...) or raw base64.
router.post('/', authenticateToken, async (req, res) => {
  try {
    const uploader = await canUpload(req.user.id);
    if (!uploader) {
      return res.status(403).json({ error: 'Only Premium users, Moderators and Admins can upload smileys.' });
    }
    const name = typeof req.body.name === 'string' ? req.body.name.trim() : '';
    const code = typeof req.body.code === 'string' ? req.body.code.trim().toLowerCase() : '';
    if (!name || name.length > 50) {
      return res.status(400).json({ error: 'Name is required (max 50 characters).' });
    }
    if (!CODE_RE.test(code)) {
      return res.status(400).json({ error: 'Code must be 2-10 lowercase letters or numbers.' });
    }
    if (DEFAULT_CODE_SET.has(code)) {
      return res.status(409).json({ error: 'That code is taken by a system smiley.' });
    }
    const imageData = req.body.imageData;
    if (typeof imageData !== 'string' || !imageData) {
      return res.status(400).json({ error: 'imageData is required.' });
    }
    let b64 = imageData;
    const dataUrl = imageData.match(/^data:(image\/(?:jpeg|png|gif));base64,(.+)$/);
    if (dataUrl) b64 = dataUrl[2];
    // Reject non-base64 garbage: Node silently drops bad chars on decode.
    const buf = Buffer.from(b64, 'base64');
    if (!b64 || buf.length === 0 || buf.toString('base64') !== b64.replace(/\s/g, '')) {
      return res.status(400).json({ error: 'Invalid image data.' });
    }
    const check = validateSmileyImage(buf);
    if (!check.ok) return res.status(400).json({ error: check.error });
    // Duplicate image check (same bytes, still live).
    const hash = crypto.createHash('sha256').update(buf).digest('hex');
    const dup = await Smiley.findOne({ hash, status: { $in: ['Pending', 'Approved'] } }).lean();
    if (dup) {
      return res.status(409).json({ error: `This image was already uploaded as :${dup.code}:.` });
    }
    // Code taken by a live upload — unless it is the uploader's own
    // Rejected row, which may be re-uploaded (fixed image, same code).
    const existing = await Smiley.findOne({ code }).lean();
    if (existing && !(existing.status === 'Rejected' && existing.uploadedBy === req.user.id)) {
      return res.status(409).json({ error: 'That code is already taken.' });
    }
    const status = uploader.role === 'admin' ? 'Approved' : 'Pending';
    const doc = await Smiley.findOneAndUpdate(
      { code },
      {
        $set: {
          name: trunc(name, 50), mime: check.mime, data: b64,
          width: check.width, height: check.height, size: check.size, hash,
          uploadedBy: req.user.id, uploadedByUsername: uploader.username || uploader.name || '',
          status, rejectReason: '', useCount: existing ? (existing.useCount || 0) : 0,
          actionedAt: status === 'Approved' ? Date.now() : null,
          actionedBy: status === 'Approved' ? req.user.id : null,
        },
        $setOnInsert: { id: newId('sml'), createdAt: Date.now() },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
    await logAdminAction({
      byId: req.user.id, byName: uploader.username || uploader.name || '',
      action: 'SMILEY_UPLOAD', targetId: doc.id, targetType: 'smiley',
      details: `:${code}: "${name}" (${status})`,
    });
    res.json({ smiley: publicSmiley(doc), status });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PATCH /api/smileys/:id/approve — Admin approves a pending upload.
router.patch('/:id/approve', authenticateToken, requireModTool('smiley-review'), async (req, res) => {
  try {
    const doc = await Smiley.findOneAndUpdate(
      { id: req.params.id, status: 'Pending' },
      { $set: { status: 'Approved', rejectReason: '', actionedAt: Date.now(), actionedBy: req.user.id } },
      { new: true }
    );
    if (!doc) return res.status(409).json({ error: 'Smiley is not pending.' });
    await logAdminAction({
      byId: req.user.id, byName: req.adminUser.username || req.adminUser.name || '',
      action: 'SMILEY_APPROVE', targetId: doc.id, targetType: 'smiley',
      details: `:${doc.code}: approved`,
    });
    await notifyUser(doc.uploadedBy, `Your smiley :${doc.code}: was approved and is now live!`, '/smiley');
    res.json({ smiley: publicSmiley(doc) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PATCH /api/smileys/:id/reject — Admin rejects a pending upload (reason required).
router.patch('/:id/reject', authenticateToken, requireModTool('smiley-review'), async (req, res) => {
  try {
    const reason = typeof req.body.reason === 'string' ? req.body.reason.trim() : '';
    if (!reason) return res.status(400).json({ error: 'A reason is required to reject.' });
    const doc = await Smiley.findOneAndUpdate(
      { id: req.params.id, status: 'Pending' },
      { $set: { status: 'Rejected', rejectReason: trunc(reason, 500), actionedAt: Date.now(), actionedBy: req.user.id } },
      { new: true }
    );
    if (!doc) return res.status(409).json({ error: 'Smiley is not pending.' });
    await logAdminAction({
      byId: req.user.id, byName: req.adminUser.username || req.adminUser.name || '',
      action: 'SMILEY_REJECT', targetId: doc.id, targetType: 'smiley',
      details: `:${doc.code}: rejected — ${reason}`,
    });
    await notifyUser(doc.uploadedBy, `Your smiley :${doc.code}: was rejected. Reason: ${reason}`, '/smiley');
    res.json({ smiley: publicSmiley(doc) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/smileys/:id — Admin deletes any smiley; the owner may
// delete their own Pending upload. Old :code: usages fall back to plain
// text (live client-side lookup), so nothing stored breaks.
router.delete('/:id', authenticateToken, async (req, res) => {
  try {
    const doc = await Smiley.findOne({ id: req.params.id }).lean();
    if (!doc) return res.status(404).json({ error: 'Smiley not found.' });
    const me = await User.findOne({ id: req.user.id }).lean();
    const isAdmin = me && me.role === 'admin';
    const isOwnPending = doc.uploadedBy === req.user.id && doc.status === 'Pending';
    if (!isAdmin && !isOwnPending) {
      return res.status(403).json({ error: 'Only an admin can delete this smiley.' });
    }
    await Smiley.deleteOne({ id: req.params.id });
    if (isAdmin) {
      await logAdminAction({
        byId: req.user.id, byName: me.username || me.name || '',
        action: 'SMILEY_DELETE', targetId: doc.id, targetType: 'smiley',
        details: `:${doc.code}: deleted`,
      });
    }
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/smileys/use — record :code: usage (fire-and-forget from the
// client after a post goes through). { codes: [':gm:', ...] } — each
// code counts once per call. Unknown codes are ignored.
router.post('/use', authenticateToken, async (req, res) => {
  try {
    const raw = Array.isArray(req.body.codes) ? req.body.codes : [];
    const codes = [...new Set(raw.map((c) => String(c).toLowerCase()))].slice(0, 20);
    if (!codes.length) return res.json({ recorded: 0 });
    // ── Elite Member Tools (Phase 4: SOCIAL) ──────────────────
    // The Elite pack is usable only by active Elite members. A
    // non-Elite caller that tries even one Elite code gets a 403 and
    // nothing is recorded — the server never trusts the client's
    // picker to hide the pack.
    const triedElite = codes.some((c) => ELITE_CODE_SET.has(c));
    if (triedElite) {
      const u = await User.findOne({ id: req.user.id }).lean();
      if (!isPremiumActive(u)) {
        return res.status(403).json({ error: 'The Elite smiley pack is for active Elite members.' });
      }
    }
    const approved = await Smiley.find({ status: 'Approved' }, { code: 1 }).lean();
    const known = new Set([...DEFAULT_CODE_SET, ...ELITE_CODE_SET, ...approved.map((s) => s.code)]);
    const valid = codes.filter((c) => known.has(c));
    const week = isoWeekKey();
    for (const code of valid) {
      await SmileyUsage.findOneAndUpdate(
        { id: `${code}:${week}` },
        { $inc: { count: 1 }, $setOnInsert: { code, week } },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      );
      await Smiley.updateOne({ code, status: 'Approved' }, { $inc: { useCount: 1 } });
    }
    res.json({ recorded: valid.length });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Smiley Requests ────────────────────────────────────────────────

// POST /api/smileys/requests — any logged-in user requests a smiley.
router.post('/requests', authenticateToken, async (req, res) => {
  try {
    const text = typeof req.body.text === 'string' ? req.body.text.trim() : '';
    if (text.length < 3 || text.length > 200) {
      return res.status(400).json({ error: 'Describe the smiley you want (3-200 characters).' });
    }
    const me = await User.findOne({ id: req.user.id }).lean();
    const doc = await SmileyRequest.findOneAndUpdate(
      { id: newId('smr') },
      {
        $set: {
          userId: req.user.id, username: me?.username || me?.name || '',
          text: trunc(text, 200), status: 'Pending', note: '',
        },
        $setOnInsert: { createdAt: Date.now() },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
    res.json({ request: { id: doc.id, text: doc.text, status: doc.status, createdAt: doc.createdAt } });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/smileys/requests/mine — the caller's own requests.
router.get('/requests/mine', authenticateToken, async (req, res) => {
  try {
    const docs = await SmileyRequest.find({ userId: req.user.id }).sort({ createdAt: -1 }).lean();
    res.json({ requests: docs.map((d) => ({ id: d.id, text: d.text, status: d.status, note: d.note || '', createdAt: d.createdAt })) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/smileys/requests — admin/mod queue (Pending first).
router.get('/requests', authenticateToken, requireAdminOrMod, async (req, res) => {
  try {
    const docs = await SmileyRequest.find({}).lean();
    docs.sort((a, b) => (a.status === 'Pending' ? 0 : 1) - (b.status === 'Pending' ? 0 : 1) || b.createdAt - a.createdAt);
    res.json({ requests: docs.map((d) => ({ id: d.id, userId: d.userId, username: d.username, text: d.text, status: d.status, note: d.note || '', createdAt: d.createdAt })) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PATCH /api/smileys/requests/:id — admin/mod marks Fulfilled/Rejected.
router.patch('/requests/:id', authenticateToken, requireAdminOrMod, async (req, res) => {
  try {
    const status = req.body.status;
    if (status !== 'Fulfilled' && status !== 'Rejected') {
      return res.status(400).json({ error: 'status must be Fulfilled or Rejected.' });
    }
    const doc = await SmileyRequest.findOneAndUpdate(
      { id: req.params.id, status: 'Pending' },
      { $set: { status, note: trunc(typeof req.body.note === 'string' ? req.body.note : '', 200), actionedAt: Date.now(), actionedBy: req.user.id } },
      { new: true }
    );
    if (!doc) return res.status(409).json({ error: 'Request is not pending.' });
    await notifyUser(doc.userId, `Your smiley request "${doc.text}" was marked ${status}.`, '/smiley');
    res.json({ request: { id: doc.id, text: doc.text, status: doc.status, note: doc.note || '' } });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;

// FriendsBD Rules page (2026-12-24). Public read of active rules;
// every write is Admin-only (DB role 'admin') behind the Staff PIN
// gate — requireAdmin enforces both against the fresh DB record, so a
// moderator/member direct API call gets 403 and no PIN state leaks.
// The catalog seeds once from server/data/rulesSeed.json (owner's
// Excel files, cleaned/rebranded); admin edits live in the DB and are
// never overwritten by the seed. Every write is audit-logged.
const express = require('express');
const router = express.Router();
const Rule = require('../models/Rule');
const { authenticateToken } = require('../middleware/auth');
const { requireAdmin, logAdminAction } = require('../middleware/admin');
const { seedRules } = require('../utils/rulesSeed');

const TABS = ['site', 'quiz', 'winner', 'newbie'];
const clean = (v, max) => String(v == null ? '' : v).trim().slice(0, max);
const slugify = (v) => clean(v, 80).toLowerCase()
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);

const pub = (r) => ({
  id: r.id, slug: r.slug, tab: r.tab, category: r.category || 'General',
  icon: r.icon || '📜', titleEn: r.titleEn || '', titleBn: r.titleBn || '',
  bodyEn: r.bodyEn || '', bodyBn: r.bodyBn || '',
  order: Number(r.order) || 0, active: r.active !== false, link: r.link || '',
  updatedAt: r.updatedAt,
});

// Validate + normalise an admin payload. Returns { error } or { doc }.
function validateRule(body, existing) {
  const tab = TABS.includes(body?.tab) ? body.tab : (existing?.tab || null);
  if (!tab) return { error: 'Choose a valid tab (site, quiz, winner or newbie).' };
  const titleEn = clean(body?.titleEn ?? existing?.titleEn, 160);
  const titleBn = clean(body?.titleBn ?? existing?.titleBn, 160);
  const bodyEn = clean(body?.bodyEn ?? existing?.bodyEn, 30000);
  const bodyBn = clean(body?.bodyBn ?? existing?.bodyBn, 30000);
  if (!titleEn && !titleBn) return { error: 'Give the rule a title (English or Bangla).' };
  if (!bodyEn && !bodyBn) return { error: 'Give the rule a body (English or Bangla).' };
  // Bangla-only titles slugify to '' — fall back to a generated slug
  // instead of rejecting a valid Bangla rule.
  const slug = slugify(body?.slug ?? existing?.slug ?? titleEn)
    || existing?.slug
    || `rule-${Date.now().toString(36)}`;
  const link = clean(body?.link ?? existing?.link, 160);
  if (link && !/^\/[a-z0-9/_?=&%#.-]*$/i.test(link)) {
    return { error: 'Link must be an internal FriendsBD path.' };
  }
  const orderRaw = body?.order ?? existing?.order ?? 0;
  const order = Math.max(-100000, Math.min(100000, Math.round(Number(orderRaw) || 0)));
  return {
    doc: {
      slug, tab,
      category: clean(body?.category ?? existing?.category, 60) || 'General',
      icon: clean(body?.icon ?? existing?.icon, 16) || '📜',
      titleEn, titleBn, bodyEn, bodyBn, order, link,
      active: body?.active === undefined ? (existing ? existing.active !== false : true) : body.active === true,
    },
  };
}

async function slugTaken(slug, exceptId) {
  const clash = await Rule.findOne({ slug }).select('id').lean();
  return !!clash && clash.id !== exceptId;
}

// ── Public: active rules, tab/order sorted ────────────────────────────
router.get('/', async (req, res) => {
  try {
    await seedRules().catch((e) => console.warn('Rules seed error:', e.message));
    const filter = { active: true };
    if (TABS.includes(req.query.tab)) filter.tab = req.query.tab;
    const rules = await Rule.find(filter).sort({ tab: 1, order: 1, titleEn: 1 }).limit(500).lean();
    res.json({ rules: rules.map(pub) });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ── Admin: every rule incl. inactive ──────────────────────────────────
router.get('/admin', authenticateToken, requireAdmin, async (req, res) => {
  try {
    await seedRules().catch((e) => console.warn('Rules seed error:', e.message));
    const rules = await Rule.find({}).sort({ tab: 1, order: 1, titleEn: 1 }).limit(500).lean();
    res.json({ rules: rules.map(pub) });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ── Admin: create ─────────────────────────────────────────────────────
router.post('/admin', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const { error, doc } = validateRule(req.body, null);
    if (error) return res.status(400).json({ error });
    if (await slugTaken(doc.slug, null)) {
      return res.status(409).json({ error: `Slug "${doc.slug}" is already used by another rule.` });
    }
    const now = Date.now();
    const rule = {
      ...doc,
      id: `rule_${now}_${Math.random().toString(36).slice(2, 8)}`,
      seedKey: '',
      createdAt: now, updatedAt: now,
      updatedBy: req.adminUser?.name || req.adminUser?.username || req.user.id,
    };
    await Rule.create(rule);
    await logAdminAction({
      byId: req.user.id, byName: rule.updatedBy,
      action: 'Create Rule', targetId: rule.id, targetType: 'rule',
      details: `${doc.tab}/${doc.slug} — ${doc.titleEn || doc.titleBn}`,
    });
    res.json({ success: true, rule: pub(rule) });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ── Admin: reorder (ordered id list for one tab) ──────────────────────
router.post('/admin/reorder', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const tab = TABS.includes(req.body?.tab) ? req.body.tab : null;
    const ids = Array.isArray(req.body?.ids) ? req.body.ids.map((x) => clean(x, 120)).filter(Boolean) : [];
    if (!tab || ids.length === 0 || ids.length > 500) {
      return res.status(400).json({ error: 'Send a valid tab and ordered rule ids.' });
    }
    const rows = await Rule.find({ id: { $in: ids }, tab }).select('id').lean();
    if (rows.length !== new Set(ids).size) {
      return res.status(400).json({ error: 'Every id must be a rule in that tab.' });
    }
    const now = Date.now();
    await Promise.all(ids.map((id, i) => Rule.updateOne(
      { id }, { $set: { order: (i + 1) * 10, updatedAt: now } },
    )));
    await logAdminAction({
      byId: req.user.id,
      byName: req.adminUser?.name || req.adminUser?.username || req.user.id,
      action: 'Reorder Rules', targetId: tab, targetType: 'rule',
      details: `${ids.length} rules reordered in ${tab}`,
    });
    res.json({ success: true });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ── Admin: edit ───────────────────────────────────────────────────────
router.patch('/admin/:id', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const existing = await Rule.findOne({ id: req.params.id }).lean();
    if (!existing) return res.status(404).json({ error: 'Rule not found.' });
    const { error, doc } = validateRule(req.body, existing);
    if (error) return res.status(400).json({ error });
    if (await slugTaken(doc.slug, existing.id)) {
      return res.status(409).json({ error: `Slug "${doc.slug}" is already used by another rule.` });
    }
    const updatedBy = req.adminUser?.name || req.adminUser?.username || req.user.id;
    await Rule.updateOne(
      { id: existing.id },
      { $set: { ...doc, updatedAt: Date.now(), updatedBy } },
    );
    const fresh = await Rule.findOne({ id: existing.id }).lean();
    await logAdminAction({
      byId: req.user.id, byName: updatedBy,
      action: 'Edit Rule', targetId: existing.id, targetType: 'rule',
      details: `${doc.tab}/${doc.slug} — ${doc.titleEn || doc.titleBn}${doc.active ? '' : ' (inactive)'}`,
    });
    res.json({ success: true, rule: pub(fresh) });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ── Admin: delete ─────────────────────────────────────────────────────
router.delete('/admin/:id', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const existing = await Rule.findOne({ id: req.params.id }).lean();
    if (!existing) return res.status(404).json({ error: 'Rule not found.' });
    await Rule.deleteOne({ id: existing.id });
    await logAdminAction({
      byId: req.user.id,
      byName: req.adminUser?.name || req.adminUser?.username || req.user.id,
      action: 'Delete Rule', targetId: existing.id, targetType: 'rule',
      details: `${existing.tab}/${existing.slug} — ${existing.titleEn || existing.titleBn}`,
    });
    res.json({ success: true });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

module.exports = router;
module.exports.validateRule = validateRule;
module.exports.slugify = slugify;

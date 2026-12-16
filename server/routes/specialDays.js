// Special Day auto-wish routes (2026-12-16).
//   GET   /api/special-days/today  public — today's banner payload(s).
//          Also lazily triggers the due notification/shout runner
//          (fire-and-forget, claim-deduped) so a sleeping Render
//          instance still sends on the first Home load of the day.
//   GET   /api/special-days        admin — full 26-day effective list.
//   PATCH /api/special-days/:id    admin — per-day on/off, message edit,
//          channel toggles, approx-date adjust (or { reset: true }).
//   POST  /api/special-days/run    admin — run due sends now (no-op when
//          today is not a special day or everything already sent).
// Writes are admin-only, verified against the DB role (requireAdmin),
// and audit-logged. Settings live in SiteConfig.specialDayOverrides.
const express = require('express');
const router = express.Router();
const SiteConfig = require('../models/SiteConfig');
const { authenticateToken } = require('../middleware/auth');
const { requireAdmin, logAdminAction } = require('../middleware/admin');
const {
  DAY_BY_ID, dhakaDate, isValidDateString, effectiveDay, effectiveDays,
  occurrenceFor, nextOccurrence, activeDays, bannerPayload, claimKey,
  runDueSpecialDays,
} = require('../utils/specialDays');

async function loadOverrides() {
  const cfg = await SiteConfig.findOne({ id: 'site' }).lean().catch(() => null);
  return {
    overrides: (cfg && cfg.specialDayOverrides) || {},
    claims: (cfg && cfg.specialDayClaims) || {},
  };
}

// GET /today — public. Banner shows the full Dhaka day (00:00–23:59);
// the client re-checks after midnight and renders nothing (no layout
// gap) when this returns an empty list.
router.get('/today', async (req, res) => {
  try {
    const now = Date.now();
    const { overrides } = await loadOverrides();
    const actives = activeDays(now, overrides).filter((a) => a.channels.banner);
    // Lazy due-run: idempotent via claims, never blocks the banner.
    runDueSpecialDays(now).catch((e) => console.warn('[specialDays] lazy run error:', e.message));
    res.json({ date: dhakaDate(now), days: actives.map(bannerPayload) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET / — admin: every catalog day with effective settings, next
// occurrence and today's send status.
router.get('/', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const now = Date.now();
    const dateStr = dhakaDate(now);
    const { overrides, claims } = await loadOverrides();
    const days = effectiveDays(overrides).map((eff) => {
      const occ = occurrenceFor(eff, dateStr);
      const next = nextOccurrence(eff, dateStr);
      const sendStatus = occ ? {
        notification: claims[claimKey(eff.id, occ.start, 'notification')]?.status || null,
        shout: claims[claimKey(eff.id, occ.start, 'shout')]?.status || null,
      } : null;
      return {
        ...eff,
        today: !!occ,
        occurrence: occ,
        nextOccurrence: next,
        // Approx day whose date already passed: admin must set next
        // year's date or it will not fire.
        needsDateUpdate: eff.approx && !next,
        sendStatus,
      };
    });
    res.json({ date: dateStr, days });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

const TEXT_CAPS = { kicker: 120, title: 120, bn: 120, message: 1000 };

// PATCH /:id — admin only. Only known fields are accepted; fixed days
// reject date changes (they recur on their month/day every year).
router.patch('/:id', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const day = DAY_BY_ID.get(req.params.id);
    if (!day) return res.status(404).json({ error: 'Unknown special day.' });
    const body = req.body || {};
    const { overrides } = await loadOverrides();
    const current = (overrides && overrides[day.id]) || {};

    if (body.reset === true) {
      await SiteConfig.findOneAndUpdate(
        { id: 'site' },
        { $unset: { [`specialDayOverrides.${day.id}`]: '' }, $set: { updatedBy: req.user.id, updatedAt: Date.now() }, $setOnInsert: { id: 'site' } },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      );
      await logAdminAction({
        byId: req.user.id, byName: req.adminUser?.name || req.adminUser?.username || 'Admin',
        action: 'Special Day Reset', targetId: day.id, targetType: 'special-day', details: day.name,
      });
      return res.json({ success: true, day: effectiveDay(day, undefined) });
    }

    const next = { ...current };
    if (body.enabled !== undefined) {
      if (typeof body.enabled !== 'boolean') return res.status(400).json({ error: 'enabled must be a boolean.' });
      next.enabled = body.enabled;
    }
    for (const field of Object.keys(TEXT_CAPS)) {
      if (body[field] !== undefined) {
        if (typeof body[field] !== 'string' || !body[field].trim()) {
          return res.status(400).json({ error: `${field} must be a non-empty string.` });
        }
        next[field] = body[field].trim().slice(0, TEXT_CAPS[field]);
      }
    }
    if (body.channels !== undefined) {
      if (!body.channels || typeof body.channels !== 'object') {
        return res.status(400).json({ error: 'channels must be an object.' });
      }
      const channels = { ...(current.channels || {}) };
      for (const ch of ['banner', 'notification', 'shout']) {
        if (body.channels[ch] !== undefined) {
          if (typeof body.channels[ch] !== 'boolean') {
            return res.status(400).json({ error: `channels.${ch} must be a boolean.` });
          }
          channels[ch] = body.channels[ch];
        }
      }
      next.channels = channels;
    }
    if (body.start !== undefined || body.end !== undefined) {
      if (!day.approx) {
        return res.status(400).json({ error: `${day.name} is a fixed date (${day.day}/${day.month}) every year — only approx/lunar days can be date-adjusted.` });
      }
      const eff = effectiveDay(day, current);
      const start = body.start !== undefined ? body.start : eff.start;
      const end = body.end !== undefined ? body.end : eff.end;
      if (!isValidDateString(start) || !isValidDateString(end)) {
        return res.status(400).json({ error: 'start/end must be valid YYYY-MM-DD dates.' });
      }
      if (end < start) return res.status(400).json({ error: 'end must be on or after start.' });
      const spanDays = (Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86400000;
      if (spanDays > 10) return res.status(400).json({ error: 'Date range cannot exceed 11 days.' });
      next.start = start;
      next.end = end;
    }

    await SiteConfig.findOneAndUpdate(
      { id: 'site' },
      { $set: { [`specialDayOverrides.${day.id}`]: next, updatedBy: req.user.id, updatedAt: Date.now() }, $setOnInsert: { id: 'site' } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
    await logAdminAction({
      byId: req.user.id, byName: req.adminUser?.name || req.adminUser?.username || 'Admin',
      action: 'Special Day Updated', targetId: day.id, targetType: 'special-day',
      details: `${day.name}: ${JSON.stringify(next).slice(0, 300)}`,
    });
    // Enabling a day / channel mid-day sends within this request's
    // fire-and-forget run instead of waiting for the next interval.
    runDueSpecialDays().catch((e) => console.warn('[specialDays] post-edit run error:', e.message));
    res.json({ success: true, day: effectiveDay(day, next) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /run — admin: send anything due today right now. Claim-deduped,
// so it can never double-send; on a non-special day it is a no-op.
router.post('/run', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const summary = await runDueSpecialDays();
    res.json({ success: true, ...summary });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;

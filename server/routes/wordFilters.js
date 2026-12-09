// Word-filter admin CRUD (Phase 1, 2026-12-01). All routes need the Power Checklist `wordfilter.manage` tick (admins hold every power).
// Entries are enforced server-side by shouts POST and forum thread/post
// POST (see server/utils/moderation.js).
const express = require('express');
const router = express.Router();
const WordFilter = require('../models/WordFilter');
const { authenticateToken } = require('../middleware/auth');
const { requirePermission, requireModTool, logAdminAction } = require('../middleware/admin');

// GET /api/word-filters — admin only.
router.get('/', authenticateToken, requireModTool('word-filter', ['wordfilter.manage']), async (req, res) => {
  try {
    const filters = await WordFilter.find({}).sort({ createdAt: -1 }).lean();
    res.json(filters);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/word-filters — admin only. { word, action?: 'block' | 'flag' }
router.post('/', authenticateToken, requireModTool('word-filter', ['wordfilter.manage']), async (req, res) => {
  try {
    const { word, action } = req.body;
    if (!word || typeof word !== 'string' || !word.trim()) {
      return res.status(400).json({ error: 'word is required.' });
    }
    if (action !== undefined && !['block', 'flag'].includes(action)) {
      return res.status(400).json({ error: "action must be 'block' or 'flag'." });
    }
    const existing = await WordFilter.findOne({ word: word.trim().toLowerCase() }).lean();
    if (existing) return res.status(409).json({ error: 'That word is already in the filter.', filter: existing });
    const admin = req.adminUser;
    // findOneAndUpdate upsert — WordFilter.create() (which calls save()
    // internally) does not work with this model's {_id: false} schema,
    // so every add threw a 500 and the filter was never saved. Same
    // proven pattern as Activity (PR #48) and Shout.
    const filterDoc = {
      id: `wf_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
      word: word.trim().toLowerCase(),
      action: action || 'block',
      createdBy: req.user.id,
    };
    const filter = await WordFilter.findOneAndUpdate(
      { id: filterDoc.id },
      { $set: filterDoc },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
    await logAdminAction({
      byId: req.user.id, byName: admin?.name || admin?.username || 'Admin',
      action: 'Word Filter Added', targetId: filter.id, targetType: 'word-filter',
      details: `${filter.word} (${filter.action})`,
    });
    res.json({ success: true, filter });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PATCH /api/word-filters/:id — admin only. { word?, action? }
router.patch('/:id', authenticateToken, requireModTool('word-filter', ['wordfilter.manage']), async (req, res) => {
  try {
    const updates = {};
    if (req.body.word !== undefined) {
      if (typeof req.body.word !== 'string' || !req.body.word.trim()) {
        return res.status(400).json({ error: 'word must be a non-empty string.' });
      }
      updates.word = req.body.word.trim().toLowerCase();
    }
    if (req.body.action !== undefined) {
      if (!['block', 'flag'].includes(req.body.action)) {
        return res.status(400).json({ error: "action must be 'block' or 'flag'." });
      }
      updates.action = req.body.action;
    }
    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ error: 'Nothing to update.' });
    }
    const filter = await WordFilter.findOneAndUpdate({ id: req.params.id }, { $set: updates }, { new: true }).lean();
    if (!filter) return res.status(404).json({ error: 'Filter entry not found.' });
    const admin = req.adminUser;
    await logAdminAction({
      byId: req.user.id, byName: admin?.name || admin?.username || 'Admin',
      action: 'Word Filter Updated', targetId: filter.id, targetType: 'word-filter',
      details: Object.keys(updates).map(k => `${k} -> ${updates[k]}`).join(', '),
    });
    res.json({ success: true, filter });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/word-filters/:id — admin only.
router.delete('/:id', authenticateToken, requireModTool('word-filter', ['wordfilter.manage']), async (req, res) => {
  try {
    const filter = await WordFilter.findOneAndDelete({ id: req.params.id }).lean();
    if (!filter) return res.status(404).json({ error: 'Filter entry not found.' });
    const admin = req.adminUser;
    await logAdminAction({
      byId: req.user.id, byName: admin?.name || admin?.username || 'Admin',
      action: 'Word Filter Removed', targetId: filter.id, targetType: 'word-filter',
      details: `${filter.word} (${filter.action})`,
    });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;

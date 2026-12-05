const express = require('express');
const router = express.Router();
const Inventory = require('../models/Inventory');
const User = require('../models/User');
const { authenticateToken } = require('../middleware/auth');

// Security (C-2): inventory is self-only. Listing/equipping requires the
// token holder to own the entry (or be admin); adding an item is always
// to the CALLER's own inventory. There is no item catalog in the codebase,
// so item validation is structural: itemId/itemName must be non-empty
// strings and quantity is an integer capped at 99 per call — no one can
// add arbitrary items in arbitrary quantities to ANY user anymore.
async function isAdmin(userId) {
  const u = await User.findOne({ id: userId }).lean();
  return !!u && u.role === 'admin';
}

// GET /api/inventory/:userId - Get user inventory (self or admin)
router.get('/:userId', authenticateToken, async (req, res) => {
  try {
    if (req.params.userId !== req.user.id && !(await isAdmin(req.user.id))) {
      return res.status(403).json({ error: 'Not authorized.' });
    }
    const items = await Inventory.find({ userId: req.params.userId }).lean();
    res.json(items);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/inventory - Add item to the CALLER's inventory
router.post('/', authenticateToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const { itemId, itemName, itemType, quantity } = req.body;
    if (!itemId || typeof itemId !== 'string' || !itemName || typeof itemName !== 'string') {
      return res.status(400).json({ error: 'itemId and itemName required.' });
    }
    const qty = quantity === undefined ? 1 : Number(quantity);
    if (!Number.isInteger(qty) || qty < 1 || qty > 99) {
      return res.status(400).json({ error: 'quantity must be an integer between 1 and 99.' });
    }

    const existing = await Inventory.findOne({ userId, itemId });
    if (existing) {
      await Inventory.findOneAndUpdate({ userId, itemId }, { $inc: { quantity: qty } });
      return res.json({ success: true, inventory: await Inventory.findOne({ userId, itemId }).lean() });
    }

    // findOneAndUpdate upsert — Inventory.create()/save() on a NEW
    // document does not work with this model's {_id: false} schema
    // (Mongoose throws "document must have an _id before saving"), so
    // every first-time inventory grant threw a 500 and was lost. Same
    // proven pattern as Activity (PR #48) and the PR #51 upserts.
    const entryDoc = {
      id: `inv_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
      userId, itemId: itemId.slice(0, 100), itemName: itemName.slice(0, 200),
      itemType: typeof itemType === 'string' ? itemType.slice(0, 50) : 'item',
      quantity: qty, acquiredAt: Date.now()
    };
    const entry = await Inventory.findOneAndUpdate(
      { id: entryDoc.id },
      { $set: entryDoc },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
    res.json({ success: true, inventory: entry });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PATCH /api/inventory/:id/equip - Toggle equip status (owner or admin)
router.patch('/:id/equip', authenticateToken, async (req, res) => {
  try {
    const entry = await Inventory.findOne({ id: req.params.id });
    if (!entry) return res.status(404).json({ error: 'Item not found.' });
    if (entry.userId !== req.user.id && !(await isAdmin(req.user.id))) {
      return res.status(403).json({ error: 'Only the owner can equip this item.' });
    }
    await Inventory.findOneAndUpdate({ id: req.params.id }, { $set: { equipped: !entry.equipped } });
    res.json({ success: true, equipped: !entry.equipped });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;

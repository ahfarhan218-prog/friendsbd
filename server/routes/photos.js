const express = require('express');
const router = express.Router();
const Photo = require('../models/Photo');
const { authenticateToken } = require('../middleware/auth');

// GET photos (latest 30, ordered by timestamp desc)
router.get('/', async (req, res) => {
  try {
    const photos = await Photo.find({}).sort({ timestamp: -1 }).limit(30).lean();
    res.json(photos);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST create/upsert photo — the uploader is the token holder, and only
// known photo fields are stored (no raw $set of the body).
router.post('/', authenticateToken, async (req, res) => {
  try {
    const photo = {
      id: req.body.id || ('ph_' + Date.now()),
      url: req.body.url,
      caption: req.body.caption || '',
      uploadedBy: req.user.id,
      timestamp: req.body.timestamp || Date.now(),
    };
    if (!photo.url) return res.status(400).json({ error: 'Photo url is required' });
    // `likes` is server-managed and can never be set by the uploader.
    await Photo.findOneAndUpdate(
      { id: photo.id },
      { $set: photo, $setOnInsert: { likes: 0 } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;

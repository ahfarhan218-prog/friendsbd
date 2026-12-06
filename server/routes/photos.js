const express = require('express');
const router = express.Router();
const Photo = require('../models/Photo');
const User = require('../models/User');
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

// ── Photo tagging (site-features) ────────────────────────────────────
// POST /api/photos/:id/tags {taggedUserId} — the photo owner or the
// tagged user may add a tag; the tagged user is notified (type TAG).
// DELETE /api/photos/:id/tags/:userId — owner, tagged user, or admin.
// GET /api/photos/user/:userId/tagged — photos the user is tagged in.
router.post('/:id/tags', authenticateToken, async (req, res) => {
  try {
    const { taggedUserId } = req.body || {};
    if (!taggedUserId || typeof taggedUserId !== 'string') {
      return res.status(400).json({ error: 'taggedUserId is required.' });
    }
    const photo = await Photo.findOne({ id: req.params.id }).lean();
    if (!photo) return res.status(404).json({ error: 'Photo not found.' });
    if (photo.uploadedBy !== req.user.id && taggedUserId !== req.user.id) {
      return res.status(403).json({ error: 'Only the photo owner or the tagged user can add a tag.' });
    }
    const tagged = await User.findOne({ id: taggedUserId }).lean();
    if (!tagged) return res.status(404).json({ error: 'User not found.' });
    if ((photo.tags || []).some(t => t.userId === taggedUserId)) {
      return res.status(409).json({ error: 'User is already tagged in this photo.' });
    }
    const updated = await Photo.findOneAndUpdate(
      { id: photo.id },
      { $push: { tags: { userId: taggedUserId, taggedBy: req.user.id, at: Date.now() } } },
      { new: true }
    ).lean();
    if (taggedUserId !== req.user.id) {
      const tagger = await User.findOne({ id: req.user.id }).lean();
      const Notification = require('../models/Notification');
      const notifId = `tag_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
      await Notification.findOneAndUpdate(
        { id: notifId },
        { $set: { id: notifId, userId: taggedUserId, senderId: req.user.id, senderName: tagger?.name || tagger?.username || 'Someone', senderAvatar: tagger?.avatar || '', type: 'TAG', message: `${tagger?.name || tagger?.username || 'Someone'} tagged you in a photo.`, timestamp: Date.now(), isRead: false, link: `/photos/${photo.id}` } },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      ).catch(() => {});
    }
    res.json({ success: true, photo: updated });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/:id/tags/:userId', authenticateToken, async (req, res) => {
  try {
    const photo = await Photo.findOne({ id: req.params.id }).lean();
    if (!photo) return res.status(404).json({ error: 'Photo not found.' });
    const me = await User.findOne({ id: req.user.id }).lean();
    const isOwner = photo.uploadedBy === req.user.id;
    const isTagged = req.params.userId === req.user.id;
    const isAdmin = !!me && me.role === 'admin';
    if (!isOwner && !isTagged && !isAdmin) {
      return res.status(403).json({ error: 'Only the photo owner, the tagged user, or an admin can remove a tag.' });
    }
    if (!(photo.tags || []).some(t => t.userId === req.params.userId)) {
      return res.status(404).json({ error: 'Tag not found.' });
    }
    const updated = await Photo.findOneAndUpdate(
      { id: photo.id },
      { $pull: { tags: { userId: req.params.userId } } },
      { new: true }
    ).lean();
    res.json({ success: true, photo: updated });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/photos/:id/tags — who is tagged in this photo (public; the
// frontend tag picker shows tags on the photo itself).
router.get('/:id/tags', authenticateToken, async (req, res) => {
  try {
    const photo = await Photo.findOne({ id: req.params.id }).lean();
    if (!photo) return res.status(404).json({ error: 'Photo not found.' });
    const tags = photo.tags || [];
    if (tags.length === 0) return res.json([]);
    const users = await User.find({ id: { $in: tags.map(t => t.userId) } }).lean();
    const byId = {};
    users.forEach(u => { byId[u.id] = u; });
    res.json(tags.map(t => ({
      userId: t.userId,
      username: byId[t.userId]?.username || '',
      name: byId[t.userId]?.name || '',
      avatar: byId[t.userId]?.avatar || '',
      taggedBy: t.taggedBy,
      at: t.at,
    })));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/user/:userId/tagged', authenticateToken, async (req, res) => {
  try {
    const photos = await Photo.find({ 'tags.userId': req.params.userId }).sort({ timestamp: -1 }).limit(50).lean();
    res.json(photos);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;

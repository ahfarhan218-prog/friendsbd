const express = require('express');
const router = express.Router();
const Album = require('../models/Album');
const User = require('../models/User');
const { authenticateToken } = require('../middleware/auth');

// Security (C-2): album writes are authenticated; albums belong to the
// token holder and only the owner (or an admin) may add photos to one.
async function isAdmin(userId) {
  const u = await User.findOne({ id: userId }).lean();
  return !!u && u.role === 'admin';
}

router.get('/user/:userId', async (req, res) => {
  try {
    const albums = await Album.find({ userId: req.params.userId }).sort({ createdAt: -1 }).lean();
    res.json(albums);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// FIX-14: public album list. The Gallery page used to load only the
// viewer's own albums (/albums/user/:id), so even a seeded official album
// was invisible to everyone else and the page looked empty to all but its
// owner. Albums carry no private content, so the list is public.
router.get('/', async (req, res) => {
  try {
    const albums = await Album.find({}).sort({ createdAt: -1 }).limit(100).lean();
    res.json(albums);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.post('/', authenticateToken, async (req, res) => {
  try {
    const { title, description, photos } = req.body;
    if (!title || typeof title !== 'string') return res.status(400).json({ error: 'title is required.' });
    const cleanPhotos = Array.isArray(photos)
      ? photos.filter(p => p && typeof p.url === 'string').slice(0, 200).map(p => ({ url: p.url.slice(0, 1000), caption: typeof p.caption === 'string' ? p.caption.slice(0, 500) : '' }))
      : [];
    // findOneAndUpdate upsert — Album.create()/save() on a NEW document
    // does not work with this model's {_id: false} schema (Mongoose
    // throws "document must have an _id before saving"), so every album
    // create threw a 500 and was lost. Same proven pattern as Activity
    // (PR #48), Shout, and the PR #51 upserts. (save() on a FETCHED
    // album below is fine — the stored doc already carries a server
    // assigned _id.)
    const albumDoc = {
      id: `alb_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
      userId: req.user.id,
      title: title.slice(0, 200),
      description: typeof description === 'string' ? description.slice(0, 2000) : '',
      photos: cleanPhotos,
      coverUrl: cleanPhotos[0]?.url, createdAt: Date.now()
    };
    const album = await Album.findOneAndUpdate(
      { id: albumDoc.id },
      { $set: albumDoc },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
    res.json({ success: true, album });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.post('/:id/photos', authenticateToken, async (req, res) => {
  try {
    const { url, caption } = req.body;
    if (!url || typeof url !== 'string') return res.status(400).json({ error: 'url is required.' });
    const album = await Album.findOne({ id: req.params.id });
    if (!album) return res.status(404).json({ error: 'Album not found.' });
    if (album.userId !== req.user.id && !(await isAdmin(req.user.id))) {
      return res.status(403).json({ error: 'Only the album owner can add photos.' });
    }
    album.photos.push({ url: url.slice(0, 1000), caption: typeof caption === 'string' ? caption.slice(0, 500) : '', uploadedAt: Date.now() });
    if (!album.coverUrl) album.coverUrl = url;
    await album.save();
    res.json({ success: true, album });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

module.exports = router;

const express = require('express');
const router = express.Router();
const BlogPost = require('../models/BlogPost');
const User = require('../models/User');
const { authenticateToken } = require('../middleware/auth');
const { checkStaffPinUnlock } = require('../utils/staffPin');

// Security (C-2): blog writes are admin-only (DB role check, never the
// JWT claim). The author is always the token holder; a client-supplied
// authorId/authorName/authorAvatar is ignored, so no one can publish,
// edit or delete posts as the admin/founder.
async function requireAdmin(req, res, next) {
  try {
    const adminUser = await User.findOne({ id: req.user.id }).lean();
    if (!adminUser || adminUser.role !== 'admin') {
      return res.status(403).json({ error: 'Admin access required.' });
    }
    // Staff PIN gate: admin-only writes also need a PIN unlock.
    const pinCheck = checkStaffPinUnlock(req, adminUser);
    if (!pinCheck.ok) return res.status(pinCheck.status).json({ error: pinCheck.error, code: pinCheck.code, lockUntil: pinCheck.lockUntil });
    next();
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

// GET /api/blog - List published posts
router.get('/', async (req, res) => {
  try {
    const filter = { status: 'published' };
    if (req.query.authorId) filter.authorId = req.query.authorId;
    if (req.query.tag) filter.tags = req.query.tag;
    const posts = await BlogPost.find(filter).sort({ publishedAt: -1 }).limit(20).lean();
    res.json(posts);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/blog/:id - Get single post
router.get('/:id', async (req, res) => {
  try {
    const post = await BlogPost.findOne({ id: req.params.id }).lean();
    if (!post) return res.status(404).json({ error: 'Post not found.' });
    await BlogPost.findOneAndUpdate({ id: req.params.id }, { $inc: { views: 1 } });
    res.json(post);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/blog - Create post (admin only)
router.post('/', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const { title, content, tags } = req.body;
    if (!title || !content) return res.status(400).json({ error: 'title and content required.' });
    const author = await User.findOne({ id: req.user.id }).lean();
    const now = Date.now();
    // findOneAndUpdate upsert — BlogPost.create()/save() on a NEW
    // document does not work with this model's {_id: false} schema
    // (Mongoose throws "document must have an _id before saving"), so
    // every blog post create threw a 500 and was lost. Same proven
    // pattern as Activity (PR #48) and the PR #51 upserts.
    const postDoc = {
      id: `blog_${now}_${Math.random().toString(36).substr(2, 6)}`,
      authorId: req.user.id,
      authorName: author?.name || author?.username || '',
      authorAvatar: author?.avatar || '',
      title: String(title).slice(0, 300),
      content: String(content).slice(0, 100000),
      excerpt: String(content).replace(/\[.*?\]/g, '').replace(/\n/g, ' ').substring(0, 200),
      tags: Array.isArray(tags) ? tags.filter(t => typeof t === 'string').map(t => t.slice(0, 50)).slice(0, 20) : [],
      status: 'published', createdAt: now, publishedAt: now
    };
    const post = await BlogPost.findOneAndUpdate(
      { id: postDoc.id },
      { $set: postDoc },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
    res.json({ success: true, post });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PATCH /api/blog/:id - Update post (admin only, explicit allow-list)
router.patch('/:id', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const { title, content, tags, status } = req.body;
    const update = { updatedAt: Date.now() };
    if (title) update.title = String(title).slice(0, 300);
    if (content) { update.content = String(content).slice(0, 100000); update.excerpt = String(content).replace(/\[.*?\]/g, '').replace(/\n/g, ' ').substring(0, 200); }
    if (tags) update.tags = Array.isArray(tags) ? tags.filter(t => typeof t === 'string').map(t => t.slice(0, 50)).slice(0, 20) : [];
    if (status && ['published', 'draft'].includes(status)) update.status = status;
    const post = await BlogPost.findOneAndUpdate({ id: req.params.id }, { $set: update }, { new: true });
    if (!post) return res.status(404).json({ error: 'Post not found.' });
    res.json({ success: true, post });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/blog/:id (admin only)
router.delete('/:id', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const deleted = await BlogPost.findOneAndDelete({ id: req.params.id });
    if (!deleted) return res.status(404).json({ error: 'Post not found.' });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;

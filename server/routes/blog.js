const express = require('express');
const router = express.Router();
const BlogPost = require('../models/BlogPost');
const User = require('../models/User');
const { authenticateToken, optionalAuth } = require('../middleware/auth');
const { checkStaffPinUnlock } = require('../utils/staffPin');

// Blog / BB Editor: any logged-in member can write a post and it is
// saved — never silently lost. Normal posts publish immediately. The
// one approval case is the 'announcement' category: a non-admin
// announcement is saved as status 'pending' (visible to its author
// and admins, with the pending status returned to the author) until
// an admin approves or rejects it via POST /:id/review, so a member
// post can never pose as an official announcement. Only the author
// (owner) or an admin can edit/delete a post; an admin
// acting on SOMEONE ELSE'S post must also pass the Staff PIN gate (an
// admin editing their own post needs no PIN, like any owner). Drafts are
// visible only to their owner and to admins. The author is always the
// token holder; client-supplied authorId/authorName/authorAvatar are
// ignored, so no one can publish as someone else.

async function callerUser(req) {
  if (!req.user || !req.user.id) return null;
  return User.findOne({ id: req.user.id }).lean();
}

function isAdmin(user) {
  return !!user && user.role === 'admin';
}

const NON_PUBLIC_STATUSES = ['draft', 'pending', 'rejected'];

function canSeePost(post, user) {
  if (!post) return false;
  // Published (and legacy posts with no status) are public; drafts,
  // pending-approval and rejected posts are owner/admin only.
  if (!NON_PUBLIC_STATUSES.includes(post.status)) return true;
  return !!user && (post.authorId === user.id || isAdmin(user));
}

function needsApproval(tags, user) {
  return tags.includes('announcement') && !isAdmin(user);
}

function statusMessage(status) {
  if (status === 'pending') return 'Saved. Your announcement is waiting for admin approval and is not public yet.';
  if (status === 'draft') return 'Draft saved. Only you and admins can see it.';
  if (status === 'rejected') return 'This post was rejected by an admin and is not public.';
  return 'Published. Your post is now live.';
}

// Owner-or-admin gate for PATCH/DELETE. Returns true when the request may
// proceed; otherwise sends the error response itself. PIN is required
// only for an admin acting on another member's post.
function requireOwnerOrAdmin(req, res, post, user) {
  if (!user) {
    res.status(401).json({ error: 'Authentication required. Please log in.' });
    return false;
  }
  if (post.authorId === user.id) return true;
  if (!isAdmin(user)) {
    res.status(403).json({ error: 'Only the author or an admin can change this post.' });
    return false;
  }
  const pinCheck = checkStaffPinUnlock(req, user);
  if (!pinCheck.ok) {
    res.status(pinCheck.status).json({ error: pinCheck.error, code: pinCheck.code, lockUntil: pinCheck.lockUntil });
    return false;
  }
  return true;
}

function cleanTags(tags) {
  return Array.isArray(tags)
    ? tags.filter(t => typeof t === 'string').map(t => t.slice(0, 50)).slice(0, 20)
    : [];
}

// Viewer-safe post: the raw likedBy list never leaves the server;
// clients get the count plus whether THEY liked it.
function serializePost(post, user) {
  if (!post) return post;
  const { likedBy, ...rest } = post;
  const list = Array.isArray(likedBy) ? likedBy : [];
  return {
    ...rest,
    // Count is derived from likedBy — a stored legacy number with no
    // likers behind it is not shown as real likes.
    likes: list.length,
    likedByMe: !!user && list.includes(user.id),
  };
}

function excerptOf(content) {
  return String(content).replace(/\[.*?\]/g, '').replace(/\n/g, ' ').substring(0, 200);
}

// GET /api/blog - Published posts for everyone; the caller's own
// draft/pending/rejected posts (and, for admins, everyone's, so the
// approval queue is visible) are included when authenticated.
router.get('/', optionalAuth, async (req, res) => {
  try {
    const user = await callerUser(req);
    let filter;
    if (isAdmin(user)) filter = {};
    else if (user) filter = { $or: [
      { status: 'published' },
      { status: { $exists: false } },
      { status: { $in: NON_PUBLIC_STATUSES }, authorId: user.id },
    ] };
    else filter = { $or: [{ status: 'published' }, { status: { $exists: false } }] };
    if (req.query.authorId) filter.authorId = req.query.authorId;
    if (req.query.tag) filter.tags = req.query.tag;
    const posts = await BlogPost.find(filter).sort({ publishedAt: -1, createdAt: -1 }).limit(50).lean();
    res.json(posts.map(post => serializePost(post, user)));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/blog/:id - Single post. A draft/pending/rejected post
// answers 404 to everyone but its owner and admins, so its existence
// is not leaked.
router.get('/:id', optionalAuth, async (req, res) => {
  try {
    const post = await BlogPost.findOne({ id: req.params.id }).lean();
    if (!post) return res.status(404).json({ error: 'Post not found.' });
    const user = await callerUser(req);
    if (!canSeePost(post, user)) return res.status(404).json({ error: 'Post not found.' });
    if (!NON_PUBLIC_STATUSES.includes(post.status)) {
      await BlogPost.findOneAndUpdate({ id: req.params.id }, { $inc: { views: 1 } });
      post.views = (post.views || 0) + 1;
    }
    res.json(serializePost(post, user));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/blog - Create post (any logged-in member; never an
// admin-only gate, never silently dropped). status may be 'draft' or
// 'published' (default published); a non-admin 'announcement' post is
// saved as 'pending' for admin approval instead of going public.
router.post('/', authenticateToken, async (req, res) => {
  try {
    const { title, content, tags, status } = req.body || {};
    if (!title || !content) return res.status(400).json({ error: 'title and content required.' });
    if (status !== undefined && !['published', 'draft'].includes(status)) {
      return res.status(400).json({ error: "status must be 'published' or 'draft'." });
    }
    const author = await callerUser(req);
    if (!author) return res.status(404).json({ error: 'User not found.' });
    const now = Date.now();
    const cleanTagList = cleanTags(tags);
    const requestedStatus = status || 'published';
    const finalStatus = requestedStatus === 'published' && needsApproval(cleanTagList, author)
      ? 'pending'
      : requestedStatus;
    // findOneAndUpdate upsert — BlogPost.create()/save() on a NEW
    // document does not work with this model's {_id: false} schema.
    const postDoc = {
      id: `blog_${now}_${Math.random().toString(36).substr(2, 6)}`,
      authorId: req.user.id,
      authorName: author.name || author.username || '',
      authorAvatar: author.avatar || '',
      title: String(title).slice(0, 300),
      content: String(content).slice(0, 100000),
      excerpt: excerptOf(content),
      tags: cleanTagList,
      status: finalStatus,
      createdAt: now,
      publishedAt: finalStatus === 'published' ? now : null,
    };
    const post = await BlogPost.findOneAndUpdate(
      { id: postDoc.id },
      { $set: postDoc },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    ).lean();
    res.json({ success: true, status: finalStatus, message: statusMessage(finalStatus), post: serializePost(post, author) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/blog/:id/review - Admin approve/reject of a pending post.
// Admin only; acting on another member's post also needs the Staff
// PIN unlock (same gate as admin edit/delete). Approving publishes
// it; rejecting keeps it saved as 'rejected' for the author to see —
// either way the post is never silently deleted.
router.post('/:id/review', authenticateToken, async (req, res) => {
  try {
    const action = req.body && req.body.action;
    if (!['approve', 'reject'].includes(action)) {
      return res.status(400).json({ error: "action must be 'approve' or 'reject'." });
    }
    const existing = await BlogPost.findOne({ id: req.params.id }).lean();
    if (!existing) return res.status(404).json({ error: 'Post not found.' });
    const user = await callerUser(req);
    if (!user) return res.status(401).json({ error: 'Authentication required. Please log in.' });
    if (!isAdmin(user)) return res.status(403).json({ error: 'Only an admin can approve or reject a pending post.' });
    if (!requireOwnerOrAdmin(req, res, existing, user)) return;
    if (existing.status !== 'pending') {
      return res.status(409).json({ error: 'This post is not waiting for approval.' });
    }
    const now = Date.now();
    const update = action === 'approve'
      ? { status: 'published', publishedAt: now, reviewedBy: user.id, reviewedAt: now, updatedAt: now }
      : { status: 'rejected', reviewedBy: user.id, reviewedAt: now, updatedAt: now };
    const post = await BlogPost.findOneAndUpdate(
      { id: req.params.id, status: 'pending' }, { $set: update }, { new: true }
    ).lean();
    if (!post) return res.status(409).json({ error: 'This post is not waiting for approval.' });
    res.json({
      success: true,
      status: post.status,
      message: action === 'approve' ? 'Approved. The post is now published.' : 'Rejected. The author can still see it marked as rejected.',
      post: serializePost(post, user),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PATCH /api/blog/:id - Update post (owner, or admin with Staff PIN when
// the post belongs to someone else; explicit allow-list).
router.patch('/:id', authenticateToken, async (req, res) => {
  try {
    const existing = await BlogPost.findOne({ id: req.params.id }).lean();
    if (!existing) return res.status(404).json({ error: 'Post not found.' });
    const user = await callerUser(req);
    if (!requireOwnerOrAdmin(req, res, existing, user)) return;
    const { title, content, tags, status } = req.body || {};
    if (status !== undefined && !['published', 'draft'].includes(status)) {
      return res.status(400).json({ error: "status must be 'published' or 'draft'." });
    }
    const update = { updatedAt: Date.now() };
    if (title) update.title = String(title).slice(0, 300);
    if (content) { update.content = String(content).slice(0, 100000); update.excerpt = excerptOf(content); }
    if (tags !== undefined) update.tags = cleanTags(tags);
    if (status) {
      const finalTags = update.tags !== undefined ? update.tags : (existing.tags || []);
      if (status === 'published' && needsApproval(finalTags, user)) {
        // A non-admin announcement can never self-publish — including
        // by editing a pending/rejected post or retagging a live post.
        update.status = 'pending';
      } else if (status === 'published' && existing.status === 'rejected' && !isAdmin(user)) {
        update.status = 'pending';
      } else {
        update.status = status;
      }
      if (update.status === 'published' && !existing.publishedAt) update.publishedAt = Date.now();
    } else if (update.tags !== undefined && existing.status === 'published' && needsApproval(update.tags, user)) {
      update.status = 'pending';
    }
    const post = await BlogPost.findOneAndUpdate({ id: req.params.id }, { $set: update }, { new: true }).lean();
    if (!post) return res.status(404).json({ error: 'Post not found.' });
    res.json({ success: true, status: post.status, message: statusMessage(post.status), post: serializePost(post, user) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/blog/:id (owner, or admin with Staff PIN on another's post)
router.delete('/:id', authenticateToken, async (req, res) => {
  try {
    const existing = await BlogPost.findOne({ id: req.params.id }).lean();
    if (!existing) return res.status(404).json({ error: 'Post not found.' });
    const user = await callerUser(req);
    if (!requireOwnerOrAdmin(req, res, existing, user)) return;
    await BlogPost.findOneAndDelete({ id: req.params.id });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/blog/:id/like — toggle the caller's like (Group D, BB
// Dashboard). Any logged-in member may like a published post; drafts
// answer 404 like the read path. The toggle is two atomic attempts
// (pull if present, else addToSet), so double-taps/races can never
// double-count, and `likes` is re-derived from likedBy afterwards.
router.post('/:id/like', authenticateToken, async (req, res) => {
  try {
    const existing = await BlogPost.findOne({ id: req.params.id }).lean();
    if (!existing) return res.status(404).json({ error: 'Post not found.' });
    const user = await callerUser(req);
    if (!user) return res.status(404).json({ error: 'User not found.' });
    if (!canSeePost(existing, user) || existing.status !== 'published') {
      return res.status(404).json({ error: 'Post not found.' });
    }
    let post = await BlogPost.findOneAndUpdate(
      { id: req.params.id, likedBy: req.user.id },
      { $pull: { likedBy: req.user.id } },
      { new: true }
    ).lean();
    let liked = false;
    if (!post) {
      post = await BlogPost.findOneAndUpdate(
        { id: req.params.id, likedBy: { $ne: req.user.id } },
        { $addToSet: { likedBy: req.user.id } },
        { new: true }
      ).lean();
      liked = true;
    }
    if (!post) return res.status(409).json({ error: 'Like could not be saved. Try again.' });
    const likes = (post.likedBy || []).length;
    if (post.likes !== likes) {
      await BlogPost.findOneAndUpdate({ id: req.params.id }, { $set: { likes } });
      post.likes = likes;
    }
    res.json({ success: true, liked, likes, post: serializePost(post, user) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;

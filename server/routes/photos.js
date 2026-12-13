const express = require('express');
const router = express.Router();
const Photo = require('../models/Photo');
const User = require('../models/User');
const { authenticateToken, optionalAuth } = require('../middleware/auth');
const {
  normalizePrivacy, normalizeKind, isPublic, PUBLIC_FILTER,
  canDownload, canView, uploaderCounts,
} = require('../utils/gallery');

// Enrich photos with uploader identity + viewer-relative flags. Real
// member data only; unknown uploaders show as Member with no avatar.
async function enrich(photos, viewer) {
  const ids = [...new Set(photos.map(p => p.uploadedBy).filter(Boolean))];
  const users = ids.length
    ? await User.find({ id: { $in: ids } }).select('id name username avatar isVerified').lean()
    : [];
  const byId = {};
  users.forEach(u => { byId[u.id] = u; });
  const commenterIds = [...new Set(photos.flatMap(p => (p.comments || []).map(c => c.userId)).filter(Boolean))];
  const commenters = commenterIds.length
    ? await User.find({ id: { $in: commenterIds } }).select('id name username avatar').lean()
    : [];
  const cById = {};
  commenters.forEach(u => { cById[u.id] = u; });
  return photos.map(p => ({
    ...p,
    privacy: p.privacy || 'public',
    kind: p.kind || 'gallery',
    likes: Array.isArray(p.lovedBy) && p.lovedBy.length ? p.lovedBy.length : (p.likes || 0),
    lovedByMe: !!viewer && Array.isArray(p.lovedBy) && p.lovedBy.includes(viewer.id),
    canDownload: canDownload(p, viewer?.id, viewer?.following),
    uploader: byId[p.uploadedBy]
      ? { id: p.uploadedBy, name: byId[p.uploadedBy].name || byId[p.uploadedBy].username || 'Member', username: byId[p.uploadedBy].username || '', avatar: byId[p.uploadedBy].avatar || '', isVerified: !!byId[p.uploadedBy].isVerified }
      : { id: p.uploadedBy || '', name: 'Member', username: '', avatar: '', isVerified: false },
    comments: (p.comments || []).map(c => ({
      ...c,
      authorName: cById[c.userId]?.name || cById[c.userId]?.username || 'Member',
      authorAvatar: cById[c.userId]?.avatar || '',
    })),
  }));
}

async function viewerOf(req) {
  if (!req.user?.id) return null;
  return User.findOne({ id: req.user.id }).select('id following').lean();
}

// GET photos — public only (privacy photos never leave the server for
// anyone but their owner, via /gallery myPhotos). Latest 100.
router.get('/', optionalAuth, async (req, res) => {
  try {
    const photos = await Photo.find(PUBLIC_FILTER).sort({ timestamp: -1 }).limit(100).lean();
    res.json(await enrich(photos, await viewerOf(req)));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /gallery — the Gallery page payload: public photos, the uploader
// list (public counts only), and the viewer's own photos (all privacy
// levels, owner-only).
router.get('/gallery', authenticateToken, async (req, res) => {
  try {
    const viewer = await viewerOf(req);
    const [publicPhotos, myPhotos] = await Promise.all([
      Photo.find(PUBLIC_FILTER).sort({ timestamp: -1 }).limit(200).lean(),
      Photo.find({ uploadedBy: req.user.id }).sort({ timestamp: -1 }).limit(200).lean(),
    ]);
    const counts = uploaderCounts(publicPhotos);
    const uploaderUsers = counts.length
      ? await User.find({ id: { $in: counts.map(c => c.userId) } }).select('id name username avatar isVerified').lean()
      : [];
    const byId = {};
    uploaderUsers.forEach(u => { byId[u.id] = u; });
    res.json({
      photos: await enrich(publicPhotos, viewer),
      myPhotos: await enrich(myPhotos, viewer),
      uploaders: counts.map(c => ({
        userId: c.userId,
        count: c.count,
        name: byId[c.userId]?.name || byId[c.userId]?.username || 'Member',
        username: byId[c.userId]?.username || '',
        avatar: byId[c.userId]?.avatar || '',
        isVerified: !!byId[c.userId]?.isVerified,
      })),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /user/:userId/photos — one uploader's pics. Public only, except
// the owner viewing their own (all privacy levels).
router.get('/user/:userId/photos', authenticateToken, async (req, res) => {
  try {
    const viewer = await viewerOf(req);
    const filter = req.params.userId === req.user.id
      ? { uploadedBy: req.params.userId }
      : { uploadedBy: req.params.userId, ...PUBLIC_FILTER };
    const photos = await Photo.find(filter).sort({ timestamp: -1 }).limit(200).lean();
    res.json(await enrich(photos, viewer));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST create photo — uploader is the token holder. Privacy/kind are
// validated server-side; kind 'profile' also sets the profile picture.
router.post('/', authenticateToken, async (req, res) => {
  try {
    const url = typeof req.body.url === 'string' ? req.body.url.trim() : '';
    if (!url) return res.status(400).json({ error: 'Photo url is required' });
    const kind = normalizeKind(req.body.kind);
    const photo = {
      id: 'ph_' + Date.now() + '_' + Math.random().toString(36).substr(2, 6),
      url: url.slice(0, 1000),
      caption: typeof req.body.caption === 'string' ? req.body.caption.slice(0, 500) : '',
      uploadedBy: req.user.id,
      // A profile picture is public by nature (it shows everywhere).
      privacy: kind === 'profile' ? 'public' : normalizePrivacy(req.body.privacy),
      kind,
      timestamp: Date.now(),
    };
    const created = await Photo.findOneAndUpdate(
      { id: photo.id },
      { $set: photo, $setOnInsert: { likes: 0, lovedBy: [], comments: [], downloads: 0 } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    ).lean();
    if (kind === 'profile') {
      await User.findOneAndUpdate({ id: req.user.id }, { $set: { avatar: photo.url } });
    }
    const viewer = await viewerOf(req);
    res.json({ success: true, photo: (await enrich([created], viewer))[0] });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /:id/love — toggle love on a viewable photo.
router.post('/:id/love', authenticateToken, async (req, res) => {
  try {
    const photo = await Photo.findOne({ id: req.params.id }).lean();
    if (!photo || !canView(photo, req.user.id)) return res.status(404).json({ error: 'Photo not found.' });
    const loved = Array.isArray(photo.lovedBy) && photo.lovedBy.includes(req.user.id);
    const updated = await Photo.findOneAndUpdate(
      { id: photo.id },
      loved
        ? { $pull: { lovedBy: req.user.id } }
        : { $addToSet: { lovedBy: req.user.id } },
      { new: true }
    ).lean();
    const count = (updated.lovedBy || []).length;
    await Photo.findOneAndUpdate({ id: photo.id }, { $set: { likes: count } });
    res.json({ success: true, loved: !loved, likes: count });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /:id/comments — comment on a viewable photo.
router.post('/:id/comments', authenticateToken, async (req, res) => {
  try {
    const text = typeof req.body.text === 'string' ? req.body.text.trim().slice(0, 500) : '';
    if (!text) return res.status(400).json({ error: 'Comment text is required.' });
    const photo = await Photo.findOne({ id: req.params.id }).lean();
    if (!photo || !canView(photo, req.user.id)) return res.status(404).json({ error: 'Photo not found.' });
    const comment = {
      id: 'pc_' + Date.now() + '_' + Math.random().toString(36).substr(2, 6),
      userId: req.user.id, text, at: Date.now(),
    };
    await Photo.findOneAndUpdate({ id: photo.id }, { $push: { comments: comment } });
    const me = await User.findOne({ id: req.user.id }).select('name username avatar').lean();
    res.json({ success: true, comment: { ...comment, authorName: me?.name || me?.username || 'Member', authorAvatar: me?.avatar || '' } });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /:id/download — server-enforced: owner, or public photo whose
// uploader is in the viewer's friend list (following). Non-friends get
// 403 and no file. The image is proxied as an attachment so the
// permission check cannot be bypassed by the download action itself.
router.get('/:id/download', authenticateToken, async (req, res) => {
  try {
    const photo = await Photo.findOne({ id: req.params.id }).lean();
    if (!photo || !canView(photo, req.user.id)) return res.status(404).json({ error: 'Photo not found.' });
    const viewer = await viewerOf(req);
    if (!canDownload(photo, req.user.id, viewer?.following)) {
      return res.status(403).json({ error: 'Only friends of the uploader can download this photo.' });
    }
    let target;
    try { target = new URL(photo.url); } catch (_) { return res.status(400).json({ error: 'Photo url is invalid.' }); }
    if (!['http:', 'https:'].includes(target.protocol)) {
      return res.status(400).json({ error: 'Photo url is invalid.' });
    }
    const upstream = await fetch(target, { redirect: 'follow' });
    if (!upstream.ok) return res.status(502).json({ error: 'Could not fetch the photo file.' });
    const type = upstream.headers.get('content-type') || '';
    if (!type.startsWith('image/')) return res.status(502).json({ error: 'Photo file is not an image.' });
    const buf = Buffer.from(await upstream.arrayBuffer());
    if (buf.length > 15 * 1024 * 1024) return res.status(502).json({ error: 'Photo file is too large.' });
    await Photo.findOneAndUpdate({ id: photo.id }, { $inc: { downloads: 1 } }).catch(() => {});
    const ext = (type.split('/')[1] || 'jpg').split(';')[0].replace(/[^a-z0-9]/gi, '') || 'jpg';
    res.setHeader('Content-Type', type);
    res.setHeader('Content-Disposition', `attachment; filename="friendsbd-photo-${photo.id}.${ext}"`);
    res.send(buf);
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
    if (!photo || !canView(photo, req.user.id)) return res.status(404).json({ error: 'Photo not found.' });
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
    if (!photo || !canView(photo, req.user.id)) return res.status(404).json({ error: 'Photo not found.' });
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
    if (!photo || !canView(photo, req.user.id)) return res.status(404).json({ error: 'Photo not found.' });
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
    const filter = req.params.userId === req.user.id
      ? { 'tags.userId': req.params.userId }
      : { 'tags.userId': req.params.userId, ...PUBLIC_FILTER };
    const photos = await Photo.find(filter).sort({ timestamp: -1 }).limit(50).lean();
    res.json(photos);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;

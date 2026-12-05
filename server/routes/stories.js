const express = require('express');
const router = express.Router();
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const Story = require('../models/Story');
const Notification = require('../models/Notification');
const User = require('../models/User');
const { authenticateToken } = require('../middleware/auth');

// Ensure uploads directory exists.
// On Vercel the filesystem is read-only except /tmp, and files written
// there disappear after the invocation ends — story uploads on Vercel are
// therefore NOT persistent (see PR notes). Use /tmp so the route at least
// loads instead of crashing at import time with a read-only mkdir error.
const uploadDir = process.env.VERCEL === '1'
  ? path.join('/tmp', 'uploads', 'stories')
  : path.join(__dirname, '../uploads/stories');
try {
  if (!fs.existsSync(uploadDir)) {
    fs.mkdirSync(uploadDir, { recursive: true });
  }
} catch (err) {
  console.warn('⚠️ Could not create story uploads directory:', err.message);
}

// Multer storage and validation (C-5 final sweep — same pattern as
// server/routes/upload.js).
// The old code used diskStorage (the file hit disk before any content
// check) and trusted the client-sent mimetype: a spoofed mimetype could
// smuggle a non-image/video payload through with an allowed extension.
// Now: memory storage, so the file is sniffed BEFORE anything is written
// to disk; the extension must be on the allow-list AND the magic bytes
// must match that extension (the client-sent mimetype is ignored
// entirely); the stored filename is server-generated (crypto.randomUUID),
// so no client input ever reaches a path. 20 story uploads per user per
// day, tracked in memory (same quota as /api/upload).
const VIDEO_EXTS = ['.mp4', '.webm', '.mov'];
const STORY_EXTS = ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.mp4', '.webm', '.mov'];

// Magic-byte sniffing: verify the content matches the claimed extension.
// .mov (QuickTime) normally starts with an 'ftyp' box at offset 4, like
// .mp4 — files without it are rejected rather than trusted on extension.
function sniffMatches(buffer, ext) {
  if (!buffer || buffer.length < 12) return false;
  const ascii = (start, len) => buffer.toString('ascii', start, start + len);
  switch (ext) {
    case '.jpg':
    case '.jpeg':
      return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
    case '.png':
      return buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e &&
        buffer[3] === 0x47 && buffer[4] === 0x0d && buffer[5] === 0x0a &&
        buffer[6] === 0x1a && buffer[7] === 0x0a;
    case '.gif':
      return ascii(0, 6) === 'GIF87a' || ascii(0, 6) === 'GIF89a';
    case '.webp':
      return ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP';
    case '.mp4':
    case '.mov':
      return ascii(4, 4) === 'ftyp';
    case '.webm':
      return buffer[0] === 0x1a && buffer[1] === 0x45 && buffer[2] === 0xdf && buffer[3] === 0xa3;
    default:
      return false;
  }
}

const STORY_UPLOADS_PER_DAY = 20;
const storyUploadCounts = new Map(); // userId -> { date: 'YYYY-MM-DD', count: number }
function storyDayKey() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });
}
function checkStoryUploadQuota(req, res, next) {
  const key = storyDayKey();
  const entry = storyUploadCounts.get(req.user.id);
  if (!entry || entry.date !== key) {
    storyUploadCounts.set(req.user.id, { date: key, count: 0 });
  } else if (entry.count >= STORY_UPLOADS_PER_DAY) {
    return res.status(429).json({ error: `Daily story upload limit reached (${STORY_UPLOADS_PER_DAY}/day).` });
  }
  next();
}
function countStoryUpload(userId) {
  const entry = storyUploadCounts.get(userId);
  if (entry && entry.date === storyDayKey()) entry.count += 1;
  else storyUploadCounts.set(userId, { date: storyDayKey(), count: 1 });
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024 }, // 50MB limit for videos/images
  fileFilter: (req, file, cb) => {
    // Extension allow-list only — the mimetype is client-sent and is
    // never trusted; content is verified by sniffing in the handler.
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (!STORY_EXTS.includes(ext)) {
      return cb(new Error('Invalid file type. Only images and videos are allowed.'));
    }
    cb(null, true);
  }
});

// GET /api/stories/feed
// Fetch active stories grouped by user, sort by createdAt asc inside each group
router.get('/feed', async (req, res) => {
  try {
    const requesterId = req.query.userId; // Get the user ID from query to check views

    // Fetch all stories (expired ones are handled by MongoDB TTL, but we can also filter for safety)
    const stories = await Story.find().sort({ createdAt: 1 }).lean();

    const groupedStories = {};
    stories.forEach(story => {
      // Check if requested user viewed this story
      story.isViewed = requesterId ? story.viewedBy.includes(requesterId) : false;

      if (!groupedStories[story.userId]) {
        groupedStories[story.userId] = {
          userId: story.userId,
          userName: story.userName,
          userAvatar: story.userAvatar,
          stories: []
        };
      }
      groupedStories[story.userId].stories.push(story);
    });

    // Return an array of grouped user stories
    res.json({ success: true, feed: Object.values(groupedStories) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/stories
// Upload a new story. Auth runs BEFORE multer so unauthenticated uploads
// are rejected before any file is written. The story is always attributed
// to the token holder; client-supplied userId/name/avatar are ignored.
router.post('/', authenticateToken, checkStoryUploadQuota, upload.single('media'), async (req, res) => {
  try {
    const { content, mediaType, backgroundColor } = req.body;
    const userId = req.user.id;

    if (!req.file && (!content || !content.trim())) {
      return res.status(400).json({ error: 'Media file or text content is required.' });
    }

    const author = await User.findOne({ id: userId }).lean();
    if (!author) return res.status(404).json({ error: 'User not found.' });
    const userName = author.name || author.username || '';
    const userAvatar = author.avatar || '';

    let finalMediaType = mediaType === 'text' ? 'text' : 'image';
    let mediaUrl = '';

    if (req.file) {
      // C-5: the content must match the claimed extension — a rejected
      // file never touches disk. The media type comes from the verified
      // extension, never from the client-sent mimetype.
      const ext = path.extname(req.file.originalname || '').toLowerCase();
      if (!STORY_EXTS.includes(ext) || !sniffMatches(req.file.buffer, ext)) {
        return res.status(415).json({ error: 'File content does not match its type.' });
      }
      const filename = `story_${crypto.randomUUID()}${ext}`;
      try {
        fs.writeFileSync(path.join(uploadDir, filename), req.file.buffer);
      } catch (err) {
        return res.status(500).json({ error: 'Failed to store upload.' });
      }
      countStoryUpload(userId);
      finalMediaType = VIDEO_EXTS.includes(ext) ? 'video' : 'image';
      mediaUrl = `/uploads/stories/${filename}`;
    }

    const story = new Story({
      id: `sty_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`,
      userId,
      userName,
      userAvatar,
      mediaUrl,
      mediaType: finalMediaType,
      content: typeof content === 'string' ? content.slice(0, 2000) : content,
      backgroundColor: backgroundColor || '#0a0a1a',
      viewedBy: []
    });

    await story.save();
    res.json({ success: true, story });
  } catch (err) {
    console.error('Story Upload Error:', err);
    res.status(500).json({ error: err.message });
  }
});

// POST /api/stories/:id/react
// Add a reaction to a story and notify the owner (reactor = token holder)
router.post('/:id/react', authenticateToken, async (req, res) => {
  try {
    const { emoji } = req.body;
    const userId = req.user.id;
    if (!emoji) return res.status(400).json({ error: 'emoji is required.' });
    const reactor = await User.findOne({ id: userId }).lean();
    if (!reactor) return res.status(404).json({ error: 'User not found.' });
    const userName = reactor.name || reactor.username || '';
    const userAvatar = reactor.avatar || '';

    const story = await Story.findOne({ id: req.params.id });
    if (!story) return res.status(404).json({ error: 'Story not found.' });

    // Remove existing reaction from this user if any, then push the new one
    story.reactions = story.reactions.filter(r => r.userId !== userId);
    story.reactions.push({ emoji, userId, userName, userAvatar, timestamp: Date.now() });
    await story.save();

    // Create Notification for the story owner. findOneAndUpdate upsert —
    // Notification.create() (which calls save() internally) does not
    // work with this model's {_id: false} schema, so the reaction was
    // saved but the request then threw a 500 and the owner got no
    // notification. Same proven pattern as Activity (PR #48) and Shout.
    if (story.userId !== userId) {
      const notifDoc = {
        id: `notif_${Date.now()}_${Math.random().toString(36).substring(2,8)}`,
        userId: story.userId,
        senderId: userId,
        senderName: userName,
        senderAvatar: userAvatar,
        type: 'REACTION',
        message: `reacted ${emoji} to your story.`,
        timestamp: Date.now(),
        link: '/stories'
      };
      await Notification.findOneAndUpdate(
        { id: notifDoc.id },
        { $set: notifDoc },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      );
    }

    res.json({ success: true, story });
  } catch (err) {
    console.error('Story React Error:', err);
    res.status(500).json({ error: err.message });
  }
});

// POST /api/stories/:id/view
// Mark story as viewed by the token holder
router.post('/:id/view', authenticateToken, async (req, res) => {
  try {
    const userId = req.user.id;

    const story = await Story.findOneAndUpdate(
      { id: req.params.id },
      { $addToSet: { viewedBy: userId } },
      { new: true }
    );

    if (!story) return res.status(404).json({ error: 'Story not found.' });

    res.json({ success: true, story });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/stories/:id — the story owner, an admin, or a moderator
// with the Power Checklist `story.remove` tick may delete a story.
// (No delete route existed before — stories could only expire via TTL.)
router.delete('/:id', authenticateToken, async (req, res) => {
  try {
    const story = await Story.findOne({ id: req.params.id }).lean();
    if (!story) return res.status(404).json({ error: 'Story not found.' });
    const me = await User.findOne({ id: req.user.id }).lean();
    const canRemove = (!!me && me.role === 'admin') ||
      (!!me && me.role === 'moderator' && Array.isArray(me.permissions) && me.permissions.includes('story.remove'));
    if (story.userId !== req.user.id && !canRemove) {
      return res.status(403).json({ error: 'Only the story owner, an admin, or a moderator with story-remove power can delete this story.' });
    }
    await Story.findOneAndDelete({ id: req.params.id });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;

const express = require('express');
const router = express.Router();
const multer = require('multer');
const path = require('path');
const fs = require('fs');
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

// Multer storage and validation
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadDir),
  filename: (req, file, cb) => cb(null, `story_${Date.now()}_${Math.random().toString(36).substring(2,8)}${path.extname(file.originalname)}`)
});

// Extension allow-list (defense in depth with the mimetype check below:
// a spoofed mimetype cannot smuggle an .html/.svg through, since the
// stored extension must be an image/video one).
const STORY_EXTS = ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.mp4', '.webm', '.mov'];
const upload = multer({
  storage,
  limits: { fileSize: 50 * 1024 * 1024 }, // 50MB limit for videos/images
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (!STORY_EXTS.includes(ext)) {
      return cb(new Error('Invalid file type. Only images and videos are allowed.'));
    }
    if (file.mimetype.startsWith('image/') || file.mimetype.startsWith('video/')) {
      cb(null, true);
    } else {
      cb(new Error('Invalid file type. Only images and videos are allowed.'));
    }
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
router.post('/', authenticateToken, upload.single('media'), async (req, res) => {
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
      finalMediaType = req.file.mimetype.startsWith('video/') ? 'video' : 'image';
      mediaUrl = `/uploads/stories/${req.file.filename}`;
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

    // Create Notification for the story owner
    if (story.userId !== userId) {
      await Notification.create({
        id: `notif_${Date.now()}_${Math.random().toString(36).substring(2,8)}`,
        userId: story.userId,
        senderId: userId,
        senderName: userName,
        senderAvatar: userAvatar,
        type: 'REACTION',
        message: `reacted ${emoji} to your story.`,
        timestamp: Date.now(),
        link: '/stories'
      });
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

module.exports = router;

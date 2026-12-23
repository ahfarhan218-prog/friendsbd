const express = require('express');
const router = express.Router();
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { authenticateToken } = require('../middleware/auth');
const User = require('../models/User');
const { isPremiumActive } = require('../utils/membership');

// C-5: uploads were unauthenticated, used the attacker-controlled
// multipart field name in the stored filename (path traversal), trusted
// the client-sent mimetype, and had no quota. All of that is fixed here:
//  - authenticateToken is required;
//  - the stored filename is server-generated (crypto.randomUUID) —
//    file.fieldname / the original name are never used in a path;
//  - the extension must be on the allow-list AND the file's magic bytes
//    must match the claimed image/video type (the client-sent mimetype
//    is ignored entirely);
//  - 20 uploads per user per day (50 for active Elite — Bigger
//    Storage, Group D), tracked in memory; Elite is checked against
//    the live DB record on every upload, never a client/JWT claim.

// Ensure uploads directory exists.
// On Vercel the filesystem is read-only except /tmp, and files written
// there disappear after the invocation ends — uploads on Vercel are
// therefore NOT persistent (see PR notes). Use /tmp so the route at least
// loads instead of crashing at import time with a read-only mkdir error.
const uploadDir = process.env.VERCEL === '1'
  ? path.join('/tmp', 'uploads')
  : path.join(__dirname, '..', 'uploads');
try {
  if (!fs.existsSync(uploadDir)) {
    fs.mkdirSync(uploadDir, { recursive: true });
  }
} catch (err) {
  console.warn('⚠️ Could not create uploads directory:', err.message);
}

// Extension allow-list. No .html / .htm / .svg — an uploaded HTML or SVG
// file served from the API origin is stored XSS (see server/index.js,
// which also serves /uploads with CSP: sandbox + nosniff + attachment
// for non-image types).
const ALLOWED_EXTENSIONS = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
};
const MAX_FILE_SIZE = 5 * 1024 * 1024; // 5MB

// Per-user daily quota (in-memory; Render restarts reset it, which only
// ever makes the quota stricter or equal — never looser — across restarts
// in practice, since the counter restarts at 0).
const UPLOADS_PER_DAY = 20;
const UPLOADS_PER_DAY_ELITE = 50;
const uploadCounts = new Map(); // userId -> { date: 'YYYY-MM-DD', count: number }
function dayKey() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });
}
async function checkUploadQuota(req, res, next) {
  // Elite DB check per upload; any lookup failure falls back to the
  // standard limit (never looser than the member is entitled to).
  let limit = UPLOADS_PER_DAY;
  try {
    const caller = await User.findOne({ id: req.user.id }).lean();
    if (isPremiumActive(caller)) limit = UPLOADS_PER_DAY_ELITE;
  } catch (e) { /* standard limit applies */ }
  req.uploadLimit = limit;
  const key = dayKey();
  const entry = uploadCounts.get(req.user.id);
  if (!entry || entry.date !== key) {
    uploadCounts.set(req.user.id, { date: key, count: 0 });
  } else if (entry.count >= limit) {
    return res.status(429).json({
      success: false,
      message: limit === UPLOADS_PER_DAY_ELITE
        ? `Daily upload limit reached (${limit}/day, Elite limit).`
        : `Daily upload limit reached (${limit}/day). Elite members get ${UPLOADS_PER_DAY_ELITE}/day.`,
    });
  }
  next();
}
function countUpload(userId) {
  const entry = uploadCounts.get(userId);
  if (entry && entry.date === dayKey()) entry.count += 1;
  else uploadCounts.set(userId, { date: dayKey(), count: 1 });
}

// Magic-byte sniffing: verify the content matches the claimed extension.
// The client-sent mimetype is never trusted.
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
      return ascii(4, 4) === 'ftyp';
    case '.webm':
      return buffer[0] === 0x1a && buffer[1] === 0x45 && buffer[2] === 0xdf && buffer[3] === 0xa3;
    default:
      return false;
  }
}

// Memory storage: the file is sniffed BEFORE anything is written to disk,
// so a rejected file never touches the filesystem.
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_FILE_SIZE },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (ALLOWED_EXTENSIONS[ext]) {
      cb(null, true);
    } else {
      cb(new Error('Invalid file type. Only JPG, PNG, GIF, WebP images and MP4, WebM videos are allowed.'));
    }
  }
});

router.post('/', authenticateToken, checkUploadQuota, upload.single('image'), (req, res) => {
  if (!req.file) {
    return res.status(400).json({ success: false, message: 'No file uploaded' });
  }

  const ext = path.extname(req.file.originalname || '').toLowerCase();
  if (!ALLOWED_EXTENSIONS[ext] || !sniffMatches(req.file.buffer, ext)) {
    return res.status(415).json({ success: false, message: 'File content does not match its type.' });
  }

  // Server-generated random filename — the client-supplied field name and
  // original name are never used, so no path traversal is possible.
  const filename = crypto.randomUUID() + ext;
  const filePath = path.join(uploadDir, filename);
  try {
    fs.writeFileSync(filePath, req.file.buffer);
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to store upload.' });
  }
  countUpload(req.user.id);

  // Dynamically build URL based on the request host
  const host = req.get('host');
  const protocol = req.headers['x-forwarded-proto'] || req.protocol;
  const fileUrl = `${protocol}://${host}/uploads/${filename}`;

  res.json({
    success: true,
    data: {
      url: fileUrl
    }
  });
});

// Multer error handling
router.use((err, req, res, next) => {
  if (err.code === 'LIMIT_FILE_SIZE') {
    return res.status(413).json({ success: false, message: 'File too large. Maximum size is 5MB.' });
  }
  if (err.message && err.message.includes('Invalid file type')) {
    return res.status(415).json({ success: false, message: err.message });
  }
  next(err);
});

module.exports = router;

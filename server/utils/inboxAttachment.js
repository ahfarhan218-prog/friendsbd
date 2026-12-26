const path = require('path');

const MAX_ATTACHMENT_SIZE = 5 * 1024 * 1024;
const ALLOWED = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png',
  '.webp': 'image/webp', '.gif': 'image/gif', '.pdf': 'application/pdf',
  '.txt': 'text/plain', '.zip': 'application/zip',
  '.mp4': 'video/mp4', '.webm': 'video/webm',
};

function sniffMatches(buffer, ext) {
  if (!buffer || buffer.length < 4) return false;
  const ascii = (start, len) => buffer.toString('ascii', start, start + len);
  switch (ext) {
    case '.jpg': case '.jpeg': return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
    case '.png': return buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47;
    case '.gif': return ascii(0, 6) === 'GIF87a' || ascii(0, 6) === 'GIF89a';
    case '.webp': return buffer.length >= 12 && ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP';
    case '.pdf': return ascii(0, 5) === '%PDF-';
    case '.zip': return buffer[0] === 0x50 && buffer[1] === 0x4b && [3,5,7].includes(buffer[2]);
    case '.mp4': return buffer.length >= 8 && ascii(4, 4) === 'ftyp';
    case '.webm': return buffer[0] === 0x1a && buffer[1] === 0x45 && buffer[2] === 0xdf && buffer[3] === 0xa3;
    case '.txt': {
      const sample = buffer.subarray(0, Math.min(buffer.length, 8192));
      return !sample.includes(0);
    }
    default: return false;
  }
}

function validateAttachment(file) {
  if (!file || !file.buffer) return { error: 'Please choose a file.' };
  const ext = path.extname(file.originalname || '').toLowerCase();
  if (!ALLOWED[ext]) return { error: 'Only JPG, PNG, WebP, GIF, PDF, TXT, ZIP, MP4 or WebM files are allowed.' };
  if (file.buffer.length > MAX_ATTACHMENT_SIZE) return { error: 'File too large. Maximum size is 5MB.' };
  if (!sniffMatches(file.buffer, ext)) return { error: 'File content does not match its type.' };
  const originalName = path.basename(String(file.originalname || `attachment${ext}`))
    .replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 120) || `attachment${ext}`;
  return { ext, mimeType: ALLOWED[ext], originalName, size: file.buffer.length };
}

function attachmentPreview(attachment, text) {
  const label = attachment?.mimeType?.startsWith('image/') ? '📷 Photo' : `📎 ${attachment?.originalName || 'File'}`;
  const clean = String(text || '').trim();
  return clean ? `${label} · ${clean}`.slice(0, 200) : label;
}

module.exports = { ALLOWED, MAX_ATTACHMENT_SIZE, sniffMatches, validateAttachment, attachmentPreview };

// Smiley image validation — pure, dependency-free, harness-tested.
//
// The Smiley system stores small images as base64 in MongoDB (never on
// Render disk). Both the file SIZE (<= 100 KB) and the DIMENSIONS
// (<= 128x128 px) are enforced here on the server — the client check in
// services/smileyService.ts is UX only; this is the enforcement point.
//
// Dimensions are read from the image headers (no decoder needed):
//   PNG  — IHDR chunk: width/height are big-endian uint32 at bytes 16/20.
//   GIF  — Logical Screen Descriptor: little-endian uint16 at bytes 6/8.
//   JPEG — scan segments for a Start-Of-Frame marker (0xC0-0xCF except
//          0xC4/0xC8/0xCC); height/width are big-endian uint16 in it.
// Magic bytes are sniffed, never the extension or the claimed MIME.
const MAX_BYTES = 100 * 1024; // 100 KB
const MAX_DIM = 128; // 128x128 px
const ALLOWED_TYPES = ['jpeg', 'png', 'gif'];

function detectImageType(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 10) return null;
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 &&
    buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a
  ) return 'png';
  // GIF: "GIF87a" or "GIF89a"
  const head = buf.toString('ascii', 0, 6);
  if (head === 'GIF87a' || head === 'GIF89a') return 'gif';
  return null;
}

function pngDimensions(buf) {
  // Need the IHDR chunk: 8-byte signature + 4 length + 4 "IHDR" + 8 dims.
  if (buf.length < 24) return null;
  if (buf.toString('ascii', 12, 16) !== 'IHDR') return null;
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

function gifDimensions(buf) {
  if (buf.length < 10) return null;
  return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) };
}

function jpegDimensions(buf) {
  // Walk the segments: [FF D8] then [FF marker len(2) payload...] until SOF.
  let off = 2;
  while (off + 4 <= buf.length) {
    if (buf[off] !== 0xff) return null;
    const marker = buf[off + 1];
    // SOF0..SOF15 except DHT(0xC4), JPG(0xC8), DAC(0xCC).
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      if (off + 9 > buf.length) return null;
      return { width: buf.readUInt16BE(off + 7), height: buf.readUInt16BE(off + 5) };
    }
    const len = buf.readUInt16BE(off + 2);
    if (len < 2) return null;
    off += 2 + len;
  }
  return null;
}

function getImageDimensions(buf, type) {
  if (type === 'png') return pngDimensions(buf);
  if (type === 'gif') return gifDimensions(buf);
  if (type === 'jpeg') return jpegDimensions(buf);
  return null;
}

// Validate a raw image buffer. Returns { ok: true, type, mime, width,
// height, size } or { ok: false, error }.
function validateSmileyImage(buf) {
  if (!Buffer.isBuffer(buf) || buf.length === 0) {
    return { ok: false, error: 'Empty image.' };
  }
  if (buf.length > MAX_BYTES) {
    return { ok: false, error: `Image must be ${MAX_BYTES / 1024} KB or smaller.` };
  }
  const type = detectImageType(buf);
  if (!type) {
    return { ok: false, error: 'Only JPG, PNG and GIF images are allowed.' };
  }
  const dims = getImageDimensions(buf, type);
  if (!dims || !dims.width || !dims.height) {
    return { ok: false, error: 'Could not read the image size.' };
  }
  if (dims.width > MAX_DIM || dims.height > MAX_DIM) {
    return { ok: false, error: `Image must be ${MAX_DIM}x${MAX_DIM} px or smaller.` };
  }
  const mime = type === 'jpeg' ? 'image/jpeg' : type === 'png' ? 'image/png' : 'image/gif';
  return { ok: true, type, mime, width: dims.width, height: dims.height, size: buf.length };
}

module.exports = { MAX_BYTES, MAX_DIM, ALLOWED_TYPES, detectImageType, getImageDimensions, validateSmileyImage };

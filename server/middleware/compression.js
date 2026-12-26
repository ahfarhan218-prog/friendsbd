// Bandwidth Phase 1 (2026-12-26): gzip JSON/text API responses with
// Node's built-in zlib — no new dependency. Render Hobby includes only
// 5 GB outbound/month and every API response was going out raw; JSON
// (user lists, shouts, notifications) compresses 70-80%. Browsers send
// Accept-Encoding: gzip automatically and decompress transparently, so
// no client change is needed and responses arrive faster, not slower.
//
// Safety rules:
//  - Only bodies >= 1 KB (small replies cost more CPU than they save).
//  - Only compressible content types (JSON/text/js/css/html/svg).
//  - Never double-encode, never touch HEAD/204/304, honour
//    `x-no-compression` and Cache-Control: no-transform.
//  - Content-Length is dropped (Express re-derives it / chunked), and
//    ETag generation in res.send runs on the gzipped bytes, so
//    If-None-Match revalidation (304) stays correct per-encoding.
//  - Vary: Accept-Encoding so any cache keeps encodings separate.
const zlib = require('zlib');

const THRESHOLD_BYTES = 1024;
const COMPRESSIBLE = /^(application\/json|text\/|application\/javascript|image\/svg\+xml)/i;

function acceptsGzip(req) {
  const header = String((req.headers && req.headers['accept-encoding']) || '');
  // Honour an explicit refusal: "gzip;q=0" means do NOT gzip.
  return header.split(',').some((part) => {
    const [coding, ...params] = part.trim().toLowerCase().split(';').map((s) => s.trim());
    if (coding !== 'gzip' && coding !== '*') return false;
    return !params.some((p) => /^q=0(\.0+)?$/.test(p));
  });
}

function shouldCompress(req, res, body) {
  if (req.method === 'HEAD') return false;
  if (!acceptsGzip(req)) return false;
  if (req.headers && req.headers['x-no-compression']) return false;
  if (res.getHeader('Content-Encoding')) return false;
  const cacheControl = String(res.getHeader('Cache-Control') || '');
  if (/no-transform/i.test(cacheControl)) return false;
  const type = String(res.getHeader('Content-Type') || '');
  if (!COMPRESSIBLE.test(type)) return false;
  const size = Buffer.isBuffer(body) ? body.length : Buffer.byteLength(String(body));
  return size >= THRESHOLD_BYTES;
}

function compression(req, res, next) {
  const originalSend = res.send.bind(res);
  let sent = false;
  res.send = function sendWithGzip(body) {
    if (sent) return res;
    // Express res.json() stringifies then calls res.send(string), so
    // string/Buffer bodies cover every JSON route. Objects only arrive
    // if a route calls res.send(obj) directly — Express would JSON it;
    // mirror that here so compression still applies.
    let payload = body;
    if (payload != null && typeof payload === 'object' && !Buffer.isBuffer(payload)) {
      if (!res.getHeader('Content-Type')) res.setHeader('Content-Type', 'application/json; charset=utf-8');
      payload = JSON.stringify(payload);
    }
    if (payload == null || res.statusCode === 204 || res.statusCode === 304 || !shouldCompress(req, res, payload)) {
      sent = true;
      return originalSend(body);
    }
    sent = true;
    const raw = Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload));
    zlib.gzip(raw, { level: 6 }, (err, gzipped) => {
      if (err || !gzipped || gzipped.length >= raw.length) {
        // Compression failed or did not help — send the raw body.
        return originalSend(payload);
      }
      res.setHeader('Content-Encoding', 'gzip');
      const vary = String(res.getHeader('Vary') || '');
      if (!/accept-encoding/i.test(vary)) res.setHeader('Vary', vary ? `${vary}, Accept-Encoding` : 'Accept-Encoding');
      res.removeHeader('Content-Length');
      return originalSend(gzipped);
    });
    return res;
  };
  next();
}

module.exports = { compression, shouldCompress, acceptsGzip, THRESHOLD_BYTES };

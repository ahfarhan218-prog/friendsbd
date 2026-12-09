// The 100 system/default smiley codes, in the exact order of the
// client data file (utils/defaultSmileys.ts). The server uses this list
// ONLY to reserve codes — a user upload may never take a default code.
// The harness verifies this file and the client file carry the same
// 100 codes (same set, same order).
const DEFAULT_SMILEY_CODES = [
  'gm', 'gdnt', 'cha', 'tnx', 'eid', 'salam', 'chand', 'boishakh', 'noboborsho', 'mela',
  'clap', 'love', 'crush', 'hug', 'haha', 'lol', 'cool', 'wow', 'wink', 'smile',
  'khushi', 'anondo', 'lojja', 'dukkho', 'kanna', 'rag', 'obak', 'bhoy', 'ghum', 'shopno',
  'vabchi', 'jiv', 'yummy', 'oshustho', 'mathaghora', 'star', 'party', 'agun', 'gaan', 'cricket',
  'football', 'boi', 'porashona', 'brishti', 'sheet', 'gorom', 'somudro', 'vromon', 'chobi', 'selfie',
  'upohar', 'jonmodin', 'cake', 'golap', 'ful', 'coffee', 'adda', 'bondhu', 'bestie', 'misskori',
  'sorry', 'please', 'doa', 'ramadan', 'iftar', 'jumma', 'hajj', 'bijoy', 'shadhinota', 'ekushey',
  'bangla', 'dhaka', 'gram', 'nodi', 'nouka', 'ilish', 'biryani', 'fuchka', 'mishti', 'aam',
  'kathal', 'porikkha', 'pass', 'fail', 'chakri', 'taka', 'borolok', 'gorib', 'ratjaga', 'shokal',
  'bikel', 'shondha', 'jhor', 'rongdhonu', 'baby', 'cute', 'hero', 'villain', 'police', 'doctor',
];

module.exports = { DEFAULT_SMILEY_CODES };

// ── Elite Member Tools (Phase 4: SOCIAL) ──────────────────────────
// The Elite smiley pack: 10 extra system smileys, usable ONLY by
// active Elite members. Their faces live in the client
// (utils/defaultSmileys.ts ELITE_SMILEYS, same codes, same order);
// the server uses this list ONLY to gate usage — POST /smileys/use
// and POST /smileys/favourites/:code 403 a non-Elite caller that
// tries an Elite code, and GET /smileys/elite-pack lists the pack for
// Elite callers. The harness verifies both files carry the same codes.
const ELITE_SMILEY_CODES = [
  'crown', 'gold', 'vip', 'royal', 'gem',
  'champ', 'legend', 'elite', 'diamond', 'trophy',
];

module.exports.ELITE_SMILEY_CODES = ELITE_SMILEY_CODES;

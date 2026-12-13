// FriendsBD Currency Converter — single source of truth for exchange rates.
//
// FINAL user-approved rules:
// - AP and Taka Balance NEVER convert (they are absent from PAIRS on purpose).
// - RP converts OUT only; nothing converts back into RP.
// - Golden Balls exchange only with Gold Coins (plus Plusses / RP).
// - No fee. No daily limit.
//
// Currency keys are User model field names:
//   reputation_points (RP), plusses, goldenCoins, silverPoints,
//   colorBalls, goldenBalls.
//
// PAIRS maps "from>to" -> { in, out }: `in` units of the from-currency
// buy `out` units of the to-currency. Exchanges are whole-rate only:
//   received = floor(amount / in) * out
//   spent    = floor(amount / in) * in
//   leftover = amount - spent  (stays in the balance, never deducted)

const PAIRS = {
  // RP converts OUT only.
  'reputation_points>plusses': { in: 1, out: 80 },
  'reputation_points>goldenCoins': { in: 1, out: 6 },
  'reputation_points>silverPoints': { in: 1, out: 15 },
  'reputation_points>colorBalls': { in: 1, out: 6 },
  'reputation_points>goldenBalls': { in: 2, out: 1 },

  // Coins / Balls among themselves.
  'silverPoints>goldenCoins': { in: 3, out: 1 },
  'goldenCoins>silverPoints': { in: 1, out: 2 },
  'colorBalls>goldenCoins': { in: 2, out: 1 },
  'goldenCoins>colorBalls': { in: 1, out: 1 },
  'goldenBalls>goldenCoins': { in: 1, out: 4 },
  'goldenCoins>goldenBalls': { in: 8, out: 1 },
  'silverPoints>colorBalls': { in: 4, out: 1 },
  'colorBalls>silverPoints': { in: 1, out: 3 },

  // Plusses out to coins / balls.
  'plusses>goldenCoins': { in: 100, out: 3 },
  'plusses>silverPoints': { in: 100, out: 6 },
  'plusses>colorBalls': { in: 100, out: 3 },
  'plusses>goldenBalls': { in: 300, out: 1 },

  // Coins / balls back into Plusses.
  'goldenCoins>plusses': { in: 1, out: 25 },
  'silverPoints>plusses': { in: 1, out: 8 },
  'colorBalls>plusses': { in: 1, out: 20 },
  'goldenBalls>plusses': { in: 1, out: 80 },
};

// Minimum exchange amount, per from-currency (in from-currency units).
const MINIMUMS = {
  reputation_points: 1,
  plusses: 300,
  goldenCoins: 10,
  silverPoints: 10,
  colorBalls: 10,
  goldenBalls: 10,
};

// Readable labels for history notes / messages.
const LABELS = {
  reputation_points: 'RP',
  plusses: 'Plusses',
  goldenCoins: 'Gold Coins',
  silverPoints: 'Silver Coins',
  colorBalls: 'Color Balls',
  goldenBalls: 'Golden Balls',
};

// Compute a whole-rate exchange. Returns { spent, received, leftover }
// on success, or { error: '<reason>' } when the pair is unknown or the
// amount is not a positive integer. Minimums are enforced by the caller
// (the route) so it can word the error with the from-currency label.
function computeExchange(from, to, amount) {
  const rate = PAIRS[`${from}>${to}`];
  if (!rate) return { error: 'Invalid conversion pair.' };
  if (typeof amount !== 'number' || !Number.isInteger(amount) || amount <= 0) {
    return { error: 'Amount must be a positive whole number.' };
  }
  const units = Math.floor(amount / rate.in);
  const spent = units * rate.in;
  const received = units * rate.out;
  const leftover = amount - spent;
  return { spent, received, leftover };
}

module.exports = { PAIRS, MINIMUMS, LABELS, computeExchange };

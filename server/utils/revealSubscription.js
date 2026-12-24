// ── Coin & Ball Reveal subscriptions (2026-12-24) ─────────────────
// Elite-only exact next-drop countdowns for Golden Coin, Silver Coin
// and Color Ball. Two ways to buy (user-final 2026-12-24):
//  - COMBO Pack (all 3 games), paid in RP:
//      3 days = 5 RP, 5 days = 7 RP, 7 days = 10 RP
//  - SINGLE Pack (one game), paid in Plusses:
//      3 days = 30, 5 days = 45, 7 days = 60 Plusses (each game)
// Gold Tick holders keep the existing site-wide 50% discount (ceil)
// on both: combo 3/4/5 RP, single 15/23/30 Plusses. Mirror the
// prices in components/RevealPacks.tsx; server is price authority.
//
// Entitlements are PER GAME: goldenRevealUntil / silverRevealUntil /
// colorRevealUntil, plus ballRevealUntil for the Combo period. A
// game's effective expiry is max(its own field, ballRevealUntil), so
// a Single only ever reveals its own game and a Combo reveals all
// three. The old Golden-only paid time lives in goldenRevealUntil
// and keeps revealing Golden only until it runs out (its holder
// cannot buy/renew without Elite — server 403). Elite alone reveals
// nothing — Elite must subscribe. While a Reveal is active, buying
// another pack that overlaps any active game is BLOCKED until that
// expiry (2026-12-24): an active Golden Single blocks Golden Single
// and Combo, an active Combo blocks everything, but a non-overlapping
// Single (e.g. Silver while Golden is active) can still be bought.
// No stacking/extension, no auto-renew.
//
// The exact nextSpawnTime is server-stripped from game payloads per
// game for everyone without that game's active entitlement (Admin
// excepted, for the Admin Panel coin controls) — the countdown can
// no longer be read from the public API / console / localStorage.
const { goldDiscountedPrice } = require('./verifiedTick');
const { isPremiumActive } = require('./membership');

const REVEAL_GAMES = {
  golden_coin: { gameId: 'golden_coin', pack: 'golden', field: 'goldenRevealUntil', label: 'Golden Coin' },
  silver_coin: { gameId: 'silver_coin', pack: 'silver', field: 'silverRevealUntil', label: 'Silver Coin' },
  color_ball: { gameId: 'color_ball', pack: 'color', field: 'colorRevealUntil', label: 'Color Ball' },
};
const REVEAL_GAME_IDS = Object.keys(REVEAL_GAMES);

// Combo packs, keyed by the legacy pkg numbers (1/2/3) so old
// clients keep buying the Combo exactly as before.
const REVEAL_PLANS = {
  1: { pkg: 1, pack: 'combo', games: REVEAL_GAME_IDS, cost: 5, currency: 'reputation_points', currencyLabel: 'RP', days: 3, label: 'Combo Pack 3 Days' },
  2: { pkg: 2, pack: 'combo', games: REVEAL_GAME_IDS, cost: 7, currency: 'reputation_points', currencyLabel: 'RP', days: 5, label: 'Combo Pack 5 Days' },
  3: { pkg: 3, pack: 'combo', games: REVEAL_GAME_IDS, cost: 10, currency: 'reputation_points', currencyLabel: 'RP', days: 7, label: 'Combo Pack 7 Days' },
};

// Single packs: one game, Plusses. Same price for every game.
const SINGLE_REVEAL_PRICES = { 3: 30, 5: 45, 7: 60 };
const SINGLE_REVEAL_PLANS = {};
for (const game of Object.values(REVEAL_GAMES)) {
  for (const [days, cost] of Object.entries(SINGLE_REVEAL_PRICES)) {
    const d = Number(days);
    SINGLE_REVEAL_PLANS[`${game.pack}-${d}`] = {
      pack: game.pack,
      games: [game.gameId],
      cost,
      currency: 'plusses',
      currencyLabel: 'Plusses',
      days: d,
      label: `${game.label} Single Pack ${d} Days`,
    };
  }
}

/**
 * Resolve a subscribe request body to a plan, or null.
 * Accepted: { pkg: 1|2|3 } (legacy Combo),
 * { pack: 'combo'|'golden'|'silver'|'color', days: 3|5|7 },
 * { game: 'golden_coin'|'silver_coin'|'color_ball', days }.
 */
function resolveRevealPlan(body = {}) {
  const days = Number(body.days);
  const pack = String(body.pack || '').toLowerCase();
  if (pack === 'combo') {
    return Object.values(REVEAL_PLANS).find((p) => p.days === days) || null;
  }
  if (pack && SINGLE_REVEAL_PLANS[`${pack}-${days}`]) {
    return SINGLE_REVEAL_PLANS[`${pack}-${days}`];
  }
  const game = REVEAL_GAMES[String(body.game || '')];
  if (game && SINGLE_REVEAL_PLANS[`${game.pack}-${days}`]) {
    return SINGLE_REVEAL_PLANS[`${game.pack}-${days}`];
  }
  if (body.pkg !== undefined && body.pkg !== null && body.pkg !== '') {
    return REVEAL_PLANS[body.pkg] || null;
  }
  return null;
}

/**
 * Effective reveal expiry. With a gameId: that game's own Single
 * field vs the Combo field. Without: the latest across all games
 * (any-entitlement checks / display).
 */
function effectiveRevealUntil(user, gameId) {
  if (!user) return 0;
  const combo = Number(user.ballRevealUntil) || 0;
  if (gameId && REVEAL_GAMES[gameId]) {
    return Math.max(combo, Number(user[REVEAL_GAMES[gameId].field]) || 0);
  }
  return Math.max(
    combo,
    ...Object.values(REVEAL_GAMES).map((g) => Number(user[g.field]) || 0),
  );
}

/** Active paid entitlement (per game when gameId is given). */
function hasRevealEntitlement(user, gameId, now = Date.now()) {
  // Back-compat: hasRevealEntitlement(user, now) from the combo-only
  // version meant "any entitlement at this time".
  if (typeof gameId === 'number') { now = gameId; gameId = undefined; }
  return effectiveRevealUntil(user, gameId) > now;
}

/** Who may receive a game's exact nextSpawnTime in a payload. */
function canSeeNextSpawn(user, gameId, now = Date.now()) {
  if (!user) return false;
  if (typeof gameId === 'number') { now = gameId; gameId = undefined; }
  if (user.role === 'admin') return true;
  return hasRevealEntitlement(user, gameId, now);
}

/** Copy of a game doc with nextSpawnTime stripped when not entitled
 *  to THAT game (a Golden Single never reveals Silver/Color). */
function stripGameForViewer(game, user, now = Date.now()) {
  if (!game) return game;
  if (canSeeNextSpawn(user, game.id, now)) return game;
  return { ...game, nextSpawnTime: null };
}

/**
 * Overlapping active Reveal for a plan, or null when the plan can be
 * bought now. A plan overlaps when any game it covers already has an
 * effective expiry in the future (own Single field or Combo field).
 * `until` is the latest overlapping expiry — the moment every
 * overlapping game has expired and buying is allowed again.
 */
function overlappingActiveReveal(user, plan, now = Date.now()) {
  if (!user || !plan || !Array.isArray(plan.games)) return null;
  const games = plan.games
    .map((gameId) => ({ gameId, label: REVEAL_GAMES[gameId]?.label || gameId, until: effectiveRevealUntil(user, gameId) }))
    .filter((g) => g.until > now);
  if (!games.length) return null;
  return { games, until: Math.max(...games.map((g) => g.until)) };
}

/** Charged price for a plan (Gold Tick 50% off, rounded up). */
function revealPrice(plan, user, now = Date.now()) {
  return goldDiscountedPrice(plan.cost, user, now);
}

module.exports = {
  REVEAL_GAMES,
  REVEAL_GAME_IDS,
  REVEAL_PLANS,
  SINGLE_REVEAL_PRICES,
  SINGLE_REVEAL_PLANS,
  resolveRevealPlan,
  effectiveRevealUntil,
  hasRevealEntitlement,
  canSeeNextSpawn,
  stripGameForViewer,
  overlappingActiveReveal,
  revealPrice,
  isPremiumActive,
};

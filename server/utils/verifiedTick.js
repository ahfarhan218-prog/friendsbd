// ── Verified ticks (2026-12-13) ─────────────────────────────────────
// Two ticks: Blue and Gold (Gold = higher value). Both can be bought
// for 30 days; Blue can also be earned by application + Admin approval,
// in which case it has NO expiry.
//
// State on the User doc (never set from the client):
//   verifiedBlueApplied  boolean — Admin-approved Blue, lifetime
//   verifiedBlueSince    epoch ms of the approval
//   verifiedBought       { type: 'blue'|'gold', since, expiresAt }
//   verifiedApplication  { status, reason, appliedAt, reviewedBy,
//                          reviewedAt, rejectReason }
//   verifiedRemoved      { at, by, reason } — last Admin removal
//
// Effective tick (read-time, no write needed on expiry):
//   active bought Gold  -> 'gold'
//   else applied Blue   -> 'blue'   (preserved under a Gold purchase;
//                                    returns when Gold expires)
//   else active bought Blue -> 'blue'
//   else null
// Admin removal clears BOTH the applied Blue and any bought tick.
//
// Gold holders get 50% off site purchases. Rounding: ceil(price / 2),
// minimum 1 — the buyer never pays 0 and never pays more than half
// rounded up. The discount is computed server-side at purchase time
// from the live tick state; an expired/removed Gold gets nothing.

const TICK_PRICES = {
  blue: { rp: 50, taka: 30 },
  gold: { rp: 100, taka: 50 },
};
const TICK_DURATION_MS = 30 * 24 * 60 * 60 * 1000;
const GOLD_DISCOUNT_PCT = 50;

function boughtActive(user, now = Date.now()) {
  const b = user && user.verifiedBought;
  if (!b || (b.type !== 'blue' && b.type !== 'gold')) return null;
  if (!b.expiresAt || b.expiresAt <= now) return null;
  return b;
}

/** Effective tick type: 'gold' | 'blue' | null. */
function effectiveTick(user, now = Date.now()) {
  const b = boughtActive(user, now);
  if (b && b.type === 'gold') return 'gold';
  if (user && user.verifiedBlueApplied) return 'blue';
  if (b && b.type === 'blue') return 'blue';
  return null;
}

function hasGoldTick(user, now = Date.now()) {
  return effectiveTick(user, now) === 'gold';
}

/** Price after the Gold 50% discount (unchanged for everyone else). */
function goldDiscountedPrice(price, user, now = Date.now()) {
  const p = Number(price);
  if (!Number.isFinite(p) || p <= 0) return p;
  if (!hasGoldTick(user, now)) return p;
  return Math.max(1, Math.ceil(p / 2));
}

/** Own-status payload for the Verified page (self only). */
function tickStatus(user, now = Date.now()) {
  const b = boughtActive(user, now);
  const app = (user && user.verifiedApplication) || null;
  return {
    tick: effectiveTick(user, now),
    blueApplied: !!(user && user.verifiedBlueApplied),
    blueSince: (user && user.verifiedBlueSince) || null,
    bought: b ? { type: b.type, since: b.since || null, expiresAt: b.expiresAt } : null,
    application: app && app.status
      ? {
          status: app.status,
          reason: app.reason || '',
          appliedAt: app.appliedAt || null,
          reviewedAt: app.reviewedAt || null,
          rejectReason: app.rejectReason || '',
        }
      : null,
    removed: (user && user.verifiedRemoved && user.verifiedRemoved.at)
      ? { at: user.verifiedRemoved.at, reason: user.verifiedRemoved.reason || '' }
      : null,
    prices: TICK_PRICES,
    durationDays: 30,
    balances: {
      rp: (user && user.reputation_points) || 0,
      taka: (user && user.balance_taka) || 0,
    },
  };
}

module.exports = {
  TICK_PRICES,
  TICK_DURATION_MS,
  GOLD_DISCOUNT_PCT,
  boughtActive,
  effectiveTick,
  hasGoldTick,
  goldDiscountedPrice,
  tickStatus,
};

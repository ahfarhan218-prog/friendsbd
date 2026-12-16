// Admin Force Drop outside a coin's normal Dhaka window.
//
// A force-opened coin is deliberately short-lived: the admin action opens
// exactly that spawn for 30 minutes, it does not change the recurring
// spawn/claim windows. The flag + expiry live on the Game document so the
// spawn timer, claim route and clients all read the same server state.
const FORCE_OPEN_MS = 30 * 60 * 1000;

function isForceOpen(game, now = Date.now()) {
  return !!(
    game &&
    game.active === true &&
    game.forceOpen === true &&
    Number.isFinite(Number(game.forceExpiresAt)) &&
    Number(game.forceExpiresAt) > now
  );
}

function forceOpenFields(openedBy, now = Date.now()) {
  return {
    forceOpen: true,
    forceExpiresAt: now + FORCE_OPEN_MS,
    forceOpenedBy: openedBy || null,
  };
}

function clearedForceOpenFields() {
  return {
    forceOpen: false,
    forceExpiresAt: null,
    forceOpenedBy: null,
  };
}

module.exports = {
  FORCE_OPEN_MS,
  isForceOpen,
  forceOpenFields,
  clearedForceOpenFields,
};

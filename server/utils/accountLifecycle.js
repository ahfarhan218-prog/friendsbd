const DEACTIVATE_DAYS = [7, 15];
function validDeactivateDays(days) { return DEACTIVATE_DAYS.includes(Number(days)) && String(days).trim() === String(Number(days)); }
function deactivatedUntil(days, now = Date.now()) { return validDeactivateDays(days) ? now + Number(days) * 24 * 60 * 60 * 1000 : null; }
function isDeactivated(user, now = Date.now()) { return Number(user && user.deactivatedUntil) > now; }
module.exports = { DEACTIVATE_DAYS, validDeactivateDays, deactivatedUntil, isDeactivated };

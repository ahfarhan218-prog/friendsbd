// server/seed.js — M-7: distinct one-time passwords for the seed accounts.
//
// The two seed admin accounts must NEVER share a password. Previously
// server/index.js hashed one SEED_ADMIN_PASSWORD once and used it for
// every seed account (both admins plus all demo users), so one leaked
// password compromised them all.
//
//   admin    (admin@friendsbd.com)    <- SEED_ADMIN_PASSWORD
//   shahriar (shahriar@friendsbd.com) <- SEED_STAFF_PASSWORD
//
// If SEED_STAFF_PASSWORD is unset, a random one-time password is generated
// for the second account and a clear warning is logged — the admin
// password is never reused as a fallback. Every other seed account also
// gets its own random one-time password (randomPassword()).
//
// This file intentionally does NOT touch the database and does NOT seed
// anything itself: server/index.js owns seeding and must import it (see
// the patch note in the security/auth-core PR description).
const crypto = require('crypto');

function randomPassword() {
  return crypto.randomBytes(16).toString('hex');
}

// Returns { adminPassword, staffPassword, staffPasswordGenerated }.
// adminPassword is null when SEED_ADMIN_PASSWORD is unset — in that case
// the caller must skip seeding entirely (the old behaviour).
function getSeedPasswords() {
  const adminPassword = process.env.SEED_ADMIN_PASSWORD || null;
  let staffPassword = process.env.SEED_STAFF_PASSWORD || null;
  let staffPasswordGenerated = false;
  if (!staffPassword) {
    staffPassword = randomPassword();
    staffPasswordGenerated = true;
    console.warn(
      '[Seed] WARNING: SEED_STAFF_PASSWORD is not set — generated a random one-time password ' +
      'for the second seed admin (shahriar@friendsbd.com). This password is NOT recoverable: ' +
      'set SEED_STAFF_PASSWORD to a known strong value before seeding a fresh database, ' +
      'or reset that account afterwards. The admin password was NOT reused.'
    );
  }
  return { adminPassword, staffPassword, staffPasswordGenerated };
}

module.exports = { getSeedPasswords, randomPassword };

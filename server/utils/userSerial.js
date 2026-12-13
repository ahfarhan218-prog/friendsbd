// Serial User ID allocation (2026-12-13).
//
// The member-facing User ID is the numeric serial (`User.userId`); the
// internal string `User.id` stays the DB key / URL identifier.
//
// Root cause of the duplicate serials seen live (#2–#5 shared): the
// seed creates accounts with serials up to 11 but never initialised the
// `user_counter` Meta doc, so the first registrations allocated 1, 2,
// 3, … straight over the seeded serials. The counter $inc itself was
// always atomic — it was simply behind the existing data.
//
// getNextSerialUserId therefore self-heals before allocating: if the
// counter is missing or behind the highest existing serial, it is
// raised to that floor first (conditionally, so concurrent
// registrations cannot stomp each other), then atomically incremented.
// An allocated value that already exists on a user (seed inserted
// mid-race) is skipped, never reused. Existing duplicate serials are
// NOT rewritten here — that is a separate backfill decision.
function validSerial(value) {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : 0;
}

async function highestExistingSerial(User) {
  const top = await User.findOne({ userId: { $type: 'number' } })
    .sort({ userId: -1 })
    .select('userId')
    .lean();
  return validSerial(top && top.userId);
}

async function getNextSerialUserId(User, Meta) {
  for (let attempt = 0; attempt < 20; attempt++) {
    const [meta, floor] = await Promise.all([
      Meta.findOne({ id: 'user_counter' }).lean(),
      highestExistingSerial(User),
    ]);
    const count = meta ? validSerial(meta.count) : 0;

    if (!meta || count < floor) {
      // Raise the counter to the floor. Conditional on the value we
      // just read (or insert-if-absent) so a concurrent registration
      // that already raised/incremented it is never rewound.
      try {
        if (meta) {
          const raised = await Meta.findOneAndUpdate(
            { id: 'user_counter', count: meta.count },
            { $set: { count: floor } },
            { new: true }
          ).lean();
          if (!raised) continue; // someone else moved it — re-read
        } else {
          await Meta.findOneAndUpdate(
            { id: 'user_counter' },
            { $setOnInsert: { id: 'user_counter', count: floor } },
            { upsert: true, new: true, setDefaultsOnInsert: true }
          ).lean();
        }
      } catch (err) {
        if (err && err.code === 11000) continue; // upsert race — re-read
        throw err;
      }
      continue; // re-read, then allocate from the healed counter
    }

    const updated = await Meta.findOneAndUpdate(
      { id: 'user_counter' },
      { $inc: { count: 1 } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    ).lean();
    const allocated = validSerial(updated && updated.count);
    if (allocated <= floor) continue;
    // Never hand out a serial an existing user already carries.
    const clash = await User.findOne({ userId: allocated }).select('id').lean();
    if (clash) continue;
    return allocated;
  }
  throw new Error('Could not allocate a unique serial User ID.');
}

// ── Serial renumber (admin-triggered, 2026-12-13) ──────────────────
// User rule: "serial tik koro regi time wise chat 1 admin 2 bakigulo
// tumi serial koro" — Chatgirl is #1, System Admin is #2, everyone
// else follows registration order. buildSerialMapping is pure: it
// only computes the proposed old → new mapping; the endpoint decides
// whether to write it (dry-run preview vs execute).
//
// Bot identification (from the seed in server/index.js): the bot is
// id 'bot_chatgirl', username 'chatgirl', isBot: true, seeded
// userId 1. The internal id is the primary key; isBot / username are
// fallbacks only if that exact account is absent. Extra bot-flagged
// accounts (none expected) fall back into registration order.
// System Admin is id 'admin_user' (the same exact gate the profile
// User-ID-row rule uses) — never matched by name or role, so other
// admins (e.g. Shahriar) take their registration-order place.
//
// Missing/invalid createdAt sorts last (deterministic, by internal
// id) — nobody is left without a serial and nothing crashes.
function joinedAtMs(user) {
  const raw = user && user.createdAt;
  const n = raw instanceof Date ? raw.getTime() : Number(raw);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function byRegistration(a, b) {
  const ja = joinedAtMs(a);
  const jb = joinedAtMs(b);
  if (ja === null && jb !== null) return 1;
  if (ja !== null && jb === null) return -1;
  if (ja !== null && jb !== null && ja !== jb) return ja - jb;
  return String(a.id).localeCompare(String(b.id));
}

function buildSerialMapping(users) {
  const warnings = [];
  const all = Array.isArray(users) ? users.slice() : [];

  let bot = all.find(u => u.id === 'bot_chatgirl') || null;
  if (!bot) {
    const flagged = all.filter(u => u.isBot === true).sort(byRegistration);
    bot = flagged[0] || all.find(u => typeof u.username === 'string' && u.username.toLowerCase() === 'chatgirl') || null;
    if (bot) warnings.push(`Bot account bot_chatgirl not found; using @${bot.username || bot.id} as Chatgirl (#1).`);
  }
  const extraBots = all.filter(u => u.isBot === true && (!bot || u.id !== bot.id));
  if (extraBots.length) {
    warnings.push(`${extraBots.length} extra bot-flagged account(s) placed by registration order: ${extraBots.map(u => '@' + (u.username || u.id)).join(', ')}.`);
  }
  if (!bot) warnings.push('No Chatgirl bot account found; serial #1 is left unused.');

  const admin = all.find(u => u.id === 'admin_user') || null;
  if (!admin) warnings.push('System Admin account admin_user not found; serial #2 is left unused.');

  const reserved = new Set([bot && bot.id, admin && admin.id].filter(Boolean));
  const rest = all.filter(u => !reserved.has(u.id)).sort(byRegistration);

  const ordered = [];
  if (bot) ordered.push({ user: bot, newSerial: 1 });
  if (admin) ordered.push({ user: admin, newSerial: 2 });
  rest.forEach((user, i) => ordered.push({ user, newSerial: i + 3 }));

  const mapping = ordered.map(({ user, newSerial }) => {
    const oldSerial = validSerial(user.userId) || null;
    return {
      id: user.id,
      username: user.username || '',
      name: user.name || '',
      oldSerial,
      newSerial,
      joinedAt: joinedAtMs(user),
      changed: oldSerial !== newSerial,
    };
  });
  return {
    mapping,
    warnings,
    total: mapping.length,
    changed: mapping.filter(m => m.changed).length,
    maxSerial: mapping.reduce((max, m) => Math.max(max, m.newSerial), 0),
  };
}

module.exports = { getNextSerialUserId, highestExistingSerial, validSerial, buildSerialMapping, joinedAtMs };

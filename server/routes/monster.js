const express = require('express');
const router = express.Router();
const User = require('../models/User');
const MonsterSession = require('../models/MonsterSession');
const MonsterMarket = require('../models/MonsterMarket');
const Notification = require('../models/Notification');
const { authenticateToken } = require('../middleware/auth');
// Template Shop (2026-12-10): "Today Active Point" tracking — AP earned
// today (Dhaka day), reused from the existing grant paths.
const { recordApEarned } = require('../utils/apToday');
const { recordRewardBundle } = require('../utils/rewardHistory');
const { ARENA_DAILY_LIMIT, ARENA_COOLDOWN_MS, ARENA_WIN_AP, arenaState, claimArenaBattle } = require('../utils/economyCaps');

// Security (C-2): every monster write is authenticated and the acting user
// is always the token holder. The `?testDuration=1` backdoor is REMOVED —
// hunt durations always come from the server-side ZONES table. Costs
// (balls/stamina/plusses) are server-side and debited with conditional
// atomic $inc updates, so concurrent hunts/buys cannot overdraw a
// balance. Hunt claims atomically complete the session first, so a hunt
// can only pay out once.

// Elements: Grass, Normal, Electric, Dragon, Ice, Fire, Ground, Water, Dark, Wind, Rock, Poison, Ghost
const RARITY_DATA = {
  Common: {
    monsters: [
      { name: 'Neko', element: 'Grass' },
      { name: 'Chillax', element: 'Normal' },
      { name: 'Bolt', element: 'Electric' },
      { name: 'Slime', element: 'Poison' },
      { name: 'Spore', element: 'Grass' },
      { name: 'Pebble', element: 'Rock' },
      { name: 'Twig', element: 'Grass' }
    ],
    ap: 5, plusses: 15, baseStat: 10
  },
  Uncommon: {
    monsters: [
      { name: 'Drako', element: 'Dragon' },
      { name: 'Fenrir', element: 'Ice' },
      { name: 'Pyro', element: 'Fire' },
      { name: 'Aero', element: 'Wind' },
      { name: 'Golem', element: 'Rock' },
      { name: 'Viper', element: 'Poison' },
      { name: 'Frost', element: 'Ice' }
    ],
    ap: 10, plusses: 30, baseStat: 25
  },
  Rare: {
    monsters: [
      { name: 'Zilla', element: 'Ground' },
      { name: 'Flameon', element: 'Fire' },
      { name: 'Aquon', element: 'Water' },
      { name: 'Terra', element: 'Ground' },
      { name: 'Voltex', element: 'Electric' },
      { name: 'Phantom', element: 'Ghost' }
    ],
    ap: 15, plusses: 55, baseStat: 50
  },
  Legendary: {
    monsters: [
      { name: 'Shadow', element: 'Dark' },
      { name: 'Bahamut', element: 'Dragon' },
      { name: 'Leviathan', element: 'Water' },
      { name: 'Phoenix', element: 'Fire' }
    ],
    ap: 30, plusses: 100, baseStat: 100
  }
};

const ZONES = {
  'Forest': { cost: 3, staminaCost: 10, durationMins: 10, probs: { Common: 65, Uncommon: 20, Rare: 10, Legendary: 5 } },
  'Cave': { cost: 10, staminaCost: 20, durationMins: 20, probs: { Uncommon: 45, Common: 30, Rare: 20, Legendary: 5 } },
  'Volcano': { cost: 25, staminaCost: 40, durationMins: 40, probs: { Rare: 50, Uncommon: 25, Legendary: 15, Common: 10 } },
  'Shadow Peak': { cost: 50, staminaCost: 60, durationMins: 90, probs: { Legendary: 50, Rare: 35, Uncommon: 10, Common: 5 } }
};

// Stamina Middleware — Wallet audit E24: atomic. The old version
// mutated the doc and called user.save(), so two concurrent requests
// could both regen from the same stale lastStaminaUpdate and double
// -count (or clobber each other's stamina). The regen now lands via a
// conditional findOneAndUpdate keyed on the lastStaminaUpdate value
// that was read; a lost race re-reads the winner's values.
async function syncStamina(user) {
  const missingDefaults = user.stamina === undefined || user.maxStamina === undefined || !user.lastStaminaUpdate;
  if (user.stamina === undefined) user.stamina = 100;
  if (user.maxStamina === undefined) user.maxStamina = 100;
  if (!user.lastStaminaUpdate) user.lastStaminaUpdate = Date.now();

  const now = Date.now();
  // Persist missing defaults atomically first (a doc without stamina
  // would fail every stamina-gated debit filter otherwise).
  if (missingDefaults) {
    const ensured = await User.findOneAndUpdate(
      { id: user.id },
      { $set: { stamina: user.stamina ?? 100, maxStamina: user.maxStamina ?? 100, lastStaminaUpdate: user.lastStaminaUpdate || now } },
      { new: true }
    ).lean();
    if (ensured) { user.stamina = ensured.stamina; user.maxStamina = ensured.maxStamina; user.lastStaminaUpdate = ensured.lastStaminaUpdate; }
  }

  const timePassed = now - user.lastStaminaUpdate;
  const regenAmount = Math.floor(timePassed / (10 * 60 * 1000));

  if (regenAmount > 0 && user.stamina < user.maxStamina) {
    const newStamina = Math.min(user.maxStamina, user.stamina + regenAmount);
    // Keep remainder time
    const newLast = now - (timePassed % (10 * 60 * 1000));
    const updated = await User.findOneAndUpdate(
      { id: user.id, lastStaminaUpdate: user.lastStaminaUpdate },
      { $set: { stamina: newStamina, lastStaminaUpdate: newLast } },
      { new: true }
    ).lean();
    if (updated) {
      user.stamina = updated.stamina;
      user.lastStaminaUpdate = updated.lastStaminaUpdate;
    } else {
      // Lost the race — another request regened first; take its values.
      const fresh = await User.findOne({ id: user.id }).lean();
      if (fresh) { user.stamina = fresh.stamina; user.maxStamina = fresh.maxStamina; user.lastStaminaUpdate = fresh.lastStaminaUpdate; }
    }
  } else if (user.stamina >= user.maxStamina) {
    await User.findOneAndUpdate(
      { id: user.id, lastStaminaUpdate: user.lastStaminaUpdate },
      { $set: { lastStaminaUpdate: now } }
    ).catch(() => {});
    user.lastStaminaUpdate = now;
  }
}

// Atomically add one monster to a user's collection (wallet audit E24).
// First tries to $inc an owned entry (arrayFilters); the query filter
// itself requires the monster to be present, so a returned doc means
// the count moved. If the user does not own it yet, $push a new entry.
// Returns the updated user doc (lean) or null.
async function addMonsterToCollection(userId, monster) {
  const owned = await User.findOneAndUpdate(
    { id: userId, 'monsters.monsterName': monster.monsterName },
    { $inc: { 'monsters.$[m].count': 1 } },
    { arrayFilters: [{ 'm.monsterName': monster.monsterName }], new: true }
  ).lean();
  if (owned) return owned;
  return User.findOneAndUpdate(
    { id: userId },
    { $push: { monsters: { monsterName: monster.monsterName, rarity: monster.rarity, element: monster.element, count: 1 } } },
    { new: true }
  ).lean();
}

function pickMonster(zoneName, useGoldenBall) {
  const zone = ZONES[zoneName];
  if (!zone) return null;

  // Apply Golden Ball multipliers (e.g. double Rare/Legendary weight)
  let probs = { ...zone.probs };
  if (useGoldenBall) {
    probs.Rare = (probs.Rare || 0) * 2;
    probs.Legendary = (probs.Legendary || 0) * 2;
    // Normalize logic (simple weight recalculation)
    const totalWeight = Object.values(probs).reduce((a, b) => a + b, 0);
    for (let k in probs) {
      probs[k] = (probs[k] / totalWeight) * 100;
    }
  }

  const rand = Math.random() * 100;
  let cumulative = 0;
  let selectedRarity = 'Common';

  for (const [rarity, prob] of Object.entries(probs)) {
    cumulative += prob;
    if (rand <= cumulative) {
      selectedRarity = rarity;
      break;
    }
  }

  const data = RARITY_DATA[selectedRarity];
  const monsterObj = data.monsters[Math.floor(Math.random() * data.monsters.length)];

  return { monsterName: monsterObj.name, rarity: selectedRarity, element: monsterObj.element, apReward: data.ap, plussesReward: data.plusses };
}

router.get('/status', authenticateToken, async (req, res) => {
  const userId = req.user.id;

  try {
    const user = await User.findOne({ id: userId });
    if (!user) return res.status(404).json({ error: 'User not found' });
    await syncStamina(user);

    const activeSession = await MonsterSession.findOne({ userId, isCompleted: false });
    
    // Determine daily availability
    const now = Date.now();
    const lastLogin = user.lastMonsterLogin || 0;
    const canClaimDaily = (now - lastLogin) > (24 * 60 * 60 * 1000);

    res.json({
      serverTime: Date.now(),
      activeSession,
      collection: user.monsters || [],
      colorBalls: user.colorBalls || 0,
      goldenBalls: user.goldenBalls || 0,
      stamina: user.stamina,
      maxStamina: user.maxStamina,
      plusses: user.plusses || 0,
      ap: user.ap || 0,
      dailyStreakCount: user.dailyStreakCount || 0,
      canClaimDaily
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/hunt', authenticateToken, async (req, res) => {
  const userId = req.user.id;
  const { zoneName, useGoldenBall } = req.body;
  if (!zoneName) return res.status(400).json({ error: 'Missing parameters' });

  try {
    const zone = ZONES[zoneName];
    if (!zone) return res.status(400).json({ error: 'Invalid zone' });

    const user = await User.findOne({ id: userId });
    if (!user) return res.status(404).json({ error: 'User not found' });
    await syncStamina(user);

    const existingSession = await MonsterSession.findOne({ userId, isCompleted: false });
    if (existingSession) return res.status(400).json({ error: 'A hunt is already active' });

    // Conditional atomic debit of the hunt cost (stamina + balls). The
    // filter only matches while the balances still cover the cost, so
    // concurrent hunts cannot overdraw. No test-duration override exists:
    // duration always comes from the server-side ZONES table.
    const debitFilter = { id: userId, stamina: { $gte: zone.staminaCost } };
    const debitInc = { stamina: -zone.staminaCost };
    if (useGoldenBall) {
      debitFilter.goldenBalls = { $gte: 1 };
      debitInc.goldenBalls = -1;
    } else {
      debitFilter.colorBalls = { $gte: zone.cost };
      debitInc.colorBalls = -zone.cost;
    }
    const debited = await User.findOneAndUpdate(debitFilter, { $inc: debitInc }, { new: true });
    if (!debited) {
      return res.status(400).json({ error: useGoldenBall ? 'Not enough Golden Balls or Stamina' : 'Not enough Color Balls or Stamina' });
    }

    const startTime = Date.now();
    const durationMs = zone.durationMins * 60000;
    const endTime = startTime + durationMs;

    const rewardData = pickMonster(zoneName, useGoldenBall);

    const session = new MonsterSession({
      userId,
      zoneName,
      startTime,
      endTime,
      isCompleted: false,
      rewardData
    });

    await session.save();

    res.json({ success: true, serverTime: Date.now(), session, colorBalls: debited.colorBalls, goldenBalls: debited.goldenBalls, stamina: debited.stamina });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/claim', authenticateToken, async (req, res) => {
  const userId = req.user.id;
  try {
    // Atomically complete the session first (only while the hunt has
    // finished, with the 5-second grace period for network latency), so a
    // hunt can only ever pay out once — even if claim is called twice
    // concurrently, only one call wins the completion.
    const session = await MonsterSession.findOneAndUpdate(
      { userId, isCompleted: false, endTime: { $lte: Date.now() + 5000 } },
      { $set: { isCompleted: true } },
      { new: true }
    );
    if (!session) {
      const active = await MonsterSession.findOne({ userId, isCompleted: false });
      if (active) return res.status(400).json({ error: 'Hunt not yet finished' });
      return res.status(400).json({ error: 'No active hunt' });
    }

    const user = await User.findOne({ id: userId });
    if (!user) return res.status(404).json({ error: 'User not found' });

    const { monsterName, rarity, element, apReward, plussesReward } = session.rewardData;

    // Wallet audit E24: atomic credit — the old read-then-write
    // user.save() could lose concurrent updates, and it never called
    // recordApEarned, so todayAp missed monster AP. The monster itself
    // goes in via addMonsterToCollection (atomic $inc-or-$push).
    // E14 follow-up: weeklyAp must reset on week rollover (Monday,
    // Dhaka) in the SAME atomic write — a plain $inc lets the Monday
    // global reset (server/index.js resetLeaderboardPoints) wipe the
    // week's first grant when it lands before the reset tick stamps
    // lastWeeklyReset. Aggregation-pipeline update, same FIX-07
    // 2-decimal rounding as /api/ap/adjust.
    const weekKey = (() => { const d = new Date(); const day = d.getDay(); const diff = d.getDate() - day + (day === 0 ? -6 : 1); const m = new Date(d.setDate(diff)); return m.toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' }); })();
    const round2 = (field, delta) => ({ $round: [{ $add: [{ $ifNull: [`$${field}`, 0] }, delta] }, 2] });
    await User.findOneAndUpdate({ id: userId }, [{ $set: {
      ap: round2('ap', apReward),
      balance_ap: round2('balance_ap', apReward),
      totalAp: round2('totalAp', apReward),
      weeklyAp: { $cond: [{ $eq: ['$lastWeeklyReset', weekKey] }, round2('weeklyAp', apReward), { $round: [apReward, 2] }] },
      lastWeeklyReset: weekKey,
      plusses: { $add: [{ $ifNull: ['$plusses', 0] }, plussesReward] },
    } }]);
    await addMonsterToCollection(userId, { monsterName, rarity, element });
    // Track AP earned today (Dhaka day) — best-effort, never breaks the claim.
    await recordApEarned(userId, apReward);
    await recordRewardBundle(userId, { plusses: plussesReward }, { sourceType: 'monster_hunt', sourceLabel: 'Monster Hunt', reason: `Caught ${monsterName} (${rarity})`, idempotencyKey: `monster-hunt:${session._id}` });

    // findOneAndUpdate upsert — Notification.create()/save() on a NEW
    // document does not work with this model's {_id: false} schema
    // (Mongoose throws "document must have an _id before saving"), so
    // the hunt-finish notification threw a 500 AFTER the rewards above
    // were saved. Same proven pattern as Activity (PR #48) and the
    // PR #51 notification upserts.
    const notifDoc = {
      id: 'mnst_' + Date.now(),
      userId,
      senderId: 'system',
      senderName: 'Monster Catcher',
      type: 'SYSTEM',
      message: `Your hunt in ${session.zoneName} finished! You caught ${monsterName} (${rarity}). +${apReward} AP, +${plussesReward} Plusses`,
      link: '/monster-catcher',
      isRead: false,
      timestamp: Date.now()
    };
    await Notification.findOneAndUpdate(
      { id: notifDoc.id },
      { $set: notifDoc },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );

    res.json({ success: true, monsterName, rarity, apReward, plussesReward });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/shop/convert', authenticateToken, async (req, res) => {
  const userId = req.user.id;
  const { amount, isGolden } = req.body;
  const count = Number(amount);
  if (!Number.isInteger(count) || count < 1 || count > 100) {
    return res.status(400).json({ error: 'amount must be an integer between 1 and 100.' });
  }

  try {
    const cost = isGolden ? (count * 150) : (count * 50);
    // Conditional atomic debit of plusses, then credit the balls.
    const debited = await User.findOneAndUpdate(
      { id: userId, plusses: { $gte: cost } },
      { $inc: { plusses: -cost } },
      { new: true }
    );
    if (!debited) {
      const exists = await User.findOne({ id: userId }).lean();
      if (!exists) return res.status(404).json({ error: 'User not found' });
      return res.status(400).json({ error: 'Not enough Plusses' });
    }
    const ballInc = isGolden ? { goldenBalls: count } : { colorBalls: count };
    const user = await User.findOneAndUpdate({ id: userId }, { $inc: ballInc }, { new: true });
    if (!user) {
      // Wallet audit E16: the ball credit failed after the plusses
      // debit — refund the plusses instead of keeping them.
      await User.findOneAndUpdate({ id: userId }, { $inc: { plusses: cost } });
      return res.status(404).json({ error: 'User not found; Plusses refunded.' });
    }

    await recordRewardBundle(userId, { plusses: -cost, [isGolden ? 'goldenBall' : 'colorBall']: count }, { sourceType: 'monster_shop', sourceLabel: 'Monster Shop', reason: `Bought ${count} ${isGolden ? 'Golden Ball' : 'Color Ball'}${count===1?'':'s'}` });
    res.json({ success: true, colorBalls: user.colorBalls, goldenBalls: user.goldenBalls, plusses: user.plusses });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/daily', authenticateToken, async (req, res) => {
  const userId = req.user.id;
  try {
    const user = await User.findOne({ id: userId });
    if (!user) return res.status(404).json({ error: 'User not found' });

    const now = Date.now();
    const lastLogin = user.lastMonsterLogin || 0;
    const diff = now - lastLogin;

    if (diff < (24 * 60 * 60 * 1000)) {
      return res.status(400).json({ error: 'Daily already claimed' });
    }

    // Reset streak if more than 48 hours passed
    let newStreak = (user.dailyStreakCount || 0) + 1;
    if (diff > (48 * 60 * 60 * 1000)) {
      newStreak = 1;
    }

    let rewardMsg = '';
    const setFields = { lastMonsterLogin: now, dailyStreakCount: newStreak };
    const incFields = {};
    if (newStreak >= 7) {
      incFields.goldenBalls = 1;
      setFields.dailyStreakCount = 0; // Reset after day 7
      rewardMsg = '+1 Golden Ball!';
    } else {
      incFields.colorBalls = 5;
      rewardMsg = '+5 Color Balls!';
    }

    // Conditional update on the previous lastMonsterLogin: two concurrent
    // daily claims cannot both succeed.
    const updated = await User.findOneAndUpdate(
      { id: userId, lastMonsterLogin: lastLogin },
      { $set: setFields, $inc: incFields },
      { new: true }
    );
    if (!updated) {
      return res.status(400).json({ error: 'Daily already claimed' });
    }

    await recordRewardBundle(userId, { goldenBall: incFields.goldenBalls || 0, colorBall: incFields.colorBalls || 0 }, { sourceType: 'monster_daily', sourceLabel: 'Monster Daily Streak', reason: rewardMsg, idempotencyKey: `monster-daily:${userId}:${now}` });
    res.json({ success: true, colorBalls: updated.colorBalls, goldenBalls: updated.goldenBalls, streak: updated.dailyStreakCount, rewardMsg });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/fuse', authenticateToken, async (req, res) => {
  const userId = req.user.id;
  const { commonMonsterName } = req.body;
  if (!commonMonsterName || typeof commonMonsterName !== 'string') {
    return res.status(400).json({ error: 'commonMonsterName is required.' });
  }
  try {
    const user = await User.findOne({ id: userId });
    if (!user) return res.status(404).json({ error: 'User not found' });
    if (!user.monsters) return res.status(400).json({ error: 'Need 3 copies of the same Common monster' });

    const monsterIndex = user.monsters.findIndex(m => m.monsterName === commonMonsterName && m.rarity === 'Common');
    if (monsterIndex === -1 || user.monsters[monsterIndex].count < 3) {
      return res.status(400).json({ error: 'Need 3 copies of the same Common monster' });
    }

    // Wallet audit E24: atomic fuse — the $elemMatch guard + arrayFilters
    // $inc mean two concurrent fuses cannot both spend the same 3
    // copies (the old user.save() could). Zero-count entries are pulled
    // after, and the result goes in via addMonsterToCollection.
    const decremented = await User.findOneAndUpdate(
      { id: userId, monsters: { $elemMatch: { monsterName: commonMonsterName, rarity: 'Common', count: { $gte: 3 } } } },
      { $inc: { 'monsters.$[m].count': -3 } },
      { arrayFilters: [{ 'm.monsterName': commonMonsterName, 'm.rarity': 'Common' }], new: true }
    ).lean();
    if (!decremented) {
      return res.status(400).json({ error: 'Need 3 copies of the same Common monster' });
    }
    await User.updateOne(
      { id: userId },
      { $pull: { monsters: { monsterName: commonMonsterName, count: { $lte: 0 } } } }
    );

    const uncommons = RARITY_DATA['Uncommon'].monsters;
    const resultObj = uncommons[Math.floor(Math.random() * uncommons.length)];
    const resultName = resultObj.name;
    const element = resultObj.element;

    const withResult = await addMonsterToCollection(userId, { monsterName: resultName, rarity: 'Uncommon', element });

    res.json({ success: true, resultName, rarity: 'Uncommon', collection: withResult ? withResult.monsters : [] });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ARENA COMBAT — economy caps (2026-12-23, group A): max 5 battles per
// Asia/Dhaka day, 1 hour cooldown between battles, win pays 10 AP (was
// an uncapped +50 AP on every call — direct API/console farming). The
// battle slot is claimed atomically (utils/economyCaps.claimArenaBattle)
// BEFORE the battle runs, so concurrent calls cannot slip past the cap
// or cooldown, and a claimed battle is spent win or lose.
router.post('/arena/battle', authenticateToken, async (req, res) => {
  const userId = req.user.id;
  const { teamIds } = req.body; // array of monsterNames
  try {
    const user = await User.findOne({ id: userId });
    if (!user) return res.status(404).json({ error: 'User not found' });
    if (!teamIds || !Array.isArray(teamIds) || teamIds.length === 0 || teamIds.length > 3) {
      return res.status(400).json({ error: 'Team must have 1-3 monsters.' });
    }
    if (!teamIds.every(t => typeof t === 'string')) {
      return res.status(400).json({ error: 'Invalid team.' });
    }
    // No stacking the same monster repeatedly via direct API — the UI
    // deploys up to 3 distinct monsters, the server now enforces it.
    const team = [...new Set(teamIds)];

    // Validate user owns these monsters (before claiming a battle slot,
    // so an invalid team never burns one of the 5 daily battles).
    let playerPower = 0;
    for (let mName of team) {
      const owned = (user.monsters || []).find(m => m.monsterName === mName);
      if (!owned) return res.status(400).json({ error: `You don't own ${mName}` });
      const rarityData = RARITY_DATA[owned.rarity || 'Common'];
      playerPower += rarityData.baseStat;
    }

    // Server-authoritative atomic claim: daily cap + cooldown in one
    // conditional update. Null = blocked (or lost a concurrent race).
    const now = Date.now();
    const claimed = await claimArenaBattle(userId, now);
    if (!claimed) {
      const fresh = await User.findOne({ id: userId }).lean();
      const st = arenaState(fresh, now);
      const waitMins = Math.ceil(st.cooldownRemainingMs / 60000);
      return res.status(429).json({
        error: st.reason === 'daily-limit'
          ? `Daily arena limit reached (${ARENA_DAILY_LIMIT}/day). Come back tomorrow!`
          : `Arena cooldown — your team is resting. Next battle in ${waitMins} minute${waitMins === 1 ? '' : 's'}.`,
        code: st.reason === 'daily-limit' ? 'ARENA_DAILY_LIMIT' : 'ARENA_COOLDOWN',
        paid: 0,
        balance: fresh?.ap || 0,
        remaining: st.remaining,
        battlesUsed: st.used,
        dailyLimit: ARENA_DAILY_LIMIT,
        cooldownRemainingMs: st.cooldownRemainingMs,
        nextBattleAt: st.nextBattleAt,
      });
    }
    const battlesUsed = claimed.arenaBattlesToday || 0;
    const remaining = Math.max(0, ARENA_DAILY_LIMIT - battlesUsed);

    // Generate Boss
    const boss = RARITY_DATA.Legendary.monsters[0]; // Shadow
    const bossPower = RARITY_DATA.Legendary.baseStat * 1.5; // Boss multiplier

    const logs = [];
    logs.push(`⚔️ The Legendary Boss ${boss.name} (${boss.element}) appears!`);
    logs.push(`🛡️ You deployed a team of ${team.length} monsters. (Team Power: ${playerPower})`);

    const rng = Math.random() * 0.4 - 0.2; // -20% to +20% variation
    const finalPlayerPower = playerPower * (1 + rng);

    logs.push(`🔥 Clash occurs! Boss Power: ${Math.floor(bossPower)} vs Your Power: ${Math.floor(finalPlayerPower)}`);

    let isWin = finalPlayerPower > bossPower;
    let paid = 0;
    let balance = claimed.ap || 0;

    if (isWin) {
      logs.push(`🎉 VICTORY! Your team defeated ${boss.name}!`);
      // Atomic AP credit (canonical `ap`, mirrored to `balance_ap`),
      // week-rollover-safe pipeline, same as the hunt claim. Win pays
      // ARENA_WIN_AP (10), and the slot claim above already bounded
      // this to 5 battles/day with a 1h cooldown.
      const bossWeekKey = (() => { const d = new Date(); const day = d.getDay(); const diff = d.getDate() - day + (day === 0 ? -6 : 1); const m = new Date(d.setDate(diff)); return m.toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' }); })();
      const bossRound2 = (field, delta) => ({ $round: [{ $add: [{ $ifNull: [`$${field}`, 0] }, delta] }, 2] });
      const credited = await User.findOneAndUpdate({ id: userId }, [{ $set: {
        ap: bossRound2('ap', ARENA_WIN_AP),
        balance_ap: bossRound2('balance_ap', ARENA_WIN_AP),
        totalAp: bossRound2('totalAp', ARENA_WIN_AP),
        weeklyAp: { $cond: [{ $eq: ['$lastWeeklyReset', bossWeekKey] }, bossRound2('weeklyAp', ARENA_WIN_AP), ARENA_WIN_AP] },
        lastWeeklyReset: bossWeekKey,
      } }], { new: true }).lean();
      paid = ARENA_WIN_AP;
      balance = credited?.ap ?? balance + ARENA_WIN_AP;
      // Template Shop: track AP earned today (Dhaka day). Best-effort.
      await recordApEarned(userId, ARENA_WIN_AP);
      logs.push(`💎 You earned +${ARENA_WIN_AP} AP! Balance: ${balance} AP.`);
    } else {
      logs.push(`💀 DEFEAT! Your team was wiped out by ${boss.name}.`);
    }
    logs.push(`⚔️ Battles left today: ${remaining}/${ARENA_DAILY_LIMIT}. Next battle after the 1 hour cooldown.`);

    res.json({
      success: true, isWin, logs,
      paid, rewardAp: paid, balance, remaining,
      battlesUsed, battlesRemaining: remaining,
      dailyLimit: ARENA_DAILY_LIMIT,
      cooldownMs: ARENA_COOLDOWN_MS,
      nextBattleAt: now + ARENA_COOLDOWN_MS,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// MARKETPLACE
router.get('/market', async (req, res) => {
  try {
    const listings = await MonsterMarket.find().sort({ createdAt: -1 }).limit(50);
    res.json({ listings });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/market/list', authenticateToken, async (req, res) => {
  const userId = req.user.id;
  const { monsterName, pricePlusses } = req.body;
  if (!monsterName || typeof monsterName !== 'string') {
    return res.status(400).json({ error: 'monsterName is required.' });
  }
  const price = Number(pricePlusses);
  if (!Number.isInteger(price) || price < 1 || price > 1000000) {
    return res.status(400).json({ error: 'pricePlusses must be an integer between 1 and 1,000,000.' });
  }
  try {
    const user = await User.findOne({ id: userId });
    if (!user) return res.status(404).json({ error: 'User not found' });
    if (!user.monsters) return res.status(400).json({ error: 'You do not own this monster.' });
    const mIndex = user.monsters.findIndex(m => m.monsterName === monsterName);
    if (mIndex === -1 || user.monsters[mIndex].count < 1) {
      return res.status(400).json({ error: 'You do not own this monster.' });
    }

    const { rarity, element } = user.monsters[mIndex];

    // Wallet audit E24: atomic removal from the collection — the
    // $elemMatch guard + arrayFilters $inc mean the same copy cannot be
    // listed twice (the old user.save() could). Zero-count entries are
    // pulled after.
    const listed = await User.findOneAndUpdate(
      { id: userId, monsters: { $elemMatch: { monsterName, count: { $gte: 1 } } } },
      { $inc: { 'monsters.$[m].count': -1 } },
      { arrayFilters: [{ 'm.monsterName': monsterName }], new: true }
    ).lean();
    if (!listed) {
      return res.status(400).json({ error: 'You do not own this monster.' });
    }
    await User.updateOne(
      { id: userId },
      { $pull: { monsters: { monsterName, count: { $lte: 0 } } } }
    );

    const listing = new MonsterMarket({
      sellerId: userId,
      monsterName,
      rarity: rarity || 'Common',
      element: element || 'Normal',
      pricePlusses: price
    });
    await listing.save();

    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/market/buy', authenticateToken, async (req, res) => {
  const userId = req.user.id;
  const { listingId } = req.body;
  if (!listingId) return res.status(400).json({ error: 'listingId is required.' });
  try {
    const listing = await MonsterMarket.findById(listingId);
    if (!listing) return res.status(404).json({ error: 'Listing not found' });
    if (listing.sellerId === userId) return res.status(400).json({ error: 'Cannot buy your own listing' });

    // Conditional atomic debit: only succeeds while the buyer still has
    // enough plusses at update time.
    const debited = await User.findOneAndUpdate(
      { id: userId, plusses: { $gte: listing.pricePlusses } },
      { $inc: { plusses: -listing.pricePlusses } },
      { new: true }
    );
    if (!debited) {
      const exists = await User.findOne({ id: userId }).lean();
      if (!exists) return res.status(404).json({ error: 'User not found' });
      return res.status(400).json({ error: 'Not enough Plusses' });
    }

    // Claim the listing atomically; if it was already bought, refund.
    const claimed = await MonsterMarket.findByIdAndDelete(listingId);
    if (!claimed) {
      await User.findOneAndUpdate({ id: userId }, { $inc: { plusses: listing.pricePlusses } });
      return res.status(404).json({ error: 'Listing no longer available.' });
    }

    // Wallet audit E24: atomic buyer add + seller credit — the old
    // read-then-write user.save() on both sides could lose concurrent
    // updates (and a concurrent buy of the same monster).
    const buyerUpdated = await addMonsterToCollection(userId, { monsterName: listing.monsterName, rarity: listing.rarity, element: listing.element });

    const seller = await User.findOneAndUpdate(
      { id: listing.sellerId },
      { $inc: { plusses: listing.pricePlusses } },
      { new: true }
    ).lean();
    if (seller) {

      // findOneAndUpdate upsert — Notification.create()/save() on a NEW
      // document does not work with this model's {_id: false} schema
      // (Mongoose throws "document must have an _id before saving"), so
      // the sold notification threw a 500 after the sale itself went
      // through. Same proven pattern as the PR #51 notification upserts.
      const notifDoc = {
        id: 'mnst_sold_' + Date.now(),
        userId: seller.id,
        senderId: 'system',
        senderName: 'Marketplace',
        type: 'SYSTEM',
        message: `Your ${listing.monsterName} sold for ${listing.pricePlusses} Plusses!`,
        link: '/monster-catcher',
        isRead: false,
        timestamp: Date.now()
      };
      await Notification.findOneAndUpdate(
        { id: notifDoc.id },
        { $set: notifDoc },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      );
    }

    res.json({ success: true, plusses: buyerUpdated ? buyerUpdated.plusses : undefined });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;

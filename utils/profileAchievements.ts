// ── Profile achievements (2026-12-14) ────────────────────────────────
// ONE shared definition list (35) for every surface:
//   • Profile / UserProfile — unlocked achievements only + X/35 count
//     + "View All" link (user correction 2026-12-14: the full list
//     does NOT live on the profile).
//   • Apps Center → /achievements — the full grouped list with
//     requirement text + progress for the logged-in user.
//
// Every value comes from the real member record / public payload —
// never hardcoded. Counters (diagnosed 2026-12-14):
//   XP = points · Golden Coins = goldenCoins · Silver = silverPoints
//   Plusses = plusses · AP = ap (spendable balance)
//   RP = reputation_points (the RP balance; total_rp is a legacy
//        mirror with a backfill still owed, so it is NOT used)
//   Golden Balls = goldenBalls · Color Balls = colorBalls
//   Verified = verifiedTick (effective blue/gold, server-computed in
//        routes/users.js) with the legacy isVerified flag as fallback
//   Elite = isPremiumActive() (services/membership — flag + expiry)
//   Monsters = monsterCount / legendaryMonsterCount (server-derived
//        from the owned `monsters` collection in routes/users.js;
//        falls back to summing the collection when present)
//   Shouts = shoutCount (server count of live Shout docs by userId on
//        GET /users/:userId; anonymous shouts are not attributed)
//   Quiz wins = rpWins (approved quiz placement wins, incremented in
//        server/utils/approveReward.js)
//   Friends = followingCount (site-wide definition: friends are the
//        members you follow — Friends.tsx / profile Friends card)
//   Online = totalOnlineTime (lifetime SECONDS → hours)
//
// Thresholds are current-value based, same as the original 8:
// spending below a threshold locks the achievement again.

import { isPremiumActive } from '../services/membership';

export interface ProfileAchievement {
  id: string;
  icon: string;
  label: string;
  category: string;
  /** Requirement text, e.g. "350 Golden Coins". */
  desc: string;
  /** Numeric target; boolean achievements use target 1. */
  target: number;
  /** Current real value for this user (boolean achievements: 0 | 1). */
  value: (u: any) => number;
  /** Progress display, e.g. "120/350". */
  progress: (u: any) => string;
  check: (u: any) => boolean;
}

const num = (v: any): number => {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

const fmt = (n: number): string => Math.floor(n).toLocaleString('en-US');

function numeric(
  id: string, icon: string, label: string, category: string,
  desc: string, target: number, value: (u: any) => number,
  formatValue: (n: number) => string = fmt,
): ProfileAchievement {
  return {
    id, icon, label, category, desc, target, value,
    progress: (u) => `${formatValue(Math.min(value(u), target))}/${formatValue(target)}`,
    check: (u) => value(u) >= target,
  };
}

function booleanAch(
  id: string, icon: string, label: string, category: string,
  desc: string, value: (u: any) => boolean,
): ProfileAchievement {
  return {
    id, icon, label, category, desc, target: 1,
    value: (u) => (value(u) ? 1 : 0),
    progress: (u) => (value(u) ? 'Unlocked' : 'Locked'),
    check: (u) => value(u),
  };
}

const xp = (u: any) => num(u?.points);
const rp = (u: any) => num(u?.reputation_points);
const goldenBalls = (u: any) => num(u?.goldenBalls);
const colorBalls = (u: any) => num(u?.colorBalls);
const shouts = (u: any) => num(u?.shoutCount);
const quizWins = (u: any) => num(u?.rpWins);
const friends = (u: any) =>
  typeof u?.followingCount === 'number'
    ? num(u.followingCount)
    : Array.isArray(u?.following) ? u.following.length : 0;
const onlineHours = (u: any) => num(u?.totalOnlineTime) / 3600;
const hoursFmt = (n: number) => `${fmt(n)}h`;

function monsterSum(u: any, legendaryOnly: boolean): number {
  if (!Array.isArray(u?.monsters)) return 0;
  return u.monsters.reduce((sum: number, m: any) => {
    if (legendaryOnly && m?.rarity !== 'Legendary') return sum;
    return sum + Math.max(1, num(m?.count) || 1);
  }, 0);
}
const monsters = (u: any) =>
  typeof u?.monsterCount === 'number' ? num(u.monsterCount) : monsterSum(u, false);
const legendaryMonsters = (u: any) =>
  typeof u?.legendaryMonsterCount === 'number'
    ? num(u.legendaryMonsterCount)
    : monsterSum(u, true);

export const PROFILE_ACHIEVEMENTS: ProfileAchievement[] = [
  // ── Core (the original 8, updated thresholds 2026-12-14) ──
  numeric('veteran', '🏅', 'Veteran', 'Core', '500 XP', 500, xp),
  booleanAch('premium', '💎', 'FriendsBD Elite', 'Core', 'Be a FriendsBD Elite member',
    (u) => isPremiumActive(u)),
  booleanAch('verified', '✅', 'Verified', 'Core', 'Have a Verified tick',
    (u) => !!u?.verifiedTick || !!u?.isVerified),
  numeric('valuable_member', '💎', 'Valuable Member', 'Core', '1,350 XP', 1350, xp),
  numeric('goldrush', '🪙', 'Gold Rush', 'Core', '350 Golden Coins', 350,
    (u) => num(u?.goldenCoins)),
  numeric('social', '💬', 'Social', 'Core', '5,000 Plusses', 5000,
    (u) => num(u?.plusses)),
  numeric('ap_king', '⚡', 'AP King', 'Core', '20,000 AP', 20000,
    (u) => num(u?.ap)),
  numeric('silver', '🔘', 'Silver Pro', 'Core', '500 Silver Coins', 500,
    (u) => num(u?.silverPoints)),

  // ── RP ──
  numeric('rp_king', '👑', 'RP King', 'RP', '100 RP', 100, rp),
  numeric('rp_legend', '🏆', 'RP Legend', 'RP', '200 RP', 200, rp),
  numeric('rp_tycoon', '💎', 'RP Tycoon', 'RP', '300 RP', 300, rp),

  // ── Golden Ball ──
  numeric('ball_collector', '🟡', 'Ball Collector', 'Golden Ball', '400 Golden Balls', 400, goldenBalls),
  numeric('golden_star', '🌟', 'Golden Star', 'Golden Ball', '700 Golden Balls', 700, goldenBalls),
  numeric('ball_master', '🔮', 'Ball Master', 'Golden Ball', '1,000 Golden Balls', 1000, goldenBalls),

  // ── Color Ball ──
  numeric('color_hunter', '🎨', 'Color Hunter', 'Color Ball', '100 Color Balls', 100, colorBalls),
  numeric('rainbow_king', '🌈', 'Rainbow King', 'Color Ball', '500 Color Balls', 500, colorBalls),

  // ── Monster ──
  numeric('monster_hunter', '👹', 'Monster Hunter', 'Monster', '50 monsters caught', 50, monsters),
  numeric('dragon_tamer', '🐉', 'Dragon Tamer', 'Monster', '1 Legendary monster caught', 1, legendaryMonsters),

  // ── Shout ──
  numeric('shout_star', '📣', 'Shout Star', 'Shout', '1,000 shouts', 1000, shouts),
  numeric('shout_flame', '🔥', 'Shout Flame', 'Shout', '1,500 shouts', 1500, shouts),
  numeric('shout_emperor', '👑', 'Shout Emperor', 'Shout', '2,000 shouts', 2000, shouts),

  // ── Quiz ──
  numeric('brain_king', '🧠', 'Brain King', 'Quiz', '100 quiz wins', 100, quizWins),
  numeric('sharp_shooter', '🎯', 'Sharp Shooter', 'Quiz', '150 quiz wins', 150, quizWins),
  numeric('quiz_emperor', '🏆', 'Quiz Emperor', 'Quiz', '200 quiz wins', 200, quizWins),

  // ── Friends ──
  numeric('friendly_soul', '🤝', 'Friendly Soul', 'Friends', '10 friends', 10, friends),
  numeric('everyones_friend', '🌍', "Everyone's Friend", 'Friends', '30 friends', 30, friends),
  numeric('heart_king', '💖', 'Heart King', 'Friends', '50 friends', 50, friends),

  // ── Online ──
  numeric('rising_presence', '🌟', 'Rising Presence', 'Online', '10 hours online', 10, onlineHours, hoursFmt),
  numeric('community_flame', '🔥', 'Community Flame', 'Online', '50 hours online', 50, onlineHours, hoursFmt),
  numeric('guardian', '🛡️', 'Guardian of FriendsBD', 'Online', '100 hours online', 100, onlineHours, hoursFmt),
  numeric('midnight_legend', '🌙', 'Midnight Legend', 'Online', '250 hours online', 250, onlineHours, hoursFmt),
  numeric('pillar', '🏛️', 'Pillar of Community', 'Online', '500 hours online', 500, onlineHours, hoursFmt),
  numeric('eternal_member', '👑', 'Eternal Member', 'Online', '1,000 hours online', 1000, onlineHours, hoursFmt),
  numeric('diamond_presence', '💎', 'Diamond Presence', 'Online', '2,000 hours online', 2000, onlineHours, hoursFmt),
  numeric('hall_of_fame', '🏆', 'Hall of Fame', 'Online', '5,000 hours online', 5000, onlineHours, hoursFmt),
];

export const ACHIEVEMENT_TOTAL = PROFILE_ACHIEVEMENTS.length; // 35

/** Unlocked achievements for a user — what the profile shows. */
export function unlockedAchievements(u: any): ProfileAchievement[] {
  if (!u) return [];
  return PROFILE_ACHIEVEMENTS.filter((a) => a.check(u));
}

/** Category groups in display order — what /achievements shows. */
export function achievementGroups(): { category: string; items: ProfileAchievement[] }[] {
  const groups: { category: string; items: ProfileAchievement[] }[] = [];
  for (const a of PROFILE_ACHIEVEMENTS) {
    let g = groups.find((x) => x.category === a.category);
    if (!g) { g = { category: a.category, items: [] }; groups.push(g); }
    g.items.push(a);
  }
  return groups;
}

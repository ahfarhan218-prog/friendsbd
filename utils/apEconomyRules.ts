export const AP_RULES = {
  // ONLINE_TIME_PER_HOUR is the STANDARD (non-Elite) rate only. The
  // hourly grant is Elite-dependent — Elite 15 AP + 15 Plusses, others
  // 10 AP + 10 Plusses — decided server-side from the user doc via
  // isPremiumActive() (server/routes/ap.js). The single-number table
  // cannot express two rates, so the full rule lives in
  // ONLINE_TIME_REWARD below; this entry stays 10.0 so APRuleType and
  // the display-only AP_RULES[actionType] lookups keep working, and
  // MUST NOT be used as the granted amount for an hourly reward.
  ONLINE_TIME_PER_HOUR: 10.0,
  SHOUT_POSTED: 0.3,
  SHOUT_DELETED: -0.3,
  QUIZ_TOPIC_POSTED: 2.0,
  QUIZ_TOPIC_DELETED: -2.0,
  MAIN_CHAT_POSTED: 0.1,
  MCG_COMPLETED: 15.0,
  SENDING_GIFT: 3.0,
  GOLDEN_COIN_EARNED: 10.0,
  SILVER_COIN_COLOR_BALL: 5.0,
  ARCHIVE_CREATED: 5.0, // Strict Cooldown: 1 per 6 Hours
  RECHARGE_CARD_TICKET_BUY: 10.0,
  PREMIUM_UPGRADE: 20.0,
  SUBSCRIBE_ROULETTE_SYSTEM: 5.0, // (GCRS, CBRS, SCRS)
  USER_FUN_UTILIZED: 2.0,
};

export type APRuleType = keyof typeof AP_RULES;

// ── Hourly online reward (Elite-aware) ──────────────────────────────────
// Mirror of server/routes/ap.js ONLINE_TIME_AP / ONLINE_TIME_PLUSSES.
// The server decides Elite from its own user doc and grants atomically
// (AP + Plusses in one update); this mirror is DISPLAY ONLY — never use
// it to credit anything client-side (there is no client-side Plusses
// grant; the old fake localStorage one was deleted by PR #115).
export const ONLINE_TIME_REWARD = {
  standard: { ap: 10, plusses: 10 },
  elite: { ap: 15, plusses: 15 },
} as const;

// XP (2026-12-13): +5 XP per hour online (flat — Elite does not boost
// XP) and +1 XP per forum post (thread and reply). Granted server-side
// only (server/utils/xp.js); these mirrors are DISPLAY ONLY.
export const ONLINE_XP_PER_HOUR = 5;
export const FORUM_POST_XP = 1;

/** Effective hourly online reward for a user. `isElite` is the server's
 *  active-Elite state (isPremium + unexpired, incl. VIP day pass) — the
 *  client must use the server-returned apAwarded/plussesAwarded from
 *  POST /api/ap/adjust whenever it has them, and this only to preview. */
export function onlineTimeReward(isElite: boolean): { ap: number; plusses: number } {
  return isElite ? ONLINE_TIME_REWARD.elite : ONLINE_TIME_REWARD.standard;
}

/**
 * Checks if the user is allowed to create a new archive (6-hour cooldown).
 * @param lastArchiveCreatedAt Timestamp or number representing the last creation time
 * @returns Object indicating if creation is allowed and the remaining milliseconds
 */
export const validateArchiveCooldown = (lastArchiveCreatedAt: any): { allowed: boolean; remainingMs: number } => {
  if (!lastArchiveCreatedAt) {
    return { allowed: true, remainingMs: 0 };
  }

  let lastTimeMs = 0;
  if (typeof lastArchiveCreatedAt === 'number') {
    lastTimeMs = lastArchiveCreatedAt;
  } else if (lastArchiveCreatedAt && typeof lastArchiveCreatedAt.toMillis === 'function') {
    lastTimeMs = lastArchiveCreatedAt.toMillis();
  } else if (lastArchiveCreatedAt instanceof Date) {
    lastTimeMs = lastArchiveCreatedAt.getTime();
  } else if (lastArchiveCreatedAt && lastArchiveCreatedAt.seconds) {
    lastTimeMs = lastArchiveCreatedAt.seconds * 1000 + Math.floor((lastArchiveCreatedAt.nanoseconds || 0) / 1000000);
  } else {
    // Fallback parsing for ISO strings or other representations
    const parsed = Date.parse(lastArchiveCreatedAt);
    if (!isNaN(parsed)) {
      lastTimeMs = parsed;
    }
  }

  const now = Date.now();
  const cooldownMs = 6 * 60 * 60 * 1000; // 6 hours
  const diff = now - lastTimeMs;

  if (diff >= cooldownMs) {
    return { allowed: true, remainingMs: 0 };
  }

  return { allowed: false, remainingMs: cooldownMs - diff };
};

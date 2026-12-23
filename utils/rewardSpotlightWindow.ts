// Reward spotlight window (user rule 2026-12-23): the Home "Winner
// Spotlight — Champion of the Month" card and the "Recent Rewards" card
// do NOT stay on Home permanently. They show only for 30 minutes after
// a reward / reward-tab event is active (a new approved RP reward),
// then hide again.
//
// The window is computed from the SERVER timestamp of the newest
// approved reward in the public feed (GET /rp/feed, created_at of the
// RewardApproval — manual grants are Approved immediately, so
// created_at is the grant/event time). No localStorage: a refresh or
// re-login inside the 30 minutes still shows the cards, and after the
// window they stay hidden for everyone.
//
// Fail-closed: no feed, or no parseable timestamp, means hidden.

export const REWARD_SPOTLIGHT_WINDOW_MS = 30 * 60 * 1000;

export interface RewardFeedTimestamp {
  created_at?: number | string | null;
}

/** Parse a feed timestamp (epoch ms number or date string) to ms. */
export const rewardEventMs = (value: number | string | null | undefined): number | null => {
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? value : null;
  if (typeof value === 'string' && value.trim()) {
    const asNumber = Number(value);
    if (Number.isFinite(asNumber) && asNumber > 0) return asNumber;
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  }
  return null;
};

/** Newest reward-event time in the feed, or null when none is known. */
export const latestRewardEventMs = (
  feed: readonly RewardFeedTimestamp[] | null | undefined,
): number | null => {
  if (!feed || feed.length === 0) return null;
  let latest: number | null = null;
  for (const item of feed) {
    const ms = rewardEventMs(item?.created_at);
    if (ms !== null && (latest === null || ms > latest)) latest = ms;
  }
  return latest;
};

/**
 * True only while `nowMs` is inside [event, event + 30min).
 * A slightly-future server timestamp (clock skew) still counts as
 * active until event + 30min on the client clock.
 */
export const isRewardSpotlightVisible = (
  feed: readonly RewardFeedTimestamp[] | null | undefined,
  nowMs: number,
): boolean => {
  const latest = latestRewardEventMs(feed);
  if (latest === null || !Number.isFinite(nowMs)) return false;
  return nowMs < latest + REWARD_SPOTLIGHT_WINDOW_MS;
};

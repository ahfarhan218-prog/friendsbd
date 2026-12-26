import { avatarSrc, defaultAvatarUrl } from '../utils/defaultAvatar';
import { triggerToast } from '../components/NotificationToast';
import { GameLog, CoinStats } from '../types';
import { mongoService, API_BASE, getAuthHeaders } from './mongoService';
import { isPremiumActive } from './membership';
import { getSocket } from './socketService';

/**
 * Real-time Multi-Tier Coin Service (v4.0 — MongoDB Backend)
 * Firebase replaced with MongoDB REST API + polling.
 */

const STORAGE_COIN_ID = 'friends_bd_active_coin';
const STORAGE_SILVER_ID = 'friends_bd_active_silver';
const STORAGE_COLOR_ID = 'friends_bd_active_color';
const STORAGE_GAME_LOGS = 'friends_bd_game_logs';
const STORAGE_SILVER_LOGS = 'friends_bd_silver_logs';
const STORAGE_COLOR_LOGS = 'friends_bd_color_logs';
const STORAGE_NEXT_SPAWN = 'friends_bd_next_spawn';
const STORAGE_NEXT_SILVER = 'friends_bd_next_silver';
const STORAGE_NEXT_COLOR = 'friends_bd_next_color';

// Local helper for safe JSON parsing
const safeParse = (key: string, fallback: any) => {
  try {
    const val = localStorage.getItem(key);
    return val ? JSON.parse(val) : fallback;
  } catch (e) {
    console.error(`Storage error for ${key}:`, e);
    return fallback;
  }
};

// Helper to get current date/time in Bangladesh Time (UTC+6)
const getDhakaDate = (): Date => {
  const now = new Date();
  const utc = now.getTime() + now.getTimezoneOffset() * 60000;
  return new Date(utc + 3600000 * 6);
};

// A failed game API call. `message` is ALWAYS safe to show the user:
// the server's own clean reason when it sent one (e.g. the claim-coin
// 429 body "Daily limit reached! You've grabbed 7/7 silver coins
// today."), otherwise a friendly generic line. Technical detail (path,
// status) rides along as properties for logic/console only — it must
// never be baked into the message: the old apiFetch threw
// "Game API /users/<id>/claim-coin failed: 429 — <reason>" and then
// wrapped its own error again as "FetchError (<path>): ...", and the
// coin pages toasted that verbatim, so hitting the daily limit showed
// members a raw technical string instead of the limit message.
export class GameApiError extends Error {
  status?: number;
  body?: any;
  serverMessage?: string;
  isNetworkError?: boolean;
  constructor(message: string, opts?: { status?: number; body?: any; serverMessage?: string; isNetworkError?: boolean }) {
    super(message);
    this.name = 'GameApiError';
    this.status = opts?.status;
    this.body = opts?.body;
    this.serverMessage = opts?.serverMessage;
    this.isNetworkError = opts?.isNetworkError;
  }
}

const apiFetch = async <T>(path: string, options?: RequestInit): Promise<T> => {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      ...options
    });
  } catch (err: any) {
    // Network-level failure (offline, DNS, server unreachable): the
    // raw TypeError text ("Failed to fetch") means nothing to a
    // member — friendly line out, technical detail to console only.
    console.error(`Game API network error (${path}):`, err);
    throw new GameApiError('Network problem — check your connection and try again.', { isNetworkError: true });
  }
  if (!res.ok) {
    // Surface the server's reason (e.g. { error: 'Daily limit
    // reached! ...' }) as the message itself — clean, with the
    // server's real numbers. Non-JSON / empty / reason-less bodies
    // fall back to a friendly generic line; path + status go to the
    // console and the error properties, never into the message.
    let body: any = null;
    let serverMessage = '';
    try {
      body = await res.json();
      const msg = typeof body === 'string' ? body : (body?.error || body?.message);
      if (typeof msg === 'string' && msg.trim()) serverMessage = msg.trim();
    } catch { /* keep the generic friendly format */ }
    console.error(`Game API ${path} failed: ${res.status}${serverMessage ? ` — ${serverMessage}` : ''}`);
    throw new GameApiError(serverMessage || 'Something went wrong. Please try again.', {
      status: res.status,
      body,
      serverMessage: serverMessage || undefined,
    });
  }
  return res.json();
};

// Turn a failed claim into the exact line the member sees. The server
// messages are already human; this only adds warmth where it helps
// and guarantees no technical text can leak through.
export const friendlyClaimMessage = (err: any, fallback: string): string => {
  if (err instanceof GameApiError) {
    if (err.isNetworkError) return err.message;
    if (err.status === 429 && err.serverMessage) {
      // Daily limit, with the server's actual grabbed/limit numbers.
      return `🪙 ${err.serverMessage} Come back tomorrow!`;
    }
    if (err.status === 400 && /already claimed|not active/i.test(err.serverMessage || '')) {
      return 'Too slow! Already claimed.';
    }
    if (err.serverMessage) return err.serverMessage;
    return 'Something went wrong. Please try again.';
  }
  console.error('Unexpected claim error:', err);
  return fallback;
};

// Daily count/limit carried on a failed claim's response body (the
// 429 limit body includes dailyGrabLimit; golden also dailyGrabs), so
// the coin pages can sync their "Today's Grabs" pips even on failure.
const claimCountsFromError = (err: any): { dailyCount?: number; dailyGrabLimit?: number } => {
  const body = err instanceof GameApiError ? err.body : null;
  if (!body || typeof body !== 'object') return {};
  const dailyGrabLimit = typeof body.dailyGrabLimit === 'number' ? body.dailyGrabLimit : undefined;
  let dailyCount = typeof body.dailyCount === 'number' ? body.dailyCount
    : typeof body.dailyGrabs === 'number' ? body.dailyGrabs
    : undefined;
  // Limit reached: grabbed == limit (the server message says 7/7).
  if (dailyCount === undefined && err.status === 429) dailyCount = dailyGrabLimit;
  return { dailyCount, dailyGrabLimit };
};

// Fetch game state from API
const getGameState = async (gameId: string): Promise<any> => {
  try {
    return await apiFetch(`/games/${gameId}`);
  } catch {
    return null;
  }
};

// Update game state via API
const updateGameState = async (gameId: string, data: any): Promise<any> => {
  return apiFetch(`/games/${gameId}`, {
    method: 'PATCH',
    body: JSON.stringify(data)
  });
};

export const gameService = {
  initSpawner: () => {
    if ((window as any)._friends_bd_engine_active) return;
    (window as any)._friends_bd_engine_active = true;

    // Clear stale nextSpawn values from previous sessions
    const staleKeys = [STORAGE_NEXT_SPAWN, STORAGE_NEXT_SILVER, STORAGE_NEXT_COLOR];
    staleKeys.forEach(key => {
      const val = localStorage.getItem(key);
      if (val && parseInt(val) < Date.now()) {
        localStorage.removeItem(key);
      }
    });

    // Poll game states from MongoDB and dispatch events
    const pollGameStates = async () => {
      try {
        const games = await apiFetch<any[]>('/games');
        games.forEach((data: any) => {
          const gameId = data.id;
          const type = gameId === 'golden_coin' ? 'gold' : gameId === 'silver_coin' ? 'silver' : 'color';
          const activeKey = type === 'gold' ? STORAGE_COIN_ID : type === 'silver' ? STORAGE_SILVER_ID : STORAGE_COLOR_ID;
          const nextKey = type === 'gold' ? STORAGE_NEXT_SPAWN : type === 'silver' ? STORAGE_NEXT_SILVER : STORAGE_NEXT_COLOR;

          const prevState = safeParse(activeKey, null);
          const wasActive = prevState?.active ?? false;

          localStorage.setItem(activeKey, JSON.stringify({
            id: `${gameId.toUpperCase()}-${data.spawnTime}`,
            active: data.active,
            spawnTime: data.spawnTime,
            forceOpen: !!data.forceOpen,
            forceExpiresAt: data.forceExpiresAt || null
          }));

          // Reveal Pack: nextSpawnTime only arrives with an active
          // entitlement (server-stripped otherwise) — clear any stale
          // cached value so an expired subscription / logout can
          // never keep showing the exact drop time.
          if (data.nextSpawnTime) {
            localStorage.setItem(nextKey, data.nextSpawnTime.toString());
          } else {
            localStorage.removeItem(nextKey);
          }

          // Dispatch events based on state changes
          window.dispatchEvent(new CustomEvent('coin-state-updated', { detail: { type, active: data.active, forceOpen: !!data.forceOpen, forceExpiresAt: data.forceExpiresAt || null } }));

          if (!wasActive && data.active) {
            window.dispatchEvent(new CustomEvent('coin-dropped', { detail: { type, forceOpen: !!data.forceOpen, forceExpiresAt: data.forceExpiresAt || null } }));
          } else if (wasActive && !data.active && data.claimedBy) {
            const claimEvent = type === 'gold' ? 'coin-claimed' : type === 'silver' ? 'silver-claimed' : 'color-claimed';
            const detail = {
              id: `${gameId.toUpperCase()}-${data.spawnTime}`,
              userId: data.claimedBy,
              username: data.claimedByName || 'Unknown',
              avatar: avatarSrc(data.claimedByAvatar),
              pointsWon: 1,
              grabTime: data.claimTime - data.spawnTime,
              timestamp: data.claimTime
            };

            const logKey = type === 'gold' ? STORAGE_GAME_LOGS : type === 'silver' ? STORAGE_SILVER_LOGS : STORAGE_COLOR_LOGS;
            const logs = safeParse(logKey, []);
            if (!logs.some((l: any) => l.id === detail.id)) {
              localStorage.setItem(logKey, JSON.stringify([detail, ...logs].slice(0, 1000)));
            }

            window.dispatchEvent(new CustomEvent(claimEvent, { detail }));
          }
        });
      } catch (e) {
        // non-fatal
      }
    };

    // Bandwidth Phase 1 (2026-12-26): smart poll cadence instead of a
    // flat 1.5s on every page, window or not.
    //  - Coin page + window open / coin live: 2s (claim fairness).
    //  - Any window open or coin live, other pages: 5s.
    //  - All windows closed: 60s (force drops still arrive instantly
    //    via the server 'coin-dropped' socket event below).
    //  - Hidden tab: paused; visible again = immediate fresh poll.
    let pollTimer: ReturnType<typeof setTimeout> | null = null;
    let socketAttached: any = null;
    const isHidden = () => typeof document !== 'undefined' && document.hidden;
    const onCoinPage = () => /coin-game|silver-game|colorball/.test(`${window.location.pathname}${window.location.hash}`);
    const anyWindowOpen = () => {
      const hour = getDhakaDate().getHours();
      return (hour >= 10 && hour < 15) || (hour >= 17 && hour < 24);
    };
    const anyCoinLive = () => [STORAGE_COIN_ID, STORAGE_SILVER_ID, STORAGE_COLOR_ID]
      .some((key) => safeParse(key, null)?.active);
    const nextDelay = () => {
      if (anyCoinLive() || anyWindowOpen()) return onCoinPage() ? 2000 : 5000;
      return 60000;
    };
    const attachSocket = () => {
      if (socketAttached) return;
      try {
        const socket = getSocket();
        if (!socket) return;
        socketAttached = socket;
        socket.on('coin-dropped', () => { if (!isHidden()) runPoll(); });
      } catch { /* polling fallback remains */ }
    };
    const runPoll = async () => {
      if (isHidden()) return;
      if (pollTimer) { clearTimeout(pollTimer); pollTimer = null; }
      attachSocket();
      await pollGameStates();
      if (!isHidden()) pollTimer = setTimeout(runPoll, nextDelay());
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (isHidden()) {
          if (pollTimer) { clearTimeout(pollTimer); pollTimer = null; }
        } else {
          runPoll();
        }
      });
    }
    runPoll();

    // Phase 1: the client-side spawn loops are RETIRED. Coin drops and
    // spawn timing are now owned by the server-side timer in
    // server/routes/games.js (plus the admin-only POST /games/:id/spawn
    // and /schedule endpoints, exposed here as dropCoin/setNextSpawnTime
    // for the AdminPanel). Clients only poll state (pollGameStates above)
    // and claim. Any client could previously drop coins at will.
  },

  // Admin only (Phase 1): drops a coin NOW via POST /games/:id/spawn.
  // The server creates the real Game spawn; every client sees it on its
  // next poll. Non-admins get a 403 from the server (spawning is no
  // longer something any client can do — the old code PATCHed the game
  // doc directly). Used by the AdminPanel manual controls.
  dropCoin: async (type: 'gold' | 'silver' | 'color') => {
    const docName = type === 'gold' ? 'golden_coin' : type === 'silver' ? 'silver_coin' : 'color_ball';
    const nextKey = type === 'gold' ? STORAGE_NEXT_SPAWN : type === 'silver' ? STORAGE_NEXT_SILVER : STORAGE_NEXT_COLOR;

    try {
      const game = await apiFetch<any>(`/games/${docName}/spawn`, { method: 'POST', body: JSON.stringify({}) });
      localStorage.removeItem(nextKey);
      window.dispatchEvent(new CustomEvent('coin-dropped', { detail: { type, forceOpen: !!game?.forceOpen, forceExpiresAt: game?.forceExpiresAt || null } }));
      return game;
    } catch (err) {
      console.error(`Failed to drop coin:`, err);
      throw err;
    }
  },

  // Admin only (Phase 1): schedule the next spawn via POST /games/:id/schedule.
  setNextSpawnTime: async (type: 'gold' | 'silver' | 'color', timestamp: number) => {
    const docName = type === 'gold' ? 'golden_coin' : type === 'silver' ? 'silver_coin' : 'color_ball';
    const nextKey = type === 'gold' ? STORAGE_NEXT_SPAWN : type === 'silver' ? STORAGE_NEXT_SILVER : STORAGE_NEXT_COLOR;
    try {
      await apiFetch(`/games/${docName}/schedule`, {
        method: 'POST',
        body: JSON.stringify({ nextSpawnTime: timestamp })
      });
      localStorage.setItem(nextKey, timestamp.toString());
      window.dispatchEvent(new Event('storage'));
    } catch (err) {
      console.error(`Failed to set next spawn time:`, err);
      throw err;
    }
  },

  // Wallet audit F6/#11: server-side winners list with the REAL
  // apAwarded per claim (Elite pays double), newest first. Public
  // endpoint — the coin pages render this instead of the per-browser
  // localStorage logs. Returns [] on any failure (never local logs).
  fetchWinners: async (type: 'silver' | 'golden' | 'color'): Promise<any[]> => {
    try {
      const rows = await apiFetch<any[]>(`/games/winners?type=${type}&limit=20`);
      return Array.isArray(rows) ? rows : [];
    } catch {
      return [];
    }
  },

  claimCoin: async (userId: string, username: string, avatar: string): Promise<{ success: boolean, msg: string, dailyGrabs?: number, apAwarded?: number, dailyGrabLimit?: number }> => {
    const bdNow = getDhakaDate();
    const bdDateKey = `${bdNow.getFullYear()}-${String(bdNow.getMonth()+1).padStart(2,'0')}-${String(bdNow.getDate()).padStart(2,'0')}`;
    // Phase 3 (Elite economy): the daily grab limit is the claimant's
    // own — 7/day for active Elite, 5/day for everyone else — read from
    // the fresh server profile (isPremiumActive). This is only a UX
    // guard; the server enforces the same limit on every claim. The
    // hardcoded 5 here used to block an Elite member's 6th/7th grab
    // before the server was even reached.
    const eliteLimit = (u: any) => isPremiumActive(u) ? 7 : 5;

    try {
      // Fetch current game state and user data
      const [gameData, userData] = await Promise.all([
        getGameState('golden_coin'),
        apiFetch<any>(`/users/${userId}`)
      ]);

      if (!gameData || !gameData.active) {
        return { success: false, msg: 'Too slow! Already claimed.' };
      }

      // Check daily limit
      const dailyGrabData = userData.dailyGrabs || {};
      const todayGrabs = dailyGrabData[bdDateKey] || 0;
      const DAILY_LIMIT = eliteLimit(userData);
      if (todayGrabs >= DAILY_LIMIT) {
        return { success: false, msg: `🪙 Daily limit reached! You've grabbed ${todayGrabs}/${DAILY_LIMIT} coins today. Come back tomorrow!`, dailyGrabs: todayGrabs, dailyGrabLimit: DAILY_LIMIT };
      }

      // Claim the coin — claim-coin verifies the spawn against the Game
      // doc and claims it atomically (active -> false, claimedBy = caller);
      // no PATCH /games claim happens here anymore (H-4).

      // Update user rewards — M6: the server enforces the daily limit
      // (7 for Elite, 5 otherwise) and grants the AP atomically in this
      // single call (+20 AP for Elite, +10 otherwise). The client-side
      // limit check above remains only as a UX guard; no separate
      // /ap/adjust call is made for golden claims anymore.
      const claimRes = await apiFetch<{ success: boolean; updated?: any; dailyGrabs?: number; apAwarded?: number; dailyGrabLimit?: number }>(`/users/${userId}/claim-coin`, {
        method: 'POST',
        body: JSON.stringify({
          type: 'golden',
          spawnTime: gameData.spawnTime
        })
      });

      // Wallet audit F12: the awarded AP comes from the server response
      // (double for Elite) — never a hardcoded +10 here, and never a
      // local fallback. If the server omits it, it stays unknown.
      const apAwarded = typeof claimRes.apAwarded === 'number' ? claimRes.apAwarded : undefined;
      const apPart = apAwarded !== undefined ? ` & +${apAwarded} AP` : '';

      // Send reward notification
      await mongoService.addNotification(userId, {
        id: `reward_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`,
        senderId: 'system', senderName: 'System',
        senderAvatar: 'https://i.pravatar.cc/100?img=12',
        type: 'REWARD',
        message: `🪙 You grabbed a Golden Coin! +1 Coin${apPart} added to your profile.`,
        timestamp: Date.now(), isRead: false, link: '/coin-game'
      });

      // Update local session ONLY from the server's authoritative
      // response. F12: the old code invented the new balance when the
      // server omitted a field (`?? (session.goldenCoins||0)+1`) — a
      // stale localStorage snapshot could then overwrite the real
      // balance. Omitted value = keep the previous balance.
      const session = safeParse('user_session', {});
      if (session.id === userId) {
        if (typeof claimRes.updated?.goldenCoins === 'number') session.goldenCoins = claimRes.updated.goldenCoins;
        if (claimRes.updated?.ap !== undefined) session.ap = claimRes.updated.ap;
        if (claimRes.updated?.balance_ap !== undefined) session.balance_ap = claimRes.updated.balance_ap; // M11 mirror
        if (typeof claimRes.dailyGrabs === 'number') {
          if (!session.dailyGrabs) session.dailyGrabs = {};
          session.dailyGrabs[bdDateKey] = claimRes.dailyGrabs;
        }
        localStorage.setItem('user_session', JSON.stringify(session));
        window.dispatchEvent(new Event('storage'));
      }

      // FIX-06: the AP was already granted atomically by claim-coin
      // on the server (and the session above was synced from its
      // response). The old apService.awardAP(+10) here added +10 AGAIN
      // to localStorage only — phantom AP that Profile (server truth)
      // never showed. No local AP math: the server is the only writer.
      return { success: true, msg: `LEGENDARY! +1 Golden Coin${apPart} 🌟`, dailyGrabs: claimRes.dailyGrabs, apAwarded, dailyGrabLimit: claimRes.dailyGrabLimit ?? DAILY_LIMIT };

    } catch (err: any) {
      const counts = claimCountsFromError(err);
      return { success: false, msg: friendlyClaimMessage(err, 'Failed to claim coin.'), dailyGrabs: counts.dailyCount, dailyGrabLimit: counts.dailyGrabLimit };
    }
  },

  getTodayGrabCount: (userId: string): number => {
    try {
      const bdNow = getDhakaDate();
      const bdDateKey = `${bdNow.getFullYear()}-${String(bdNow.getMonth()+1).padStart(2,'0')}-${String(bdNow.getDate()).padStart(2,'0')}`;
      const session = safeParse('user_session', {});
      if (session.id !== userId) return 0;
      return (session.dailyGrabs && session.dailyGrabs[bdDateKey]) || 0;
    } catch (e) {
      return 0;
    }
  },

  claimSilverCoin: async (userId: string, username: string, avatar: string): Promise<{ success: boolean, msg: string, apAwarded?: number, dailyCount?: number, dailyGrabLimit?: number }> => {
    try {
      const [gameData, userData] = await Promise.all([
        getGameState('silver_coin'),
        apiFetch<any>(`/users/${userId}`)
      ]);

      if (!gameData || !gameData.active) {
        return { success: false, msg: 'Too slow! Already claimed.' };
      }

      // Claim-coin verifies the spawn and claims the Game doc atomically
      // (H-4); no PATCH /games claim happens here anymore.

      // AP is granted atomically by claim-coin itself — doubled for
      // active Elite (Phase 3, +10 instead of +5); no separate
      // /ap/adjust call — the server response carries the new balance.
      const claim = await apiFetch<{ updated?: any; apAwarded?: number; dailyCount?: number; dailyGrabLimit?: number }>(`/users/${userId}/claim-coin`, {
        method: 'POST',
        body: JSON.stringify({
          type: 'silver',
          spawnTime: gameData.spawnTime
        })
      });
      const apAwarded = typeof claim.apAwarded === 'number' ? claim.apAwarded : undefined;
      // Wallet audit F12 / Silver-grab fix: sync ONLY from the server
      // claim response. The old code invented the AP balance
      // (`(userData.balance_ap||0) + apAwarded`) and the coin balance
      // (`(session.silverPoints||0) + 1`) from local snapshots instead
      // of reading claim.updated — so the +1 lived only in a
      // localStorage copy that any other session writer (Profile
      // poller, Layout online-time ticker) could overwrite with a stale
      // snapshot, while Profile itself renders the server record. The
      // server DOES credit +1 (claim-coin $inc silverPoints=1) and
      // returns the full updated doc; this was the broken link.
      // Omitted value = keep the previous balance, never invent one.
      const newBalanceAp = (claim.updated && typeof claim.updated.ap === 'number')
        ? claim.updated.ap
        : (typeof userData.ap === 'number' ? userData.ap : undefined);
      const apPart = apAwarded !== undefined ? ` +${apAwarded} AP` : '';

      await mongoService.addNotification(userId, {
        id: `reward_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`,
        senderId: 'system', senderName: 'System',
        senderAvatar: 'https://i.pravatar.cc/100?img=12',
        type: 'REWARD',
        message: `You successfully claimed a Silver Coin!${apPart} 🔘`,
        timestamp: Date.now(), isRead: false, link: '/apps'
      });

      const session = safeParse('user_session', {});
      if (session.id === userId) {
        if (claim.updated && typeof claim.updated.silverPoints === 'number') {
          session.silverPoints = claim.updated.silverPoints;
        }
        // FIX-06: sync BOTH AP fields from the server claim response —
        // the old code only wrote balance_ap, so session.ap and
        // session.balance_ap drifted apart. (The +5 itself comes from
        // claim-coin; the removed awardAP(+5) below double-counted it
        // in localStorage only.)
        if (newBalanceAp !== undefined) {
          session.ap = newBalanceAp;
          session.balance_ap = newBalanceAp;
        }
        localStorage.setItem('user_session', JSON.stringify(session));
        window.dispatchEvent(new Event('storage'));
      }

      return { success: true, msg: `BOOM! +1 Silver Coin${apPart ? ` &${apPart}` : ''} 🔘`, apAwarded, dailyCount: claim.dailyCount, dailyGrabLimit: claim.dailyGrabLimit };

    } catch (err: any) {
      const counts = claimCountsFromError(err);
      return { success: false, msg: friendlyClaimMessage(err, 'Failed to claim silver coin.'), dailyCount: counts.dailyCount, dailyGrabLimit: counts.dailyGrabLimit };
    }
  },

  claimColorBall: async (userId: string, username: string, avatar: string): Promise<{ success: boolean, msg: string, apAwarded?: number, dailyCount?: number, dailyGrabLimit?: number }> => {
    try {
      const [gameData, userData] = await Promise.all([
        getGameState('color_ball'),
        apiFetch<any>(`/users/${userId}`)
      ]);

      if (!gameData || !gameData.active) {
        return { success: false, msg: 'Too slow! Already claimed.' };
      }

      // Claim-coin verifies the spawn and claims the Game doc atomically
      // (H-4); no PATCH /games claim happens here anymore.

      // AP is granted atomically by claim-coin itself — doubled for
      // active Elite (Phase 3, +10 instead of +5); no separate
      // /ap/adjust call — the server response carries the new balance.
      const claim = await apiFetch<{ updated?: any; apAwarded?: number; dailyCount?: number; dailyGrabLimit?: number }>(`/users/${userId}/claim-coin`, {
        method: 'POST',
        body: JSON.stringify({
          type: 'color',
          spawnTime: gameData.spawnTime
        })
      });
      const apAwarded = typeof claim.apAwarded === 'number' ? claim.apAwarded : undefined;
      // Wallet audit F12: sync ONLY from the server claim response —
      // same fix as silver (see claimSilverCoin): never invent the
      // balance from a local snapshot. Omitted value = keep previous.
      const newBalanceAp = (claim.updated && typeof claim.updated.ap === 'number')
        ? claim.updated.ap
        : (typeof userData.ap === 'number' ? userData.ap : undefined);
      const apPart = apAwarded !== undefined ? ` +${apAwarded} AP` : '';

      await mongoService.addNotification(userId, {
        id: `reward_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`,
        senderId: 'system', senderName: 'System',
        senderAvatar: 'https://i.pravatar.cc/100?img=12',
        type: 'REWARD',
        message: `You successfully claimed a Color Ball!${apPart} 🎨`,
        timestamp: Date.now(), isRead: false, link: '/apps'
      });

      const session = safeParse('user_session', {});
      if (session.id === userId) {
        if (claim.updated && typeof claim.updated.colorBalls === 'number') {
          session.colorBalls = claim.updated.colorBalls;
        }
        // FIX-06: sync BOTH AP fields from the server claim response
        // (see Silver above — the removed awardAP(+5) double-counted
        // the AP that claim-coin already granted).
        if (newBalanceAp !== undefined) {
          session.ap = newBalanceAp;
          session.balance_ap = newBalanceAp;
        }
        localStorage.setItem('user_session', JSON.stringify(session));
        window.dispatchEvent(new Event('storage'));
      }

      return { success: true, msg: `BOOM! +1 Color Ball${apPart ? ` &${apPart}` : ''} 🎨`, apAwarded, dailyCount: claim.dailyCount, dailyGrabLimit: claim.dailyGrabLimit };

    } catch (err: any) {
      const counts = claimCountsFromError(err);
      return { success: false, msg: friendlyClaimMessage(err, 'Failed to claim color ball.'), dailyCount: counts.dailyCount, dailyGrabLimit: counts.dailyGrabLimit };
    }
  },

  getLogs: (filter: 'all' | 'weekly' | 'daily'): GameLog[] => {
    const logs: GameLog[] = safeParse(STORAGE_GAME_LOGS, []);
    const now = Date.now();
    return filter === 'all' ? logs : logs.filter(l => now - l.timestamp < (filter === 'daily' ? 86400000 : 604800000));
  },

  getLeaderboard: (filter: 'all' | 'weekly' | 'daily'): CoinStats[] => {
    const logs = gameService.getLogs(filter);
    const grouped = logs.reduce((acc, log) => {
      if (!acc[log.userId]) acc[log.userId] = { userId: log.userId, username: log.username, avatar: log.avatar, totalGrabbed: 0, totalValue: 0, fastestGrab: Infinity, lastWin: 0 };
      const stats = acc[log.userId];
      stats.totalGrabbed += 1;
      stats.totalValue += log.pointsWon;
      if (log.grabTime < stats.fastestGrab) stats.fastestGrab = log.grabTime;
      if (log.timestamp > stats.lastWin) stats.lastWin = log.timestamp;
      return acc;
    }, {} as Record<string, CoinStats>);
    return (Object.values(grouped) as CoinStats[]).sort((a, b) => b.totalGrabbed - a.totalGrabbed).slice(0, 10);
  },

  getSilverLeaderboard: (filter: 'all' | 'weekly' | 'daily'): CoinStats[] => {
    const logs: GameLog[] = safeParse(STORAGE_SILVER_LOGS, []);
    const now = Date.now();
    const filtered = filter === 'all' ? logs : logs.filter(l => now - l.timestamp < (filter === 'daily' ? 86400000 : 604800000));
    const grouped = filtered.reduce((acc, log) => {
      if (!acc[log.userId]) acc[log.userId] = { userId: log.userId, username: log.username, avatar: log.avatar, totalGrabbed: 0, totalValue: 0, fastestGrab: Infinity, lastWin: 0 };
      acc[log.userId].totalGrabbed++;
      acc[log.userId].totalValue += log.pointsWon;
      if (log.grabTime < acc[log.userId].fastestGrab) acc[log.userId].fastestGrab = log.grabTime;
      if (log.timestamp > acc[log.userId].lastWin) acc[log.userId].lastWin = log.timestamp;
      return acc;
    }, {} as Record<string, CoinStats>);
    return (Object.values(grouped) as CoinStats[]).sort((a, b) => b.totalGrabbed - a.totalGrabbed).slice(0, 10);
  },

  getColorLeaderboard: (filter: 'all' | 'weekly' | 'daily'): CoinStats[] => {
    const logs: GameLog[] = safeParse(STORAGE_COLOR_LOGS, []);
    const now = Date.now();
    const filtered = filter === 'all' ? logs : logs.filter(l => now - l.timestamp < (filter === 'daily' ? 86400000 : 604800000));
    const grouped = filtered.reduce((acc, log) => {
      if (!acc[log.userId]) acc[log.userId] = { userId: log.userId, username: log.username, avatar: log.avatar, totalGrabbed: 0, totalValue: 0, fastestGrab: Infinity, lastWin: 0 };
      acc[log.userId].totalGrabbed++;
      acc[log.userId].totalValue += log.pointsWon;
      if (log.grabTime < acc[log.userId].fastestGrab) acc[log.userId].fastestGrab = log.grabTime;
      if (log.timestamp > acc[log.userId].lastWin) acc[log.userId].lastWin = log.timestamp;
      return acc;
    }, {} as Record<string, CoinStats>);
    return (Object.values(grouped) as CoinStats[]).sort((a, b) => b.totalGrabbed - a.totalGrabbed).slice(0, 10);
  },

  checkActiveCoin: (type: 'gold' | 'silver' | 'color'): boolean => {
    const key = type === 'gold' ? STORAGE_COIN_ID : type === 'silver' ? STORAGE_SILVER_ID : STORAGE_COLOR_ID;
    const data = safeParse(key, null);
    return data ? data.active : false;
  },

  // Unexpired admin force-open expiry for the live coin, or null. The
  // server remains authoritative; this only lets coin pages show GRAB
  // outside the normal window for a Force Drop.
  getForceExpiresAt: (type: 'gold' | 'silver' | 'color'): number | null => {
    const key = type === 'gold' ? STORAGE_COIN_ID : type === 'silver' ? STORAGE_SILVER_ID : STORAGE_COLOR_ID;
    const data = safeParse(key, null);
    return data?.active && data?.forceOpen && Number(data.forceExpiresAt) > Date.now()
      ? Number(data.forceExpiresAt)
      : null;
  },

  getNextSpawnTime: (type: 'gold' | 'silver' | 'color'): number | null => {
    const key = type === 'gold' ? STORAGE_NEXT_SPAWN : type === 'silver' ? STORAGE_NEXT_SILVER : STORAGE_NEXT_COLOR;
    const val = localStorage.getItem(key);
    return val ? parseInt(val) : null;
  }
};

// Magic Mystery Castle (MMC) — shared frontend API/types for the game page
// (pages/MagicMysteryCastle.tsx) and the Home strip
// (components/MmcHomeStrip.tsx). Server is authoritative for timers,
// progress and rewards; the client only renders + ticks from serverNow.
import { API_BASE, getAuthHeaders } from './mongoService';

export interface MmcTarget {
  id: string;
  difficulty: string;
  requirements: { ap: number; shout: number; onlineMin: number };
}

export interface MmcKeyHolder {
  id: string;
  name: string;
  username: string;
  avatar?: string | null;
}

export interface MmcSession {
  status: string;
  ticketBoughtAt?: string | null;
  ticketReadyAt?: string | null;
  target: MmcTarget | null;
  progress: { ap: number; shout: number; onlineMin: number };
  overallPercent: number;
  targetRevealedAt?: string | null;
  busBoardedAt?: string | null;
  busReadyAt?: string | null;
  keyHolder: MmcKeyHolder | null;
  resendCount: number;
  reward: any;
  helperBonus: any;
  completedAt?: string | null;
  unlockLockedUntil?: string | null;
}

export interface MmcStatus {
  serverNow: string;
  gameDate: string;
  open: boolean;
  closesAt: string | null;
  opensAt: string | null;
  warning: string | boolean | null;
  session: MmcSession | null;
  winnersToday: any[];
}

export interface MmcActionResult {
  message?: string;
  session?: MmcSession | null;
  balances?: Record<string, any> | null;
}

export async function fetchMmcStatus(): Promise<MmcStatus> {
  const res = await fetch(`${API_BASE}/mmc/status`, { headers: getAuthHeaders() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.message || 'Could not load Magic Mystery Castle.');
  return data as MmcStatus;
}

export async function mmcAction(
  action: 'buy-ticket' | 'reveal-target' | 'board-bus' | 'generate-key' | 'resend-key' | 'unlock-reward',
  body?: Record<string, any>,
): Promise<MmcActionResult> {
  const res = await fetch(`${API_BASE}/mmc/${action}`, {
    method: 'POST',
    headers: getAuthHeaders(),
    body: JSON.stringify(body || {}),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.message || 'Something went wrong. Please try again.');
  if (data?.balances) applyBalancesToSession(data.balances);
  return data as MmcActionResult;
}

// Merge server-returned balances into the local user_session so Home /
// Wallet / header figures move immediately (same keys the session uses).
const BALANCE_KEYS = [
  'plusses', 'ap', 'balance_ap', 'goldenCoins', 'silverCoins', 'silverPoints',
  'colorBalls', 'goldenBalls', 'rp', 'total_rp', 'takaBalance', 'points',
];
export function applyBalancesToSession(balances: Record<string, any>) {
  try {
    const raw = localStorage.getItem('user_session');
    if (!raw) return;
    const session = JSON.parse(raw);
    let changed = false;
    for (const key of BALANCE_KEYS) {
      if (balances[key] !== undefined && balances[key] !== null && !isNaN(Number(balances[key]))) {
        session[key] = Number(balances[key]);
        changed = true;
      }
    }
    if (changed) localStorage.setItem('user_session', JSON.stringify(session));
  } catch { /* session unavailable — server state still wins on next load */ }
}

export function msUntil(iso: string | null | undefined, now: number): number {
  if (!iso) return 0;
  const t = new Date(iso).getTime();
  return isNaN(t) ? 0 : t - now;
}

// mm:ss under an hour, h:mm:ss above. Negative clamps to 00:00.
export function fmtCountdown(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = h > 0 ? String(m).padStart(2, '0') : String(m);
  return h > 0
    ? `${h}:${mm}:${String(s).padStart(2, '0')}`
    : `${mm}:${String(s).padStart(2, '0')}`;
}

export function fmtMinutes(min: number): string {
  const v = Math.max(0, Math.round(Number(min) || 0));
  if (v < 60) return `${v}m`;
  const h = Math.floor(v / 60);
  const m = v % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}

const REWARD_LABELS: Record<string, string> = {
  goldenCoins: '🪙 Golden Coins', goldCoins: '🪙 Golden Coins', goldenCoin: '🪙 Golden Coin',
  silverCoins: '🥈 Silver Coins', silverCoin: '🥈 Silver Coin', silverPoints: '🥈 Silver Coins',
  goldenBalls: '🟡 Golden Balls', goldenBall: '🟡 Golden Ball',
  colorBalls: '🎨 Color Balls', ap: '⚡ AP', rp: '🏆 RP', plusses: '➕ Plusses',
  takaBalance: '৳ Taka', points: '⭐ XP',
};

// Reward/helperBonus may arrive as a label string, {label}, a currency map
// ({goldenCoins:2, ap:20}) or a list of those — render any of them.
export function formatReward(reward: any): string {
  if (!reward) return '';
  if (typeof reward === 'string') return reward;
  if (typeof reward === 'number') return String(reward);
  if (Array.isArray(reward)) return reward.map(formatReward).filter(Boolean).join(' + ');
  if (typeof reward === 'object') {
    if (reward.label) return String(reward.label);
    if (reward.name && (reward.amount !== undefined || reward.qty !== undefined)) {
      return `${reward.amount ?? reward.qty} ${reward.name}`;
    }
    const parts = Object.entries(reward)
      .filter(([k, v]) => REWARD_LABELS[k] && Number(v) > 0)
      .map(([k, v]) => `${v} ${REWARD_LABELS[k]}`);
    if (parts.length) return parts.join(' + ');
    if (reward.name) return String(reward.name);
  }
  return '';
}

import { API_BASE, getAuthHeaders } from './mongoService';
import { MatchState } from '../types';

const apiFetch = async <T>(path: string, options?: RequestInit): Promise<T> => {
  const res = await fetch(`${API_BASE}${path}`, {
    headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
    ...options
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Match API ${path} failed: ${res.status}`);
  return data;
};

// Polling-based listener for match state
function createPoller<T>(
  fetchFn: () => Promise<T>,
  callback: (data: T) => void,
  intervalMs: number
): () => void {
  // Bandwidth Phase 1: pause while the tab is hidden, fetch fresh
  // immediately on return (same rule as mongoService.createPoller).
  let active = true;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const isHidden = () => typeof document !== 'undefined' && document.hidden;
  const run = async () => {
    if (!active || isHidden()) return;
    try {
      const data = await fetchFn();
      if (active) callback(data);
    } catch (_) {}
    if (active && !isHidden()) timer = setTimeout(run, intervalMs);
  };
  const onVisibility = () => {
    if (!active) return;
    if (timer) { clearTimeout(timer); timer = null; }
    if (!isHidden()) run();
  };
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility);
  run();
  return () => {
    active = false;
    if (timer) clearTimeout(timer);
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility);
  };
}

export interface TournamentState {
  entryFeeGolden: number;
  prizeGolden: number;
  dailyLimit: number;
  playedToday: number;
  remainingToday: number;
  balanceGolden: number;
  moveWindowMinutes: number;
  myMatches: any[];
  openMatches: any[];
}

export const matchService = {
  async createMatch(topicId: string, teamA: string, teamB: string): Promise<string> {
    const data = await apiFetch<{ id: string }>('/matches', {
      method: 'POST',
      body: JSON.stringify({ topicId, teamA, teamB })
    });
    return data.id;
  },

  async getMatchByTopic(topicId: string): Promise<MatchState | null> {
    return apiFetch<MatchState | null>(`/matches/by-topic/${topicId}`);
  },

  async updateMatch(matchId: string, updates: Partial<MatchState>): Promise<void> {
    await apiFetch(`/matches/${matchId}`, {
      method: 'PATCH',
      body: JSON.stringify(updates)
    });
  },

  listenToMatchByTopic(topicId: string, callback: (match: MatchState | null) => void): () => void {
    return createPoller(
      () => apiFetch<MatchState | null>(`/matches/by-topic/${topicId}`),
      callback,
      2000
    );
  },

  // ── Cricket Tournament (paid, server-decided) ──
  // Creating a match charges nothing; joining charges both players'
  // entry fees and starts the match. Moves go to submit-move, where
  // the server alone decides the score, winner and payout.
  async getTournamentState(): Promise<TournamentState> {
    return apiFetch<TournamentState>('/matches/tournament/state');
  },

  async createTournamentMatch(): Promise<any> {
    return apiFetch('/matches/tournament/create', {
      method: 'POST',
      body: JSON.stringify({ idempotencyKey: `create-${Date.now()}-${Math.random().toString(36).slice(2, 8)}` })
    });
  },

  async joinTournamentMatch(matchId: string): Promise<any> {
    return apiFetch(`/matches/tournament/${matchId}/join`, { method: 'POST', body: '{}' });
  },

  async cancelTournamentMatch(matchId: string): Promise<any> {
    return apiFetch(`/matches/tournament/${matchId}/cancel`, { method: 'POST', body: '{}' });
  },

  async claimTournamentTimeout(matchId: string): Promise<any> {
    return apiFetch(`/matches/tournament/${matchId}/claim-timeout`, { method: 'POST', body: '{}' });
  },

  async submitTournamentMove(matchId: string, post: string): Promise<any> {
    return apiFetch(`/matches/${matchId}/submit-move`, {
      method: 'POST',
      body: JSON.stringify({ post })
    });
  }
};

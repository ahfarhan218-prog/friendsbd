import { API_BASE, getAuthHeaders } from './mongoService';
import { AP_RULES, validateArchiveCooldown, APRuleType } from '../utils/apEconomyRules';

// M11: `ap` is the canonical AP balance (see server/routes/ap.js); the legacy
// `balance_ap` is only a server-maintained mirror, never sent by the client.

const apiFetch = async <T>(path: string, options?: RequestInit): Promise<T> => {
  const res = await fetch(`${API_BASE}${path}`, {
    headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
    ...options
  });
  if (!res.ok) throw new Error(`AP API ${path} failed: ${res.status}`);
  return res.json();
};

export const apTransactionService = {
  /**
   * Adjusts the CALLER's AP balance via the MongoDB API.
   * The server derives the user from the auth token and the amount delta from
   * its own AP rule table — the client only sends the actionType. The
   * ARCHIVE_CREATED cooldown is pre-checked here as a UX guard; the server
   * enforces it authoritatively.
   * AP delete-reversal (2026-12-11): `sourceId` is the content id this
   * grant belongs to (shout id for SHOUT_POSTED). The server stores it on
   * the ApTransaction row so a later delete can reverse exactly this
   * grant — without it, a shout delete cannot prove the grant happened
   * and deducts nothing.
   */
  adjustUserAP: async (userId: string, actionType: APRuleType, sourceId?: string): Promise<{ success: boolean; newBalance: number; newPlusses?: number; newPoints?: number; apAwarded?: number; plussesAwarded?: number; xpAwarded?: number; isElite?: boolean }> => {
    try {
      // Cooldown pre-check (UX only; server enforces it too) — only for
      // ARCHIVE_CREATED, the one action whose UX guard needs user data.
      // The user fetch MUST carry auth headers: GET /api/users/:userId
      // requires authenticateToken (401 without a token). Fetching it
      // unconditionally — as before — 401'd on every call and threw before
      // the POST to /ap/adjust ever ran, so no client-driven AP grant
      // (SHOUT_POSTED, MAIN_CHAT_POSTED, ...) ever fired.
      if (actionType === 'ARCHIVE_CREATED') {
        const userRes = await fetch(`${API_BASE}/users/${userId}`, {
          headers: { ...getAuthHeaders() }
        });
        if (!userRes.ok) throw new Error(`User ${userId} does not exist.`);
        const userData = await userRes.json();
        const lastArchive = userData.last_archive_created_at;
        const cooldownCheck = validateArchiveCooldown(lastArchive);
        if (!cooldownCheck.allowed) {
          throw new Error('Cooldown active. You can create only 1 archive every 6 hours.');
        }
      }

      const result = await apiFetch<{ success: boolean; newBalance: number }>('/ap/adjust', {
        method: 'POST',
        body: JSON.stringify({ actionType, ...(sourceId ? { sourceId } : {}) })
      });

      return result;
    } catch (error: any) {
      console.error(`AP Transaction failed for user ${userId} on action ${actionType}:`, error);
      throw error;
    }
  },

  /**
   * Adjusts ANOTHER user's AP — admin/moderator only (the server enforces
   * the role). Used when content is deleted (SHOUT_DELETED /
   * QUIZ_TOPIC_DELETED deduct AP from the author, who may not be the
   * deleter). Callers should use adjustUserAP when the target is the
   * caller themselves.
   */
  adjustTargetUserAP: async (targetUserId: string, actionType: APRuleType, sourceId?: string): Promise<{ success: boolean; newBalance: number }> => {
    const result = await apiFetch<{ success: boolean; newBalance: number }>('/ap/adjust-target', {
      method: 'POST',
      body: JSON.stringify({ targetUserId, actionType, ...(sourceId ? { sourceId } : {}) })
    });
    return result;
  },

  /**
   * Simplified in-context AP adjustment (used when combined with other operations).
   * In MongoDB version, this just calls the same API endpoint.
   */
  adjustUserAPInTransaction: async (
    _transaction: any, // unused in MongoDB version
    userId: string,
    actionType: APRuleType
  ): Promise<{ amountDelta: number; newBalance: number }> => {
    const amountDelta = AP_RULES[actionType];

    // Cooldown pre-check (UX only; server enforces it too) — only for
    // ARCHIVE_CREATED. See adjustUserAP: the user fetch requires auth
    // headers and must not run for other actions, or the grant never fires.
    if (actionType === 'ARCHIVE_CREATED') {
      const userRes = await fetch(`${API_BASE}/users/${userId}`, {
        headers: { ...getAuthHeaders() }
      });
      if (!userRes.ok) throw new Error(`User ${userId} does not exist.`);
      const userData = await userRes.json();
      const cooldownCheck = validateArchiveCooldown(userData.last_archive_created_at);
      if (!cooldownCheck.allowed) {
        throw new Error('Cooldown active. You can create only 1 archive every 6 hours.');
      }
    }

    const result = await apiFetch<{ success: boolean; newBalance: number }>('/ap/adjust', {
      method: 'POST',
      body: JSON.stringify({ actionType })
    });

    return { amountDelta, newBalance: result.newBalance };
  }
};

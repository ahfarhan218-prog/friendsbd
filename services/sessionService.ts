/**
 * sessionService.ts (MongoDB version)
 * Manages session tokens for:
 *  - 1-hour expiry enforcement (matches the JWT lifetime, M-1)
 *  - Single-device login (new login on another device kicks the old one)
 */

import { API_BASE } from './mongoService';
import { clearSiteCache } from './siteCache';

const SESSION_DURATION_MS = 1 * 60 * 60 * 1000; // 1 hour
const SESSION_KEY = 'user_session';

/** Generate a cryptographically random UUID as the session token */
export function generateSessionToken(): string {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

/**
 * Called immediately after a successful login.
 * - Generates a fresh token (invalidating any other device)
 * - Sets a 1-hour expiry (matches the JWT lifetime, M-1)
 * - Writes both to MongoDB and localStorage
 */
export async function createSession(userId: string): Promise<{ sessionToken: string; sessionExpiry: number }> {
  const sessionToken = generateSessionToken();
  const sessionExpiry = Date.now() + SESSION_DURATION_MS;

  // Write to MongoDB via API (include JWT if available)
  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    const jwtToken = localStorage.getItem('auth_token');
    if (jwtToken) {
      headers['Authorization'] = `Bearer ${jwtToken}`;
    }
    await fetch(`${API_BASE}/users/${userId}/session`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ sessionToken, sessionExpiry })
    });
  } catch (err: any) {
    console.warn('[sessionService] MongoDB sessionToken write blocked:', err?.message ?? err);
  }

  // Patch the local session storage
  const raw = localStorage.getItem(SESSION_KEY);
  if (raw) {
    try {
      const session = JSON.parse(raw);
      session.sessionToken = sessionToken;
      session.sessionExpiry = sessionExpiry;
      localStorage.setItem(SESSION_KEY, JSON.stringify(session));
    } catch (_) {}
  }

  return { sessionToken, sessionExpiry };
}

/**
 * Validate the current session.
 * Returns a reason string if invalid, or null if valid.
 * 'must_change_password' is new (H-2): the server answered /auth/me with
 * 403 MUST_CHANGE_PASSWORD — the account's seed/one-time password must be
 * changed before any other API use. The caller should send the user to
 * the password-reset flow instead of logging them out.
 */
export async function validateSession(): Promise<'no_session' | 'expired' | 'other_device' | 'must_change_password' | null> {
  // First check JWT token
  const jwtToken = localStorage.getItem('auth_token');
  const raw = localStorage.getItem(SESSION_KEY);
  if (!jwtToken && !raw) return 'no_session';

  // If JWT exists, verify it via API
  if (jwtToken) {
    try {
      const res = await fetch(`${API_BASE}/auth/me`, {
        headers: { 'Authorization': `Bearer ${jwtToken}` }
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({} as any));
        if (res.status === 403 && (data as any)?.code === 'MUST_CHANGE_PASSWORD') {
          return 'must_change_password';
        }
        // Only a definitive auth failure ends the session. A transient
        // failure (429 rate-limit, 5xx, Render hiccup) must NOT delete
        // the token: this check runs immediately on mount and every 30s,
        // so one bad response used to log the user out ~10s after login
        // even though the token was still valid (live repro 2026-12-06:
        // login OK, Home fully loaded, then a spontaneous bounce to
        // #/login). Keep the token and let the next check retry — the
        // session validator fails OPEN on transient errors.
        // 401 = invalid/expired/revoked token, 404 = account gone,
        // 403 = banned/other auth refusal: the session really is dead.
        if (res.status === 401 || res.status === 404 || res.status === 403) {
          clearSiteCache();
          localStorage.removeItem('auth_token');
          return 'expired';
        }
        console.warn('[sessionService] /auth/me transient failure:', res.status, '— keeping session, will retry.');
        return null;
      }
      // H-2: persist the mustChangePassword flag from /auth/me into the
      // stored session (the login response carries it top-level, where
      // Auth.tsx does not copy it into the session object), so
      // requiresPasswordChange() and the UI can see it.
      try {
        const data = await res.clone().json().catch(() => null as any);
        if (data) {
          // Sliding session: /auth/me returns a fresh token when the
          // current one is near expiry, so an active user is not
          // bounced to login every hour.
          if (typeof data.refreshedToken === 'string' && data.refreshedToken) {
            localStorage.setItem('auth_token', data.refreshedToken);
          }
          const stored = localStorage.getItem(SESSION_KEY);
          if (stored) {
            const sess = JSON.parse(stored);
            if (typeof data.mustChangePassword === 'boolean') sess.mustChangePassword = data.mustChangePassword;
            if (typeof data.sessionExpiry === 'number') sess.sessionExpiry = data.sessionExpiry;
            localStorage.setItem(SESSION_KEY, JSON.stringify(sess));
          }
        }
      } catch (_) {}
      return null; // JWT is valid
    } catch (_) {
      // Offline — fall back to local check
    }
  }

  // Legacy session fallback
  if (!raw) return 'no_session';
  let session: any;
  try {
    session = JSON.parse(raw);
  } catch (_) {
    return 'no_session';
  }

  if (!session.sessionExpiry || Date.now() > session.sessionExpiry) {
    return 'expired';
  }
  if (!session.id || !session.sessionToken) return 'no_session';

  return null;
}

/** Remove local session data (called on logout) */
export function clearLocalSession(): void {
  clearSiteCache();
  localStorage.removeItem(SESSION_KEY);
  localStorage.removeItem('auth_token');
  // Staff PIN gate: logout drops the PIN unlock — re-login needs the PIN again.
  try { sessionStorage.removeItem('staff_pin_unlock'); } catch { /* ignore */ }
  // Inbox privacy: drop every cached chat list / plaintext display copy
  // on logout so the next account on this device sees none of it.
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k && (k === 'friends_bd_conversations' || k.startsWith('friends_bd_conversations:') || k.startsWith('msg_display_'))) {
        localStorage.removeItem(k);
      }
    }
  } catch (_) {}
}

/** H-2: does the stored session say this user must change their password?
 *  Read from the login response flag (persisted in user_session by App's
 *  handleLogin). The server enforces the same flag on every API call, so
 *  this is only a UI convenience — never the control itself. */
export function requiresPasswordChange(): boolean {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return false;
    return (JSON.parse(raw) as any)?.mustChangePassword === true;
  } catch (_) {
    return false;
  }
}

/** Invalidate the session on explicit logout (H-2: real server-side
 * logout). POST /auth/logout bumps the user's tokenVersion, revoking this
 * JWT and every other session. Falls back to the legacy PATCH
 * /users/:id/session null-write for servers that predate /auth/logout. */
export async function invalidateSession(userId: string): Promise<void> {
  // Capture the token BEFORE removing it: the logout call requires auth,
  // so removing it first would make this call 401 every time.
  const token = localStorage.getItem('auth_token');
  try {
    const res = await fetch(`${API_BASE}/auth/logout`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
    });
    if (!res.ok) throw new Error(`Logout failed: ${res.status}`);
  } catch (err) {
    console.warn('[sessionService] /auth/logout failed, falling back to legacy session clear:', err);
    try {
      await fetch(`${API_BASE}/users/${userId}/session`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ sessionToken: null, sessionExpiry: null })
      });
    } catch (err2) {
      console.warn('[sessionService] Could not invalidate MongoDB session:', err2);
    }
  } finally {
    clearSiteCache();
    localStorage.removeItem('auth_token');
  }
}

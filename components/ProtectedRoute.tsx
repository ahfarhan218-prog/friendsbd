/**
 * ProtectedRoute.tsx
 * Wraps authenticated routes. If no valid local session exists,
 * redirects to /login immediately (before any API calls).
 *
 * Phase 1: admin routes get a REAL role check. `requireAdmin` (or
 * `allowedRoles`) verifies the JWT + the DB-backed role via GET /auth/me
 * — the old code only checked a localStorage session, so anyone could
 * open /admin by writing a fake session into localStorage. The server
 * still enforces admin on every admin endpoint; this only stops
 * non-admins from seeing the admin UI at all. Non-admins go to /home;
 * invalid/expired tokens go to /login.
 */

import React, { useEffect, useState } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { API_BASE, getAuthHeaders } from '../services/mongoService';

interface ProtectedRouteProps {
  children: React.ReactNode;
  /** When true, only role 'admin' may enter (server admin endpoints). */
  requireAdmin?: boolean;
  /** Explicit role allow-list (DB `role`, not `user_role`). Overrides requireAdmin. */
  allowedRoles?: string[];
}

export const ProtectedRoute: React.FC<ProtectedRouteProps> = ({ children, requireAdmin, allowedRoles }) => {
  const location = useLocation();
  const roles = allowedRoles || (requireAdmin ? ['admin'] : null);
  const [verdict, setVerdict] = useState<'pending' | 'ok' | 'login' | 'denied'>(roles ? 'pending' : 'ok');

  useEffect(() => {
    if (!roles) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`${API_BASE}/auth/me`, { headers: getAuthHeaders() });
        if (!res.ok) {
          if (!cancelled) setVerdict('login');
          return;
        }
        const me = await res.json();
        if (!cancelled) setVerdict(roles.includes(me?.role) ? 'ok' : 'denied');
      } catch (_) {
        if (!cancelled) setVerdict('login');
      }
    })();
    return () => { cancelled = true; };
    // roles is a stable literal per route; re-verify on navigation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.pathname]);

  const raw = localStorage.getItem('user_session');
  if (!raw) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  let session: any;
  try {
    session = JSON.parse(raw);
  } catch (_) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  // Quick local expiry check (no network needed)
  if (!session?.sessionExpiry || Date.now() > session.sessionExpiry) {
    localStorage.removeItem('user_session');
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  if (roles) {
    if (verdict === 'pending') {
      return (
        <div className="min-h-screen bg-[#f0f7ff] flex items-center justify-center text-slate-900 font-black animate-pulse">
          VERIFYING ACCESS...
        </div>
      );
    }
    if (verdict === 'login') {
      return <Navigate to="/login" state={{ from: location }} replace />;
    }
    if (verdict === 'denied') {
      return <Navigate to="/home" replace />;
    }
  }

  return <>{children}</>;
};

export default ProtectedRoute;

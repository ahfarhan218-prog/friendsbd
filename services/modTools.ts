// Moderator Tools client (P1, 2026-12-09).
//
// GET /api/mod-tools is the server-enforced list: the server returns ONLY
// the tools this staff member may see (permitted AND implemented). This
// service renders exactly that list — it holds no copy of the 26-tool
// registry and never invents tool entries, so an unpermitted tool has no
// name, count or locked card anywhere on the page.
//
// P2 adds modFetch() + the per-tool calls the dedicated tool pages use.
// Every call goes to a server endpoint that enforces its own tool key —
// a 403 here means the tool was not assigned, never a client decision.

import { API_BASE, getAuthHeaders } from './mongoService';

export interface ModTool {
  key: string;
  label: string;
  description: string;
  icon: string;
  category: string;
  href: string;
}

export async function fetchModTools(): Promise<ModTool[]> {
  const res = await fetch(`${API_BASE}/mod-tools`, { headers: getAuthHeaders() });
  if (!res.ok) {
    const err: any = new Error(
      res.status === 403
        ? 'Moderator Tools is for staff only.'
        : 'Could not load Moderator Tools.'
    );
    err.status = res.status;
    throw err;
  }
  const data = await res.json();
  return Array.isArray(data?.tools) ? data.tools : [];
}

// Authenticated fetch against the API. Throws an Error carrying the HTTP
// status and the server's message — callers surface it, never swallow it.
export async function modFetch(path: string, init?: RequestInit): Promise<any> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: { ...getAuthHeaders(), ...(init?.headers || {}) },
  });
  if (!res.ok) {
    let msg = `Request failed (${res.status}).`;
    try {
      const body = await res.json();
      if (body?.error) msg = String(body.error);
    } catch { /* keep the default message */ }
    const err: any = new Error(msg);
    err.status = res.status;
    throw err;
  }
  try { return await res.json(); } catch { return {}; }
}

export const modGet = (path: string) => modFetch(path);
export const modPost = (path: string, body?: any) =>
  modFetch(path, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) });
export const modPatch = (path: string, body?: any) =>
  modFetch(path, { method: 'PATCH', body: body === undefined ? undefined : JSON.stringify(body) });
export const modDelete = (path: string) => modFetch(path, { method: 'DELETE' });

// Public user search (GET /api/search) for resolving a username to a
// user id in the warn / bulk-action forms. Name/username only — the
// server never matches or returns emails here.
export async function searchUsersByName(q: string): Promise<Array<{ id: string; name: string; username: string; avatar?: string; avatarThumb?: string; gender?: string }>> {
  const data = await modGet(`/search?q=${encodeURIComponent(q)}&type=users`);
  return Array.isArray(data?.users) ? data.users : [];
}

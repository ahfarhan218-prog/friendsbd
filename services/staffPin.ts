// Staff PIN gate client (2026-12-22).
//
// The unlock token minted by POST /api/staff-pin/verify lives in
// sessionStorage only: it dies with the tab, is cleared on logout
// (services/sessionService.ts) and on a fresh login, and expires
// server-side after 60 minutes. getAuthHeaders() in mongoService.ts
// attaches it as `X-Staff-Pin-Unlock` on API calls; the server checks
// it on every admin/mod tool endpoint (middleware/admin.js) — this
// client code is only the gate screen, never the enforcement.
import { API_BASE, getAuthHeaders } from './mongoService';

export const STAFF_PIN_UNLOCK_KEY = 'staff_pin_unlock';

export function getStaffPinUnlock(): string | null {
  try {
    return sessionStorage.getItem(STAFF_PIN_UNLOCK_KEY);
  } catch {
    return null;
  }
}

export function setStaffPinUnlock(token: string): void {
  try {
    sessionStorage.setItem(STAFF_PIN_UNLOCK_KEY, token);
  } catch {
    /* private mode: unlock simply will not persist */
  }
}

export function clearStaffPinUnlock(): void {
  try {
    sessionStorage.removeItem(STAFF_PIN_UNLOCK_KEY);
  } catch {
    /* ignore */
  }
}

export interface StaffPinStatus {
  role: 'admin' | 'moderator';
  hasPin: boolean;
  locked: boolean;
  lockUntil: number | null;
  unlocked: boolean;
  canBootstrap: boolean;
}

export interface StaffPinStaffRow {
  id: string;
  name: string;
  username: string;
  avatar: string;
  role: 'admin' | 'moderator';
  hasPin: boolean;
  locked: boolean;
  lockUntil: number | null;
  pinUpdatedAt: number | null;
}

export class StaffPinError extends Error {
  status: number;
  code?: string;
  attemptsLeft?: number;
  lockUntil?: number | null;
  constructor(message: string, status: number, body: any) {
    super(message);
    this.status = status;
    this.code = body?.code;
    this.attemptsLeft = body?.attemptsLeft;
    this.lockUntil = body?.lockUntil ?? null;
  }
}

async function pinApi<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    headers: getAuthHeaders(),
    ...init,
  });
  const text = await res.text();
  let body: any = {};
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    body = {};
  }
  if (!res.ok) {
    throw new StaffPinError(body?.error || `Request failed (${res.status}).`, res.status, body);
  }
  return body as T;
}

const post = <T>(path: string, body: any) =>
  pinApi<T>(path, { method: 'POST', body: JSON.stringify(body) });

export async function fetchStaffPinStatus(): Promise<StaffPinStatus> {
  return pinApi<StaffPinStatus>('/staff-pin/status');
}

interface UnlockResponse extends StaffPinStatus {
  success: boolean;
  unlockToken: string;
  expiresInSeconds: number;
}

export async function verifyStaffPin(pin: string): Promise<StaffPinStatus> {
  const data = await post<UnlockResponse>('/staff-pin/verify', { pin });
  setStaffPinUnlock(data.unlockToken);
  return data;
}

export async function bootstrapStaffPin(pin: string): Promise<StaffPinStatus> {
  const data = await post<UnlockResponse>('/staff-pin/bootstrap', { pin });
  setStaffPinUnlock(data.unlockToken);
  return data;
}

export async function changeStaffPin(oldPin: string, newPin: string): Promise<StaffPinStatus> {
  const data = await post<UnlockResponse>('/staff-pin/change', { oldPin, newPin });
  setStaffPinUnlock(data.unlockToken);
  return data;
}

export async function lockStaffPin(): Promise<void> {
  try {
    await post('/staff-pin/lock', {});
  } finally {
    clearStaffPinUnlock();
  }
}

export async function fetchStaffPinStaff(): Promise<StaffPinStaffRow[]> {
  const data = await pinApi<{ staff: StaffPinStaffRow[] }>('/staff-pin/staff');
  return data.staff || [];
}

export async function adminSetStaffPin(
  userId: string,
  pin: string
): Promise<{ reset: boolean }> {
  const data = await post<{ reset: boolean; unlockToken?: string }>(
    `/staff-pin/staff/${encodeURIComponent(userId)}`,
    { pin }
  );
  // Resetting your OWN PIN from the manager returns a fresh unlock
  // token (the old one was revoked by the reset).
  if (data.unlockToken) setStaffPinUnlock(data.unlockToken);
  return data;
}

export function isValidPinFormat(pin: string): boolean {
  return /^[0-9]{4,6}$/.test(pin);
}

// utils/deviceId.ts
// Fake-ID detection (2026-12-09): stable per-browser device id sent with
// signup and login so the server can link accounts sharing a device and
// enforce device bans. No client-generated device id existed before this
// (the server only fingerprinted userAgent + IP for login alerts), so this
// creates one: generated once, stored in localStorage, reused forever.
// It is NOT a secret and NOT an identity proof — just a linking signal.
export const DEVICE_ID_STORAGE_KEY = 'friends_bd_device_id';

function randomHex(bytes = 16): string {
  try {
    const arr = new Uint8Array(bytes);
    crypto.getRandomValues(arr);
    return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
  } catch {
    let out = '';
    for (let i = 0; i < bytes * 2; i++) out += Math.floor(Math.random() * 16).toString(16);
    return out;
  }
}

function newDeviceId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
  } catch {
    // Fall through to the hex fallback below.
  }
  return `dev_${randomHex()}`;
}

/** Return the stable device id for this browser, creating it on first use. */
export function getDeviceId(): string {
  try {
    const existing = localStorage.getItem(DEVICE_ID_STORAGE_KEY);
    if (existing && existing.trim()) return existing;
    const id = newDeviceId();
    localStorage.setItem(DEVICE_ID_STORAGE_KEY, id);
    return id;
  } catch {
    // Storage unavailable (private mode, blocked cookies): return an
    // ephemeral id so the auth call still carries a device value.
    return newDeviceId();
  }
}

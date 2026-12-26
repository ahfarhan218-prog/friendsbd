// Image uploads for profile / cover photos.
//
// TWO BUGS LIVED HERE (2026-12-07, "profile photo upload hoy na"):
//  1. Despite the name, this never called imgbb — and it posted to the
//     backend with a bare fetch() carrying NO Authorization header, while
//     POST /api/upload requires authenticateToken. Every upload 401'd
//     ("Authentication required. Please log in."), the error was thrown,
//     and Profile.tsx's avatar handler swallowed it in an empty catch —
//     so picking a photo did nothing at all, with no message.
//  2. Even when the backend upload "worked", server/routes/upload.js
//     writes to server/uploads/ on Render's ephemeral disk, so the file
//     404s after the next redeploy/restart (see components/Avatar.tsx,
//     FIX-22 — the admin's avatar is a 404 today for exactly this reason).
//
// The fix, in order:
//  - When VITE_IMGBB_API_KEY is set (Vercel → Project Settings →
//    Environment Variables → add VITE_IMGBB_API_KEY, then redeploy),
//    uploads go straight to imgbb (POST https://api.imgbb.com/1/upload)
//    and the returned i.ibb.co URL survives redeploys. The key is free
//    at https://api.imgbb.com/ — no key is hard-coded anywhere here.
//  - Without the key, uploads fall back to the backend /upload endpoint
//    (same as before) — but now WITH the Bearer token, and with the
//    server's real error message surfaced instead of a generic one.
//    The photo uploads and shows; it just isn't durable across deploys
//    until the key is set.
import { API_BASE } from '../services/mongoService';

const IMGBB_API_KEY = import.meta.env?.VITE_IMGBB_API_KEY as string | undefined;
const MAX_FILE_SIZE = 5 * 1024 * 1024; // 5MB — matches server/routes/upload.js

function authToken(): string | null {
  try {
    return localStorage.getItem('auth_token');
  } catch {
    return null;
  }
}

// Read a JSON error body without crashing on a non-JSON one.
async function readJson(res: Response): Promise<any> {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

// Durable path: imgbb. POST https://api.imgbb.com/1/upload?key=<key>,
// multipart form-data with a single `image` field (binary file). Success:
// { success: true, status: 200, data: { url: "https://i.ibb.co/..." } }.
// Error (e.g. bad key): { success: false, status: 400,
//   error: { message: "Invalid API key", code: 100 } }.
async function uploadToImgbb(file: File, apiKey: string): Promise<string> {
  const formData = new FormData();
  formData.append('image', file);
  const response = await fetch(
    `https://api.imgbb.com/1/upload?key=${encodeURIComponent(apiKey)}`,
    { method: 'POST', body: formData },
  );
  const data = await readJson(response);
  if (data?.success && data?.data?.url) return data.data.url as string;
  throw new Error(`Photo upload failed (HTTP ${response.status}). Please try again.`);
}

// Fallback path: the backend /upload endpoint. Unlike the old code this
// sends the Bearer token — the route is guarded by authenticateToken, so
// a bare fetch 401'd on every single upload.
async function uploadToBackend(file: File): Promise<string> {
  const formData = new FormData();
  formData.append('image', file);
  const headers: Record<string, string> = {};
  const token = authToken();
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const response = await fetch(`${API_BASE}/upload`, {
    method: 'POST',
    headers,
    body: formData,
  });
  const data = await readJson(response);
  if (response.ok && data?.success && data?.data?.url) return data.data.url as string;
  // The server sends { error } (auth failures) or { success:false, message }
  // (validation/quota) — surface that, not a generic string.
  throw new Error(data?.error || data?.message || `Upload failed (HTTP ${response.status})`);
}

export async function uploadImageToImgBB(file: File): Promise<string> {
  if (!file) throw new Error('No file selected.');
  if (file.size > MAX_FILE_SIZE) {
    throw new Error('File too large. Maximum size is 5MB.');
  }
  if (IMGBB_API_KEY) return uploadToImgbb(file, IMGBB_API_KEY);
  return uploadToBackend(file);
}

// ── Profile picture save (2026-12-26 network fix) ──────────────────
// Live failure: crop worked, Save twice hit XHR onerror ("Network
// error") with no progress and nothing persisted. Root causes fixed:
//  1. The cropped Blob was appended UNNAMED (filename "blob", no
//     extension) as WebP — the direct route can reject/drop that.
//     Now the component renders a named JPEG and we always send a
//     real filename.
//  2. No timeout/retry: a hung or dropped request surfaced raw.
//     Now 45s timeout + one retry on network/5xx.
//  3. No fallback: when the direct route is unreachable or not
//     configured, the photo saves through our own authenticated
//     endpoint, which stores the bytes durably in the database and
//     returns a versioned URL. No API key is ever asked for, and no
//     destination/provider name is shown to the user.
export const PROFILE_PHOTO_UNAVAILABLE =
  'Could not save your photo right now. Please try again.';

function namedPhoto(file: File | Blob, name: string): File {
  if (file instanceof File && /\.(jpe?g|png|webp)$/i.test(file.name)) return file;
  const type = file.type || 'image/jpeg';
  const ext = type === 'image/png' ? 'png' : type === 'image/webp' ? 'webp' : 'jpg';
  return new File([file], `${name}.${ext}`, { type });
}

function xhrUpload(
  url: string,
  formData: FormData,
  headers: Record<string, string>,
  onProgress?: (percent: number) => void,
): Promise<{ status: number; data: any }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url);
    xhr.timeout = 45000;
    Object.entries(headers).forEach(([k, v]) => xhr.setRequestHeader(k, v));
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && onProgress) onProgress(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onload = () => {
      let data: any = null;
      try { data = JSON.parse(xhr.responseText); } catch { /* non-JSON */ }
      resolve({ status: xhr.status, data });
    };
    xhr.onerror = () => reject(new Error('network'));
    xhr.ontimeout = () => reject(new Error('timeout'));
    xhr.send(formData);
  });
}

async function directUpload(file: File | Blob, onProgress?: (percent: number) => void): Promise<string> {
  if (!IMGBB_API_KEY) throw new Error('not-configured');
  let lastError: Error = new Error('network');
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const formData = new FormData();
      formData.append('image', namedPhoto(file, 'profile-photo'));
      const { status, data } = await xhrUpload(
        `https://api.imgbb.com/1/upload?key=${encodeURIComponent(IMGBB_API_KEY)}`,
        formData, {}, onProgress,
      );
      if (data?.success && data?.data?.url) return data.data.url as string;
      if (status >= 500) { lastError = new Error('server'); continue; }
      throw new Error('rejected');
    } catch (err: any) {
      lastError = err;
      if (err?.message === 'rejected') throw err;
    }
  }
  throw lastError;
}

async function backendSave(
  main: File | Blob,
  thumb: File | Blob | null,
  onProgress?: (percent: number) => void,
): Promise<{ avatarUrl: string; thumbUrl: string }> {
  const formData = new FormData();
  formData.append('main', namedPhoto(main, 'profile-photo'));
  if (thumb) formData.append('thumb', namedPhoto(thumb, 'profile-thumb'));
  const headers: Record<string, string> = {};
  const token = authToken();
  if (token) headers['Authorization'] = `Bearer ${token}`;
  let lastError: Error = new Error('network');
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const { status, data } = await xhrUpload(`${API_BASE}/users/me/avatar-photo`, formData, headers, onProgress);
      if (status >= 200 && status < 300 && data?.success && data?.data?.avatarUrl) {
        return { avatarUrl: data.data.avatarUrl, thumbUrl: data.data.thumbUrl || data.data.avatarUrl };
      }
      if (status >= 500) { lastError = new Error('server'); continue; }
      throw new Error(data?.message || PROFILE_PHOTO_UNAVAILABLE);
    } catch (err: any) {
      lastError = err;
      if (err?.message && err.message !== 'network' && err.message !== 'timeout' && err.message !== 'server') throw err;
    }
  }
  throw lastError;
}

/** Save a cropped profile photo. Direct route first, durable own
 *  endpoint as fallback. Thumbnail failure never blocks the save. */
export async function saveProfilePhoto(
  main: File | Blob,
  thumb: File | Blob | null,
  onProgress?: (percent: number) => void,
): Promise<{ avatarUrl: string; thumbUrl: string }> {
  try {
    const avatarUrl = await directUpload(main, (p) => onProgress?.(Math.round(p * 0.8)));
    let thumbUrl = avatarUrl;
    if (thumb) {
      try {
        thumbUrl = await directUpload(thumb, (p) => onProgress?.(80 + Math.round(p * 0.15)));
      } catch { thumbUrl = avatarUrl; }
    }
    onProgress?.(100);
    return { avatarUrl, thumbUrl };
  } catch {
    try {
      const saved = await backendSave(main, thumb, onProgress);
      onProgress?.(100);
      return saved;
    } catch (err: any) {
      if (err?.message && err.message !== 'network' && err.message !== 'timeout' && err.message !== 'server') throw err;
      throw new Error('Network error while saving your photo. Please check your connection and try again.');
    }
  }
}

export function hasImgBBKey(): boolean {
  return !!IMGBB_API_KEY;
}

export async function uploadProfilePicToImgBB(
  file: File | Blob,
  onProgress?: (percent: number) => void,
): Promise<string> {
  const saved = await saveProfilePhoto(file, null, onProgress);
  return saved.avatarUrl;
}

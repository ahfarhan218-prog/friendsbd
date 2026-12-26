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
  const msg =
    (typeof data?.error === 'object' ? data.error.message : data?.error) ||
    data?.message ||
    `imgbb upload failed (HTTP ${response.status})`;
  throw new Error(msg);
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

// ── Profile picture: ImgBB ONLY (2026-12-26 user rule) ─────────────
// Profile pics must never land on Render's ephemeral disk. When the
// ImgBB API key is not configured this throws a clear, friendly
// error instead of silently falling back to the backend.
export const IMGBB_NOT_CONFIGURED =
  'Profile photo upload is not ready yet: the ImgBB API key is not set. Please tell Admin to add VITE_IMGBB_API_KEY.';

export function hasImgBBKey(): boolean {
  return !!IMGBB_API_KEY;
}

export function uploadProfilePicToImgBB(
  file: File | Blob,
  onProgress?: (percent: number) => void,
): Promise<string> {
  if (!IMGBB_API_KEY) return Promise.reject(new Error(IMGBB_NOT_CONFIGURED));
  return new Promise((resolve, reject) => {
    const formData = new FormData();
    formData.append('image', file);
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `https://api.imgbb.com/1/upload?key=${encodeURIComponent(IMGBB_API_KEY)}`);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && onProgress) onProgress(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onload = () => {
      let data: any = null;
      try { data = JSON.parse(xhr.responseText); } catch { /* non-JSON */ }
      if (data?.success && data?.data?.url) { resolve(data.data.url as string); return; }
      const msg =
        (typeof data?.error === 'object' ? data.error.message : data?.error) ||
        data?.message ||
        `ImgBB upload failed (HTTP ${xhr.status})`;
      reject(new Error(msg));
    };
    xhr.onerror = () => reject(new Error('Network error while uploading to ImgBB. Please try again.'));
    xhr.send(formData);
  });
}

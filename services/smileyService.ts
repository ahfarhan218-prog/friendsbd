// ── Smiley system — client service ─────────────────────────────────────
// Defaults live in code (utils/defaultSmileys.ts, always available);
// user uploads come from GET /api/smileys and are cached in memory +
// localStorage so :code: renders on first paint even before the fetch
// returns. Rendering is a LIVE lookup: an unknown or deleted code falls
// back to plain :code: text — nothing breaks.
import { useSyncExternalStore } from 'react';
import { API_BASE, getAuthHeaders } from './mongoService';
import { DEFAULT_SMILEYS, ELITE_SMILEYS, SEASONAL_EID_CODES } from '../utils/defaultSmileys';
import type { DefaultSmiley, FaceSpec } from '../utils/defaultSmileys';

export interface SmileyItem {
  code: string;
  name: string;
  /** SVG face spec for system defaults; undefined for uploads. */
  faceSpec?: FaceSpec;
  /** data: URL for uploads; undefined for defaults. */
  src?: string;
  isSystem: boolean;
  /** Elite pack smiley — usable only by active Elite members. */
  eliteOnly?: boolean;
  uploadedByUsername?: string;
  status?: string;
  rejectReason?: string;
  useCount?: number;
  id?: string;
  season?: string;
}

export const MAX_FILE_BYTES = 100 * 1024;
export const MAX_DIM = 128;
const CODE_RE = /^:([a-z0-9]{2,10}):$/;

const LS_KEY = 'friends_bd_smileys_cache_v1';

function defaultsAsItems(): SmileyItem[] {
  return DEFAULT_SMILEYS.map((d) => ({
    code: d.code, name: d.name, faceSpec: d.face, isSystem: true, season: d.season,
  }));
}

// ── Elite Member Tools (Phase 4: SOCIAL) ──────────────────────────
// The Elite smiley pack as items. Everyone can RENDER them (they are
// part of allItems() below, so an Elite smiley in someone else's post
// still shows); only active Elite members may USE them — the picker
// only offers this list to Elite users (SmileyPicker 'elite' tab) and
// the server 403s a non-Elite POST /smileys/use with an Elite code.
export function eliteDefaultsAsItems(): SmileyItem[] {
  return ELITE_SMILEYS.map((d) => ({
    code: d.code, name: d.name, faceSpec: d.face, isSystem: true, eliteOnly: true,
  }));
}

function uploadToItem(u: any): SmileyItem {
  return {
    code: u.code, name: u.name, isSystem: false,
    src: `data:${u.mime};base64,${u.data}`,
    uploadedByUsername: u.uploadedByUsername, status: u.status,
    rejectReason: u.rejectReason || '', useCount: u.useCount || 0, id: u.id,
  };
}

/** Map a raw server smiley record ({ mime, data, ... }) to a SmileyItem
 * (builds the data-URL `src`). Used by the Smiley page for /mine and
 * /pending, which return raw records, not registry items. */
export const serverSmileyToItem = uploadToItem;

// ── In-memory registry + versioned subscription ────────────────────────
let uploads: SmileyItem[] = [];
let favourites: string[] = [];
let version = 0;
let fetchStarted = false;
const listeners = new Set<() => void>();

function emit() {
  version += 1;
  listeners.forEach((fn) => fn());
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function allItems(): SmileyItem[] {
  return [...defaultsAsItems(), ...eliteDefaultsAsItems(), ...uploads];
}

function byCodeMap(): Map<string, SmileyItem> {
  const m = new Map<string, SmileyItem>();
  for (const it of allItems()) m.set(it.code, it);
  return m;
}

/** Synchronous lookup — defaults always resolve; uploads once fetched. */
export function getSmileyByCode(code: string): SmileyItem | undefined {
  return byCodeMap().get(code.toLowerCase());
}

/** All codes the client currently knows (defaults + loaded uploads). */
export function knownCodes(): Set<string> {
  return new Set(allItems().map((i) => i.code));
}

/** Extract :code: tokens from text, keeping only codes that exist. */
export function extractSmileyCodes(text: string): string[] {
  if (!text) return [];
  const found = [...text.matchAll(/:([a-z0-9]{2,10}):/g)].map((m) => m[1]);
  const known = knownCodes();
  return [...new Set(found.filter((c) => known.has(c)))];
}

/** Fire-and-forget usage record after a post goes through. Never throws. */
export async function recordUsage(codes: string[]): Promise<void> {
  if (!codes.length) return;
  try {
    await fetch(`${API_BASE}/smileys/use`, {
      method: 'POST',
      headers: { ...getAuthHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ codes }),
    });
  } catch {
    // Usage is best-effort — a failed count must never break posting.
  }
}

async function fetchJson(path: string, options?: RequestInit): Promise<any> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers: { ...getAuthHeaders(), ...(options?.headers || {}) },
  });
  if (!res.ok) {
    const err: any = new Error(`Smiley API ${path} failed: ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

/** Load approved uploads + favourites from the server (cached). */
export async function refreshSmileys(): Promise<void> {
  try {
    const [list, fav] = await Promise.all([
      fetchJson('/smileys').catch(() => ({ smileys: [] })),
      fetchJson('/smileys/favourites').catch(() => ({ favourites: [] })),
    ]);
    uploads = Array.isArray(list.smileys) ? list.smileys.map(uploadToItem) : [];
    favourites = Array.isArray(fav.favourites) ? fav.favourites : [];
    try {
      localStorage.setItem(LS_KEY, JSON.stringify({ uploads: list.smileys || [], favourites }));
    } catch {
      // ignore
    }
    emit();
  } catch {
    // Keep defaults + whatever cache exists; never throw on refresh.
  }
}

/** Prime the upload cache from localStorage (instant first paint). */
export function primeSmileyCache(): void {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed.uploads)) uploads = parsed.uploads.map(uploadToItem);
    if (Array.isArray(parsed.favourites)) favourites = parsed.favourites;
  } catch {
    // ignore
  }
}

function ensureFetch() {
  if (fetchStarted) return;
  fetchStarted = true;
  primeSmileyCache();
  void refreshSmileys();
}

// ── React hook: merged smiley list, re-renders when uploads land ──────
function getVersion(): number {
  ensureFetch();
  return version;
}

export function useSmileys(): {
  items: SmileyItem[];
  defaults: SmileyItem[];
  elite: SmileyItem[];
  uploads: SmileyItem[];
  favourites: SmileyItem[];
  version: number;
  refresh: () => Promise<void>;
} {
  const v = useSyncExternalStore(subscribe, getVersion);
  const items = allItems();
  const defaults = defaultsAsItems();
  const favSet = new Set(favourites);
  return {
    items,
    defaults,
    elite: eliteDefaultsAsItems(),
    uploads,
    favourites: items.filter((i) => favSet.has(i.code)),
    version: v,
    refresh: refreshSmileys,
  };
}

export function isFavourite(code: string): boolean {
  return favourites.includes(code.toLowerCase());
}

export async function toggleFavourite(code: string): Promise<boolean> {
  const c = code.toLowerCase();
  const on = favourites.includes(c);
  try {
    await fetchJson(`/smileys/favourites/${c}`, { method: on ? 'DELETE' : 'POST' });
    favourites = on ? favourites.filter((f) => f !== c) : [...favourites, c];
    emit();
    return !on;
  } catch {
    return on;
  }
}

// ── Auto-suggest ───────────────────────────────────────────────────────
// Typing ":go" suggests codes starting with "go"; typing a phrase like
// "good morning" suggests the smiley whose name matches the trailing words.
export function getSmileySuggestions(beforeCaret: string): SmileyItem[] {
  if (!beforeCaret) return [];
  const codeMatch = beforeCaret.match(/:([a-z0-9]{0,10})$/);
  if (codeMatch) {
    const prefix = codeMatch[1];
    const pool = allItems();
    const hits = pool.filter((i) => i.code.startsWith(prefix));
    return hits.slice(0, 5);
  }
  const tail = beforeCaret.toLowerCase().replace(/[:\s]+$/, '');
  const words = tail.split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const two = words.slice(-2).join(' ');
  const one = words[words.length - 1];
  const pool = allItems();
  const byName = pool.filter((i) => i.name.toLowerCase() === two || i.name.toLowerCase() === one);
  if (byName.length) return byName.slice(0, 3);
  // Single-word prefix of a name, e.g. "goo" -> Good Morning.
  if (one.length >= 3) {
    const hits = pool.filter((i) => i.name.toLowerCase().split(/\s+/).some((w) => w.startsWith(one)));
    if (hits.length) return hits.slice(0, 3);
  }
  return [];
}

/** Is this text exactly one smiley code (Big Sticker mode)? */
export function singleSmileyCode(text: string): string | null {
  if (!text) return null;
  const m = text.trim().match(CODE_RE);
  if (!m) return null;
  return getSmileyByCode(m[1]) ? m[1] : null;
}

// ── Seasonal ───────────────────────────────────────────────────────────
// Eid windows move every year; these cover 2026 (Eid-ul-Fitr ~Mar 20,
// Eid-ul-Adha ~May 27, ±7 days). Pohela Boishakh is Apr 14 (±5 days).
// Outside a window there is no season — nothing is faked.
const EID_WINDOWS = [
  { start: new Date(2026, 2, 13).getTime(), end: new Date(2026, 2, 27).getTime() },
  { start: new Date(2026, 4, 20).getTime(), end: new Date(2026, 5, 3).getTime() },
];
const BOISHAKH_WINDOW = { start: new Date(2026, 3, 9).getTime(), end: new Date(2026, 3, 19).getTime() };

export function getSeasonalSmileys(now: number = Date.now()): { season: 'eid' | 'boishakh' | null; items: SmileyItem[] } {
  const inEid = EID_WINDOWS.some((w) => now >= w.start && now <= w.end);
  if (inEid) {
    // The sample's seasonal list is exactly these 3 codes (renderSeason).
    const eidSet = new Set(SEASONAL_EID_CODES);
    return { season: 'eid', items: defaultsAsItems().filter((i) => eidSet.has(i.code)) };
  }
  if (now >= BOISHAKH_WINDOW.start && now <= BOISHAKH_WINDOW.end) {
    return { season: 'boishakh', items: defaultsAsItems().filter((i) => i.season === 'boishakh') };
  }
  return { season: null, items: [] };
}

// ── Upload (client-side validation — UX only; the server enforces) ────
export interface FileCheck {
  ok: boolean;
  error?: string;
  width?: number;
  height?: number;
  dataUrl?: string;
}

export async function validateSmileyFile(file: File): Promise<FileCheck> {
  const allowed = ['image/jpeg', 'image/png', 'image/gif'];
  if (!allowed.includes(file.type)) {
    return { ok: false, error: 'Only JPG, PNG and GIF images are allowed.' };
  }
  if (file.size > MAX_FILE_BYTES) {
    return { ok: false, error: `Image must be ${MAX_FILE_BYTES / 1024} KB or smaller.` };
  }
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Could not read the file.'));
    reader.readAsDataURL(file);
  });
  const dims = await new Promise<{ width: number; height: number }>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
    img.onerror = () => reject(new Error('Could not read the image.'));
    img.src = dataUrl;
  });
  if (dims.width > MAX_DIM || dims.height > MAX_DIM) {
    return { ok: false, error: `Image must be ${MAX_DIM}x${MAX_DIM} px or smaller.` };
  }
  return { ok: true, width: dims.width, height: dims.height, dataUrl };
}

export async function uploadSmiley(input: { name: string; code: string; file: File }): Promise<{ smiley: any; status: string }> {
  const check = await validateSmileyFile(input.file);
  if (!check.ok || !check.dataUrl) throw new Error(check.error || 'Invalid image.');
  const res = await fetchJson('/smileys', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: input.name, code: input.code, imageData: check.dataUrl }),
  });
  await refreshSmileys();
  return res;
}

export async function approveSmiley(id: string): Promise<void> {
  await fetchJson(`/smileys/${id}/approve`, { method: 'PATCH' });
  await refreshSmileys();
}

export async function rejectSmiley(id: string, reason: string): Promise<void> {
  await fetchJson(`/smileys/${id}/reject`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reason }),
  });
  await refreshSmileys();
}

export async function deleteSmiley(id: string): Promise<void> {
  await fetchJson(`/smileys/${id}`, { method: 'DELETE' });
  await refreshSmileys();
}

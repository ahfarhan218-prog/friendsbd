// utils/profileDiag.ts
// TEMP-DIAG (2026-12-07): TEMPORARY diagnostic for the live React #310
// profile crash. Three audits found no unguarded render in the profile
// code, and the live record is auth-gated with no working console — so
// this helper captures per-field TYPES (never values) of the profile
// record and the fetched lists, stores them on window + localStorage
// BEFORE the render that throws, and the ErrorBoundary fallback displays
// them as plain text. Types + key names ONLY — no secrets, no tokens,
// no passwords, no raw strings/numbers. REMOVE ALL OF THIS (grep
// TEMP-DIAG) before the real fix ships.

const LS_KEY = 'fbd_profile_diag';
const MAX_KEYS = 20;
const MAX_LINES_PER_SECTION = 160;
const MAX_TOTAL_LINES = 500;

// Last JSON written, so the render-body capture (which runs on every
// render) skips redundant localStorage writes when nothing changed.
let lastJson = '';

function describeValue(v: unknown, depth = 0): string {
  if (v === null) return 'null';
  if (v === undefined) return 'undefined';
  const t = typeof v;
  if (t !== 'object') return t; // string | number | boolean | function | ...
  if (Array.isArray(v)) {
    if (v.length === 0) return 'array[0] empty';
    if (depth >= 1) return `array[${v.length}]`;
    return `array[${v.length}] first: ${describeValue(v[0], depth + 1)}`;
  }
  // Plain object: key names only, never values. Key listing does not
  // recurse, so circular references are safe.
  const keys = Object.keys(v as Record<string, unknown>).slice(0, MAX_KEYS);
  return `object keys [${keys.join(', ')}]`;
}

// One record -> lines. Top-level field types, plus one level down for
// object fields and first array elements, so a nested object value
// (e.g. musicStatus.track holding an object) is visible.
export function describeRecord(obj: unknown): string[] {
  const lines: string[] = [];
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    lines.push(`(record): ${describeValue(obj)}`);
    return lines;
  }
  const rec = obj as Record<string, unknown>;
  for (const k of Object.keys(rec)) {
    if (lines.length >= MAX_LINES_PER_SECTION) { lines.push('... (truncated)'); break; }
    const v = rec[k];
    lines.push(`${k}: ${describeValue(v)}`);
    if (v !== null && typeof v === 'object' && !Array.isArray(v)) {
      for (const sk of Object.keys(v as Record<string, unknown>).slice(0, MAX_KEYS)) {
        if (lines.length >= MAX_LINES_PER_SECTION) break;
        lines.push(`${k}.${sk}: ${describeValue((v as Record<string, unknown>)[sk], 1)}`);
      }
    } else if (Array.isArray(v) && v.length > 0 && v[0] !== null && typeof v[0] === 'object' && !Array.isArray(v[0])) {
      for (const sk of Object.keys(v[0] as Record<string, unknown>).slice(0, MAX_KEYS)) {
        if (lines.length >= MAX_LINES_PER_SECTION) break;
        lines.push(`${k}[0].${sk}: ${describeValue((v[0] as Record<string, unknown>)[sk], 1)}`);
      }
    }
  }
  return lines;
}

// One fetched list -> lines: length + first element (types + keys).
export function describeList(arr: unknown): string[] {
  if (!Array.isArray(arr)) return [`(list): ${describeValue(arr)}`];
  const lines: string[] = [`(list): array[${arr.length}]`];
  if (arr.length > 0) {
    lines.push(`[0]: ${describeValue(arr[0])}`);
    if (arr[0] !== null && typeof arr[0] === 'object' && !Array.isArray(arr[0])) {
      for (const sk of Object.keys(arr[0] as Record<string, unknown>).slice(0, MAX_KEYS)) {
        lines.push(`[0].${sk}: ${describeValue((arr[0] as Record<string, unknown>)[sk], 1)}`);
      }
    }
  }
  return lines;
}

export interface StoredDiag {
  at: number;
  page: string;
  sections: Record<string, string[]>;
}

function readStored(): StoredDiag | null {
  try {
    const w = (typeof window !== 'undefined' ? (window as any).__profileDiag : null) as StoredDiag | null;
    if (w && w.sections) return w;
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(LS_KEY) : null;
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredDiag;
    if (parsed && parsed.sections) return parsed;
  } catch { /* TEMP-DIAG never throws */ }
  return null;
}

// Merge one labelled section into the stored snapshot (window +
// localStorage), so the raw pre-normalisation capture survives the
// later render-body capture overwriting its own sections. Never throws.
export function storeDiagSection(page: string, label: string, lines: string[]): void {
  try {
    const cur = readStored() || { at: Date.now(), page, sections: {} };
    cur.at = Date.now();
    cur.page = page;
    cur.sections[`${page} / ${label}`] = lines.slice(0, MAX_LINES_PER_SECTION);
    const json = JSON.stringify(cur);
    if (json === lastJson) return; // unchanged — skip the write
    lastJson = json;
    if (typeof window !== 'undefined') (window as any).__profileDiag = cur;
    if (typeof localStorage !== 'undefined') localStorage.setItem(LS_KEY, json);
  } catch { /* TEMP-DIAG never throws */ }
}

export function readDiag(): StoredDiag | null {
  try { return readStored(); } catch { return null; }
}

// Flatten the stored snapshot to display lines for the fallback card.
export function diagLines(diag: StoredDiag | null): string[] {
  if (!diag) return [];
  const out: string[] = [`captured ${new Date(diag.at).toISOString()} on ${diag.page}`];
  for (const label of Object.keys(diag.sections)) {
    out.push(`--- ${label} ---`);
    out.push(...diag.sections[label]);
    if (out.length > MAX_TOTAL_LINES) { out.push('... (truncated)'); break; }
  }
  return out;
}

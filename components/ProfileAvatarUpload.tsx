// Profile picture upload (2026-12-26): camera → choose photo →
// circle crop (drag + zoom) → preview → save. The browser resizes
// to 512×512 WebP (+128 thumbnail) BEFORE upload, and the file goes
// to ImgBB only — never Render's ephemeral disk, so the backend
// carries no image bytes/bandwidth. Missing ImgBB key = friendly
// error telling the user Admin must add VITE_IMGBB_API_KEY.
import React, { useEffect, useRef, useState } from 'react';
import { uploadProfilePicToImgBB, hasImgBBKey, IMGBB_NOT_CONFIGURED } from '../utils/imgbb';
import { defaultAvatarUrl, isPlaceholderAvatar, profileGenderTheme } from '../utils/defaultAvatar';

interface Props {
  open: boolean;
  gender?: string | null;
  currentAvatar?: string | null;
  onClose: () => void;
  /** Called with the saved ImgBB URLs after both uploads finish. */
  onSaved: (avatarUrl: string, thumbUrl: string) => Promise<void> | void;
  /** Called when the user removes their photo (gender default returns). */
  onRemoved: () => Promise<void> | void;
}

const VIEW = 260; // crop viewport px

const ProfileAvatarUpload: React.FC<Props> = ({ open, gender, currentAvatar, onClose, onSaved, onRemoved }) => {
  const theme = profileGenderTheme(gender);
  const fileRef = useRef<HTMLInputElement>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const [objectUrl, setObjectUrl] = useState('');
  const [natural, setNatural] = useState({ w: 0, h: 0 });
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const dragRef = useRef<{ sx: number; sy: number; ox: number; oy: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [stage, setStage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) {
      setObjectUrl(''); setZoom(1); setOffset({ x: 0, y: 0 });
      setBusy(false); setProgress(0); setStage(''); setError('');
    }
  }, [open]);
  useEffect(() => () => { if (objectUrl) URL.revokeObjectURL(objectUrl); }, [objectUrl]);

  if (!open) return null;
  const hasPhoto = !isPlaceholderAvatar(currentAvatar);

  const pick = (file?: File | null) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) { setError('Please choose an image file.'); return; }
    if (file.size > 10 * 1024 * 1024) { setError('Photo is too large. Maximum 10MB.'); return; }
    setError('');
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      imgRef.current = img;
      setNatural({ w: img.naturalWidth, h: img.naturalHeight });
      setZoom(1); setOffset({ x: 0, y: 0 });
      setObjectUrl(url);
    };
    img.onerror = () => setError('Could not read that photo. Try another one.');
    img.src = url;
  };

  // Display scale: image covers the square viewport, then zoom.
  const baseScale = natural.w && natural.h ? Math.max(VIEW / natural.w, VIEW / natural.h) : 1;
  const scale = baseScale * zoom;
  const dispW = natural.w * scale;
  const dispH = natural.h * scale;
  const clampOffset = (x: number, y: number) => ({
    x: Math.min(Math.max(x, VIEW - dispW), 0),
    y: Math.min(Math.max(y, VIEW - dispH), 0),
  });
  const pos = clampOffset((VIEW - dispW) / 2 + offset.x, (VIEW - dispH) / 2 + offset.y);

  const renderBlob = (size: number): Promise<Blob> => new Promise((resolve, reject) => {
    const img = imgRef.current;
    if (!img) { reject(new Error('No photo selected.')); return; }
    const canvas = document.createElement('canvas');
    canvas.width = size; canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) { reject(new Error('Canvas is not available.')); return; }
    // Source square matching the crop viewport.
    const srcSize = VIEW / scale;
    const srcX = -pos.x / scale;
    const srcY = -pos.y / scale;
    ctx.drawImage(img, srcX, srcY, srcSize, srcSize, 0, 0, size, size);
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('Could not prepare the photo.'))),
      'image/webp', 0.88,
    );
  });

  const save = async () => {
    if (!objectUrl || busy) return;
    if (!hasImgBBKey()) { setError(IMGBB_NOT_CONFIGURED); return; }
    setBusy(true); setError(''); setProgress(0);
    try {
      setStage('Preparing photo…');
      const main = await renderBlob(512);
      const thumb = await renderBlob(128);
      setStage('Uploading to ImgBB…');
      const avatarUrl = await uploadProfilePicToImgBB(main, (p) => setProgress(Math.round(p * 0.85)));
      const thumbUrl = await uploadProfilePicToImgBB(thumb, (p) => setProgress(85 + Math.round(p * 0.15)));
      setStage('Saving…');
      await onSaved(avatarUrl, thumbUrl);
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Upload failed. Please try again.');
    } finally {
      setBusy(false); setStage('');
    }
  };

  const remove = async () => {
    if (busy) return;
    setBusy(true); setError('');
    try {
      await onRemoved();
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Could not remove the photo.');
    } finally { setBusy(false); }
  };

  return (
    <div className="fixed inset-0 z-[130] flex items-end justify-center bg-slate-950/60 p-0 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label="Profile picture">
      <div className="w-full max-w-md rounded-t-3xl bg-white p-5 shadow-2xl sm:rounded-3xl">
        <div className="mb-1 flex items-center justify-between">
          <h2 className="text-base font-black text-slate-900">📷 Profile Picture</h2>
          <button onClick={onClose} disabled={busy} className="flex h-8 w-8 items-center justify-center rounded-full bg-slate-100 font-black text-slate-600 disabled:opacity-50" aria-label="Close">✕</button>
        </div>
        <p className="mb-4 text-xs font-semibold text-slate-500">
          Photo ImgBB-te save hobe, Gallery-teo jabe. Remove korle {theme.label} default avatar fire asbe.
        </p>

        <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ''; }} />

        {!objectUrl ? (
          <div className="flex flex-col items-center gap-4 py-2">
            <img src={hasPhoto ? String(currentAvatar) : defaultAvatarUrl(gender)} alt="" className="h-28 w-28 rounded-full object-cover shadow-lg" style={{ border: `3px solid ${theme.accent}` }} />
            <button onClick={() => fileRef.current?.click()} disabled={busy} className="w-full rounded-2xl px-4 py-3 text-sm font-black text-white disabled:opacity-50" style={{ background: theme.accent }}>
              🖼️ Choose Photo
            </button>
            {hasPhoto && (
              <button onClick={remove} disabled={busy} className="w-full rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-black text-red-600 disabled:opacity-50">
                🗑️ Remove Current Photo
              </button>
            )}
          </div>
        ) : (
          <div className="flex flex-col items-center gap-3">
            <div
              className="relative touch-none select-none overflow-hidden rounded-full shadow-lg"
              style={{ width: VIEW, height: VIEW, border: `3px solid ${theme.accent}`, cursor: 'grab' }}
              onPointerDown={(e) => { dragRef.current = { sx: e.clientX, sy: e.clientY, ox: offset.x, oy: offset.y }; (e.target as HTMLElement).setPointerCapture(e.pointerId); }}
              onPointerMove={(e) => { const d = dragRef.current; if (d) setOffset({ x: d.ox + (e.clientX - d.sx), y: d.oy + (e.clientY - d.sy) }); }}
              onPointerUp={() => { dragRef.current = null; }}
              onPointerCancel={() => { dragRef.current = null; }}
            >
              <img src={objectUrl} alt="" draggable={false} className="absolute max-w-none" style={{ width: dispW, height: dispH, left: pos.x, top: pos.y }} />
            </div>
            <label className="flex w-full items-center gap-3 text-xs font-black text-slate-600">
              Zoom
              <input type="range" min={1} max={3} step={0.01} value={zoom} disabled={busy} onChange={(e) => setZoom(Number(e.target.value))} className="flex-1" style={{ accentColor: theme.accent }} />
            </label>
            <p className="text-[11px] font-semibold text-slate-400">Drag kore position thik koro</p>
            <div className="flex w-full gap-2">
              <button onClick={() => fileRef.current?.click()} disabled={busy} className="flex-1 rounded-2xl border px-4 py-3 text-sm font-black disabled:opacity-50" style={{ borderColor: theme.border, color: theme.accentDark, background: theme.soft }}>
                Change
              </button>
              <button onClick={save} disabled={busy} className="flex-[2] rounded-2xl px-4 py-3 text-sm font-black text-white disabled:opacity-60" style={{ background: theme.accent }}>
                {busy ? `${stage || 'Uploading…'} ${progress}%` : '✅ Save Photo'}
              </button>
            </div>
            {busy && (
              <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                <div className="h-full rounded-full transition-all" style={{ width: `${progress}%`, background: theme.accent }} />
              </div>
            )}
          </div>
        )}

        {error && <p className="mt-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-bold text-red-600">{error}</p>}
        {!hasImgBBKey() && !error && (
          <p className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-700">{IMGBB_NOT_CONFIGURED}</p>
        )}
      </div>
    </div>
  );
};

export default ProfileAvatarUpload;

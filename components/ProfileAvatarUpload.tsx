// Profile picture upload (2026-12-26): camera → choose photo →
// circle crop (drag + zoom) → preview → save. The browser resizes
// to 512×512 WebP (+128 thumbnail) BEFORE upload, and the file goes
// to ImgBB only — never Render's ephemeral disk, so the backend
// carries no image bytes/bandwidth. Missing ImgBB key = friendly
// error telling the user Admin must add VITE_IMGBB_API_KEY.
import React, { useEffect, useRef, useState } from 'react';
import { uploadProfilePicToImgBB, hasImgBBKey, IMGBB_NOT_CONFIGURED } from '../utils/imgbb';
import { avatarCandidates, defaultAvatarUrl, profileGenderTheme } from '../utils/defaultAvatar';

interface Props {
  open: boolean;
  gender?: string | null;
  currentAvatar?: string | null;
  fallbackAvatars?: Array<string | null | undefined>;
  onClose: () => void;
  /** Called with the saved ImgBB URLs after both uploads finish. */
  onSaved: (avatarUrl: string, thumbUrl: string) => Promise<void> | void;
  /** Called when the user removes their photo (gender default returns). */
  onRemoved: () => Promise<void> | void;
}

const VIEW = 260; // crop viewport px

const ProfileAvatarUpload: React.FC<Props> = ({ open, gender, currentAvatar, fallbackAvatars, onClose, onSaved, onRemoved }) => {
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
  const realAvatars = avatarCandidates(currentAvatar || undefined, ...(fallbackAvatars || []));
  const hasPhoto = realAvatars.length > 0;
  const displayAvatar = realAvatars[0] || defaultAvatarUrl(gender);

  const loadImage = (src: string): Promise<HTMLImageElement> => new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => (img.naturalWidth && img.naturalHeight ? resolve(img) : reject(new Error('empty image')));
    img.onerror = () => reject(new Error('image decode failed'));
    img.src = src;
    if (typeof img.decode === 'function') img.decode().catch(() => { /* onload/onerror decides */ });
  });

  // Robust decode chain (2026-12-26 live WebP failure): some mobile
  // browsers reject a valid WebP through <img> + object URL yet decode
  // it through createImageBitmap. Try bitmap → canvas-normalized
  // WebP/PNG first, then object URL, then FileReader data URL.
  const decodePhoto = async (file: File): Promise<{ img: HTMLImageElement; url: string }> => {
    if (typeof createImageBitmap === 'function') {
      try {
        const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' } as ImageBitmapOptions);
        try {
          const maxSide = 1600;
          const ratio = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(bitmap.width * ratio));
          canvas.height = Math.max(1, Math.round(bitmap.height * ratio));
          const ctx = canvas.getContext('2d');
          if (!ctx) throw new Error('canvas unavailable');
          ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
          const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', 0.92))
            || await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
          if (!blob) throw new Error('canvas export failed');
          const url = URL.createObjectURL(blob);
          try { return { img: await loadImage(url), url }; }
          catch (e) { URL.revokeObjectURL(url); throw e; }
        } finally { bitmap.close?.(); }
      } catch { /* fall through to the next decoder */ }
    }
    const objectUrl = URL.createObjectURL(file);
    try { return { img: await loadImage(objectUrl), url: objectUrl }; }
    catch { URL.revokeObjectURL(objectUrl); }
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('file read failed'));
      reader.readAsDataURL(file);
    });
    return { img: await loadImage(dataUrl), url: dataUrl };
  };

  const pick = async (file?: File | null) => {
    if (!file || busy) return;
    const supported = /^(image\/(jpeg|png|webp|gif|bmp|avif))$/i.test(file.type)
      || /\.(jpe?g|png|webp|gif|bmp|avif)$/i.test(file.name);
    if (!supported) { setError('Please choose a JPG, PNG, WebP, GIF, BMP or AVIF image.'); return; }
    if (file.size > 10 * 1024 * 1024) { setError('Photo is too large. Maximum 10MB.'); return; }
    setError(''); setBusy(true); setStage('Reading photo…');
    try {
      const { img, url } = await decodePhoto(file);
      imgRef.current = img;
      setNatural({ w: img.naturalWidth, h: img.naturalHeight });
      setZoom(1); setOffset({ x: 0, y: 0 });
      setObjectUrl(url);
    } catch {
      setError('Could not read that photo. Please choose a JPG, PNG or WebP image and try again.');
    } finally { setBusy(false); setStage(''); }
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
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else canvas.toBlob((fallback) => (fallback ? resolve(fallback) : reject(new Error('Could not prepare the photo.'))), 'image/jpeg', 0.9);
    }, 'image/webp', 0.88);
  });

  const save = async () => {
    if (!objectUrl || busy) return;
    if (!hasImgBBKey()) { setError(IMGBB_NOT_CONFIGURED); return; }
    setBusy(true); setError(''); setProgress(0);
    try {
      setStage('Preparing photo…');
      const main = await renderBlob(512);
      const thumb = await renderBlob(128);
      setStage('Uploading photo…');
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
          Your photo will be added to the Gallery. Removing it restores the {theme.label} default avatar.
        </p>

        <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp,image/gif,image/bmp,image/avif,.jpg,.jpeg,.png,.webp,.gif,.bmp,.avif" hidden onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ''; }} />

        {!objectUrl ? (
          <div className="flex flex-col items-center gap-4 py-2">
            <img src={displayAvatar} alt="" className="h-28 w-28 rounded-full object-cover shadow-lg" style={{ border: `3px solid ${theme.accent}` }} />
            <button onClick={() => fileRef.current?.click()} disabled={busy} className="w-full rounded-2xl px-4 py-3 text-sm font-black text-white disabled:opacity-50" style={{ background: theme.accent }}>
              {busy ? 'Reading photo…' : '🖼️ Choose Photo'}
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
            <p className="text-[11px] font-semibold text-slate-400">Drag to position your photo</p>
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

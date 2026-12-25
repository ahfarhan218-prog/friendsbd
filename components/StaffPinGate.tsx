// Staff PIN gate screen (2026-12-22).
//
// Wraps every Admin / Moderator Tools page (App.tsx protectAdmin /
// protectStaff). On mount it asks the server for the PIN status:
//   • already unlocked (valid unlock token) → render the tools
//   • admin with no PIN yet → bootstrap form (set first PIN)
//   • moderator with no PIN → "ask an admin" message (admins set the
//     initial PIN; moderators cannot set their own first PIN)
//   • locked (5 wrong attempts) → locked message with retry time
//   • otherwise → PIN entry
// The server enforces the same gate on every staff tool API
// (middleware/admin.js), so bypassing this screen gains nothing.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  StaffPinStatus,
  StaffPinError,
  fetchStaffPinStatus,
  verifyStaffPin,
  bootstrapStaffPin,
  isValidPinFormat,
  clearStaffPinUnlock,
} from '../services/staffPin';

export const PinInput: React.FC<{
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  autoFocus?: boolean;
  disabled?: boolean;
  onEnter?: () => void;
}> = ({ value, onChange, placeholder = 'PIN (4-6 digits)', autoFocus, disabled, onEnter }) => (
  <input
    type="password"
    inputMode="numeric"
    autoComplete="off"
    pattern="[0-9]*"
    maxLength={6}
    value={value}
    disabled={disabled}
    autoFocus={autoFocus}
    onChange={(e) => onChange(e.target.value.replace(/[^0-9]/g, '').slice(0, 6))}
    onKeyDown={(e) => { if (e.key === 'Enter' && onEnter) onEnter(); }}
    placeholder={placeholder}
    aria-label={placeholder}
    className="w-full text-center tracking-[0.5em] text-xl font-black bg-[#f0f7ff] border border-[#cfe0f5] rounded-xl px-3 py-3 text-[#1e3a8a] placeholder:text-slate-400 placeholder:tracking-normal placeholder:text-sm placeholder:font-bold outline-none focus:border-[#2563eb] disabled:opacity-50"
  />
);

function minutesLeft(lockUntil: number | null): number {
  if (!lockUntil) return 15;
  return Math.max(1, Math.ceil((lockUntil - Date.now()) / 60000));
}

const StaffPinGate: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const navigate = useNavigate();
  const [status, setStatus] = useState<StaffPinStatus | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [pin, setPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const s = await fetchStaffPinStatus();
      if (!s.unlocked) clearStaffPinUnlock();
      setStatus(s);
    } catch (err: any) {
      setLoadError(err?.message || 'Could not check Staff PIN status.');
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  if (status?.unlocked) return <>{children}</>;

  const submit = async () => {
    if (!status || busy) return;
    setError(null);
    if (!isValidPinFormat(pin)) {
      setError('PIN must be 4 to 6 digits.');
      return;
    }
    if (status.canBootstrap && pin !== confirmPin) {
      setError('PIN and confirm PIN do not match.');
      return;
    }
    setBusy(true);
    try {
      const next = status.canBootstrap
        ? await bootstrapStaffPin(pin)
        : await verifyStaffPin(pin);
      setPin('');
      setConfirmPin('');
      setStatus({ ...next, unlocked: true });
    } catch (err: any) {
      setPin('');
      if (err instanceof StaffPinError && err.code === 'STAFF_PIN_LOCKED') {
        setStatus((s) => (s ? { ...s, locked: true, lockUntil: err.lockUntil ?? null } : s));
      }
      setError(err?.message || 'PIN check failed. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#f0f7ff] flex items-start sm:items-center justify-center px-4 pt-10 pb-32 sm:pb-10">
      <div className="w-full max-w-sm bg-white border border-[#cfe0f5] rounded-3xl shadow-lg shadow-blue-200/50 p-6 text-center">
        <div className="w-16 h-16 mx-auto rounded-2xl bg-gradient-to-br from-[#1e3a8a] to-[#2563eb] flex items-center justify-center text-3xl" aria-hidden="true">
          🔐
        </div>
        <h1 className="mt-4 text-xl font-black text-[#1e3a8a] tracking-tight">Staff PIN Required</h1>
        <p className="mt-1 text-sm text-slate-500 font-medium">
          Admin / Moderator Tools are protected with a Staff PIN.
        </p>

        {!status && !loadError && (
          <p className="mt-6 text-sm font-black text-slate-500 animate-pulse">CHECKING PIN STATUS…</p>
        )}

        {loadError && (
          <div className="mt-5 space-y-3">
            <p className="text-sm font-bold text-red-600">{loadError}</p>
            <button
              type="button"
              onClick={load}
              className="w-full py-3 rounded-xl bg-[#2563eb] hover:bg-blue-700 text-white font-black text-sm min-h-[48px]"
            >
              Try Again
            </button>
          </div>
        )}

        {status && !status.hasPin && !status.canBootstrap && (
          <div className="mt-5 space-y-3">
            <p className="text-sm font-bold text-slate-700">
              No Staff PIN has been set for your account yet.
            </p>
            <p className="text-sm text-slate-500 font-medium">
              Ask an admin to set your PIN from Admin Panel → System &amp; Security → Staff PIN.
              After that, you can change it yourself in Moderator Tools.
            </p>
          </div>
        )}

        {status && status.locked && (
          <div className="mt-5 space-y-3">
            <p className="text-sm font-bold text-red-600">
              Too many wrong PIN attempts. Staff PIN is locked.
            </p>
            <p className="text-sm text-slate-500 font-medium">
              Please try again in about {minutesLeft(status.lockUntil)} minute
              {minutesLeft(status.lockUntil) === 1 ? '' : 's'}, or ask an admin to reset your PIN.
            </p>
            <button
              type="button"
              onClick={load}
              className="w-full py-3 rounded-xl bg-white border border-[#cfe0f5] text-[#1e3a8a] font-black text-sm min-h-[48px]"
            >
              Check Again
            </button>
          </div>
        )}

        {status && !status.locked && (status.hasPin || status.canBootstrap) && (
          <div className="mt-5 space-y-3">
            {status.canBootstrap && (
              <p className="text-sm text-slate-600 font-medium">
                Welcome! Set your first Staff PIN (4-6 digits). You will enter it
                every time you open Admin / Moderator Tools.
              </p>
            )}
            <PinInput
              value={pin}
              onChange={setPin}
              autoFocus
              disabled={busy}
              placeholder={status.canBootstrap ? 'New PIN (4-6 digits)' : 'Enter your PIN'}
              onEnter={submit}
            />
            {status.canBootstrap && (
              <PinInput
                value={confirmPin}
                onChange={setConfirmPin}
                disabled={busy}
                placeholder="Confirm PIN"
                onEnter={submit}
              />
            )}
            {error && <p className="text-sm font-bold text-red-600">{error}</p>}
            <button
              type="button"
              onClick={submit}
              disabled={busy || pin.length < 4}
              className="w-full py-3 rounded-xl bg-[#2563eb] hover:bg-blue-700 text-white font-black text-sm min-h-[48px] disabled:opacity-40"
            >
              {busy ? 'Checking…' : status.canBootstrap ? 'Set PIN & Unlock Tools' : 'Unlock Tools'}
            </button>
            {status.hasPin && (
              <p className="text-xs text-slate-400 font-medium">
                Forgot your PIN? Ask an admin to reset it.
                5 wrong attempts lock PIN entry for 15 minutes.
              </p>
            )}
          </div>
        )}

        <button
          type="button"
          onClick={() => navigate('/home')}
          className="mt-5 text-sm font-black text-[#2563eb] uppercase tracking-widest"
        >
          ← Back to Home
        </button>
      </div>
    </div>
  );
};

export default StaffPinGate;

// ── Inline PIN unlock for staff actions on member pages ─────────────
// Quiz / Tournament pages are member-visible; only staff actions
// (Add / Edit / Close / Winner …) need the PIN. When such an action
// fails with a Staff PIN code, the page opens this modal in place —
// no toast, no redirect — and retries the same action after unlock.
export function isStaffPinRequiredError(err: any): boolean {
  return !!err && (
    err.code === 'STAFF_PIN_REQUIRED'
    || err.code === 'STAFF_PIN_NOT_SET'
    || err.code === 'STAFF_PIN_LOCKED'
  );
}

export const StaffPinUnlockModal: React.FC<{
  onClose: () => void;
  onUnlocked: () => void;
}> = ({ onClose, onUnlocked }) => {
  const [status, setStatus] = useState<StaffPinStatus | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [pin, setPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const autoUnlocked = useRef(false);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const s = await fetchStaffPinStatus();
      if (!s.unlocked) clearStaffPinUnlock();
      setStatus(s);
      // Already unlocked (e.g. token refreshed elsewhere): retry now.
      if (s.unlocked && !autoUnlocked.current) {
        autoUnlocked.current = true;
        onUnlocked();
      }
    } catch (err: any) {
      setLoadError(err?.message || 'Could not check Staff PIN status.');
    }
  }, [onUnlocked]);

  useEffect(() => { load(); }, [load]);

  const submit = async () => {
    if (!status || busy) return;
    setError(null);
    if (!isValidPinFormat(pin)) { setError('PIN must be 4 to 6 digits.'); return; }
    if (status.canBootstrap && pin !== confirmPin) {
      setError('PIN and confirm PIN do not match.');
      return;
    }
    setBusy(true);
    try {
      if (status.canBootstrap) await bootstrapStaffPin(pin);
      else await verifyStaffPin(pin);
      setPin(''); setConfirmPin('');
      onUnlocked();
    } catch (err: any) {
      setPin('');
      if (err instanceof StaffPinError && err.code === 'STAFF_PIN_LOCKED') {
        setStatus((s) => (s ? { ...s, locked: true, lockUntil: err.lockUntil ?? null } : s));
      }
      setError(err?.message || 'PIN check failed. Please try again.');
    } finally { setBusy(false); }
  };

  return (
    <div className="fixed inset-0 z-[140] bg-[#1e3a8a]/60 flex items-end sm:items-center justify-center p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]" onClick={onClose}>
      <div className="bg-white rounded-3xl w-full max-w-sm max-h-[calc(100dvh-1.5rem)] overflow-y-auto p-6 text-center shadow-xl" onClick={e => e.stopPropagation()}>
        <div className="w-14 h-14 mx-auto rounded-2xl bg-gradient-to-br from-[#1e3a8a] to-[#2563eb] flex items-center justify-center text-2xl" aria-hidden="true">🔐</div>
        <h2 className="mt-3 text-lg font-black text-[#1e3a8a]">Enter your Staff PIN</h2>
        <p className="mt-1 text-sm text-slate-500 font-medium">
          This staff action needs your PIN. Unlock here and it will continue automatically.
        </p>

        {!status && !loadError && (
          <p className="mt-5 text-sm font-black text-slate-500 animate-pulse">CHECKING PIN STATUS…</p>
        )}
        {loadError && (
          <div className="mt-5 space-y-3">
            <p className="text-sm font-bold text-red-600">{loadError}</p>
            <button type="button" onClick={load} className="w-full py-3 rounded-xl bg-[#2563eb] text-white font-black text-sm min-h-[48px]">Try Again</button>
          </div>
        )}
        {status && !status.hasPin && !status.canBootstrap && (
          <p className="mt-5 text-sm font-bold text-slate-600">
            No Staff PIN has been set for your account yet. Ask an admin to set your PIN from
            Admin Panel → System &amp; Security → Staff PIN.
          </p>
        )}
        {status && status.locked && (
          <div className="mt-5 space-y-3">
            <p className="text-sm font-bold text-red-600">Too many wrong PIN attempts. Staff PIN is locked.</p>
            <p className="text-sm text-slate-500 font-medium">
              Try again in about {minutesLeft(status.lockUntil)} minute{minutesLeft(status.lockUntil) === 1 ? '' : 's'}, or ask an admin to reset your PIN.
            </p>
            <button type="button" onClick={load} className="w-full py-3 rounded-xl bg-white border border-[#cfe0f5] text-[#1e3a8a] font-black text-sm min-h-[48px]">Check Again</button>
          </div>
        )}
        {status && !status.locked && (status.hasPin || status.canBootstrap) && (
          <div className="mt-5 space-y-3">
            {status.canBootstrap && (
              <p className="text-sm text-slate-600 font-medium">Set your first Staff PIN (4-6 digits) to continue.</p>
            )}
            <PinInput value={pin} onChange={setPin} autoFocus disabled={busy}
              placeholder={status.canBootstrap ? 'New PIN (4-6 digits)' : 'Enter your PIN'} onEnter={submit} />
            {status.canBootstrap && (
              <PinInput value={confirmPin} onChange={setConfirmPin} disabled={busy} placeholder="Confirm PIN" onEnter={submit} />
            )}
            {error && <p className="text-sm font-bold text-red-600">{error}</p>}
            <button type="button" onClick={submit} disabled={busy || pin.length < 4}
              className="w-full py-3 rounded-xl bg-[#2563eb] hover:bg-blue-700 text-white font-black text-sm min-h-[48px] disabled:opacity-40">
              {busy ? 'Checking…' : status.canBootstrap ? 'Set PIN & Continue' : 'Unlock & Continue'}
            </button>
          </div>
        )}
        <button type="button" onClick={onClose} className="mt-4 text-sm font-black text-slate-500 uppercase tracking-widest">Cancel</button>
      </div>
    </div>
  );
};

// Wrap a staff action: run it; if the server asks for the Staff PIN,
// open the inline PIN modal and retry the exact same action after
// unlock. Non-PIN errors are rethrown for the caller to toast.
export function useStaffPinAction() {
  const [pending, setPending] = useState<null | (() => Promise<void>)>(null);

  const runWithPin = useCallback(async (action: () => Promise<void>) => {
    try {
      await action();
    } catch (err: any) {
      if (isStaffPinRequiredError(err)) {
        setPending(() => action);
        return;
      }
      throw err;
    }
  }, []);

  const onUnlocked = useCallback(() => {
    const action = pending;
    setPending(null);
    if (action) {
      // Retry once; a second PIN failure reopens the modal via runWithPin.
      runWithPin(action).catch(() => { /* caller already toasted */ });
    }
  }, [pending, runWithPin]);

  const pinModal = pending ? (
    <StaffPinUnlockModal onClose={() => setPending(null)} onUnlocked={onUnlocked} />
  ) : null;

  return { runWithPin, pinModal };
}

// Staff PIN management UI (2026-12-22).
//
// StaffPinManager: Admin Panel → System & Security. Lists every admin
// and moderator with their PIN state (set / not set / locked — never
// the PIN or its hash) and lets the PIN-unlocked admin set an initial
// PIN or reset a forgotten one. The member is notified in-app; the
// admin tells them the PIN privately and they can change it themselves.
//
// StaffPinSelfService: change-own-PIN (old PIN required) + Lock Tools,
// used in Moderator Tools and inside the manager.
import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import Avatar from './Avatar';
import { PinInput } from './StaffPinGate';
import {
  StaffPinStaffRow,
  fetchStaffPinStaff,
  adminSetStaffPin,
  changeStaffPin,
  lockStaffPin,
  isValidPinFormat,
} from '../services/staffPin';

export const StaffPinSelfService: React.FC<{ onMessage?: (msg: string) => void }> = ({ onMessage }) => {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [oldPin, setOldPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setError(null);
    if (!isValidPinFormat(oldPin) || !isValidPinFormat(newPin)) {
      setError('PIN must be 4 to 6 digits.');
      return;
    }
    if (newPin !== confirmPin) {
      setError('New PIN and confirm PIN do not match.');
      return;
    }
    setBusy(true);
    try {
      await changeStaffPin(oldPin, newPin);
      setOldPin('');
      setNewPin('');
      setConfirmPin('');
      setOpen(false);
      onMessage?.('✅ Staff PIN changed. Use the new PIN next time you unlock tools.');
    } catch (err: any) {
      setError(err?.message || 'Could not change PIN.');
    } finally {
      setBusy(false);
    }
  };

  const lock = async () => {
    await lockStaffPin().catch(() => {});
    navigate('/home');
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="px-3 py-2 rounded-xl bg-white border border-[#cfe0f5] text-slate-700 font-black text-xs uppercase tracking-wider min-h-[40px] shadow-sm"
        >
          🔐 Change My PIN
        </button>
        <button
          type="button"
          onClick={lock}
          className="px-3 py-2 rounded-xl bg-white border border-[#cfe0f5] text-slate-700 font-black text-xs uppercase tracking-wider min-h-[40px] shadow-sm"
        >
          🔒 Lock Tools
        </button>
      </div>
      {open && (
        <div className="bg-white border border-[#cfe0f5] rounded-2xl p-4 shadow-sm space-y-3 max-w-sm">
          <p className="text-sm font-black text-[#1e3a8a]">Change Staff PIN</p>
          <PinInput value={oldPin} onChange={setOldPin} placeholder="Old PIN" disabled={busy} />
          <PinInput value={newPin} onChange={setNewPin} placeholder="New PIN (4-6 digits)" disabled={busy} />
          <PinInput value={confirmPin} onChange={setConfirmPin} placeholder="Confirm new PIN" disabled={busy} onEnter={submit} />
          {error && <p className="text-sm font-bold text-red-600">{error}</p>}
          <button
            type="button"
            onClick={submit}
            disabled={busy || oldPin.length < 4 || newPin.length < 4}
            className="w-full py-3 rounded-xl bg-[#2563eb] hover:bg-blue-700 text-white font-black text-sm min-h-[48px] disabled:opacity-40"
          >
            {busy ? 'Saving…' : 'Change PIN'}
          </button>
        </div>
      )}
    </div>
  );
};

const StaffPinManager: React.FC<{ onMessage?: (msg: string) => void }> = ({ onMessage }) => {
  const [staff, setStaff] = useState<StaffPinStaffRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [pin, setPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      setStaff(await fetchStaffPinStaff());
    } catch (err: any) {
      setLoadError(err?.message || 'Could not load staff PIN list.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const submit = async (row: StaffPinStaffRow) => {
    setError(null);
    if (!isValidPinFormat(pin)) {
      setError('PIN must be 4 to 6 digits.');
      return;
    }
    if (pin !== confirmPin) {
      setError('PIN and confirm PIN do not match.');
      return;
    }
    setBusy(true);
    try {
      const { reset } = await adminSetStaffPin(row.id, pin);
      setPin('');
      setConfirmPin('');
      setEditingId(null);
      onMessage?.(
        reset
          ? `✅ Staff PIN reset for @${row.username}. Tell them the new PIN privately.`
          : `✅ Staff PIN set for @${row.username}. Tell them the PIN privately — they can change it in Moderator Tools.`
      );
      await load();
    } catch (err: any) {
      setError(err?.message || 'Could not save PIN.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <p className="text-xs text-slate-500 font-medium">
        Every admin and moderator needs a Staff PIN (4-6 digits) to open Admin / Moderator
        Tools. Set each member&apos;s first PIN here and tell it to them privately — they can
        change it themselves. If someone forgets their PIN, reset it here. 5 wrong attempts
        lock PIN entry for 15 minutes.
      </p>
      <StaffPinSelfService onMessage={onMessage} />
      {loading && <p className="text-sm font-black text-slate-500 animate-pulse">LOADING STAFF…</p>}
      {loadError && (
        <div className="space-y-2">
          <p className="text-sm font-bold text-red-600">{loadError}</p>
          <button
            type="button"
            onClick={load}
            className="px-4 py-2.5 rounded-xl bg-[#2563eb] text-white font-black text-xs uppercase tracking-widest min-h-[40px]"
          >
            Try Again
          </button>
        </div>
      )}
      {!loading && !loadError && (
        <div className="space-y-2 max-h-[32rem] overflow-y-auto">
          {staff.map((row) => (
            <div key={row.id} className="p-2.5 bg-[#f0f7ff] rounded-xl border border-[#cfe0f5]">
              <div className="flex flex-wrap items-center gap-2">
                <Avatar src={row.avatar} name={row.name} className="w-8 h-8 rounded-lg object-cover shrink-0" />
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-black text-slate-900 truncate">
                    {row.name} <span className="text-slate-500 font-bold">@{row.username}</span>
                  </p>
                  <p className="text-xs text-slate-500 font-medium">
                    {row.role === 'admin' ? 'Admin' : 'Moderator'} ·{' '}
                    {row.locked ? (
                      <span className="text-red-600 font-black">PIN locked (too many wrong attempts)</span>
                    ) : row.hasPin ? (
                      <span className="text-emerald-600 font-black">PIN set</span>
                    ) : (
                      <span className="text-amber-600 font-black">No PIN yet — cannot open tools</span>
                    )}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setEditingId(editingId === row.id ? null : row.id);
                    setPin('');
                    setConfirmPin('');
                    setError(null);
                  }}
                  className="px-3 py-2 rounded-xl bg-white border border-[#cfe0f5] text-[#1e3a8a] font-black text-xs uppercase tracking-wider min-h-[40px]"
                >
                  {row.hasPin ? 'Reset PIN' : 'Set PIN'}
                </button>
              </div>
              {editingId === row.id && (
                <div className="mt-3 space-y-2 max-w-sm">
                  <PinInput
                    value={pin}
                    onChange={setPin}
                    placeholder={row.hasPin ? 'New PIN (4-6 digits)' : 'PIN (4-6 digits)'}
                    disabled={busy}
                    autoFocus
                  />
                  <PinInput
                    value={confirmPin}
                    onChange={setConfirmPin}
                    placeholder="Confirm PIN"
                    disabled={busy}
                    onEnter={() => submit(row)}
                  />
                  {error && <p className="text-sm font-bold text-red-600">{error}</p>}
                  <button
                    type="button"
                    onClick={() => submit(row)}
                    disabled={busy || pin.length < 4}
                    className="w-full py-3 rounded-xl bg-[#2563eb] hover:bg-blue-700 text-white font-black text-sm min-h-[48px] disabled:opacity-40"
                  >
                    {busy ? 'Saving…' : row.hasPin ? `Reset PIN for @${row.username}` : `Set PIN for @${row.username}`}
                  </button>
                </div>
              )}
            </div>
          ))}
          {staff.length === 0 && (
            <p className="text-sm text-slate-500 text-center py-3">No staff users found.</p>
          )}
        </div>
      )}
    </div>
  );
};

export default StaffPinManager;

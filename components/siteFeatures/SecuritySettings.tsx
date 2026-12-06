import React, { useState, useEffect } from 'react';
import { twoFactorApi, usernameChangeApi, sfErr, sfFetch, sessionUser } from '../../services/siteFeatures';

// Settings → Security: 2FA (TOTP), login alerts, server username change.
// 2FA secrets are shown once at setup; backup codes are shown once after
// verify and must be saved by the user — they are never stored locally.
// Username change costs 500 points, max once a month (server-enforced).

const SecuritySettings: React.FC = () => {
  const [user, setUser] = useState<any>(() => sessionUser());
  const [setup, setSetup] = useState<{ secret: string; otpauthUrl: string; qrData?: string } | null>(null);
  const [code, setCode] = useState('');
  const [backupCodes, setBackupCodes] = useState<string[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [alerts, setAlerts] = useState<any[]>([]);
  const [alertsLoading, setAlertsLoading] = useState(true);
  const [newUsername, setNewUsername] = useState('');

  const twoFactorOn = !!user?.twoFactorEnabled;

  useEffect(() => {
    // Login alerts = LOGIN_ALERT notifications on this account.
    const load = async () => {
      if (!user?.id) { setAlertsLoading(false); return; }
      try {
        const notifs = await sfFetch<any[]>(`/notifications/${user.id}`);
        setAlerts((Array.isArray(notifs) ? notifs : []).filter(n => n.type === 'LOGIN_ALERT'));
      } catch {
        setAlerts([]);
      } finally {
        setAlertsLoading(false);
      }
    };
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const syncUser = (patch: any) => {
    const s = JSON.parse(localStorage.getItem('user_session') || '{}');
    const next = { ...s, ...patch };
    localStorage.setItem('user_session', JSON.stringify(next));
    setUser(next);
    window.dispatchEvent(new Event('storage'));
  };

  const startSetup = async () => {
    setBusy('setup');
    setErr('');
    try {
      const res = await twoFactorApi.setup();
      setSetup(res);
    } catch (e: any) { setErr(sfErr(e)); } finally { setBusy(null); }
  };

  const verifySetup = async () => {
    if (!/^\d{6}$/.test(code.trim())) { setErr('Enter the 6-digit code from your authenticator app.'); return; }
    setBusy('verify');
    setErr('');
    try {
      const res = await twoFactorApi.verify(code.trim());
      setBackupCodes(res.backupCodes || []);
      setSetup(null);
      setCode('');
      syncUser({ twoFactorEnabled: true });
      setMsg('Two-factor authentication is ON. Save your backup codes — they are shown only once.');
    } catch (e: any) { setErr(sfErr(e)); } finally { setBusy(null); }
  };

  const disable2fa = async () => {
    if (!/^\d{6}$/.test(code.trim())) { setErr('Enter a 6-digit code to disable 2FA.'); return; }
    setBusy('disable');
    setErr('');
    try {
      await twoFactorApi.disable(code.trim());
      setCode('');
      syncUser({ twoFactorEnabled: false });
      setMsg('Two-factor authentication is OFF.');
    } catch (e: any) { setErr(sfErr(e)); } finally { setBusy(null); }
  };

  const regenerateCodes = async () => {
    setBusy('regen');
    setErr('');
    try {
      const res = await twoFactorApi.regenerateBackupCodes();
      setBackupCodes(res.backupCodes || []);
      setMsg('New backup codes generated — the old ones no longer work. Save these now.');
    } catch (e: any) { setErr(sfErr(e)); } finally { setBusy(null); }
  };

  const changeUsername = async () => {
    if (!/^[a-zA-Z0-9_]{3,20}$/.test(newUsername.trim())) {
      setErr('Username must be 3–20 characters, letters, numbers and _ only.');
      return;
    }
    setBusy('username');
    setErr('');
    try {
      const res: any = await usernameChangeApi.change(newUsername.trim());
      setMsg(`Username changed to @${newUsername.trim()} (500 points).`);
      setNewUsername('');
      if (res && typeof res === 'object') {
        const patch: any = { username: newUsername.trim() };
        if (typeof res.points === 'number') patch.points = res.points;
        if (res.usernameChangedAt) patch.usernameChangedAt = res.usernameChangedAt;
        syncUser(patch);
      }
    } catch (e: any) { setErr(sfErr(e)); } finally { setBusy(null); }
  };

  const inputCls = 'w-full bg-white border border-[#cfe0f5] rounded-xl px-4 py-3 min-h-[44px] text-sm outline-none focus:border-[#2563eb]';

  return (
    <div className="p-4 sm:p-5 space-y-5">
      {msg && <p className="text-sm font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2">{msg}</p>}
      {err && <p className="text-sm font-bold text-red-600 bg-red-50 border border-red-200 rounded-xl px-3 py-2">{err}</p>}

      {/* ── 2FA ── */}
      <div>
        <p className="text-sm font-black text-slate-700">🔐 Two-Factor Authentication</p>
        <p className="text-xs text-slate-500 mt-0.5">An authenticator app code is required at login once enabled.</p>
        <div className="mt-3 space-y-3">
          {twoFactorOn ? (
            <>
              <p className="text-sm font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2">✓ 2FA is ON for this account.</p>
              <div className="flex flex-wrap gap-2">
                <button onClick={regenerateCodes} disabled={busy !== null} className="px-4 py-2.5 min-h-[44px] bg-white text-slate-600 font-black text-sm rounded-xl border border-[#cfe0f5] disabled:opacity-50">
                  {busy === 'regen' ? '…' : 'Regenerate backup codes'}
                </button>
              </div>
              <div className="flex flex-wrap gap-2">
                <input value={code} onChange={e => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" placeholder="6-digit code to disable"
                  className={inputCls + ' flex-1 min-w-[160px]'} />
                <button onClick={disable2fa} disabled={busy !== null || code.length !== 6} className="px-4 py-2.5 min-h-[44px] bg-white text-rose-600 font-black text-sm rounded-xl border border-rose-200 disabled:opacity-50">
                  {busy === 'disable' ? '…' : 'Disable 2FA'}
                </button>
              </div>
            </>
          ) : setup ? (
            <>
              <p className="text-sm text-slate-600">Scan or enter this into your authenticator app (Google Authenticator, Authy, …):</p>
              <div className="bg-[#f0f7ff] border border-[#cfe0f5] rounded-xl p-3 break-all">
                <p className="text-xs font-bold text-slate-500 uppercase tracking-wider">Secret</p>
                <p className="text-sm font-mono font-black text-slate-900 mt-1">{setup.secret}</p>
                <p className="text-xs font-bold text-slate-500 uppercase tracking-wider mt-3">Setup URL</p>
                <p className="text-xs font-mono text-slate-700 mt-1 break-all">{setup.otpauthUrl}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <input value={code} onChange={e => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" placeholder="6-digit code from the app"
                  className={inputCls + ' flex-1 min-w-[160px]'} />
                <button onClick={verifySetup} disabled={busy !== null || code.length !== 6} className="px-5 py-2.5 min-h-[44px] bg-[#2563eb] text-white font-black text-sm rounded-xl disabled:opacity-50">
                  {busy === 'verify' ? 'Verifying…' : 'Verify & Enable'}
                </button>
              </div>
              <button onClick={() => setSetup(null)} className="text-sm font-bold text-slate-500">Cancel setup</button>
            </>
          ) : (
            <button onClick={startSetup} disabled={busy !== null} className="px-5 py-2.5 min-h-[44px] bg-[#2563eb] text-white font-black text-sm rounded-xl disabled:opacity-50">
              {busy === 'setup' ? '…' : 'Set up 2FA'}
            </button>
          )}

          {backupCodes && (
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-3">
              <p className="text-sm font-black text-amber-800">Backup codes — save these now, they are shown only once:</p>
              <div className="grid grid-cols-2 gap-1.5 mt-2">
                {backupCodes.map(c => <code key={c} className="text-xs font-mono font-bold bg-white border border-amber-200 rounded-lg px-2 py-1.5 text-center">{c}</code>)}
              </div>
              <button onClick={() => setBackupCodes(null)} className="mt-3 px-4 py-2 min-h-[44px] bg-amber-600 text-white font-black text-sm rounded-xl">I saved them</button>
            </div>
          )}
        </div>
      </div>

      {/* ── Login alerts ── */}
      <div>
        <p className="text-sm font-black text-slate-700">🚨 Login Alerts</p>
        <p className="text-xs text-slate-500 mt-0.5">New-device logins on this account. If you don&apos;t recognise one, change your password and enable 2FA.</p>
        <div className="mt-3 space-y-2">
          {alertsLoading ? (
            <p className="text-sm text-slate-500">Loading…</p>
          ) : alerts.length === 0 ? (
            <p className="text-sm text-slate-500">No new-device logins recorded.</p>
          ) : (
            alerts.slice(0, 10).map((a: any, i: number) => (
              <div key={a.id || i} className="bg-[#f0f7ff] border border-[#cfe0f5] rounded-xl px-3 py-2.5">
                <p className="text-sm text-slate-700 break-words">{a.message}</p>
                <p className="text-xs text-slate-400 mt-0.5">{a.timestamp ? new Date(a.timestamp).toLocaleString() : ''}</p>
              </div>
            ))
          )}
        </div>
      </div>

      {/* ── Username change (server) ── */}
      <div>
        <p className="text-sm font-black text-slate-700">✏️ Change Username</p>
        <p className="text-xs text-slate-500 mt-0.5">Costs 500 points · max once a month · 3–20 chars, letters/numbers/_ only. Your old username is kept on record.</p>
        <div className="flex flex-wrap gap-2 mt-3">
          <input value={newUsername} onChange={e => setNewUsername(e.target.value)} placeholder={`New username (current: @${user?.username || ''})`}
            className={inputCls + ' flex-1 min-w-[160px]'} maxLength={20} />
          <button onClick={changeUsername} disabled={busy !== null || !newUsername.trim()} className="px-5 py-2.5 min-h-[44px] bg-[#2563eb] text-white font-black text-sm rounded-xl disabled:opacity-50">
            {busy === 'username' ? '…' : 'Change · 500 pts'}
          </button>
        </div>
      </div>
    </div>
  );
};

export default SecuritySettings;

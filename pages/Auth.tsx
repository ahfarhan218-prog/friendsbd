
import React, { useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { MOCK_USER, syncContextWithSession } from '../constants';
import { User } from '../types';
import { triggerToast } from '../components/NotificationToast';
import { mongoService } from '../services/mongoService';
import { API_BASE } from '../services/mongoService';
import { createSession } from '../services/sessionService';
import { getDeviceId } from '../utils/deviceId';
import { twoFactorApi, sfErr } from '../services/siteFeatures';
import FriendsBDLogo from '../components/FriendsBDLogo';
import { formatSerialUserId } from '../utils/serialUserId';

interface AuthProps {
  mode: 'login' | 'signup';
  onAuth: (user: User) => void;
}

const Auth: React.FC<AuthProps> = ({ mode, onAuth }) => {
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [username, setUsername] = useState('');
  const [gender, setGender] = useState('Male');
  const [dob, setDob] = useState(''); // Birthday at signup (optional, YYYY-MM-DD)
  const [errorMsg, setErrorMsg] = useState('');
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showForgot, setShowForgot] = useState(false);
  const [forgotEmail, setForgotEmail] = useState('');
  const [forgotMsg, setForgotMsg] = useState('');
  const [forgotLoading, setForgotLoading] = useState(false);
  // 2FA challenge — set when login returns {twoFactorRequired, tempToken}.
  const [twoFactorToken, setTwoFactorToken] = useState<string | null>(null);
  const [twoFactorCode, setTwoFactorCode] = useState('');
  const [twoFactorBusy, setTwoFactorBusy] = useState(false);
  // Ban appeal from the login screen (2026-12-26): a banned account
  // with the right password gets a short-lived appeal token back.
  const [appealToken, setAppealToken] = useState<string | null>(null);
  const [appealReason, setAppealReason] = useState('');
  const [appealBusy, setAppealBusy] = useState(false);
  const [appealMsg, setAppealMsg] = useState('');
  const [deactivatedUntil, setDeactivatedUntil] = useState<number | null>(null);

  // Shared login completion: store the JWT, build the legacy session,
  // toast (including the new-device login alert) and hand off to App.
  const completeLogin = async (data: any) => {
    const user = data.user as User;
    const authToken = data.token;

    // H-2 (final sweep): the login response flags mustChangePassword
    // top-level for seed/one-time passwords. Copy it onto the user
    // object so App's handleLogin can route to the reset flow — the
    // server blocks every other API call (403 MUST_CHANGE_PASSWORD)
    // until the password is changed.
    (user as any).mustChangePassword = data.mustChangePassword === true;

    // Store JWT token
    localStorage.setItem('auth_token', authToken);

    // Legacy session for backward compatibility
    const { sessionToken, sessionExpiry } = await createSession(user.id);
    (user as any).sessionToken = sessionToken;
    (user as any).sessionExpiry = sessionExpiry;

    triggerToast({
      id: 'auth-ok-' + Date.now(),
      senderId: 'system',
      senderName: 'FriendsBD',
      senderAvatar: user.avatar || 'https://picsum.photos/seed/admin/200',
      type: 'SYSTEM',
      message: `✅ Welcome back, ${user.name}! (User ${formatSerialUserId(user.userId)})`,
      timestamp: Date.now(),
      isRead: false
    } as any);

    // Login alert: the server flags a first-seen device fingerprint.
    if (data.newDevice) {
      triggerToast({
        id: 'auth-new-device-' + Date.now(),
        senderId: 'system',
        senderName: 'Security',
        senderAvatar: user.avatar || 'https://picsum.photos/seed/admin/200',
        type: 'SYSTEM',
        message: `New login from a device we haven't seen before. Was this you? Check Settings → Security → Login Alerts.`,
        link: '/settings',
        timestamp: Date.now(),
        isRead: false
      } as any);
    }

    Object.assign(MOCK_USER, user);
    syncContextWithSession();
    onAuth(user);
  };

  const handleTwoFactor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!twoFactorToken || !/^\d{6}$/.test(twoFactorCode.trim())) {
      setErrorMsg('Enter the 6-digit code from your authenticator app (or a backup code).');
      return;
    }
    setTwoFactorBusy(true);
    setErrorMsg('');
    try {
      const data = await twoFactorApi.challenge(twoFactorToken, twoFactorCode.trim());
      await completeLogin(data);
    } catch (err: any) {
      setErrorMsg(sfErr(err));
    } finally {
      setTwoFactorBusy(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setLoading(true);

    try {
      if (mode === 'login') {
        // Login via MongoDB API
        const res = await fetch(`${API_BASE}/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          // Fake-ID detection: stable per-browser device id — the server
          // links accounts sharing a device and enforces device bans.
          body: JSON.stringify({ email: email.trim(), password, deviceId: getDeviceId() })
        });

        const resText = await res.text();
        const data = resText ? (resText.startsWith('{') ? JSON.parse(resText) : { error: resText }) : {};
        if (!res.ok) {
          // Join approval: a pending-approval account gets a 403 with
          // {error:'pending-approval'} — say so plainly.
          if (data.error === 'pending-approval' || data.error === 'pending_approval') {
            setErrorMsg('Your account is waiting for admin approval. Please try again later.');
          } else if (data.code === 'ACCOUNT_BANNED' && data.appealToken) {
            setAppealToken(data.appealToken);
            setErrorMsg('This account has been banned. You can file a ban appeal below.');
          } else if (data.code === 'ACCOUNT_DEACTIVATED') {
            setDeactivatedUntil(data.deactivatedUntil || null);
            setErrorMsg(data.error || 'Your account is deactivated.');
          } else {
            setErrorMsg(data.error || 'Login failed.');
          }
          setLoading(false);
          return;
        }

        // 2FA: the server returns a short-lived tempToken instead of a
        // full JWT — show the code step, don't log in yet.
        if (data.twoFactorRequired === true && data.tempToken) {
          setTwoFactorToken(data.tempToken);
          setLoading(false);
          return;
        }

        await completeLogin(data);

      } else {
        // Signup validation
        if (!fullName.trim() || !username.trim() || !email.trim()) {
          setErrorMsg('Please enter all required fields.');
          setLoading(false);
          return;
        }
        if (password.length < 6) {
          setErrorMsg('Password must be at least 6 characters.');
          setLoading(false);
          return;
        }
        // Birthday (optional): must be a date in the past when provided.
        let dobMs: number | undefined;
        if (dob) {
          dobMs = new Date(dob + 'T00:00:00').getTime();
          if (!Number.isFinite(dobMs) || dobMs <= 0 || dobMs > Date.now()) {
            setErrorMsg('Birthday must be a date in the past.');
            setLoading(false);
            return;
          }
        }

        const formattedUsername = username.trim().replace(/\s+/g, '').toLowerCase();

        // Register via MongoDB API
        const res = await fetch(`${API_BASE}/auth/register`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: email.trim(),
            password,
            fullName: fullName.trim(),
            username: formattedUsername,
            gender,
            // Fake-ID detection: stable per-browser device id (see login).
            deviceId: getDeviceId(),
            ...(dobMs !== undefined ? { dateOfBirth: dobMs } : {})
          })
        });

        const resText = await res.text();
        const data = resText ? (resText.startsWith('{') ? JSON.parse(resText) : { error: resText }) : {};
        if (!res.ok) {
          setErrorMsg(data.error || 'Registration failed.');
          setLoading(false);
          return;
        }

        const user = data.user as User;
        // Register no longer returns a JWT until the email is verified (M9):
        // do NOT store a token, create a session or auto-log in — send the
        // user to login after they verify their email.
        if (!data.token) {
          triggerToast({
            id: 'auth-pending-' + Date.now(),
            senderId: 'system',
            senderName: 'FriendsBD',
            senderAvatar: user.avatar || 'https://picsum.photos/seed/admin/200',
            type: 'SYSTEM',
            message: `🎉 Welcome, ${user.name}! Account created — check your email to verify, then log in.`,
            timestamp: Date.now(),
            isRead: false
          } as any);
          navigate('/login');
          return;
        }
        const authToken = data.token;

        // Store JWT token
        localStorage.setItem('auth_token', authToken);

        // Legacy session for backward compatibility
        const { sessionToken, sessionExpiry } = await createSession(user.id);
        (user as any).sessionToken = sessionToken;
        (user as any).sessionExpiry = sessionExpiry;

        triggerToast({
          id: 'auth-ok-' + Date.now(),
          senderId: 'system',
          senderName: 'FriendsBD',
          senderAvatar: user.avatar || 'https://picsum.photos/seed/admin/200',
          type: 'SYSTEM',
          message: `🎉 Welcome, ${user.name}! Account created. (User ${formatSerialUserId(user.userId)})`,
          timestamp: Date.now(),
          isRead: false
        } as any);

        Object.assign(MOCK_USER, user);
        syncContextWithSession();
        onAuth(user);
      }
    } catch (err: any) {
      console.error('Auth Error:', err);
      setErrorMsg(err.message || 'An error occurred during authentication.');
    } finally {
      setLoading(false);
    }
  };

  const submitAppeal = async () => {
    if (!appealToken || !appealReason.trim() || appealBusy) return;
    setAppealBusy(true); setAppealMsg('');
    try {
      const res = await fetch(`${API_BASE}/appeals`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${appealToken}` },
        body: JSON.stringify({ reason: appealReason.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not send appeal. Please try again.');
      setAppealMsg('✅ Appeal sent. Staff will review it — try logging in again later.');
      setAppealReason('');
    } catch (e: any) { setAppealMsg(e.message || 'Could not send appeal. Please try again.'); }
    setAppealBusy(false);
  };

  return (
    <div
      className="min-h-screen flex flex-col items-center justify-center p-4 sm:p-6 w-full max-w-lg md:max-w-xl mx-auto font-inter text-[#0f172a] overflow-x-hidden"
      style={{
        background: '#f0f7ff',
        backgroundImage: 'radial-gradient(ellipse at 50% 0%, rgba(37, 99, 235, 0.12) 0%, transparent 70%), linear-gradient(135deg, #f0f7ff 0%, #dbeafe 50%, #eff6ff 100%)'
      }}
    >
      <div className="mb-8 text-center">
        <FriendsBDLogo size={100} className="mx-auto mb-2 drop-shadow-2xl" />
        <h1 className="text-4xl font-black text-transparent bg-clip-text bg-gradient-to-r from-blue-600 to-blue-500 mb-1 drop-shadow-lg">friends bd</h1>
      </div>

      <div className="bg-white/80 backdrop-blur-xl rounded-[3rem] p-4 sm:p-8 w-full shadow-2xl border border-blue-500/20">
        <div className="text-center mb-6">
           <h2 className="text-xl sm:text-2xl font-bold text-slate-900">{mode === 'login' ? 'Welcome Back!' : 'Create Account'}</h2>
           <p className="text-sm text-slate-500 mt-1">
             {mode === 'login' ? 'Login via Email or Username' : 'Join FriendsBD community today'}
           </p>
        </div>

        {errorMsg && (
          <div className="mb-4 p-3.5 bg-rose-500/10 border border-rose-500/20 rounded-xl text-rose-600 text-xs sm:text-sm font-bold text-center">
            ⚠️ {errorMsg}
          </div>
        )}

        {appealToken && mode === 'login' && (
          <div className="mb-4 p-4 bg-[#eff6ff] border border-[#cfe0f5] rounded-2xl space-y-3">
            <p className="text-sm font-black text-[#1e3a8a]">📩 File Ban Appeal</p>
            <textarea value={appealReason} onChange={(e) => setAppealReason(e.target.value)} rows={3} maxLength={1000}
              placeholder="Why should your account be unbanned?"
              className="w-full bg-white border border-[#cfe0f5] rounded-2xl px-4 py-3 text-sm outline-none focus:border-blue-500" />
            {appealMsg && <p className="text-sm font-bold text-slate-600">{appealMsg}</p>}
            <button type="button" onClick={submitAppeal} disabled={appealBusy || !appealReason.trim()}
              className="w-full py-3 rounded-2xl bg-[#2563eb] text-white font-black text-sm disabled:opacity-50">
              {appealBusy ? 'Sending…' : 'Send Appeal'}
            </button>
          </div>
        )}

        {deactivatedUntil && mode === 'login' && (
          <div className="mb-4 p-4 bg-amber-50 border border-amber-200 rounded-2xl text-center space-y-2">
            <p className="text-sm font-bold text-amber-800">
              Your account returns on {new Date(deactivatedUntil).toLocaleString('en-GB', { timeZone: 'Asia/Dhaka', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })} (BDT). After that time, log in normally.
            </p>
            <Link to="/account-help" className="text-sm font-black text-[#2563eb] hover:underline">🎧 Account Support</Link>
          </div>
        )}

        {/* 2FA challenge step — login returned a tempToken, not a JWT. */}
        {twoFactorToken ? (
          <form onSubmit={handleTwoFactor} className="space-y-4">
            <div className="text-center">
              <p className="text-4xl mb-2">🔐</p>
              <p className="text-sm font-black text-slate-900">Two-Factor Authentication</p>
              <p className="text-sm text-slate-500 mt-1">Enter the 6-digit code from your authenticator app. A backup code works too.</p>
            </div>
            <div className="space-y-1">
              <label className="text-xs sm:text-sm font-bold text-blue-600 uppercase tracking-widest px-2">Authenticator Code</label>
              <input
                value={twoFactorCode}
                onChange={(e) => setTwoFactorCode(e.target.value.replace(/\D/g, '').slice(0, 8))}
                inputMode="numeric"
                autoFocus
                placeholder="123456"
                className="w-full bg-[#eff6ff] border-2 border-[#cfe0f5] rounded-2xl py-3.5 px-4 focus:border-blue-500 text-slate-900 text-center text-xl font-mono tracking-[0.5em] outline-none transition-all placeholder:text-slate-500"
              />
            </div>
            <button
              type="submit"
              disabled={twoFactorBusy || twoFactorCode.trim().length < 6}
              className="w-full bg-gradient-to-r from-blue-600 to-blue-600 text-white font-bold py-4 rounded-[2rem] shadow-[0_0_20px_rgba(37,99,235,0.4)] transition-all text-base uppercase tracking-widest mt-4 disabled:opacity-60 disabled:cursor-not-allowed"
            >
              {twoFactorBusy ? '⏳ Verifying...' : 'Verify & Login'}
            </button>
            <button type="button" onClick={() => { setTwoFactorToken(null); setTwoFactorCode(''); setErrorMsg(''); }} className="w-full text-center text-sm text-blue-600 hover:text-blue-600 transition-colors">
              ← Back to login
            </button>
          </form>
        ) : (
        <form onSubmit={handleSubmit} className="space-y-4">
           {mode === 'signup' && (
             <>
               <div className="space-y-1">
                 <label className="text-xs sm:text-sm font-bold text-blue-600 uppercase tracking-widest px-2">Full Name</label>
                 <div className="relative">
                   <input 
                     value={fullName}
                     onChange={(e) => setFullName(e.target.value)}
                     type="text" 
                     placeholder="e.g. Arif Rahman" 
                     className="w-full bg-[#eff6ff] border-2 border-[#cfe0f5] rounded-2xl py-3.5 px-12 focus:border-blue-500 text-slate-900 text-sm outline-none transition-all placeholder:text-slate-500" 
                   />
                   <span className="absolute left-4 top-1/2 -translate-y-1/2 text-blue-600 text-lg">👤</span>
                 </div>
               </div>

               <div className="space-y-1">
                 <label className="text-xs sm:text-sm font-bold text-blue-600 uppercase tracking-widest px-2">Choose Username</label>
                 <div className="relative">
                   <input 
                     value={username}
                     onChange={(e) => setUsername(e.target.value)}
                     type="text" 
                     placeholder="e.g. arif_bd" 
                     className="w-full bg-[#eff6ff] border-2 border-[#cfe0f5] rounded-2xl py-3.5 px-12 focus:border-blue-500 text-slate-900 text-sm outline-none transition-all placeholder:text-slate-500" 
                   />
                   <span className="absolute left-4 top-1/2 -translate-y-1/2 text-blue-600 text-sm font-bold">@</span>
                 </div>
               </div>
               <div className="space-y-1">
                 <label className="text-xs sm:text-sm font-bold text-blue-600 uppercase tracking-widest px-2">Gender</label>
                 <div className="relative">
                   <select 
                     value={gender}
                     onChange={(e) => setGender(e.target.value)}
                     className="w-full bg-[#eff6ff] border-2 border-[#cfe0f5] rounded-2xl py-3.5 px-12 focus:border-blue-500 text-slate-900 text-sm outline-none transition-all appearance-none cursor-pointer"
                   >
                     <option value="Male">Male</option>
                     <option value="Female">Female</option>
                     <option value="Other">Other</option>
                   </select>
                   <span className="absolute left-4 top-1/2 -translate-y-1/2 text-blue-600 text-lg">⚧️</span>
                 </div>
               </div>
               <div className="space-y-1">
                 <label className="text-xs sm:text-sm font-bold text-blue-600 uppercase tracking-widest px-2">Birthday (Optional)</label>
                 <div className="relative">
                   <input
                     value={dob}
                     onChange={(e) => setDob(e.target.value)}
                     type="date"
                     max={new Date().toISOString().slice(0, 10)}
                     className="w-full bg-[#eff6ff] border-2 border-[#cfe0f5] rounded-2xl py-3.5 px-12 focus:border-blue-500 text-slate-900 text-sm outline-none transition-all placeholder:text-slate-500"
                   />
                   <span className="absolute left-4 top-1/2 -translate-y-1/2 text-blue-600 text-lg">🎂</span>
                 </div>
               </div>
             </>
           )}

           <div className="space-y-1">
             <label className="text-xs sm:text-sm font-bold text-blue-600 uppercase tracking-widest px-2">
               Email Address
             </label>
             <div className="relative">
               <input 
                 value={email}
                 onChange={(e) => setEmail(e.target.value)}
                 type="text" 
                 placeholder="your.email@example.com" 
                 className="w-full bg-[#eff6ff] border-2 border-[#cfe0f5] rounded-2xl py-3.5 px-12 focus:border-blue-500 text-slate-900 text-sm outline-none transition-all placeholder:text-slate-500" 
               />
               <span className="absolute left-4 top-1/2 -translate-y-1/2 text-blue-600 text-lg">📧</span>
             </div>
           </div>

           <div className="space-y-1">
              <label className="text-xs sm:text-sm font-bold text-blue-600 uppercase tracking-widest px-2">Password</label>
              <div className="relative">
                <input 
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  type={showPassword ? 'text' : 'password'}
                  id="password-input"
                  placeholder={mode === 'login' ? "Enter your password" : "Create a strong password"} 
                  className="w-full bg-[#eff6ff] border-2 border-[#cfe0f5] rounded-2xl py-3.5 px-12 focus:border-blue-500 text-slate-900 text-sm outline-none transition-all placeholder:text-slate-500" 
                />
                <span className="absolute left-4 top-1/2 -translate-y-1/2 text-blue-600 text-lg">🔒</span>
                <button type="button" onClick={() => setShowPassword(!showPassword)} className="absolute right-4 top-1/2 -translate-y-1/2 text-blue-600 hover:text-blue-600 transition-colors text-lg focus:outline-none">
                  {showPassword ? '🙈' : '👁️'}
                </button>
              </div>
              {mode === 'signup' ? (
                <p className="text-xs sm:text-sm text-blue-600 px-2">Minimum 6 characters</p>
              ) : (
                <button type="button" onClick={() => setShowForgot(true)} className="text-xs text-blue-600 hover:text-blue-600 px-2 mt-1 transition-colors">Forgot Password?</button>
              )}
            </div>

           <button 
             type="submit" 
             disabled={loading}
             className="w-full bg-gradient-to-r from-blue-600 to-blue-600 text-white font-bold py-4 rounded-[2rem] shadow-[0_0_20px_rgba(37,99,235,0.4)] hover:shadow-[0_0_30px_rgba(37,99,235,0.6)] transition-all text-base uppercase tracking-widest mt-4 disabled:opacity-60 disabled:cursor-not-allowed"
           >
             {loading ? '⏳ Please wait...' : (mode === 'login' ? 'Login' : 'Create Account')}
           </button>
        </form>
        )}

        <div className="text-center mt-4">
          <Link to="/account-help" className="text-sm font-black text-[#2563eb] hover:underline">🎧 Account help</Link>
        </div>
        <div className="text-center mt-4 text-sm font-medium text-blue-600">
          {mode === 'login' ? (
            <>Don't have an account? <Link to="/signup" className="text-blue-600 font-bold ml-1 hover:text-blue-600">Sign Up</Link></>
          ) : (
            <>Already have an account? <Link to="/login" className="text-blue-600 font-bold ml-1 hover:text-blue-600">Login</Link></>
          )}
        </div>
      </div>

      {/* Forgot Password Modal */}
      {showForgot && (
        <div className="popup-overlay flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm" onClick={() => { setShowForgot(false); setForgotMsg(''); }}>
          <div className="popup-panel bg-white border border-blue-500/30 rounded-[2rem] p-6 sm:p-8 w-full max-w-md shadow-2xl" onClick={e => e.stopPropagation()}>
            <h3 className="text-xl font-bold text-slate-900 text-center mb-2">Reset Password</h3>
            <p className="text-sm text-blue-600 text-center mb-6">Enter your email and we'll send you a reset link.</p>

            {forgotMsg && (
              <div className={`mb-4 p-3 rounded-xl text-xs sm:text-sm font-bold text-center ${forgotMsg.includes('✅') ? 'bg-emerald-500/10 border border-emerald-500/20 text-emerald-600' : 'bg-rose-500/10 border border-rose-500/20 text-rose-600'}`}>
                {forgotMsg}
              </div>
            )}

            <div className="space-y-1 mb-4">
              <label className="text-xs font-bold text-blue-600 uppercase tracking-widest px-2">Email Address</label>
              <div className="relative">
                <input
                  value={forgotEmail}
                  onChange={e => setForgotEmail(e.target.value)}
                  type="email"
                  placeholder="your.email@example.com"
                  className="w-full bg-[#eff6ff] border-2 border-[#cfe0f5] rounded-2xl py-3.5 px-12 focus:border-blue-500 text-slate-900 text-sm outline-none transition-all placeholder:text-slate-500"
                />
                <span className="absolute left-4 top-1/2 -translate-y-1/2 text-blue-600 text-lg">📧</span>
              </div>
            </div>

            <button
              onClick={async () => {
                if (!forgotEmail.trim()) return;
                setForgotLoading(true);
                setForgotMsg('');
                try {
                  const res = await fetch(`${API_BASE}/auth/forgot-password`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ email: forgotEmail.trim() })
                  });
                  const resText = await res.text();
                  const data = resText ? (resText.startsWith('{') ? JSON.parse(resText) : { error: resText }) : {};
                  if (res.ok) {
                    setForgotMsg('✅ Reset link sent! Check your email.');
                  } else {
                    setForgotMsg(`❌ ${data.error || 'Something went wrong.'}`);
                  }
                } catch {
                  setForgotMsg('❌ Network error. Try again.');
                } finally {
                  setForgotLoading(false);
                }
              }}
              disabled={forgotLoading}
              className="w-full bg-gradient-to-r from-blue-600 to-blue-600 text-white font-bold py-3.5 rounded-[2rem] shadow-[0_0_20px_rgba(37,99,235,0.4)] hover:shadow-[0_0_30px_rgba(37,99,235,0.6)] transition-all text-sm uppercase tracking-widest disabled:opacity-60 disabled:cursor-not-allowed"
            >
              {forgotLoading ? '⏳ Sending...' : 'Send Reset Link'}
            </button>

            <button onClick={() => { setShowForgot(false); setForgotMsg(''); }} className="w-full text-center text-sm text-blue-600 hover:text-blue-600 mt-4 transition-colors">Cancel</button>
          </div>
        </div>
      )}
    </div>
  );
};

export default Auth;


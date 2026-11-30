import React, { useEffect, useState } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { API_BASE } from '../services/mongoService';

// H-6: the reset-password page did not exist at all — emailed reset links
// had nowhere to go. This page reads the token from the hash route
// (/#/reset-password?token=…) and posts it to POST /auth/reset-password.
const MIN_PASSWORD_LENGTH = 10;

// HashRouter keeps the query string inside window.location.hash, so
// useSearchParams usually already sees it — but parse the hash directly
// as a fallback so a token is never lost to routing quirks.
function tokenFromHash(): string | null {
  const m = window.location.hash.match(/[?&]token=([^&]+)/);
  return m ? decodeURIComponent(m[1]) : null;
}

const ResetPassword: React.FC = () => {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const [token, setToken] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [status, setStatus] = useState<'form' | 'busy' | 'success' | 'error'>('form');
  const [message, setMessage] = useState('');

  useEffect(() => {
    const t = searchParams.get('token') || tokenFromHash();
    if (!t) { setStatus('error'); setMessage('No password reset token provided. Please request a new reset link.'); return; }
    setToken(t);
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    if (password.length < MIN_PASSWORD_LENGTH) {
      setStatus('error');
      setMessage(`Password must be at least ${MIN_PASSWORD_LENGTH} characters.`);
      return;
    }
    if (password !== confirm) {
      setStatus('error');
      setMessage('Passwords do not match.');
      return;
    }
    setStatus('busy');
    setMessage('');
    try {
      const res = await fetch(`${API_BASE}/auth/reset-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, newPassword: password }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setStatus('success');
        setMessage('Your password has been reset. You can now log in with your new password.');
      } else {
        setStatus('error');
        setMessage(data.error || 'Password reset failed. The link may have expired — please request a new one.');
      }
    } catch {
      setStatus('error');
      setMessage('Network error. Please try again.');
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-b from-[#f0f7ff] via-[#f0f7ff] to-[#f0f7ff] flex items-center justify-center p-4 sm:p-8 overflow-x-hidden">
      <div className="pf-card p-4 sm:p-8 max-w-md w-full text-center">
        {status === 'success' ? (
          <>
            <p className="text-5xl mb-4">✅</p>
            <h2 className="text-xl font-black text-slate-900 mb-2">Password Reset!</h2>
            <p className="text-slate-900/50 mb-6">{message}</p>
            <button onClick={() => navigate('/login')} className="pf-btn pf-btn-primary">Go to Login</button>
          </>
        ) : (
          <>
            <h2 className="text-xl font-black text-slate-900 mb-2">Reset Your Password</h2>
            <p className="text-slate-900/50 mb-6">Choose a new password (at least {MIN_PASSWORD_LENGTH} characters).</p>
            {status === 'error' && <p className="text-red-600 text-sm font-bold mb-4">{message}</p>}
            <form onSubmit={handleSubmit} className="flex flex-col gap-3 text-left">
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="New password"
                disabled={status === 'busy' || !token}
                className="w-full px-4 py-3 rounded-xl border border-slate-200 text-slate-900 text-sm outline-none focus:border-blue-500"
              />
              <input
                type="password"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                placeholder="Confirm new password"
                disabled={status === 'busy' || !token}
                className="w-full px-4 py-3 rounded-xl border border-slate-200 text-slate-900 text-sm outline-none focus:border-blue-500"
              />
              <button type="submit" disabled={status === 'busy' || !token} className="pf-btn pf-btn-primary w-full py-3 disabled:opacity-50">
                {status === 'busy' ? 'Resetting…' : 'Reset Password'}
              </button>
            </form>
            <button onClick={() => navigate('/login')} className="mt-4 text-blue-600 text-sm font-bold">Back to Login</button>
          </>
        )}
      </div>
      <style>{`.pf-card { background:#ffffff; border:1px solid rgba(37, 99, 235,0.06); border-radius:20px; } .pf-btn { padding:8px 20px; border-radius:12px; font-weight:700; font-size:0.75rem; border:none; cursor:pointer; transition:all .3s; } .pf-btn-primary { background:linear-gradient(135deg,#2563eb,#2563eb); color:#fff; } .pf-btn-primary:hover { transform:translateY(-1px); box-shadow:0 8px 25px rgba(37, 99, 235,0.3); }`}</style>
    </div>
  );
};

export default ResetPassword;

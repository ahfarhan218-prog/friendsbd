import React, { useEffect, useState } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { API_BASE } from '../services/mongoService';

// H-6: the emailed link is a hash link (/#/verify-email?token=…). Under
// HashRouter the query usually reaches useSearchParams, but parse the
// hash directly as a fallback so the token is never lost.
function tokenFromHash(): string | null {
  const m = window.location.hash.match(/[?&]token=([^&]+)/);
  return m ? decodeURIComponent(m[1]) : null;
}

const VerifyEmail: React.FC = () => {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const [status, setStatus] = useState<'verifying' | 'success' | 'error'>('verifying');
  const [message, setMessage] = useState('');

  useEffect(() => {
    const token = searchParams.get('token') || tokenFromHash();
    if (!token) { setStatus('error'); setMessage('No verification token provided.'); return; }
    (async () => {
      try {
        const res = await fetch(`${API_BASE}/auth/verify-email`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }) });
        const data = await res.json();
        if (res.ok) { setStatus('success'); setMessage('Email verified successfully!'); }
        else { setStatus('error'); setMessage(data.error || 'Verification failed.'); }
      } catch { setStatus('error'); setMessage('Network error.'); }
    })();
  }, []);

  return (
    <div className="min-h-screen bg-gradient-to-b from-[#f0f7ff] via-[#f0f7ff] to-[#f0f7ff] flex items-center justify-center p-4 sm:p-8 overflow-x-hidden">
      <div className="pf-card p-4 sm:p-8 max-w-md w-full text-center">
        {status === 'verifying' && <><div className="w-10 h-10 border-2 border-blue-500/30 border-t-blue-500 rounded-full animate-spin mx-auto mb-4" /><p className="text-slate-900/70">Verifying your email...</p></>}
        {status === 'success' && <><p className="text-5xl mb-4">✅</p><h2 className="text-xl font-black text-slate-900 mb-2">Email Verified!</h2><p className="text-slate-900/50 mb-6">{message}</p><button onClick={() => navigate('/home')} className="pf-btn pf-btn-primary">Go to Home</button></>}
        {status === 'error' && <><p className="text-5xl mb-4">❌</p><h2 className="text-xl font-black text-slate-900 mb-2">Verification Failed</h2><p className="text-slate-900/50 mb-6">{message}</p><button onClick={() => navigate('/home')} className="pf-btn pf-btn-primary">Go to Home</button></>}
      </div>
      <style>{`.pf-card { background:#ffffff; border:1px solid rgba(37, 99, 235,0.06); border-radius:20px; } .pf-btn { padding:8px 20px; border-radius:12px; font-weight:700; font-size:0.75rem; border:none; cursor:pointer; transition:all .3s; } .pf-btn-primary { background:linear-gradient(135deg,#2563eb,#2563eb); color:#fff; } .pf-btn-primary:hover { transform:translateY(-1px); box-shadow:0 8px 25px rgba(37, 99, 235,0.3); }`}</style>
    </div>
  );
};

export default VerifyEmail;


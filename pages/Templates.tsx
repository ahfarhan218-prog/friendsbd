// ── Templates standalone page (2026-12-10) ─────────────────────────────
// The full Template Shop, moved off /elite-tools onto its own Elite-only
// page at /templates. The shop itself is unchanged (components/TemplateShop
// + the existing /api/templates/* endpoints): catalog, prices, 30-day
// validity, Preview (zero server calls), purchase (RP/GC) and apply are
// all the same code the Elite Tools page used to embed. Server is the
// source of truth — non-Elite visitors see the same locked treatment as
// /elite-tools (Elite-only badge + Subscribe prompt, buy buttons
// disabled) and the server 403s any non-Elite purchase/apply call.
import React from 'react';
import { useNavigate } from 'react-router-dom';
import TemplateShop from '../components/TemplateShop';
import { useTemplates } from '../components/TemplateContext';

const Templates: React.FC = () => {
  const navigate = useNavigate();
  const { loaded, isElite } = useTemplates();

  return (
    <div className="min-h-screen bg-[#f0f7ff] text-slate-900 pb-4 sm:pb-28 font-inter w-full overflow-x-hidden">
      <div className="max-w-5xl mx-auto px-3 sm:px-4 pt-4 sm:pt-6 space-y-4">
        <button onClick={() => navigate('/elite-tools')} className="text-sm font-bold text-blue-600 hover:text-blue-800">← Back to Elite Tools</button>

        {/* Header — same navy hero as /elite-tools */}
        <div className="rounded-3xl overflow-hidden text-white border border-[#2b4a8f] shadow-sm" style={{ background: 'radial-gradient(700px 260px at 90% -50%, rgba(245,179,1,.6), transparent 60%), linear-gradient(120deg, #081638, #0b1e4b 55%, #173a7d)' }}>
          <div className="p-5 sm:p-7">
            <h1 className="text-2xl sm:text-4xl font-black tracking-tight">🎨 <span className="text-amber-300">Templates</span></h1>
            <p className="text-sm sm:text-base text-blue-100 mt-2 max-w-2xl">Redesign your sidebar, mobile nav, home and home profile card. Buy a category once — switch freely among its designs for 30 days, then renew. Preview any design live before you buy; preview charges nothing.</p>
            <div className="flex flex-wrap gap-2 mt-4 items-center">
              {!loaded ? (
                <span className="text-xs font-bold px-3 py-1.5 rounded-full bg-white/10 border border-white/30">Loading your templates…</span>
              ) : isElite ? (
                <span className="text-xs font-black px-3 py-1.5 rounded-full bg-emerald-500/20 border border-emerald-300 text-emerald-100">● ELITE ACTIVE</span>
              ) : (
                <>
                  <span className="text-xs font-black px-3 py-1.5 rounded-full bg-white/10 border border-white/30">NOT ELITE YET</span>
                  <button onClick={() => navigate('/subscribe')} className="text-xs font-black px-3 py-1.5 rounded-full bg-amber-400 text-amber-900 hover:bg-amber-300">Subscribe — 30 days ৳50 or 20 RP</button>
                </>
              )}
            </div>
            {!loaded ? null : !isElite ? (
              <p className="text-xs font-bold text-amber-200 mt-3">Templates are an Elite benefit — subscribe to buy. You can still preview every design below.</p>
            ) : null}
          </div>
        </div>

        {/* The full Template Shop — same component /elite-tools embedded */}
        <TemplateShop />
      </div>
    </div>
  );
};

export default Templates;

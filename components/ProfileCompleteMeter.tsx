import React from 'react';
import { profileCompleteChecks, profileCompletePct } from '../utils/profileComplete';

// Template-match (2026-12-07): the profile-complete meter from the
// profile-preview template — inside the identity card, below the Last
// Show box. Computed from the real record (Avatar, Cover, Bio,
// Birthday, Country, Social links); owner-only; display only — no
// points or bonus are granted here.
export const ProfileCompleteMeter: React.FC<{ profile: any }> = ({ profile }) => {
  const checks = profileCompleteChecks(profile);
  const done = checks.filter((c) => c.done).length;
  const pct = profileCompletePct(profile);
  const missing = checks.filter((c) => !c.done).map((c) => c.label);
  return (
    <div className="mt-4 text-left px-1">
      <div className="flex justify-between text-xs sm:text-sm text-slate-500 font-bold mb-1.5">
        <span>Profile complete</span>
        <span>{pct}%</span>
      </div>
      <div className="h-2 bg-[#eff6ff] rounded-full overflow-hidden">
        <div className="h-full rounded-full bg-gradient-to-r from-blue-500 to-blue-600 transition-all duration-500" style={{ width: `${pct}%` }} />
      </div>
      <p className="text-xs text-slate-500 font-bold mt-1.5">
        {done}/{checks.length} done{missing.length > 0 ? ` — missing: ${missing.join(', ')}` : ' — all done! 🎉'}
      </p>
    </div>
  );
};

export default ProfileCompleteMeter;

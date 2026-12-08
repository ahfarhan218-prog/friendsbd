import React from 'react';
import { safeText } from '../utils/safeProfile';
import { birthdayCountdownText } from '../utils/profileComplete';

// Template-match (2026-12-07): About Me extras from the
// profile-preview template — Social links icons and Interests chips.
// Display-only: the User model has no socialLinks / interests fields
// yet, so these rows render ONLY when the record carries the data
// (coerced by normalizeProfile); nothing is invented. The birthday
// countdown tag is computed from the real dateOfBirth.
export function socialLinksOf(profile: any): { platform: string; url: string }[] {
  const raw = profile?.socialLinks;
  if (!Array.isArray(raw)) return [];
  const out: { platform: string; url: string }[] = [];
  for (const item of raw) {
    if (typeof item === 'string') {
      const url = safeText(item);
      if (url) out.push({ platform: '', url });
    } else if (item && typeof item === 'object') {
      const url = safeText((item as any).url);
      const platform = safeText((item as any).platform);
      if (url) out.push({ platform, url });
    }
  }
  return out;
}

export function interestsOf(profile: any): string[] {
  if (!Array.isArray(profile?.interests)) return [];
  return profile.interests.map((x: any) => safeText(x)).filter(Boolean);
}

function platformLabel(platform: string, url: string): string {
  if (platform) return platform;
  const host = url.replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0];
  return host || url;
}

export const ProfileAboutExtras: React.FC<{ profile: any }> = ({ profile }) => {
  const socials = socialLinksOf(profile);
  const interests = interestsOf(profile);
  if (socials.length === 0 && interests.length === 0) return null;
  return (
    <>
      {socials.length > 0 && (
        <div className="flex flex-wrap items-center gap-2.5 text-sm">
          <span className="text-base">🔗</span>
          <span className="text-slate-500 text-xs sm:text-sm font-bold uppercase tracking-wider w-20 shrink-0">Social</span>
          <span className="flex flex-wrap items-center gap-2">
            {socials.map((s, i) => (
              <a key={i} href={s.url} target="_blank" rel="noreferrer" className="px-2.5 py-1 rounded-full bg-[#eff6ff] border border-[#cfe0f5] text-blue-700 text-xs font-bold hover:bg-[#dbeafe]">
                {platformLabel(s.platform, s.url)}
              </a>
            ))}
          </span>
        </div>
      )}
      {interests.length > 0 && (
        <div className="flex flex-wrap items-center gap-2.5 text-sm">
          <span className="text-base">🏷️</span>
          <span className="text-slate-500 text-xs sm:text-sm font-bold uppercase tracking-wider w-20 shrink-0">Interests</span>
          <span className="flex flex-wrap items-center gap-1.5">
            {interests.map((t, i) => (
              <span key={i} className="px-2.5 py-1 rounded-full bg-[#eff6ff] border border-[#cfe0f5] text-slate-700 text-xs font-bold">{t}</span>
            ))}
          </span>
        </div>
      )}
    </>
  );
};

// Birthday countdown tag ("⏳ N din baki") for the About Me Birthday row.
export const BirthdayCountdownTag: React.FC<{ dateOfBirth?: number }> = ({ dateOfBirth }) => {
  const text = birthdayCountdownText(dateOfBirth);
  if (!text) return null;
  return <span className="ml-1.5 px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-700 text-xs font-bold">{text}</span>;
};

export default ProfileAboutExtras;

import React, { useState } from 'react';
import { Link } from 'react-router-dom';

// Profile Design (2026-12-07) — the 5 category cards + feature lists.
// DEFAULT shows only the 5 category cards; tapping one opens its feature
// list (no "All" tab — approved plan). Every row links to its real page
// where one exists; rows with no page yet are marked "Coming soon" with NO
// dead link. Values shown inline are computed from data the profile page
// already loaded (profile record, shouts, posts) — nothing is invented.
//
// Visibility (approved plan):
//   Own only — Profile Complete meter, Privacy, Profile Views.
//   Publish (everyone sees) — Pinned Shout, Shout of the Week, Photo
//     Gallery, Shouts/Posts/Topics lists, Guestbook.
//   Public — everything else.
//   Admin/Moderator only — User Management link (rendered by the pages,
//     not here). Wallet balances stay owner-only in the Wallet card itself.

export interface ProfileFeatureCounts {
  topics?: number;
  posts?: number;
  shouts?: number;
  visitors?: number;
  tagged?: number;
  friends?: number;
  badges?: number;
  guestbook?: number;
}

interface Props {
  profile: any;
  isOwner: boolean;
  counts: ProfileFeatureCounts;
  shouts?: any[];
  posts?: any[];
  onOpenShout?: (shoutId: string) => void;
  onOpenActivityTab?: (tab: 'topics' | 'posts' | 'shouts' | 'visitors' | 'tagged') => void;
  onOpenGuestbook?: () => void;
  onShareProfile?: () => void;
}

interface FeatureRow {
  icon: string;
  label: string;
  desc: string;
  value?: string;
  to?: string;
  onClick?: () => void;
  comingSoon?: boolean;
  ownerOnly?: boolean;
}

import { safeText } from '../utils/safeProfile';
// Template-match (2026-12-07): the Profile Complete % comes from the
// shared 6-check helper (utils/profileComplete) so the category row and
// the identity-card meter always agree.
import { profileCompletePct } from '../utils/profileComplete';

function xpProgress(points: number, level: number) {
  const base = (level - 1) * 150;
  const cap = level * 150;
  return Math.min(100, Math.max(0, Math.round(((points - base) / (cap - base)) * 100)));
}

function daysUntilNext(month: number, day: number, now: Date): number {
  const thisYear = new Date(now.getFullYear(), month, day).getTime();
  const next = thisYear >= now.getTime() ? thisYear : new Date(now.getFullYear() + 1, month, day).getTime();
  return Math.ceil((next - now.getTime()) / 86400000);
}

function shoutPreview(s: any): string {
  // Round 2: an object content throws on .replace — coerce first.
  const text = safeText(s?.content).replace(/\[.*?\]/g, '').trim();
  return text.length > 60 ? `${text.substring(0, 60)}…` : text || 'Shout';
}

function reactionCount(s: any): number {
  return Object.keys(s?.userReactions || {}).length;
}

export const ProfileFeatureCategories: React.FC<Props> = ({
  profile, isOwner, counts, shouts = [], posts = [],
  onOpenShout, onOpenActivityTab, onOpenGuestbook, onShareProfile,
}) => {
  const [active, setActive] = useState<string | null>(null);
  // Template-match (2026-12-07): search box filters across all
  // categories (template wording, no filter chips).
  const [query, setQuery] = useState('');
  const now = new Date();
  const lvl = profile.level || 1;
  const progress = xpProgress(profile.points || 0, lvl);

  // Birthday countdown — from the real dateOfBirth (epoch ms).
  let birthdayValue: string | undefined;
  let birthdayDesc = 'Birthday countdown';
  if (profile.dateOfBirth) {
    const dob = new Date(profile.dateOfBirth);
    const days = daysUntilNext(dob.getMonth(), dob.getDate(), now);
    birthdayValue = days === 0 ? 'Today! 🎂' : `${days} day${days === 1 ? '' : 's'} to go`;
    birthdayDesc = `Birthday: ${dob.toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })}`;
  } else {
    birthdayDesc = isOwner ? 'Add your birthday in Settings' : 'Birthday not shared';
  }

  // Member anniversary — from the real createdAt.
  let anniversaryValue: string | undefined;
  let anniversaryDesc = 'Member anniversary';
  if (profile.createdAt) {
    const joined = new Date(profile.createdAt);
    const days = daysUntilNext(joined.getMonth(), joined.getDate(), now);
    const years = now.getFullYear() - joined.getFullYear();
    anniversaryDesc = `Member since ${joined.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}`;
    anniversaryValue = days === 0 ? `🎉 ${years} year${years === 1 ? '' : 's'} today!` : `${years} year${years === 1 ? '' : 's'} in ${days} day${days === 1 ? '' : 's'}`;
  }

  // Shout of the week — most-reacted shout from the last 7 days.
  const weekAgo = Date.now() - 7 * 86400000;
  const weekShouts = shouts.filter((s: any) => (s.timestamp || 0) >= weekAgo);
  const shoutOfWeek = weekShouts.length
    ? weekShouts.reduce((best: any, s: any) => (reactionCount(s) > reactionCount(best) ? s : best), weekShouts[0])
    : null;
  const pinnedShout = shouts.find((s: any) => s.isPinned) || null;

  // Activity graph — last-14-days counts from already-loaded shouts + posts.
  const dayBuckets: number[] = Array.from({ length: 14 }, () => 0);
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  for (const item of [...shouts, ...posts]) {
    const ts = item.timestamp || item.createdAt || 0;
    if (!ts) continue;
    const dayIdx = Math.floor((startOfToday - ts) / 86400000);
    if (dayIdx >= 0 && dayIdx < 14) dayBuckets[13 - dayIdx] += 1;
  }
  const activityTotal = dayBuckets.reduce((a, b) => a + b, 0);
  const activityMax = Math.max(1, ...dayBuckets);

  const categories: { id: string; icon: string; name: string; desc: string; rows: FeatureRow[] }[] = [
    {
      id: 'wallet', icon: '💰', name: 'Wallet & Rewards', desc: 'Balances, level, streak & frame',
      rows: [
        { icon: '🔥', label: 'Wallet', desc: 'All balances in one place', to: '/wallet' },
        { icon: '📈', label: 'Level Progress', desc: `Level ${lvl} — ${profile.points || 0} XP`, value: `${progress}% to next` },
        { icon: '🔥', label: 'Daily Streak', desc: 'Consecutive active days', value: `${profile.dailyStreakCount || 0}-day streak` },
        { icon: '🖼️', label: 'Avatar Frame', desc: 'RP cosmetic frame', to: '/rp/cosmetics', value: profile.activeCosmetics?.frame && profile.activeCosmetics.frame !== 'none' ? profile.activeCosmetics.frame : 'No frame' },
      ],
    },
    {
      id: 'design', icon: '🎨', name: 'Profile Design', desc: 'Look, theme, cover & gallery',
      rows: [
        { icon: '✅', label: 'Profile Complete', desc: 'Avatar, cover, bio, birthday, location, social links', value: `${profileCompletePct(profile)}% complete`, ownerOnly: true },
        { icon: '🎨', label: 'Theme', desc: 'Banner theme & colours', to: '/settings' },
        // Template-match (2026-12-07): the slideshow is live now (header)
        // — the member's cover photo is slide 1 when set, else the 3
        // template illustrations. Tap scrolls to the top to see it.
        { icon: '🖼️', label: 'Cover Slideshow', desc: 'Multiple covers, rotating', value: `${profile.coverPhoto ? 4 : 3} covers`, onClick: () => { try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch { /* jsdom */ } } },
        { icon: '🏷️', label: 'Interests', desc: 'Tags that describe you', comingSoon: true },
        { icon: '📸', label: 'Photo Gallery', desc: 'Photos from the gallery', to: '/gallery' },
      ],
    },
    {
      id: 'identity', icon: '🪪', name: 'Identity & Social', desc: 'Badges, dates & sharing',
      rows: [
        { icon: '🏆', label: 'Badges', desc: 'Achievements & gamified badges', value: `${counts.badges ?? 0} unlocked` },
        { icon: '🔗', label: 'Social Links', desc: 'Your other profiles', comingSoon: true },
        { icon: '🎉', label: 'Member Anniversary', desc: anniversaryDesc, value: anniversaryValue },
        { icon: '🎂', label: 'Birthday Countdown', desc: birthdayDesc, value: birthdayValue },
        { icon: '🔗', label: 'Share Card', desc: 'Copy your profile link', onClick: onShareProfile },
        { icon: '🔒', label: 'Privacy', desc: 'Who can see what', to: '/settings', ownerOnly: true },
      ],
    },
    {
      id: 'friends', icon: '👥', name: 'Friends & Community', desc: 'People & guestbook',
      rows: [
        { icon: '👥', label: 'Friends', desc: 'Your friends list', to: '/friends', value: counts.friends !== undefined ? `${counts.friends} following` : undefined },
        { icon: '⭐', label: 'Top Friends', desc: 'Your closest circle', comingSoon: true },
        {
          icon: '💬', label: 'Guestbook', desc: 'Messages visitors left on this profile',
          value: counts.guestbook !== undefined ? `${counts.guestbook} message${counts.guestbook === 1 ? '' : 's'}` : undefined,
          // Owner: open the Visitors tab (own profile) or scroll to the
          // guestbook section (other user's profile). Others: scroll to
          // the guestbook on this profile.
          onClick: isOwner ? (onOpenActivityTab ? () => onOpenActivityTab('visitors') : onOpenGuestbook) : onOpenGuestbook,
        },
      ],
    },
    {
      id: 'activity', icon: '📊', name: 'Activity & Showcase', desc: 'Views, graph & best shouts',
      rows: [
        { icon: '👀', label: 'Profile Views', desc: 'Who visited your profile', value: counts.visitors !== undefined ? `${counts.visitors} visits` : undefined, onClick: onOpenActivityTab ? () => onOpenActivityTab('visitors') : undefined, ownerOnly: true },
        { icon: '📊', label: 'Activity Graph', desc: 'Shouts + posts, last 14 days', value: activityTotal > 0 ? `${activityTotal} in 14 days` : 'No activity yet' },
        {
          icon: '📌', label: 'Pinned Shout', desc: pinnedShout ? shoutPreview(pinnedShout) : (isOwner ? 'No pinned shout yet — pin one from Shout History' : 'No pinned shout yet'),
          onClick: pinnedShout && onOpenShout ? () => onOpenShout(pinnedShout.id) : undefined,
        },
        {
          icon: '🌟', label: 'Shout of the Week', desc: shoutOfWeek ? `${shoutPreview(shoutOfWeek)} · ❤️ ${reactionCount(shoutOfWeek)}` : 'No shouts this week yet',
          onClick: shoutOfWeek && onOpenShout ? () => onOpenShout(shoutOfWeek.id) : undefined,
        },
      ],
    },
  ];

  const visibleCategories = categories.map((c) => ({
    ...c,
    rows: c.rows.filter((r) => !r.ownerOnly || isOwner),
  }));
  const activeCat = active ? visibleCategories.find((c) => c.id === active) : null;
  const q = query.trim().toLowerCase();
  const searchResults = q
    ? visibleCategories
        .map((c) => ({ ...c, rows: c.rows.filter((r) => `${r.label} ${r.desc}`.toLowerCase().includes(q)) }))
        .filter((c) => c.rows.length > 0)
    : [];

  const renderFeatureRows = (rows: FeatureRow[]) => (
    <div className="space-y-2">
      {rows.map((r) => {
        const inner = (
          <>
            <div className="text-xl shrink-0">{r.icon}</div>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-bold text-slate-900 truncate">{r.label}</p>
              <p className="text-xs text-slate-500 truncate">{r.desc}</p>
            </div>
            {r.comingSoon ? (
              <span className="text-xs font-bold px-2 py-1 rounded-full bg-slate-100 text-slate-500 border border-slate-200 shrink-0">Coming soon</span>
            ) : r.value ? (
              <span className="text-xs font-bold text-blue-700 shrink-0">{r.value}</span>
            ) : null}
            {(r.to || r.onClick) && !r.comingSoon && (
              <span className="text-slate-400 shrink-0">›</span>
            )}
          </>
        );
        const cls = 'w-full flex flex-wrap items-center gap-3 p-3 rounded-xl bg-[#eff6ff]/40 border border-[#cfe0f5]/50 text-left transition-all';
        if (r.comingSoon || (!r.to && !r.onClick)) {
          return (
            <div key={r.label} className={`${cls} opacity-90`}>
              {inner}
            </div>
          );
        }
        if (r.to) {
          return (
            <Link key={r.label} to={r.to} className={`${cls} hover:bg-[#eff6ff] hover:border-blue-500/30`}>
              {inner}
            </Link>
          );
        }
        return (
          <button key={r.label} onClick={r.onClick} className={`${cls} hover:bg-[#eff6ff] hover:border-blue-500/30`}>
            {inner}
          </button>
        );
      })}
    </div>
  );

  return (
    <div className="bg-white border border-[#cfe0f5] rounded-2xl p-4 sm:p-5">
      {/* Template-match (2026-12-07): heading + intro + search box, from
          the profile-preview template. */}
      <div className="mb-4">
        <p className="text-xs sm:text-sm font-bold text-blue-600 uppercase tracking-[0.15em]">Profile er Niche</p>
        <h2 className="text-lg font-black text-slate-900 mt-0.5">Category Onujayi 22 ta Feature</h2>
        <p className="text-sm text-slate-500 mt-1">21 ta feature + notun Wallet — mot 22 ta feature ke 5 ta category te bhag kora hoyeche. Page khulle sudhu 5 ta category card dekhabe — kono list khola thakbe na. Jekono category te tap korlei tar feature list khulbe, ar back korle abar sudhu category guloi dekhabe.</p>
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Feature khujo…"
          aria-label="Search features"
          className="pf-input w-full mt-3"
        />
      </div>
      {activeCat && (
        <div className="mb-3">
          <button onClick={() => setActive(null)} className="px-3 py-2 rounded-xl bg-[#eff6ff] border border-[#cfe0f5] text-blue-700 text-sm font-bold hover:bg-[#dbeafe]">
            ← All categories
          </button>
        </div>
      )}

      {q ? (
        <div className="space-y-4">
          {searchResults.length === 0 && (
            <p className="text-sm text-slate-500 py-2">Kono feature pawa jay ni — onno kichu khujo.</p>
          )}
          {searchResults.map((c) => (
            <div key={c.id}>
              <div className="flex items-center gap-2 mb-2">
                <span className="text-xl">{c.icon}</span>
                <h3 className="text-sm font-black text-slate-900">{c.name}</h3>
              </div>
              {renderFeatureRows(c.rows)}
            </div>
          ))}
        </div>
      ) : !activeCat ? (
        <div>
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-2.5">
            {visibleCategories.map((c) => (
              <button
                key={c.id}
                onClick={() => setActive(c.id)}
                className="bg-[#eff6ff]/50 rounded-xl p-4 border border-[#cfe0f5] text-left hover:border-blue-500/40 hover:bg-[#eff6ff] transition-all"
              >
                <div className="text-2xl mb-2">{c.icon}</div>
                <div className="text-sm font-black text-slate-900 leading-tight">{c.name}</div>
                <div className="text-xs text-slate-500 mt-1 leading-snug">{c.desc}</div>
                <div className="text-xs font-bold text-blue-600 mt-2">{c.rows.length} features →</div>
              </button>
            ))}
          </div>
          <p className="text-xs text-slate-500 mt-3">5 ta category dekhacche — list dekhte jekono category te tap koro.</p>
        </div>
      ) : (
        <div>
          <div className="flex items-center gap-2 mb-3">
            <span className="text-2xl">{activeCat.icon}</span>
            <div>
              <h3 className="text-base font-black text-slate-900 leading-tight">{activeCat.name}</h3>
              <p className="text-xs text-slate-500">{activeCat.desc}</p>
            </div>
          </div>
          {/* Activity graph bars (only on the Activity category). */}
          {activeCat.id === 'activity' && activityTotal > 0 && (
            <div className="flex items-end gap-1 h-12 mb-3 px-1" aria-label="Activity, last 14 days">
              {dayBuckets.map((n, i) => (
                <div key={i} className="flex-1 rounded-t bg-blue-500/70" style={{ height: `${Math.max(8, (n / activityMax) * 100)}%` }} title={`${n} on day ${i + 1}`} />
              ))}
            </div>
          )}
          {renderFeatureRows(activeCat.rows)}
        </div>
      )}
    </div>
  );
};

export default ProfileFeatureCategories;

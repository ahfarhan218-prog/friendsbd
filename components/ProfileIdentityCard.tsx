// ── Template Shop (2026-12-10) — ProfileIdentityCard ────────────────────
// The top of the profile card on /profile (own) and /profile/:id
// (others): avatar, name, verified, role, @handle, session pill, chips,
// Edit/Manage buttons, Today Online + Today Active Point, Sign Out.
// Three purchasable designs (port the preview's VISUAL SYSTEM):
//   Royal Navy (default), Clean Light, Compact — wide + short, NO
//   Level/XP (user order). The Level Bar, Bio, Quick Stats and Last Show
//   stay below this card, unchanged.
// "Today Online Time" = the existing todayOnlineTime (PR #106).
// "Today Active Point" = todayAp, AP earned today (Dhaka day), tracked
// server-side by server/utils/apToday.js from the AP-grant paths —
// never invented client-side. While the viewer is online the timer
// ticks once a second from the live value.
import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import Avatar from './Avatar';
import ProfileAvatarFrame from './ProfileAvatarFrame';
import { EliteName } from './EliteIdentity';
import NewBadge from './NewBadge';
import { useTemplates } from './TemplateContext';
import { identityTplClass } from './TemplateStyles';
import { formatBalance } from '../utils/formatNumber';
import type { User } from '../types';

export interface ProfileIdentityCardProps {
  profile: User;
  isOwnProfile: boolean;
  isStaff: boolean;
  online: boolean;
  onlineLabel: string;
  role: string;
  isBirthdayToday?: boolean;
  profileTheme?: { id: string; label: string; soft?: string; accent?: string } | null;
  membershipYears?: number;
  onAvatarClick: () => void;
  onCameraClick?: () => void;
  uploadingAvatar?: boolean;
  onEdit?: () => void;
  onSignOut?: () => void;
}

function formatOnlineTime(seconds?: number): string {
  if (!seconds || seconds <= 0) return '0s';
  const s = Math.floor(seconds);
  if (s < 60) return `${s}s`;
  const mins = Math.floor(s / 60);
  if (mins < 60) return `${mins}m ${s % 60}s`;
  const hrs = Math.floor(mins / 60);
  return `${hrs}h ${mins % 60}m`;
}

const ProfileIdentityCard: React.FC<ProfileIdentityCardProps> = ({
  profile,
  isOwnProfile,
  isStaff,
  online,
  onlineLabel,
  role,
  isBirthdayToday,
  profileTheme,
  membershipYears,
  onAvatarClick,
  onCameraClick,
  uploadingAvatar,
  onEdit,
  onSignOut,
}) => {
  const { effective: tpl } = useTemplates();
  const design = tpl.identityCard || 'royal-navy';

  // Live session timer: todayOnlineTime ticks once a second while the
  // profile owner is online (the server heartbeat keeps the stored
  // value fresh; this only animates the display).
  const [extraSeconds, setExtraSeconds] = useState(0);
  useEffect(() => {
    if (!online) return;
    const t = setInterval(() => setExtraSeconds((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [online]);
  const todayOnline = (profile.todayOnlineTime || 0) + (online ? extraSeconds : 0);
  const todayAp = profile.todayAp || 0;

  const roleStyle =
    role === 'admin'
      ? { background: 'rgba(244,63,94,0.15)', color: '#fb7185' }
      : role === 'moderator'
        ? { background: 'rgba(249,115,22,0.15)', color: '#fb923c' }
        : { background: 'rgba(37,99,235,0.12)', color: '#2563eb' };
  const roleEmoji = role === 'admin' ? '🛡️' : role === 'moderator' ? '⚖️' : '👤';
  const roleLabel = role.charAt(0).toUpperCase() + role.slice(1);

  return (
    <div className={`tpl-identity-card ${identityTplClass(design)} rounded-3xl p-[18px] sm:p-5 max-w-[760px] w-full text-left`}>
      <div className="flex items-start gap-3">
        {/* Avatar — gold ring + online dot, frame from equipped cosmetics */}
        <div className="relative shrink-0 cursor-pointer" onClick={onAvatarClick} style={{ cursor: 'pointer' }}>
          <ProfileAvatarFrame frame={profile.activeCosmetics?.frame}>
            <Avatar
              src={profile.avatar}
              name={profile.name}
              className="w-14 h-14 rounded-full object-cover border-[3px] border-[#f5b921]"
              textClassName="text-lg"
            />
          </ProfileAvatarFrame>
          {uploadingAvatar && (
            <div className="absolute inset-0 bg-black/60 rounded-full flex items-center justify-center">
              <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin" />
            </div>
          )}
          {isOwnProfile && onCameraClick && (
            <button
              onClick={(e) => { e.stopPropagation(); onCameraClick(); }}
              className="absolute -bottom-1 -right-1 w-6 h-6 bg-blue-600 text-white rounded-lg flex items-center justify-center border-2 border-white shadow"
              aria-label="Change photo"
            >
              <svg width="10" height="10" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z" /><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 13a3 3 0 11-6 0 3 3 0 016 0z" /></svg>
            </button>
          )}
          <span className={`absolute bottom-0 right-0 w-3.5 h-3.5 rounded-full border-[3px] border-white ${online ? 'bg-[#22c55e]' : 'bg-slate-400'}`} title={onlineLabel} />
        </div>

        {/* Name / handle / chips */}
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-1.5 flex-wrap">
            <h1 className="text-[1.12rem] leading-tight font-extrabold truncate" style={{ fontFamily: "'Sora', 'Inter', sans-serif" }}>
              <EliteName user={profile} name={profile.name} showBadge className="text-[1.12rem] font-extrabold" />
            </h1>
            <NewBadge createdAt={profile.createdAt} />
            {isBirthdayToday && <span title="Birthday today!">🎂</span>}
            {profile.isVerified && (
              <svg width="19" height="19" className="w-[19px] h-[19px] text-[#2f9bf0] shrink-0" viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M6.267 3.455a3.066 3.066 0 001.745-.723 3.066 3.066 0 013.976 0 3.066 3.066 0 001.745.723 3.066 3.066 0 012.812 2.812c.051.643.304 1.254.723 1.745a3.066 3.066 0 010 3.976 3.066 3.066 0 00-.723 1.745 3.066 3.066 0 01-2.812 2.812 3.066 3.066 0 00-1.745.723 3.066 3.066 0 01-3.976 0 3.066 3.066 0 00-1.745-.723 3.066 3.066 0 01-2.812-2.812 3.066 3.066 0 00-.723-1.745 3.066 3.066 0 010-3.976 3.066 3.066 0 00.723-1.745 3.066 3.066 0 012.812-2.812zm7.44 5.252a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" /></svg>
            )}
            {profile.isPremium && <span title="Elite member">👑</span>}
          </div>
          <p className="text-[0.9rem] font-semibold opacity-75 truncate">@{profile.username}</p>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold" style={roleStyle}>
              {roleEmoji} {roleLabel}
            </span>
            {(membershipYears || 0) >= 1 && (
              <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-amber-500/10 text-amber-700 border border-amber-500/20">🎖️ {membershipYears} Year Member</span>
            )}
            {profileTheme && profileTheme.id !== 'default' && (
              <span className="px-2.5 py-1 rounded-full text-xs font-bold border" style={{ background: profileTheme.soft, color: profileTheme.accent, borderColor: (profileTheme.accent || '') + '55' }}>🌈 {profileTheme.label} Theme</span>
            )}
          </div>
          {profile.customStatus && (
            <p className="text-sm font-medium mt-1.5 flex items-center gap-1.5">
              <span className="w-1.5 h-1.5 bg-green-500 rounded-full animate-pulse shrink-0" />
              <span className="truncate">{profile.customStatus}</span>
            </p>
          )}
        </div>

        {/* Session pill + Sign Out */}
        <div className="flex flex-col items-end gap-2 shrink-0">
          <span className={`tpl-identity-session inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[0.8rem] font-bold ${online ? '' : 'opacity-70'}`}>
            <span className={`w-[9px] h-[9px] rounded-full ${online ? 'bg-[#22c55e] animate-pulse' : 'bg-slate-400'}`} />
            {online ? `Online · ${formatOnlineTime(todayOnline)}` : onlineLabel}
          </span>
          {isOwnProfile && onSignOut && (
            <button onClick={onSignOut} className="tpl-identity-signout inline-flex items-center gap-[9px] px-[15px] py-2.5 rounded-[13px] text-[0.9rem] font-extrabold">
              <span aria-hidden>🚪</span> Sign Out
            </button>
          )}
        </div>
      </div>

      {/* Edit / Manage */}
      {(isOwnProfile || isStaff) && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {isOwnProfile && onEdit && (
            <button onClick={onEdit} className="tpl-identity-mini-btn px-3 py-2 rounded-xl bg-white/15 border border-white/25 text-xs font-bold hover:bg-white/25" title="Edit profile">✏️ Edit</button>
          )}
          {isStaff && (
            <Link to={`/manage-user/${profile.id}`} className="tpl-identity-mini-btn px-3 py-2 rounded-xl bg-white/15 border border-white/25 text-xs font-bold hover:bg-white/25" title="User Management">🛡️ Manage</Link>
          )}
        </div>
      )}

      {/* Today boxes — side by side, live server values only */}
      <div className="grid grid-cols-2 gap-2.5 mt-3.5">
        <div className="tpl-identity-today rounded-[14px] px-3 py-2.5">
          <div className="text-[1.06rem] font-extrabold leading-tight" style={{ fontFamily: "'Sora', 'Inter', sans-serif" }}>{formatOnlineTime(todayOnline)}</div>
          <div className="tpl-identity-today-label text-[0.72rem] font-bold uppercase tracking-wide">Today Online</div>
        </div>
        <div className="tpl-identity-today rounded-[14px] px-3 py-2.5">
          <div className="text-[1.06rem] font-extrabold leading-tight" style={{ fontFamily: "'Sora', 'Inter', sans-serif" }}>+{formatBalance(todayAp)} AP</div>
          <div className="tpl-identity-today-label text-[0.72rem] font-bold uppercase tracking-wide">Today Active Point</div>
        </div>
      </div>
    </div>
  );
};

export default ProfileIdentityCard;

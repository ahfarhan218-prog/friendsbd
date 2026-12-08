import React from 'react';
import { Link } from 'react-router-dom';
import { isUserOnline, lastSeenLabel, isBotUser } from '../services/presence';

// Profile Design (2026-12-07) — "Last Show" box.
// Three rows, all from real server data, nothing invented:
//   Last Seen      — shared presence rule (services/presence.ts):
//                    bots always online, ghost-mode never online, otherwise
//                    online when lastActiveTime is within 5 minutes.
//   Last Page      — the `currentLocation` field the Layout activity loop
//                    PATCHes every 10 active seconds (server/routes/auth.js
//                    defaults it to 'Home Page' at registration). The label
//                    is inverted back to its route via the same map
//                    Layout.tsx getPageLocationLabel() uses, so the row is a
//                    live link. 'Viewing Profile' links to this profile;
//                    'Browsing' (unknown page) has no link.
//   Online Time — `totalOnlineTime` seconds, incremented by the
//                    server heartbeat. Added to PUBLIC_FIELDS by this build
//                    so other members' profiles show the real value instead
//                    of 0.
const LABEL_TO_ROUTE: Record<string, string> = {
  'Home Page': '/home',
  'Shout History': '/shouts',
  'App Center': '/apps',
  'Chat Room': '/chat',
  'FriendsBD Elite': '/elite-upgrade',
  'My Profile': '/profile',
  'Settings': '/settings',
  'Notifications': '/notifications',
  'Friends List': '/friends',
  'Golden Coin Game': '/coin-game',
  'Silver Rush Game': '/silver-game',
  'Tournaments': '/tournament',
  'Leaderboard': '/ranks',
  'Rewards Store': '/rewards',
  'Daily Missions': '/missions',
  'Quiz Area': '/quiz',
  'Marketplace': '/marketplace',
  'Inventory': '/inventory',
  'Blog': '/blog',
  'Clans': '/clan',
  'Clan Wars': '/clan-wars',
  'Wallet': '/wallet',
  'Cricket PvP': '/cricket-multiplayer',
  'Referrals': '/referrals',
  'Video Call': '/video-call',
  'Events': '/calendar',
  'Groups': '/groups',
  'Live TV': '/live-tv',
  'Gallery': '/gallery',
  'Stories': '/stories',
};

function formatOnlineTime(seconds?: number): string {
  if (!seconds) return '0s';
  if (seconds < 60) return `${seconds}s`;
  const mins = Math.floor(seconds / 60);
  if (mins < 60) return `${mins}m ${seconds % 60}s`;
  return `${Math.floor(mins / 60)}h ${mins % 60}m`;
}

export const ProfileLastShow: React.FC<{ profile: any }> = ({ profile }) => {
  const online = isUserOnline(profile);
  const onlineLabel = isBotUser(profile)
    ? 'Always online'
    : profile.ghostMode
      ? 'Offline'
      : online
        ? 'Online now'
        : (lastSeenLabel(profile) || 'Offline');
  // Last page the user is on — the `currentLocation` page label (string).
  // Coerce defensively: a non-string stored value must never reach the
  // render (React #310 — live crash 2026-12-07). An object with a label
  // still shows its label; anything else falls back to undefined.
  const rawLoc: any = profile.currentLocation;
  const lastPage: string | undefined =
    typeof rawLoc === 'string' ? rawLoc : (rawLoc && typeof rawLoc.label === 'string' ? rawLoc.label : undefined);
  const lastPageRoute =
    lastPage === 'Viewing Profile'
      ? `/profile/${profile.username || profile.id}`
      : lastPage
        ? LABEL_TO_ROUTE[lastPage]
        : undefined;

  return (
    <div className="bg-white border border-[#cfe0f5] rounded-2xl p-4 sm:p-5">
      <h3 className="text-sm font-bold text-slate-500 uppercase tracking-wider mb-3">🕒 Last Show</h3>
      <div className="space-y-2 text-sm">
        <div className="flex items-center gap-2.5">
          <span className="text-base shrink-0">👁️</span>
          <span className="text-slate-500 text-xs sm:text-sm font-bold uppercase tracking-wider w-28 shrink-0 whitespace-nowrap">Last Seen</span>
          <span className={`flex-1 min-w-0 text-right truncate font-medium ${online ? 'text-emerald-700' : 'text-slate-600'}`}>
            {online && <span className="inline-block w-2 h-2 rounded-full bg-emerald-500 animate-pulse mr-1.5" />}
            {onlineLabel}
          </span>
        </div>
        <div className="flex items-center gap-2.5">
          <span className="text-base shrink-0">📍</span>
          <span className="text-slate-500 text-xs sm:text-sm font-bold uppercase tracking-wider w-28 shrink-0 whitespace-nowrap">Last Page</span>
          {lastPage ? (
            lastPageRoute ? (
              <Link to={lastPageRoute} className="flex-1 min-w-0 text-right truncate text-blue-600 font-bold hover:text-blue-800 hover:underline">
                {lastPage} ↗
              </Link>
            ) : (
              <span className="flex-1 min-w-0 text-right truncate text-slate-600 font-medium">{lastPage}</span>
            )
          ) : (
            <span className="flex-1 min-w-0 text-right truncate text-slate-400 font-medium">Not shared yet</span>
          )}
        </div>
        <div className="flex items-center gap-2.5">
          <span className="text-base shrink-0">⏱️</span>
          <span className="text-slate-500 text-xs sm:text-sm font-bold uppercase tracking-wider w-28 shrink-0 whitespace-nowrap">Online Time</span>
          <span className="flex-1 min-w-0 text-right truncate text-slate-600 font-medium">{formatOnlineTime(profile.totalOnlineTime || 0)}</span>
        </div>
      </div>
    </div>
  );
};

export default ProfileLastShow;

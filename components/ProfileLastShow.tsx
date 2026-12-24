import React, { useEffect, useState } from 'react';
import { isUserOnline, lastSeenLabel, idleTimeLabel, isBotUser, presenceState } from '../services/presence';

// Profile Design (2026-12-07) — "Last Show" box.
// Four rows, all from real server data, nothing invented:
//   Last Seen      — shared presence rule (services/presence.ts):
//                    bots always online, otherwise (ghost included —
//                    ghost hides only Last Page, 2026-12-16 rule)
//                    online when lastActiveTime is within 5 minutes.
//   Last Page      — the `currentLocation` field the Layout activity loop
//                    PATCHes every 10 active seconds (server/routes/auth.js
//                    defaults it to 'Home Page' at registration). Display
//                    only — it is NOT a link (2026-12-09 cleanup: the
//                    "Home Page ↗" link duplicated the sidebar Home link).
//   Idle Time      — how long since last activity, in words ("3 min
//                    ago" / "1 day ago"), from the same lastActiveTime
//                    (2026-12-14 user order, above Online Time). Ghost
//                    members show real idle too; bot never idle.
//   Online Time    — TODAY's online time only (2026-12-09 cleanup: the
//                    cumulative total moved out — it duplicated the About
//                    Me row, which is removed). `todayOnlineTime` seconds,
//                    reset by the server heartbeat when the Dhaka date
//                    changes (PATCH /users/:userId/online-time compares the
//                    client-sent Asia/Dhaka dateStr with lastOnlineDate).
//                    Guard: if lastOnlineDate is not today's Dhaka date,
//                    the stored todayOnlineTime is yesterday's — show 0s
//                    rather than a stale figure. Both fields are in
//                    PUBLIC_FIELDS (server/routes/users.js) so other
//                    members' profiles show the real value instead of 0.

// Today's date in Dhaka, same format the heartbeat sends as dateStr
// (components/Layout.tsx: 'en-CA' + Asia/Dhaka → YYYY-MM-DD).
function dhakaToday(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });
}

function formatOnlineTime(seconds?: number): string {
  if (!seconds) return '0s';
  if (seconds < 60) return `${seconds}s`;
  const mins = Math.floor(seconds / 60);
  if (mins < 60) return `${mins}m ${seconds % 60}s`;
  return `${Math.floor(mins / 60)}h ${mins % 60}m`;
}

export const ProfileLastShow: React.FC<{ profile: any }> = ({ profile }) => {
  // Re-render every 30s so Idle Time / Last Seen age live while the
  // profile stays open instead of freezing at page load.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(t);
  }, []);
  const presence = presenceState(profile, now);
  const online = presence !== 'offline';
  const onlineLabel = isBotUser(profile)
    ? 'Always online'
    : presence === 'online'
      ? 'Online now'
      : presence === 'idle'
        ? '🟡 Idle'
      : (lastSeenLabel(profile, now) || 'Offline');
  // Last page the user is on — the `currentLocation` page label (string).
  // Coerce defensively: a non-string stored value must never reach the
  // render (React #310 — live crash 2026-12-07). An object with a label
  // still shows its label; anything else falls back to undefined.
  const rawLoc: any = profile.ghostMode ? undefined : profile.currentLocation;
  const lastPage: string | undefined =
    typeof rawLoc === 'string' ? rawLoc : (rawLoc && typeof rawLoc.label === 'string' ? rawLoc.label : undefined);
  // Today's online time — see the header comment. A stored
  // todayOnlineTime whose lastOnlineDate is not today is yesterday's
  // figure (the server only resets it on the next heartbeat), so it
  // reads 0 until the member is active today. No lastOnlineDate on an
  // old record: fall back to the stored value as-is, nothing invented.
  const onlineTodaySeconds =
    typeof profile.lastOnlineDate === 'string'
      ? (profile.lastOnlineDate === dhakaToday() ? (profile.todayOnlineTime || 0) : 0)
      : (profile.todayOnlineTime || 0);

  return (
    <div className="bg-white border border-[#cfe0f5] rounded-2xl p-4 sm:p-5">
      <h3 className="text-sm font-bold text-slate-500 uppercase tracking-wider mb-3">🕒 Last Show</h3>
      <div className="space-y-2 text-sm">
        <div className="flex items-center gap-2.5">
          <span className="text-base shrink-0">👁️</span>
          <span className="text-slate-500 text-xs sm:text-sm font-bold uppercase tracking-wider w-28 shrink-0 whitespace-nowrap">Last Seen</span>
          <span className={`flex-1 min-w-0 text-right truncate font-medium ${presence === 'online' ? 'text-emerald-700' : presence === 'idle' ? 'text-amber-700' : 'text-slate-600'}`}>
            {online && <span className={`inline-block w-2 h-2 rounded-full mr-1.5 ${presence === 'idle' ? 'bg-amber-400' : 'bg-emerald-500 animate-pulse'}`} />}
            {onlineLabel}
          </span>
        </div>
        <div className="flex items-center gap-2.5">
          <span className="text-base shrink-0">📍</span>
          <span className="text-slate-500 text-xs sm:text-sm font-bold uppercase tracking-wider w-28 shrink-0 whitespace-nowrap">Last Page</span>
          {lastPage ? (
            <span className="flex-1 min-w-0 text-right truncate text-slate-600 font-medium">{lastPage}</span>
          ) : (
            <span className="flex-1 min-w-0 text-right truncate text-slate-400 font-medium">Not shared yet</span>
          )}
        </div>
        <div className="flex items-center gap-2.5">
          <span className="text-base shrink-0">💤</span>
          <span className="text-slate-500 text-xs sm:text-sm font-bold uppercase tracking-wider w-28 shrink-0 whitespace-nowrap">Idle Time</span>
          <span className="flex-1 min-w-0 text-right truncate text-slate-600 font-medium">{idleTimeLabel(profile, now)}</span>
        </div>
        <div className="flex items-center gap-2.5">
          <span className="text-base shrink-0">⏱️</span>
          <span className="text-slate-500 text-xs sm:text-sm font-bold uppercase tracking-wider w-28 shrink-0 whitespace-nowrap">Online Time</span>
          <span className="flex-1 min-w-0 text-right truncate text-slate-600 font-medium">{formatOnlineTime(onlineTodaySeconds)}</span>
        </div>
      </div>
    </div>
  );
};

export default ProfileLastShow;

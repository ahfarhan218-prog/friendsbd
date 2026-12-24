import React from 'react';
import { Link } from 'react-router-dom';
import {
  ACHIEVEMENT_TOTAL, ProfileAchievement, unlockedAchievements,
} from '../utils/profileAchievements';

// Profile Achievements section (2026-12-14): unlocked achievements
// ONLY, with the X/35 count and a View All link to the full list in
// Apps Center (/achievements). User rule: "profile all show korbe na
// ... profile a jeta achieve hobe seitai show korbe".

export const AchievementCard: React.FC<{
  achievement: ProfileAchievement;
  user: any;
  showProgress?: boolean;
}> = ({ achievement: a, user, showProgress }) => {
  const unlocked = a.check(user);
  return (
    <div
      className={`flex items-start gap-2.5 px-3 py-2.5 rounded-xl text-sm font-bold transition-all ${
        unlocked
          ? 'bg-blue-500/10 text-[#1e3a8a] border border-blue-200'
          : 'bg-[#eff6ff]/50 text-slate-500 border border-transparent'
      }`}
    >
      <span className={`text-lg leading-none mt-0.5 ${unlocked ? '' : 'grayscale opacity-30'}`}>
        {a.icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[13px] leading-tight [overflow-wrap:normal]">{a.label}</span>
        {showProgress && (
          <span className="block text-xs font-semibold text-slate-500 mt-0.5 break-words">
            {a.desc}
            {!unlocked && (
              <span className="text-[#2563eb]"> · {a.progress(user)}</span>
            )}
          </span>
        )}
      </span>
      {unlocked && <span className="text-[#2563eb] shrink-0">✓</span>}
    </div>
  );
};

const ProfileAchievementsSection: React.FC<{ profile: any }> = ({ profile }) => {
  const earned = unlockedAchievements(profile);
  return (
    <>
      <div className="flex items-center justify-between mb-2 gap-2">
        <h3 className="text-sm font-bold text-slate-500 uppercase tracking-wider">Achievements</h3>
        <span className="flex items-center gap-2 shrink-0">
          <span className="text-xs sm:text-sm font-bold text-blue-600">
            {earned.length}/{ACHIEVEMENT_TOTAL}
          </span>
          <Link
            to="/achievements"
            className="text-xs sm:text-sm font-bold text-[#2563eb] hover:underline"
          >
            View All →
          </Link>
        </span>
      </div>
      <div className="h-1.5 bg-[#eff6ff] rounded-full overflow-hidden mb-3">
        <div
          className="h-full rounded-full bg-gradient-to-r from-amber-500 to-blue-500 transition-all duration-500"
          style={{ width: `${(earned.length / ACHIEVEMENT_TOTAL) * 100}%` }}
        />
      </div>
      {earned.length > 0 ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {earned.map((a) => (
            <AchievementCard key={a.id} achievement={a} user={profile} />
          ))}
        </div>
      ) : (
        <p className="text-xs font-semibold text-slate-500">
          No achievements unlocked yet —{' '}
          <Link to="/achievements" className="text-[#2563eb] hover:underline">
            see all {ACHIEVEMENT_TOTAL} achievements
          </Link>
          .
        </p>
      )}
    </>
  );
};

export default ProfileAchievementsSection;

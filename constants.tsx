import React from 'react';
import { User, Conversation, AppRoute } from './types';

export const COLORS = {
  primary: '#2563eb',
  secondary: '#3b82f6',
  accent: '#facc15',
  success: '#22c55e',
  danger: '#ef4444',
  bg: '#f0f7ff',
};

// Legacy auth DB initialization (migrated to server-side JWT auth)
// Kept for backward compatibility — no hardcoded credentials stored
export const initializeAuthDB = () => {
  const usersKey = 'friends_bd_users';
  const existing = localStorage.getItem(usersKey);
  if (!existing) {
    localStorage.setItem(usersKey, JSON.stringify([]));
  }
};

initializeAuthDB();

// Fetch live users list (excluding current) helper to update references
export const syncContextWithSession = () => {
  try {
    const session = localStorage.getItem('user_session');
    if (session) {
      const parsedSession: User = JSON.parse(session);
      // Synchronize key properties of MOCK_USER reference
      Object.assign(MOCK_USER, parsedSession);
      
      const allUsers: any[] = JSON.parse(localStorage.getItem('friends_bd_users') || '[]');
      const others = allUsers.filter(u => u.id !== parsedSession.id);
      
      // Update MOCK_FRIENDS in-place to reflect other real registered users
      MOCK_FRIENDS.length = 0;
      others.forEach(o => {
        MOCK_FRIENDS.push({
          id: o.id,
          name: o.name,
          username: o.username || o.name.toLowerCase().replace(/\s/g, '_'),
          avatar: o.avatar || `https://picsum.photos/seed/${o.id}/200`,
          level: o.level || 1,
          points: o.points || 100,
          silverPoints: o.silverPoints || 30,
          goldenCoins: o.goldenCoins || 5,
          plusses: o.plusses || 0,
          isOnline: (o.id === 'bot_chatgirl' || o.username === 'chatgirl' || o.userId === 1) ? true : (o.isOnline !== undefined ? o.isOnline : false),
          isVerified: o.isVerified !== undefined ? o.isVerified : false,
          role: o.role || 'user',
          mutualFriends: 0
        });
      });
    }
  } catch (e) {
    console.error('Core sync failed:', e);
  }
};

// Non-privileged guest placeholder used only as the empty "no session" value
// for the shared mutable current-user reference. It must NEVER carry an
// admin/moderator role, premium, or verified status: logged-out renders must
// not impersonate any user. Real sessions overwrite it in place via
// Object.assign (see syncContextWithSession / App login/logout handlers),
// and logout resets it back to this blank guest.
export const MOCK_USER: User = {
  id: '',
  name: '',
  username: '',
  avatar: '',
  level: 1,
  points: 0,
  silverPoints: 0,
  goldenCoins: 0,
  plusses: 0,
  isOnline: false,
  isPremium: false,
  isVerified: false,
  role: 'user'
};

export const MOCK_FRIENDS: User[] = [];

export const APP_DRAWER_DATA = [
  {
    id: 'games_contests',
    name: 'Games & Tournaments',
    desc: 'Participate in tournaments, play coin games, or test your luck in the lottery.',
    icon: '🎮',
    columns: 4,
    apps: [
      { id: AppRoute.TOURNAMENT, name: 'Cricket Tournament', icon: '🏏', color: 'bg-blue-50 text-blue-700 border-blue-200' },
      { id: AppRoute.COIN_GAME, name: 'Golden Coin', icon: '💰', color: 'bg-blue-50 text-blue-700 border-blue-200' },
      { id: AppRoute.SILVER_GAME, name: 'Silver Rush', icon: '🔘', color: 'bg-blue-50 text-blue-700 border-blue-200' },
      { id: AppRoute.LOTTO, name: 'Lotto', icon: '✨', color: 'bg-blue-50 text-blue-700 border-blue-200' },
      { id: 'genie-cave', name: 'Genie Cave', icon: '🧞‍♂️', color: 'bg-blue-50 text-blue-700 border-blue-200' },
      { id: 'farm', name: 'Farm', icon: '🚜', color: 'bg-blue-50 text-blue-700 border-blue-200' },
      { id: 'ludo', name: 'Ludo', icon: '🎲', color: 'bg-blue-50 text-blue-700 border-blue-200' },
      { id: AppRoute.CRICKET, name: 'Cricket', icon: '🏏', color: 'bg-blue-50 text-blue-700 border-blue-200' },
      { id: 'football', name: 'Football', icon: '⚽', color: 'bg-blue-50 text-blue-700 border-blue-200' },
      { id: 'colorball', name: 'Color Ball', icon: '🎨', color: 'bg-gradient-to-tr from-amber-400/20 to-blue-500/20 text-blue-700 border-blue-200' },
      { id: AppRoute.MONSTER_CATCHER, name: 'Monster Catcher', icon: '🐲', color: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20' },
      { id: AppRoute.DISTRICT_CONQUEST, name: 'District Conquest BD', icon: '🗺️', color: 'bg-blue-500/10 text-blue-500 border-blue-500/20' },
      { id: 'magic-mystery-castle', name: 'Magic Mystery Castle', icon: '🏰', color: 'bg-indigo-500/10 text-indigo-500 border-indigo-500/20' },
      { id: 'cricket-2', name: 'Cricket 2', icon: '📝', color: 'bg-blue-50 text-blue-700 border-blue-200' },
      // 47 site features
      { id: 'spin', name: 'Lucky Spin', icon: '🎡', color: 'bg-blue-50 text-blue-700 border-blue-200' },
      { id: 'duels', name: 'Duels', icon: '⚔️', color: 'bg-blue-50 text-blue-700 border-blue-200' },
    ]
  },
  {
    id: 'explore',
    name: 'Explore',
    desc: 'Discover marketplace, blogs, events and more.',
    icon: '🧭',
    columns: 4,
    apps: [
      { id: 'marketplace', name: 'Marketplace', icon: '🏪', color: 'bg-indigo-500/10 text-indigo-400 border-indigo-500/20' },
      { id: 'inventory',   name: 'Inventory',   icon: '🎒', color: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20' },
      { id: 'blog',        name: 'Blog',        icon: '📝', color: 'bg-blue-500/10 text-blue-400 border-blue-500/20' },
      { id: 'clan',        name: 'Clans',       icon: '⚔️', color: 'bg-blue-500/10 text-blue-400 border-blue-500/20' },
      { id: 'calendar',    name: 'Events',      icon: '📅', color: 'bg-blue-500/10 text-blue-400 border-blue-500/20' },
      { id: 'groups',      name: 'Groups',      icon: '👥', color: 'bg-teal-500/10 text-teal-400 border-teal-500/20' },
      { id: 'gallery',     name: 'Gallery',     icon: '🖼️', color: 'bg-amber-500/10 text-amber-400 border-amber-500/20' },
      { id: 'stories',     name: 'Stories',     icon: '📸', color: 'bg-blue-500/10 text-blue-400 border-blue-500/20' },
      // 47 site features
      // FIX-04: Live TV hidden 2026-12-04 — 172/181 streams dead (see
      // pages/LiveTVDashboard.tsx header). Re-add only once working
      // streams are secured and probed.
    ]
  },
  {
    id: 'social_community',
    name: 'Social & Community',
    desc: 'Connect with community members, chat in rooms, or check forum topics.',
    icon: '💬',
    columns: 5,
    apps: [
      { id: AppRoute.MY_PROFILE, name: 'My Profile', icon: '👤', color: 'bg-blue-50 text-blue-700 border-blue-200' },
      { id: 'inbox', name: 'Inbox', icon: '📩', color: 'bg-blue-50 text-blue-700 border-blue-200' },
      { id: AppRoute.CONFERENCE, name: 'Conference', icon: '📹', color: 'bg-blue-50 text-blue-700 border-blue-200' },
      { id: AppRoute.NOTIFICATIONS, name: 'Notification', icon: '🔔', color: 'bg-blue-50 text-blue-700 border-blue-200' },
      { id: AppRoute.FRIENDS, name: 'Friends', icon: '👥', color: 'bg-blue-50 text-blue-700 border-blue-200' },
      { id: 'requests', name: 'Requests', icon: '👥', color: 'bg-blue-50 text-blue-700 border-blue-200' },
      { id: AppRoute.FORUM_HOME, name: 'Forums', icon: '💬', color: 'bg-blue-50 text-blue-700 border-blue-200' },
      { id: 'timeline', name: 'Timeline', icon: '🕒', color: 'bg-blue-50 text-blue-700 border-blue-200' },
      { id: AppRoute.SHOUTS, name: 'Shouts', icon: '📣', color: 'bg-blue-50 text-blue-700 border-blue-200' },
      { id: AppRoute.SMILEY, name: 'Smiley', icon: '😊', color: 'bg-blue-50 text-blue-700 border-blue-200' },
      // 47 site features
      { id: 'saved', name: 'Saved Posts', icon: '🔖', color: 'bg-blue-50 text-blue-700 border-blue-200' },
      { id: 'rooms', name: 'Chat Rooms', icon: '🏠', color: 'bg-blue-50 text-blue-700 border-blue-200' },
      { id: 'memories', name: 'Memories', icon: '🕰️', color: 'bg-blue-50 text-blue-700 border-blue-200' },
      { id: 'scheduled', name: 'Scheduled Shouts', icon: '⏰', color: 'bg-blue-50 text-blue-700 border-blue-200' }
    ]
  },
  {
    id: 'ranks_rewards',
    name: 'Ranks & Rewards',
    desc: 'Track your XP leaderboard progress, complete missions, or redeem achievements.',
    icon: '🏆',
    columns: 5,
    apps: [
      { id: AppRoute.RANKS, name: 'Leaderboard', icon: '🏆', color: 'bg-blue-50 text-blue-700 border-blue-200' },
      // Moved 2026-12-13 from Store to Ranks & Rewards (user order).
      { id: AppRoute.TOP_MEMBERS, name: 'Top Member', icon: '👑', color: 'bg-blue-50 text-blue-700 border-blue-200' },
      { id: AppRoute.MOST_LOVED, name: 'Most Loved', icon: '❤️', color: 'bg-blue-50 text-blue-700 border-blue-200' },
      { id: AppRoute.AP_LEADERBOARD, name: 'AP Board', icon: '🔮', color: 'bg-blue-50 text-blue-700 border-blue-200' },
      { id: AppRoute.REWARDS, name: 'Rewards', icon: '🎗️', color: 'bg-blue-50 text-blue-700 border-blue-200' },
      { id: AppRoute.MISSIONS, name: 'Missions', icon: '🎯', color: 'bg-blue-50 text-blue-700 border-blue-200' },
      // Re-added 2026-12-06: real quizzes exist now (RP Reward System, PR #61).
      // No hardcoded badge — Apps.tsx shows the real quiz count.
      { id: AppRoute.QUIZ, name: 'Quiz Area', icon: '🧠', color: 'bg-blue-50 text-blue-700 border-blue-200' },
      { id: 'winners', name: 'Winners', icon: '🥇', color: 'bg-blue-50 text-blue-700 border-blue-200' },
      // Achievements (2026-12-14): full list of 35 with progress;
      // profiles show unlocked only + View All to here.
      { id: AppRoute.ACHIEVEMENTS, name: 'Achievements', icon: '🏅', color: 'bg-blue-50 text-blue-700 border-blue-200' },
    ]
  },
  {
    id: 'store_marketplace',
    name: 'Store',
    desc: 'Purchase customized items and convert coins.',
    icon: '👑',
    columns: 5,
    apps: [
      // FIX-18 (P2): the 'FriendsBD Elite' tile is REMOVED from navigation.
      // The /elite-upgrade route and its server pricing still exist, but
      // the page grants Elite in localStorage whenever its backend call
      // fails (client-side fallback in EliteUpgradeDashboard), so an
      // upgrade is not a verified purchase yet. Until the fallback is
      // removed and Elite is a real verified offer, the page must not be
      // linked anywhere — a promise page with nothing trustworthy behind
      // it. Do not re-add this tile without that fix.
      // Profile Shop (/shop: frames/themes/styles) and Gift Shop
      // (/gifts: send virtual gifts) are different pages — the old
      // single tile labelled /shop as 'Gift Shop' (Apps partial C).
      { id: AppRoute.SHOP, name: 'Profile Shop', icon: '🛍️', color: 'bg-blue-50 text-blue-700 border-blue-200' },
      { id: 'gifts', name: 'Gift Shop', icon: '🎁', color: 'bg-blue-50 text-blue-700 border-blue-200' },
      { id: 'popularity', name: 'Popularity', icon: '👜', color: 'bg-blue-50 text-blue-700 border-blue-200' },
      { id: 'verified', name: 'Verified', icon: '✔️', color: 'bg-blue-50 text-blue-700 border-blue-200' },
      { id: 'convert', name: 'Convert', icon: '⛓️', color: 'bg-blue-50 text-blue-700 border-blue-200' },
      { id: 'subscribe', name: 'Subscribe', icon: '⚡', color: 'bg-blue-50 text-blue-700 border-blue-200' },
      // Elite Tools (Phase 1, 2026-12-09): the single page for all 31
      // Elite tools — 11 live benefits + 20 coming soon.
      { id: 'elite-tools', name: 'Elite Tools', icon: '👑', color: 'bg-amber-50 text-amber-800 border-amber-300' },
      { id: '3d_theme', name: '3D Theme', icon: '🎨', color: 'bg-blue-50 text-blue-700 border-blue-200' },
      { id: 'win_gift', name: 'Win Gift', icon: '🏅', color: 'bg-blue-50 text-blue-700 border-blue-200' },
    ]
  },
  {
    id: 'system_tools',
    name: 'Tools & Moderation',
    desc: 'Access staff dashboards, seek tech support, or manage BBCode formatting.',
    icon: '🛡️',
    columns: 4,
    apps: [
      { id: 'staff', name: 'Staff Panel', icon: '🛡️', color: 'bg-blue-50 text-blue-700 border-blue-200' },
      { id: AppRoute.SUPPORT, name: 'Support', icon: '🎧', color: 'bg-blue-50 text-blue-700 border-blue-200' },
      { id: AppRoute.REMINDERS, name: 'Reminders', icon: '⏰', color: 'bg-blue-50 text-blue-700 border-blue-200' },
      { id: AppRoute.BB_DASHBOARD, name: 'BB Dashboard', icon: '📊', color: 'bg-blue-50 text-blue-700 border-blue-200' },
      { id: AppRoute.BB_EDITOR, name: 'BB Editor', icon: '📝', color: 'bg-blue-500/10 text-blue-400 border-blue-500/20' },
      { id: AppRoute.BB_GUIDE, name: 'BB Guide', icon: '📚', color: 'bg-indigo-500/10 text-indigo-400 border-indigo-500/20' },
      { id: 'stats', name: 'Statistics', icon: '📊', color: 'bg-blue-500/10 text-blue-400 border-blue-500/20' },
    ]
  }
];

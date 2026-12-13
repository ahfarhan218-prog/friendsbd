import { mongoService, API_BASE, getAuthHeaders } from './mongoService';
import { User, SiteNotification } from '../types';
import { xpBadgeForPoints } from '../utils/xpBadge';

const apiFetch = async <T>(path: string, options?: RequestInit): Promise<T> => {
  const res = await fetch(`${API_BASE}${path}`, {
    // Mutating notification routes now require auth (M5) — send the Bearer token.
    headers: getAuthHeaders(),
    ...options
  });
  if (!res.ok) throw new Error(`API ${path} failed: ${res.status}`);
  return res.json();
};

// XP badge titles replace Level (2026-12-14): thresholds double from
// 300 XP — see utils/xpBadge.ts. XP_PER_LEVEL/levelFromPoints remain
// only as legacy internal helpers (no user-facing Level text).
export const XP_PER_LEVEL = 150;
export const levelFromPoints = (points: number): number =>
  Math.max(1, Math.floor((points || 0) / XP_PER_LEVEL) + 1);

export const notificationService = {
  /**
   * Helper to send a notification to a specific user.
   */
  sendNotification: async (
    targetUserId: string,
    type: 'MENTION' | 'LIKE' | 'REWARD' | 'FRIEND_REQ' | 'SYSTEM' | 'REACTION' | 'GAME_ALERT' | 'MESSAGE' | 'REPLY' | 'LEVEL_UP',
    sender: { id: string; name: string; avatar: string },
    message: string,
    link?: string
  ): Promise<void> => {
    // LEVEL_UP is a self-notification (new XP badge) — self-send is
    // allowed for it; every other type skips self-notifications.
    if (!targetUserId || (targetUserId === sender.id && type !== 'LEVEL_UP')) return;

    const notif: SiteNotification = {
      id: `${type.toLowerCase()}_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`,
      senderId: sender.id,
      senderName: sender.name,
      senderAvatar: sender.avatar,
      type,
      message,
      timestamp: Date.now(),
      isRead: false,
      link
    };

    await mongoService.addNotification(targetUserId, notif);
  },

  /**
   * Badge-up check: call after an action that increases a user's points.
   * Compares the XP badge before/after (2x thresholds from 300 XP) and
   * sends a LEVEL_UP notification when they cross into a new badge.
   */
  maybeLevelUp: async (
    user: { id: string; name: string; avatar: string },
    pointsBefore: number,
    pointsAfter: number
  ): Promise<void> => {
    try {
      const before = xpBadgeForPoints(pointsBefore);
      const after = xpBadgeForPoints(pointsAfter);
      if (after.index <= before.index) return;
      await notificationService.sendNotification(
        user.id,
        'LEVEL_UP',
        { id: 'system', name: 'FriendsBD', avatar: user.avatar },
        `🎉 New badge: ${after.name}! Keep earning XP to climb higher.`,
        '/profile'
      );
    } catch (err) {
      console.warn('Badge-up notification error:', err);
    }
  },

  maybeBadgeUp: async (user: { id: string; name: string; avatar: string }, pointsBefore: number, pointsAfter: number): Promise<void> =>
    notificationService.maybeLevelUp(user, pointsBefore, pointsAfter),

  /**
   * Parses text content for @username tags, resolves usernames to user IDs via API,
   * and dispatches a MENTION notification to matching users.
   */
  handleMentions: async (
    content: string,
    author: { id: string; name: string; avatar: string },
    link: string,
    contextTitle: string
  ): Promise<void> => {
    const mentionRegex = /@([a-zA-Z0-9_]+)/g;
    const matches = [...content.matchAll(mentionRegex)];
    const usernames = Array.from(new Set(matches.map(m => m[1].toLowerCase())));

    if (usernames.length === 0) return;

    try {
      for (const username of usernames) {
        const users = await apiFetch<User[]>(`/users/by-username/${username}`);
        for (const user of users) {
          if (user && user.id && user.id !== author.id) {
            notificationService.sendNotification(
              user.id,
              'MENTION',
              author,
              `mentioned you in ${contextTitle}: "${content.substring(0, 35)}..."`,
              link
            );
          }
        }
      }
    } catch (err) {
      console.warn('Mention processing failed:', err);
    }
  }
};

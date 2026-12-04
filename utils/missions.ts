import { User, DailyMission } from '../types';
import { mongoService } from '../services/mongoService';
import { triggerToast } from '../components/NotificationToast';

export const DAILY_MISSIONS: DailyMission[] = [
  { id: 'daily_login',   title: 'Daily Check-in',     description: 'Log in to the app today',                        rewardType: 'points',       rewardAmount: 50  },
  { id: 'visit_forum',   title: 'Community Citizen',   description: 'Visit the community forums and explore topics',  rewardType: 'silverPoints', rewardAmount: 10  },
  { id: 'play_game',     title: 'Gamer',               description: 'Play any game (Golden Coin, Silver Rush)',       rewardType: 'goldenCoins',  rewardAmount: 2   },
  { id: 'send_message',  title: 'Social Butterfly',    description: 'Send a message to a friend today',               rewardType: 'silverPoints', rewardAmount: 15  },
  { id: 'visit_profile', title: 'Profile Visitor',     description: 'Visit your own profile page',                    rewardType: 'points',       rewardAmount: 25  },
];

export const checkMissionCompletion = async (user: User, missionId: string) => {
  if (!user || !user.id || user.id === 'me') return user; // Skip for mock user

  const mission = DAILY_MISSIONS.find(m => m.id === missionId);
  if (!mission) return user;

  // AUDIT-B4: completion is decided server-side (POST /missions/:id/complete).
  // The old code awarded itself via mongoService.updateUser, but the
  // self-update allow-list (C-3) drops economy fields, so nothing persisted
  // while the toast still fired on every visit. Toast ONLY when the server
  // confirms a fresh completion; an unverified or already-completed mission
  // is silent, and the server's user record is the source of truth.
  try {
    const res = await mongoService.completeMission(missionId);
    if (!res || !res.success || !res.completed || res.alreadyCompleted) {
      // Unverified (requirement not met yet), already done today, or the
      // request failed — no toast, no local state change. Sync from the
      // server's user record when one was returned.
      return res?.user ? ({ ...user, ...res.user } as User) : user;
    }

    // Show toast for reward — server-confirmed only.
    triggerToast({
      id: `mission-${missionId}-${Date.now()}`,
      senderId: 'system',
      senderName: 'Mission Completed',
      senderAvatar: 'https://picsum.photos/seed/mission/200',
      type: 'REWARD',
      message: `You earned ${mission.rewardAmount} ${mission.rewardType.replace('Points', ' Points').replace('Coins', ' Coins')}!`,
      timestamp: Date.now(),
      isRead: false
    });

    // Return the updated user so local context/state can be synced if needed
    return res.user ? ({ ...user, ...res.user } as User) : user;
  } catch (error) {
    console.error('Failed to update mission', error);
    return user;
  }
};

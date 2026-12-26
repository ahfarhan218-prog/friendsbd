import { stripBBCode } from '../utils/textUtils';
import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { ShoutEntry, ShoutReply, SiteNotification, User } from '../types';
import ShoutCard from '../components/ShoutCard';
import { triggerToast } from '../components/NotificationToast';
import { mongoService, API_BASE, getAuthHeaders } from '../services/mongoService';
import { isUserOnline } from '../services/presence';
import { selectTodayActive } from '../utils/todayActive';
import { isRewardSpotlightVisible } from '../utils/rewardSpotlightWindow';
import { isMaleGender, isFemaleGender } from '../utils/gender';
import { filterTodayDhaka, topMembersToday, topOnlineToday, memberShouts, shouterStats } from '../utils/highlightsToday';
import { selectNewestMember, joinedAgoLabel } from '../utils/newestMember';
import { formatAp } from '../utils/formatNumber';
import { formatTotalOnlineTime } from '../utils/formatOnlineTime';
import { isStaffUser, isPremiumActive } from '../services/membership';
import { canSeeAdminPanelGear } from '../services/permissions';
import { apTransactionService } from '../services/apTransactionService';
import { getSocket } from '../services/socketService';
import { useLoadTimeout } from '../utils/loadTimeout';
import Avatar from '../components/Avatar';
import HomeProfileCard from '../components/HomeProfileCard';
import { NumberSkeleton } from '../components/LoadingSkeleton';
import { rpService, RpLeaderboardEntry, RpFeedItem, positionMedal, positionLabel } from '../services/rpService';
import HomeQuizCard from '../components/HomeQuizCard';
import { QUIZ_SYSTEM_HIDDEN } from '../utils/quizVisibility';
import SpecialDayBanner from '../components/SpecialDayBanner';
import FriendsBDLogo from '../components/FriendsBDLogo';
import { InboxUnreadBadge, useNotificationCounts, unreadMessagesLabel } from '../components/InboxUnreadBadge';
import { getReactionEmoji } from '../utils/shoutReactions';
import { avatarCandidates, mergeAvatarFields } from '../utils/defaultAvatar';
import {
  mergePendingReplies, prunePendingReplies, PendingReplies,
  buildOptimisticReply, appendReply, removeReply,
} from '../utils/shoutFeedSync';
import { SmileyPicker, SmileySuggest } from '../components/SmileyPicker';
import { buildReplyShoutContent } from '../utils/shoutReplyOrder';
import { extractSmileyCodes, recordUsage } from '../services/smileyService';
// Template Shop (2026-12-10): Home title + main card variants.
import { useTemplates } from '../components/TemplateContext';
import { homeTitleTplClass, homeCardTplClass } from '../components/TemplateStyles';
import {
  bannerApi, featuredApi, profileApi, memoriesApi, shoutsApi, shoutNotifApi,
  scheduledShoutsApi, shopApi, sfErr, SiteBanner, FeaturedMember, BirthdayUser,
} from '../services/siteFeatures';


// Dhaka day-of-month (Asia/Dhaka): the birthday wish card shows only
// members whose birthday is TODAY — the server's /users/birthdays list
// is month-based, so matching the Dhaka day is the same-day filter.
const dhakaDayOfMonth = (): number =>
  Number(new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' }).split('-')[2]);

const Home: React.FC = () => {
  const navigate = useNavigate();
  // Template Shop: the Home title + main card variants (server-resolved
  // active templates, preview override applied). Hooks stay at the top —
  // above the maintenance early return below.
  const { effective: tpl } = useTemplates();
  const [shoutText, setShoutText] = useState('');
  const [showSmileyPicker, setShowSmileyPicker] = useState(false);
  const [shouts, setShouts] = useState<ShoutEntry[]>([]);
  // FIX-21: the feed used to show "No shouts yet" before the first poll
  // returned — a false empty state on a slow connection. Track the first
  // poll; after 5s without one, show a retry instead of the empty state.
  // The poller keeps running, so a late response still fills the feed.
  const [shoutsLoaded, setShoutsLoaded] = useState(false);
  const [shoutsError, setShoutsError] = useState(false);
  const [shoutRetryKey, setShoutRetryKey] = useState(0);
  const feedTimedOut = useLoadTimeout(!shoutsLoaded);
  const [activeUser, setActiveUser] = useState<User | null>(null);
  const [editingShout, setEditingShout] = useState<ShoutEntry | null>(null);
  const [replyingTo, setReplyingTo] = useState<ShoutEntry | null>(null);
  const [announcement, setAnnouncement] = useState<string | null>(null);
  // Home quiz strip (2026-12-25): one line under News, counts only.
  // Server-authoritative Top Shouter today (all today's shouts, not
  // the latest-50 feed window which undercounts past 50/day).
  const [serverTopShouter, setServerTopShouter] = useState<{ name: string; count: number; counts: Map<string, number> } | null>(null);
  const [quizCounts, setQuizCounts] = useState<{ running: number; upcoming: number; nextStartAt: number | null; runningEndsAt: number | null } | null>(null);
  // Home tournament strip (2026-12-25): one line under the quiz strip.
  const [tournamentCounts, setTournamentCounts] = useState<{ running: number; upcoming: number; nextStartAt: number | null } | null>(null);
  const [currentTime, setCurrentTime] = useState(new Date());
  const [isLockdown, setIsLockdown] = useState(false);
  const [isMaintenance, setIsMaintenance] = useState(false);
  const [usersList, setUsersList] = useState<User[]>([]);
  // Zero-flash fix: online counts are unknown (skeleton), not 0,
  // until the first /users poll lands.
  const [usersLoaded, setUsersLoaded] = useState(false);
  // Profile XP/AP/online come from the session snapshot first, which
  // can be stale-zero; skeleton until the fresh server record lands.
  const [profileStatsLoaded, setProfileStatsLoaded] = useState(false);
  // Live socket-connected user ids (server truth, GET /users/online,
  // refreshed every 5s) — passed to the shared presence rule so the
  // stat tiles agree with the Members page at all times.
  const [socketOnlineIds, setSocketOnlineIds] = useState<Set<string>>(new Set());
  const [activities, setActivities] = useState<any[]>([]);
  const [photos, setPhotos] = useState<any[]>([]);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [shoutType, setShoutType] = useState<'normal' | 'quiz'>('normal');
  const shoutsRef = useRef<ShoutEntry[]>([]);
  shoutsRef.current = shouts;
  // Pending replies (2026-12-06 live fix): same poll-clobber as
  // ShoutHistory — an in-flight reply vanished at the next 3s poll
  // and only reappeared after a refresh. See utils/shoutFeedSync.
  const pendingRepliesRef = useRef<PendingReplies>({});

  // ── 47 site features: banner, featured member, birthdays, memories ────
  const [siteBanner, setSiteBanner] = useState<SiteBanner | null>(null);
  const [featured, setFeatured] = useState<FeaturedMember | null>(null);
  // Hide-when-empty (2026-12-07): null = not loaded yet, so the cards stay
  // hidden while loading and only appear when loaded AND non-empty.
  const [birthdays, setBirthdays] = useState<BirthdayUser[] | null>(null);
  // Birthday wish card (2026-12-10): carousel index + touch position for
  // swipe. Hooks stay above the first early return.
  const [birthdayIdx, setBirthdayIdx] = useState(0);
  const birthdayTouchX = useRef<number | null>(null);
  const [memoriesCount, setMemoriesCount] = useState<number | null>(null);
  // Composer extras: anonymous shout, schedule, owned shout styles.
  const [anonMode, setAnonMode] = useState(false);
  const [scheduleAt, setScheduleAt] = useState('');
  const [ownedStyles, setOwnedStyles] = useState<{ id: string; name: string }[]>([]);
  const [selectedStyle, setSelectedStyle] = useState('');
  // ── Elite Member Tools (Phase 4: SOCIAL) ──────────────────────────
  // Gold Elite shout style: the composer toggle is Elite-only, and the
  // server stores eliteStyle=true only for active Elite authors — a
  // forged flag from anyone else is ignored server-side.
  const [eliteStyle, setEliteStyle] = useState(false);
  // Compact composer: schedule/style inputs stay hidden behind icon
  // pills and expand on tap, so the toolbar is one small row.
  const [showSchedule, setShowSchedule] = useState(false);
  const [showStylePicker, setShowStylePicker] = useState(false);
  // Per-shout mute (idea 6): fetched once, passed down to ShoutCard.
  const [mutedShouts, setMutedShouts] = useState<string[]>([]);
  // Inbox icon unread badge: shared effective-unread store (same
  // count as Inbox header/tab, socket instant + counts poll).
  const { unreadMsg: unreadMsgs, pulse: msgBadgePulse } = useNotificationCounts(activeUser?.id);

  // Same-day birthdays only: /users/birthdays returns this month's list,
  // so matching the Dhaka day-of-month is exactly "birthday is today".
  // The card is hidden entirely when the list is empty (hide-when-empty).
  const todaysBirthdays = (birthdays ?? []).filter(b => b.day === dhakaDayOfMonth());
  const birthdaySafeIdx = todaysBirthdays.length > 0 ? birthdayIdx % todaysBirthdays.length : 0;

  // Birthday carousel auto-advance (~4s per wish, only when several share
  // the day; paused for reduced motion).
  useEffect(() => {
    if (todaysBirthdays.length <= 1) return;
    if (typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const t = setInterval(() => setBirthdayIdx(i => (i + 1) % todaysBirthdays.length), 4000);
    return () => clearInterval(t);
  }, [todaysBirthdays.length]);

  useEffect(() => {
    bannerApi.get().then(b => { if (b?.enabled) setSiteBanner(b); }).catch(() => {});
    // Muted shouts (idea 6) — once on mount; mute state lives server-side.
    shoutNotifApi.mutedMine().then(ids => { if (Array.isArray(ids)) setMutedShouts(ids); }).catch(() => {});
    featuredApi.current().then(setFeatured).catch(() => {});
    profileApi.birthdays().then(setBirthdays).catch(() => {});
    memoriesApi.mine().then(m => setMemoriesCount(Array.isArray(m) ? m.length : 0)).catch(() => {});
    shopApi.mine().then(m => {
      const owned = Array.isArray((m as any)?.cosmetics) ? (m as any).cosmetics : (Array.isArray((m as any)?.owned) ? (m as any).owned : []);
      setSelectedStyle((m as any)?.activeCosmetics?.shoutStyle || '');
      // Style names need the catalog — fetch it once for labels.
      shopApi.catalog().then(cat => {
        setOwnedStyles(cat.filter(i => i.kind === 'shoutStyle' && owned.includes(i.id)).map(i => ({ id: i.id, name: i.name })));
      }).catch(() => {});
    }).catch(() => {});
  }, []);

  // ── RP Reward System: Hall of Fame, Monthly Champion, Reward Feed ──────
  // All best-effort: a failed RP load must never break Home.
  const [hallOfFame, setHallOfFame] = useState<RpLeaderboardEntry[]>([]);
  const [hallFameIdx, setHallFameIdx] = useState(0);
  const [hallFamePaused, setHallFamePaused] = useState(false);
  const [hallFameCycle, setHallFameCycle] = useState(0);
  const [documentHidden, setDocumentHidden] = useState(() => typeof document !== 'undefined' && document.hidden);
  const hallFameScrollRef = useRef<HTMLDivElement>(null);
  const hallFameResumeRef = useRef<number | null>(null);
  const hallFameCount = Math.min(3, hallOfFame.length);

  const pauseHallFame = () => {
    if (hallFameResumeRef.current !== null) window.clearTimeout(hallFameResumeRef.current);
    hallFameResumeRef.current = null;
    setHallFamePaused(true);
  };
  const resumeHallFame = (delay = 0) => {
    if (hallFameResumeRef.current !== null) window.clearTimeout(hallFameResumeRef.current);
    if (delay > 0) {
      hallFameResumeRef.current = window.setTimeout(() => {
        hallFameResumeRef.current = null;
        setHallFamePaused(false);
      }, delay);
    } else {
      hallFameResumeRef.current = null;
      setHallFamePaused(false);
    }
  };

  useEffect(() => {
    const onVisibilityChange = () => setDocumentHidden(document.hidden);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (hallFameResumeRef.current !== null) window.clearTimeout(hallFameResumeRef.current);
    };
  }, []);

  // Mobile Hall of Fame auto-swipe: advance every 4 seconds and loop
  // 1 → 2 → 3 → 1. Touch, hover, keyboard focus, a hidden tab, and
  // reduced-motion all pause it; manual swipe/number taps reset the
  // timer through hallFameIdx/hallFameCycle. PC shows all 3 cards, so
  // auto-scroll only runs below the sm breakpoint.
  useEffect(() => {
    if (hallFameCount < 2 || hallFamePaused || documentHidden) return;
    if (hallFameIdx >= hallFameCount) {
      setHallFameIdx(0);
      return;
    }
    const timer = window.setTimeout(() => {
      const el = hallFameScrollRef.current;
      if (!el || document.hidden) return;
      if (!window.matchMedia('(max-width: 639px)').matches) return;
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      const next = (hallFameIdx + 1) % hallFameCount;
      setHallFameIdx(next);
      el.scrollTo({ left: next * el.clientWidth, behavior: 'smooth' });
    }, 4000);
    return () => window.clearTimeout(timer);
  }, [hallFameCount, hallFameIdx, hallFamePaused, hallFameCycle, documentHidden]);
  const [monthlyChampion, setMonthlyChampion] = useState<any | null>(null);
  const [rpFeed, setRpFeed] = useState<RpFeedItem[]>([]);
  const [rpSeason, setRpSeason] = useState<any | null>(null);

  useEffect(() => {
    rpService.getHallOfFame().then(setHallOfFame).catch(() => {});
    rpService.getCurrentSeason().then(setRpSeason).catch(() => {});
    // Winner Spotlight + Recent Rewards show only for 30 minutes after
    // a reward event (user rule 2026-12-23), so the feed + champion are
    // re-polled every 60s: a reward granted while Home is open appears
    // without a refresh, and the 1s currentTime tick hides the cards
    // the moment the window ends.
    const loadRewardCards = () => {
      rpService.getMonthlyChampion().then(setMonthlyChampion).catch(() => {});
      rpService.getRpFeed(5).then(setRpFeed).catch(() => {});
    };
    loadRewardCards();
    const rewardTimer = setInterval(loadRewardCards, 60000);
    return () => clearInterval(rewardTimer);
  }, []);

  // 30-minute window from the newest approved reward's server
  // timestamp; hidden otherwise (see utils/rewardSpotlightWindow).
  const rewardCardsVisible = isRewardSpotlightVisible(rpFeed, currentTime.getTime());

  useEffect(() => {
    const timer = setInterval(() => setCurrentTime(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  // NEWS ticker is controlled from Admin Panel -> Broadcast -> Site
  // Announcement. The server computes announcementActive from the
  // start/end window; inactive/empty announcements hide the ticker.
  useEffect(() => {
    let cancelled = false;
    const loadAnnouncement = async () => {
      try {
        const res = await fetch(`${API_BASE}/site-config`);
        if (!res.ok) throw new Error(`site-config ${res.status}`);
        const cfg = await res.json();
        if (!cancelled) {
          setAnnouncement(cfg?.announcementActive && typeof cfg.announcement === 'string'
            ? cfg.announcement.trim().replace(/Frirnds\s*Bd/gi, 'FriendsBD').replace(/FriendsBd/g, 'FriendsBD')
            : '');
        }
      } catch {
        if (!cancelled) setAnnouncement('');
      }
    };
    loadAnnouncement();
    const timer = setInterval(loadAnnouncement, 60000);
    return () => { cancelled = true; clearInterval(timer); };
  }, []);

  // Quiz strip counts from the Manual Quiz API (server status truth):
  // running + upcoming (scheduled). Hidden when both are zero, while
  // loading, or on error — never a fake count.
  useEffect(() => {
    let cancelled = false;
    const loadQuizCounts = async () => {
      try {
        const res = await fetch(`${API_BASE}/manual-quizzes?tab=all`, { headers: getAuthHeaders() });
        if (!res.ok) throw new Error(`manual-quizzes ${res.status}`);
        const data = await res.json();
        if (!cancelled) {
          const quizzes = Array.isArray(data?.quizzes) ? data.quizzes : [];
          const upcomingStarts = quizzes.filter((q: any) => q?.status === 'upcoming' && Number(q.startAt) > Date.now()).map((q: any) => Number(q.startAt));
          const runningEnds = quizzes.filter((q: any) => q?.status === 'running' && Number(q.endAt) > Date.now()).map((q: any) => Number(q.endAt));
          setQuizCounts({
            running: Number(data?.counts?.running) || 0,
            upcoming: Number(data?.counts?.upcoming) || 0,
            nextStartAt: upcomingStarts.length ? Math.min(...upcomingStarts) : null,
            runningEndsAt: runningEnds.length ? Math.min(...runningEnds) : null,
          });
        }
      } catch {
        if (!cancelled) setQuizCounts(null);
      }
    };
    loadQuizCounts();
    const timer = setInterval(loadQuizCounts, 60000);
    return () => { cancelled = true; clearInterval(timer); };
  }, []);

  // Tournament strip counts from the Tournament Announcement API
  // (server status truth). Hidden when no match is running/scheduled,
  // while loading, or on error — never a fake count.
  useEffect(() => {
    let cancelled = false;
    const loadTournamentCounts = async () => {
      try {
        const res = await fetch(`${API_BASE}/tournament-announcements/matches?tab=all`, { headers: getAuthHeaders() });
        if (!res.ok) throw new Error(`tournament-announcements ${res.status}`);
        const data = await res.json();
        if (!cancelled) {
          const matches = Array.isArray(data?.matches) ? data.matches : [];
          const upcomingStarts = matches.filter((m: any) => m?.status === 'upcoming' && Number(m.startAt) > Date.now()).map((m: any) => Number(m.startAt));
          setTournamentCounts({
            running: Number(data?.counts?.running) || 0,
            upcoming: Number(data?.counts?.upcoming) || 0,
            nextStartAt: upcomingStarts.length ? Math.min(...upcomingStarts) : null,
          });
        }
      } catch {
        if (!cancelled) setTournamentCounts(null);
      }
    };
    loadTournamentCounts();
    const timer = setInterval(loadTournamentCounts, 60000);
    return () => { cancelled = true; clearInterval(timer); };
  }, []);

  useEffect(() => {
    const savedSession = localStorage.getItem('user_session');
    if (savedSession) {
      try {
        const parsedUser = JSON.parse(savedSession);
        setActiveUser(parsedUser);
        mongoService.addUser({ ...parsedUser, isOnline: true });
      } catch (e) { console.error(e); }
    }

    setIsLockdown(localStorage.getItem('friends_bd_lockdown') === 'true');
    setIsMaintenance(localStorage.getItem('friends_bd_maintenance') === 'true');

    const unsubUsers = mongoService.listenUsers(users => {
      setUsersList(users);
      setUsersLoaded(true);
    });
    // Authoritative live-socket snapshot, polled every 5s (same cadence
    // as the /users poll). Replaces the whole set each time, so the list
    // can only contain users whose socket is connected RIGHT NOW.
    const fetchOnlineIds = () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      mongoService.getOnlineUserIds()
        .then(ids => setSocketOnlineIds(new Set(ids.map(String))))
        .catch(() => {});
    };
    fetchOnlineIds();
    const onlineIdsTimer = setInterval(fetchOnlineIds, 15000);
    const loadTopShouter = () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      mongoService.getTodayTopShouters().then(d => {
        if (!d) return;
        const top = d.shouters[0];
        setServerTopShouter({
          name: top?.user || 'N/A',
          count: top?.count || 0,
          counts: new Map(d.shouters.map((sh: any) => [sh.userId, sh.count])),
        });
      }).catch(() => {});
    };
    loadTopShouter();
    const topShouterTimer = setInterval(loadTopShouter, 30000);
    const unsubShouts = mongoService.listenShouts(s => {
      const merged = mergePendingReplies(s, pendingRepliesRef.current);
      pendingRepliesRef.current = prunePendingReplies(pendingRepliesRef.current, s);
      setShouts(merged);
      setShoutsLoaded(true);
      setShoutsError(false);
    }, () => { if (!shoutsRef.current.length) setShoutsError(true); });
    const socket = getSocket();
    if (socket) {
      socket.on('shout:updated', (s: ShoutEntry) => {
        const merged = mergePendingReplies([s], pendingRepliesRef.current)[0];
        pendingRepliesRef.current = prunePendingReplies(pendingRepliesRef.current, [s]);
        setShouts(prev => { const i = prev.findIndex(x => x.id === s.id); if (i >= 0) { const c = [...prev]; c[i] = merged; return c; } return [merged, ...prev]; });
      });
      socket.on('shout:deleted', (id: string) => {
        setShouts(prev => prev.filter(x => x.id !== id));
      });
      socket.on('shout:reacted', (data: { id: string; userReactions: any }) => {
        setShouts(prev => prev.map(s => s.id === data.id ? { ...s, userReactions: data.userReactions } : s));
      });
    }
    const unsubPhotos = mongoService.listenPhotos(p => {
      setPhotos(p);
    });
    const unsubActs = mongoService.listenActivities(a => {
      setActivities(a);
    });

    const handleStorage = () => {
      setIsLockdown(localStorage.getItem('friends_bd_lockdown') === 'true');
      setIsMaintenance(localStorage.getItem('friends_bd_maintenance') === 'true');
      const sess = localStorage.getItem('user_session');
      if (sess) {
        try {
          const parsed = JSON.parse(sess);
          // Layout's 1s activity loop rewrites user_session (online-time
          // fields only) and dispatches 'storage' every second. Replacing
          // activeUser wholesale here clobbered the fresh server record
          // merged by the listenUser poll below with the stale session
          // snapshot within 1s — Today AP (todayAp/todayApDate) froze at
          // the session value (0 TODAY on the Home card while Profile,
          // which reads the server record, showed the real figure).
          // Merge ONLY the fields Layout actually updates; every other
          // field keeps the freshest value already in state.
          setActiveUser(prev => (prev && prev.id === parsed.id
            ? {
                ...prev,
                todayOnlineTime: parsed.todayOnlineTime,
                lastOnlineDate: parsed.lastOnlineDate,
                totalOnlineTime: parsed.totalOnlineTime,
                avatar: mergeAvatarFields(prev, parsed).avatar,
                avatarThumb: mergeAvatarFields(prev, parsed).avatarThumb,
                avatarCandidates: avatarCandidates(prev, parsed),
                gender: prev.gender || parsed.gender,
              }
            : parsed));
        } catch (e) {}
      }
    };
    window.addEventListener('storage', handleStorage);

    const cleanupInterval = setInterval(() => {
      const now = Date.now();
      shoutsRef.current.forEach(async (shout) => {
        if (shout.pinExpiry && shout.pinExpiry < now) {
          if (shout.isPinned || shout.isClosed) {
            try {
              const cleanedShout = JSON.parse(JSON.stringify({
                ...shout,
                isPinned: false,
                isClosed: false,
                pinExpiry: null
              }));
              await mongoService.addShout(cleanedShout);
            } catch (e) {
              console.warn('Failed to auto-cleanup shout:', e);
            }
          }
        }
      });
    }, 5000);

    let presenceUserId: string | null = null;
    try {
      const sess = localStorage.getItem('user_session');
      if (sess) presenceUserId = JSON.parse(sess).id;
    } catch (_) {}

    // FIX-11: presence heartbeat via POST /users/:id/heartbeat. The old
    // code PATCHed { isOnline, lastActiveTime } through updateUser, but
    // the PATCH allow-list (C-3 / H-9) silently drops both fields — so
    // the heartbeat was a no-op, lastActiveTime went stale, and the
    // shared 5-minute rule counted nobody online. The server stamps
    // lastActiveTime itself (ghost presence is real; only page hidden).
    const updatePresence = () => {
      if (!presenceUserId) return;
      mongoService.heartbeat(presenceUserId);
    };
    updatePresence();
    const presenceInterval = setInterval(updatePresence, 60000);

    const markOffline = () => {
      if (!presenceUserId) return;
      mongoService.markOffline(presenceUserId);
    };
    window.addEventListener('beforeunload', markOffline);

    return () => {
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener('beforeunload', markOffline);
      unsubUsers(); unsubShouts(); unsubPhotos(); unsubActs();
      if (socket) { socket.off('shout:updated'); socket.off('shout:deleted'); socket.off('shout:reacted'); }
      clearInterval(topShouterTimer);
      clearInterval(cleanupInterval);
      clearInterval(presenceInterval);
      clearInterval(onlineIdsTimer);
      // Internal navigation is not offline: do not truncate presence
      // or District income when leaving Home for another page.
    };
  }, []);

  // In-place shout retry: fresh poller without a full page reload.
  useEffect(() => {
    if (!shoutRetryKey) return;
    const unsub = mongoService.listenShouts(s => {
      const merged = mergePendingReplies(s, pendingRepliesRef.current);
      pendingRepliesRef.current = prunePendingReplies(pendingRepliesRef.current, s);
      setShouts(merged);
      setShoutsLoaded(true);
      setShoutsError(false);
    }, () => { if (!shoutsRef.current.length) setShoutsError(true); });
    return unsub;
  }, [shoutRetryKey]);

  // AP live fix (2026-12-11): the Home card showed a frozen localStorage
  // `user_session` snapshot — XP / Today AP lagged the Profile page by
  // minutes (live test 00:22–00:30: card 390 XP / 0 Today AP vs Profile
  // 394 XP / 15 Today AP). Subscribe the same live source Profile uses
  // (mongoService.listenUser, 5s poller of GET /users/:id) and merge the
  // fresh server record into activeUser, so a fresh AP/XP change reaches
  // the card within seconds. Same merge direction as Profile
  // ({...session, ...userData} — the server record wins where present,
  // local session fields survive where the record has none). A failed
  // poll yields null and is skipped, never clobbering the card.
  useEffect(() => {
    if (!activeUser?.id) return;
    const unsub = mongoService.listenUser(activeUser.id, (userData) => {
      if (!userData) return;
      setProfileStatsLoaded(true);
      setActiveUser(prev => {
        if (!prev) return prev;
        const merged = mergeAvatarFields({ ...prev, ...userData }, prev);
        // Persist the fresh server fields into the session snapshot too
        // (same as Profile does), so Layout's 1s session rewrite and any
        // other session reader carry today's AP/XP instead of the stale
        // login-time values. Online-time fields stay Layout-owned: the
        // server record's todayOnlineTime lags the local 1s tick, so keep
        // prev's when it is ahead for the same Dhaka day.
        if (
          (prev as any).lastOnlineDate &&
          (prev as any).lastOnlineDate === (merged as any).lastOnlineDate &&
          (prev.todayOnlineTime || 0) > ((merged as any).todayOnlineTime || 0)
        ) {
          merged.todayOnlineTime = prev.todayOnlineTime;
        }
        try { localStorage.setItem('user_session', JSON.stringify(merged)); } catch (e) {}
        return merged;
      });
    });
    return unsub;
  }, [activeUser?.id]);

  const pushShoutUpdate = (updatedShout: ShoutEntry) => {
    setShouts(prev => prev.map(s => s.id === updatedShout.id ? updatedShout : s));
    mongoService.addShout(JSON.parse(JSON.stringify(updatedShout))).catch((e: any) => {
      // An edit that trips the word filter is rejected server-side; the
      // 3s feed poll restores the old content, but tell the user why.
      if (String(e?.message || '').includes('blocked-word')) {
        triggerToast({ id: 'shout-blocked-' + Date.now(), senderId: 'system', senderName: 'FriendsBD', senderAvatar: activeUser?.avatar, type: 'SYSTEM', message: '🚫 Your edited shout was blocked by the word filter.', timestamp: Date.now(), isRead: false });
      }
    });
  };

  const handleAddShout = async () => {
    if (!shoutText.trim() || isLockdown || !activeUser) return;
    // Restricted users cannot post — the server also 403s, this is the UI guard.
    if (activeUser.restrictedUntil && activeUser.restrictedUntil > Date.now()) return;

    // Anonymous shout — goes to the moderation queue as pending, appears
    // as "Anonymous" after approval. Max 1/day (server 409 otherwise).
    if (anonMode) {
      try {
        await shoutsApi.anonymous(shoutText.trim());
        setShoutText('');
        setAnonMode(false);
        setEliteStyle(false);
        triggerToast({ id: 'anon-ok-' + Date.now(), senderId: 'system', senderName: 'FriendsBD', senderAvatar: activeUser.avatar, type: 'SYSTEM', message: '🕵️ Anonymous shout sent for review — it appears once approved.', timestamp: Date.now(), isRead: false });
      } catch (e: any) {
        triggerToast({ id: 'anon-fail-' + Date.now(), senderId: 'system', senderName: 'FriendsBD', senderAvatar: activeUser.avatar, type: 'SYSTEM', message: sfErr(e), timestamp: Date.now(), isRead: false });
      }
      return;
    }

    // Scheduled shout — publishes automatically at the chosen time.
    if (scheduleAt) {
      const ts = new Date(scheduleAt).getTime();
      if (!Number.isFinite(ts) || ts <= Date.now()) {
        triggerToast({ id: 'sched-past-' + Date.now(), senderId: 'system', senderName: 'FriendsBD', senderAvatar: activeUser.avatar, type: 'SYSTEM', message: 'Pick a future time to schedule.', timestamp: Date.now(), isRead: false });
        return;
      }
      try {
        await scheduledShoutsApi.create(shoutText.trim(), ts);
        setShoutText('');
        setScheduleAt('');
        setEliteStyle(false);
        triggerToast({ id: 'sched-ok-' + Date.now(), senderId: 'system', senderName: 'FriendsBD', senderAvatar: activeUser.avatar, type: 'SYSTEM', message: `⏰ Shout scheduled for ${new Date(ts).toLocaleString()}.`, timestamp: Date.now(), isRead: false });
      } catch (e: any) {
        triggerToast({ id: 'sched-fail-' + Date.now(), senderId: 'system', senderName: 'FriendsBD', senderAvatar: activeUser.avatar, type: 'SYSTEM', message: sfErr(e), timestamp: Date.now(), isRead: false });
      }
      return;
    }
    if (editingShout) {
      pushShoutUpdate({ ...editingShout, content: shoutText, time: 'Edited' });
      setEditingShout(null);
    } else {
      const counter = parseInt(localStorage.getItem('shout_id_counter') || '100') + 1;
      const targetUsername = replyingTo 
        ? (replyingTo.username || replyingTo.user.toLowerCase().replace(/\s+/g, '')) 
        : '';
      
      const contentWithReply = replyingTo
        ? buildReplyShoutContent(shoutText, targetUsername, replyingTo.displayId, replyingTo.id)
        : shoutText;

      const isQuiz = shoutType === 'quiz';
      const newShout: ShoutEntry = {
        id: Date.now().toString(),
        displayId: counter,
        user: activeUser.name,
        username: activeUser.username || activeUser.name.toLowerCase().replace(/\s+/g, ''),
        userId: activeUser.id,
        avatar: activeUser.avatar,
        content: contentWithReply,
        time: 'Just now',
        timestamp: Date.now(),
        userReactions: {},
        replies: [],
        isPremium: !!activeUser.isPremium,
        shoutStyle: selectedStyle || undefined,
        eliteStyle: eliteStyle && isPremiumActive(activeUser) ? true : undefined,
        isPinned: isQuiz,
        isClosed: isQuiz,
        pinExpiry: isQuiz ? Date.now() + 3 * 60 * 1000 : undefined,
        isQuiz: isQuiz
      };
      setShouts(prev => [newShout, ...prev]);
      try {
        await mongoService.addShout(JSON.parse(JSON.stringify(newShout)));
      } catch (e: any) {
        if (String(e?.message || '').includes('blocked-word')) {
          // Server stored nothing — roll back the optimistic shout and do
          // NOT emit it, award AP for it, or toast it live.
          setShouts(prev => prev.filter(s => s.id !== newShout.id));
          triggerToast({ id: 'shout-blocked-' + Date.now(), senderId: 'system', senderName: 'FriendsBD', senderAvatar: activeUser.avatar, type: 'SYSTEM', message: '🚫 Your shout was blocked by the word filter.', timestamp: Date.now(), isRead: false });
          setShoutType('normal');
          setReplyingTo(null);
          setShoutText('');
          return;
        }
        // Any other failure stays swallowed (old fire-and-forget behaviour).
      }
      const socket = getSocket();
      if (socket) socket.emit('shout:created', newShout);
      
      apTransactionService.adjustUserAP(activeUser.id, 'SHOUT_POSTED', newShout.id)
        .then(({ newBalance }) => {
          const saved = localStorage.getItem('user_session');
          if (saved) {
            const parsed = JSON.parse(saved);
            // FIX-06: newBalance is the canonical `ap` — sync both fields.
            parsed.ap = newBalance;
            parsed.balance_ap = newBalance;
            localStorage.setItem('user_session', JSON.stringify(parsed));
            window.dispatchEvent(new Event('storage'));
          }
        })
        .catch(err => console.warn('Failed to award shout AP:', err));

      setShoutType('normal');
      setEliteStyle(false);
      localStorage.setItem('shout_id_counter', counter.toString());
      mongoService.addActivity({
        id: 'act_' + Date.now(),
        time: currentTime.toLocaleTimeString([], { hour12: true, hour: '2-digit', minute: '2-digit' }),
        username: activeUser.username || activeUser.name,
        msg: 'Posted a shout.', 
        timestamp: Date.now(),
        link: '/shouts'
      });
      triggerToast({ id: 'shout-ok-' + Date.now(), senderId: 'system', senderName: 'FriendsBD', senderAvatar: activeUser.avatar, type: 'SYSTEM', message: '🚀 Your shout is live!', timestamp: Date.now(), isRead: false });

      // The server sends the REPLY notification for reply-to shouts now
      // (client-side sends were removed — they duplicated the server's).
      // Mentions stay client-side: new-shout @mentions are not
      // server-handled.
      import('../services/notificationService').then(({ notificationService }) => {
        notificationService.handleMentions(
          contentWithReply,
          { id: activeUser.id, name: activeUser.name, avatar: activeUser.avatar },
          '/shouts',
          `shout`
        );
      }).catch(err => console.warn('Mentions trigger error:', err));
      
      setReplyingTo(null);
    }
    // Record smiley usage for Trending (fire-and-forget).
    void recordUsage(extractSmileyCodes(shoutText));
    setShoutText('');
  };

  const handleReact = async (id: string, type: string) => {
    if (isLockdown || !activeUser) return;
    const shout = shouts.find(s => s.id === id);
    if (!shout) return;

    // Optimistic UI update immediately
    const prevReactions = shout.userReactions || {};
    // userReactions entries are plain strings on legacy rows and
    // {reaction, at} objects on new rows — normalise before comparing.
    const isSameReaction = getReactionEmoji(prevReactions[activeUser.id]) === type;
    const optimisticReactions = { ...prevReactions };
    if (isSameReaction) {
      delete optimisticReactions[activeUser.id]; // toggle off
    } else {
      optimisticReactions[activeUser.id] = type;
    }
    setShouts(prev => prev.map(s => s.id === id ? { ...s, userReactions: optimisticReactions } : s));

    // Persist to server via PATCH /shouts/:id/react
    try {
      const res = await fetch(`${API_BASE}/shouts/${id}/react`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        body: JSON.stringify({ userId: activeUser.id, reaction: type })
      });
      if (res.ok) {
        const data = await res.json();
        // Confirm with server's authoritative reaction state
        setShouts(prev => prev.map(s => s.id === id ? { ...s, userReactions: data.userReactions } : s));
      } else {
        // Rollback optimistic update on failure
        setShouts(prev => prev.map(s => s.id === id ? { ...s, userReactions: prevReactions } : s));
      }
    } catch (err) {
      // Rollback optimistic update on network error
      setShouts(prev => prev.map(s => s.id === id ? { ...s, userReactions: prevReactions } : s));
      console.warn('Reaction failed:', err);
    }
    // The server sends the REACTION notification now — the client-side
    // send that lived here was removed (it duplicated the server's).
  };

  // Per-shout mute toggle (idea 6): state only changes after res.ok.
  const handleToggleMute = async (id: string) => {
    const isMuted = mutedShouts.includes(id);
    try {
      if (isMuted) await shoutNotifApi.unmute(id);
      else await shoutNotifApi.mute(id);
      setMutedShouts(prev => isMuted ? prev.filter(x => x !== id) : [...prev, id]);
    } catch (e) {
      console.warn('Mute toggle failed:', e);
    }
  };

  // Reply-reaction state update (idea 3): ShoutCard already called the
  // endpoint and only invokes this after res.ok, with the server map.
  const handleReplyReact = (shoutId: string, replyId: string, _reaction: string, reactions?: Record<string, any>) => {
    if (!reactions) return;
    setShouts(prev => prev.map(s => s.id === shoutId
      ? { ...s, replies: (s.replies || []).map(r => r.id === replyId ? { ...r, reactions } : r) }
      : s));
  };

  // Reply (2026-12-06 live fix): same poll-clobber as ShoutHistory —
  // the optimistic reply vanished at the next 3s poll while its POST
  // was still in flight and only reappeared after a refresh. The reply
  // is now tracked as pending and merged back into every poll/socket
  // update until the server echoes it; a failed save rolls it back
  // with the real reason. The server sends the REPLY notification and
  // handles @mentions in replies now — the client-side sends that lived
  // here were removed (they duplicated the server's).
  const handleReply = async (id: string, content: string, quote?: string) => {
    if (isLockdown || !activeUser) return;
    const shout = shoutsRef.current.find(s => s.id === id);
    if (!shout) return;
    const reply: ShoutReply = buildOptimisticReply(activeUser, content, quote);
    pendingRepliesRef.current = {
      ...pendingRepliesRef.current,
      [id]: [...(pendingRepliesRef.current[id] || []), reply],
    };
    const updated = { ...shout, replies: [...(shout.replies || []), reply] };
    setShouts(prev => appendReply(prev, id, reply));
    try {
      const res = await fetch(`${API_BASE}/shouts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        body: JSON.stringify(JSON.parse(JSON.stringify(updated))),
      });
      if (!res.ok) {
        let msg = '';
        try { msg = (await res.json())?.error || ''; } catch (_) {}
        throw new Error(msg || `Reply failed (${res.status})`);
      }
      // Server echo (poll or shout:updated socket) prunes the pending entry.
    } catch (e: any) {
      pendingRepliesRef.current = {
        ...pendingRepliesRef.current,
        [id]: (pendingRepliesRef.current[id] || []).filter(r => r.id !== reply.id),
      };
      setShouts(prev => removeReply(prev, id, reply.id));
      const msg = String(e?.message || '');
      triggerToast({
        id: 'reply-fail-' + Date.now(),
        senderId: 'system', senderName: 'FriendsBD', senderAvatar: activeUser.avatar, type: 'SYSTEM',
        message: msg.includes('blocked-word')
          ? '🚫 Your reply was blocked by the word filter.'
          : msg.includes('Only the shout author')
            ? '🚫 You cannot reply to this shout.'
            : '❌ Reply failed — please try again.',
        timestamp: Date.now(), isRead: false,
      });
    }
  };

  const handlePin = (id: string, minutes?: number) => {
    if (!activeUser || (!['admin','moderator'].includes(activeUser.role || '') && !activeUser.isPremium)) return;
    const shout = shouts.find(s => s.id === id);
    if (shout) {
      const pinning = !shout.isPinned;
      pushShoutUpdate({ ...shout, isPinned: pinning, pinExpiry: pinning && minutes && minutes !== -1 ? Date.now() + minutes * 60000 : undefined });
    }
  };

  if (!activeUser) return (
    <div className="mx-auto w-full max-w-[1232px] space-y-4 px-3 py-4 sm:px-4 lg:px-0" aria-label="Loading home">
      <div className="h-40 animate-pulse rounded-3xl bg-blue-100" />
      <div className="h-24 animate-pulse rounded-2xl bg-white" />
      <div className="h-32 animate-pulse rounded-2xl bg-white" />
      <div className="h-48 animate-pulse rounded-2xl bg-white" />
    </div>
  );

  const isAdmin = activeUser.role === 'admin' || activeUser.role === 'moderator' || activeUser.isPremium;
  // Home gear icon (Admin Panel entry) rule (2026-12-23, revised):
  // Admin and Moderator see the gear, but a moderator with NO
  // Admin Panel access permission must not see it. Shared helper
  // (services/permissions.ts, same TAB_POWER map AdminPanel uses):
  // admin always, moderator only with >=1 panel-tab power,
  // Elite/member/guest never, no placeholder. Permissions ride on
  // the session user (auth/me at login); not loaded yet = hidden
  // (fail-closed, no flash for a no-permission moderator). The
  // broad isAdmin above (moderator + Elite, maintenance bypass)
  // must NOT gate the gear.
  const showAdminGear = canSeeAdminPanelGear(activeUser);
  // Boosted shouts pin first while their boost is live, then pinned,
  // then newest — the server already sorts boosted-first in GET /shouts,
  // this keeps the optimistic/local list in the same order.
  const nowForSort = Date.now();
  const isBoosted = (s: ShoutEntry) => !!s.boostUntil && s.boostUntil > nowForSort;
  const sortedShouts = [...shouts].sort((a, b) => {
    if (isBoosted(a) && !isBoosted(b)) return -1;
    if (!isBoosted(a) && isBoosted(b)) return 1;
    if (a.isPinned && !b.isPinned) return -1;
    if (!a.isPinned && b.isPinned) return 1;
    return b.timestamp - a.timestamp;
  }).slice(0, 20);

  const isRestricted = !!activeUser?.restrictedUntil && activeUser.restrictedUntil > Date.now();

  // Shared presence rule (services/presence.ts): online = stored flag
  // true AND lastActiveTime within 5 min — a missing/old timestamp is
  // offline. The old code used a 30-min window, treated a missing
  // timestamp as online, and forced a minimum of 1 (`|| 1`), so the
  // count showed online users who were not online at all.
  // Stat tiles show ONLINE counts only — per category, using the ONE
  // shared presence rule (services/presence.ts: bot always online,
  // humans with interaction within 5 min; Idle 5–30 min is not counted online). Premium / Staff
  // used to show TOTAL premium / staff members, including offline ones.
  const nowMs = currentTime.getTime();
  const onlineUsers = usersList.filter(u => isUserOnline(u, nowMs, socketOnlineIds));
  const totalOnline = onlineUsers.length;
  const premiumOnlineCount = onlineUsers.filter(u => isPremiumActive(u)).length;
  const staffOnlineCount = onlineUsers.filter(u => isStaffUser(u)).length;
  // Male/Female online from the real gender field (shared classifier
  // with the Members filters). Unknown/other gender stays in the
  // total only — never guessed into Male or Female.
  const maleOnlineCount = onlineUsers.filter(u => isMaleGender(u.gender)).length;
  const femaleOnlineCount = onlineUsers.filter(u => isFemaleGender(u.gender)).length;
  // Newest member by real registration time/serial (utils/newestMember),
  // never array position — GET /users is unsorted. usersList polls
  // every 5s, so a new registration replaces this row on the next poll;
  // currentTime ticks every second, so the joined-ago label ages live.
  const newestUser = selectNewestMember(usersList) || activeUser;
  // Today Active List row count — same selector/source as the
  // /today-active page, so the row number always equals the list length.
  const todayActiveCount = selectTodayActive(usersList, nowMs, socketOnlineIds).length;
  // Home Highlights option rows (below Top Shouter): same real-data
  // helpers as the Highlights page, so #1 here always matches the list.
  const topMemberToday = topMembersToday(usersList, filterTodayDhaka(shouts, nowMs), filterTodayDhaka(photos, nowMs), nowMs, serverTopShouter?.counts || null)[0];
  const topOnlineTodayRow = topOnlineToday(usersList, nowMs)[0];
  
  // Dhaka calendar day (same window as Highlights), counted by
  // userId — never device-local midnight or display name. Server
  // count wins; local latest-50 window is only a deploy-gap fallback.
  const todayShouts = memberShouts(filterTodayDhaka(shouts, nowMs));
  const todayPhotos = filterTodayDhaka(photos, nowMs);

  const topShouter = serverTopShouter
    ? { name: serverTopShouter.name, count: serverTopShouter.count }
    : (() => {
        const top = shouterStats(todayShouts)[0];
        return top ? { name: top.user, count: top.count } : { name: 'N/A', count: 0 };
      })();

  const formattedTime = currentTime.toLocaleTimeString([], { hour12: true, hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const formattedDate = currentTime.toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' });

  if (isMaintenance && !isAdmin) return (
    <div className="min-h-screen bg-[#f0f7ff] flex flex-col items-center justify-center p-4 text-center text-slate-900">
      <div className="text-5xl mb-4 animate-bounce">🛠️</div>
      <h1 className="text-xl sm:text-2xl font-black uppercase tracking-tight mb-2">Maintenance Mode</h1>
      <p className="text-slate-600 text-sm max-w-xs">We are performing server updates. Check back soon!</p>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#f0f7ff] text-slate-900 pb-4 sm:pb-28 font-inter w-full overflow-x-hidden">
      <header className={`relative overflow-hidden pt-6 pb-16 sm:pt-10 sm:pb-28 px-4 sm:px-6 ${homeTitleTplClass(tpl.homeTitle)} tpl-hc-${tpl.homeCard || 'royal-navy'}`} style={{ background: 'linear-gradient(125deg, #172f6e 0%, #1e3a8a 38%, #2563eb 78%, #0ea5e9 115%)' }}>
        {/* Option 1 "Royal Gradient" title bar decorations — translucent white circles */}
        <div aria-hidden className="absolute w-[150px] h-[150px] rounded-full bg-white/10 -right-[45px] -top-[80px] pointer-events-none" />
        <div aria-hidden className="absolute w-[90px] h-[90px] rounded-full bg-white/[0.07] left-[34%] -bottom-[62px] pointer-events-none" />
        <div className="absolute bottom-0 left-0 right-0 h-24 bg-gradient-to-t from-[#f0f7ff] to-transparent" />

        <div className="relative z-10 mx-auto w-full max-w-[1232px]">
          <div className="flex items-center justify-between mb-5">
            {/* Brand bar: Two Friends logo (Option B) + FriendsBD (BD gold) + tagline */}
            <div className="flex items-center gap-[9px] sm:gap-[11px] min-w-0">
              <FriendsBDLogo size={44} className="tpl-title-logo w-10 h-10 sm:w-11 sm:h-11 shrink-0 rounded-[14px] shadow-lg shadow-blue-950/30" />
              <div className="min-w-0">
                <h1 className="tpl-title-wordmark text-[22px] sm:text-[25px] font-extrabold text-white tracking-[-0.01em] leading-[1.05] whitespace-nowrap" style={{ fontFamily: "'Sora', 'Inter', sans-serif" }}>
                  Friends<span className="text-[#fbbf24]">BD</span>
                </h1>
                <p className="tpl-title-tagline text-[11.5px] font-semibold text-white/80 leading-tight">Friends, every day</p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              {showAdminGear && (
                <button onClick={() => navigate('/admin')} aria-label="Admin panel"
                  className="tpl-title-icon w-9 h-9 sm:w-[38px] sm:h-[38px] shrink-0 bg-white/[0.16] hover:bg-white/25 rounded-full flex items-center justify-center border border-white/20 active:scale-90 transition-all text-sm">
                  ⚙️
                </button>
              )}
              {/* Notifications bell lives only in the nav (mobile bottom
                  ALERTS / PC sidebar Alerts) — no duplicate Home bell. */}
              <button onClick={() => navigate('/inbox')} aria-label={unreadMessagesLabel(unreadMsgs)}
                className="tpl-title-icon relative w-9 h-9 sm:w-[38px] sm:h-[38px] shrink-0 bg-white/[0.16] hover:bg-white/25 rounded-full flex items-center justify-center border border-white/20 active:scale-90 transition-all text-white">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" /></svg>
                <InboxUnreadBadge count={unreadMsgs} pulse={msgBadgePulse} className="absolute -top-1.5 -right-1.5" />
              </button>
            </div>
          </div>

          {(() => {
            const h = currentTime.getHours();
            const greetings = [
              { range: [5, 12],  emoji: '☀️',  msg: 'Good Morning',   sub: 'Start your day strong!',         bg: 'from-amber-500/25 via-orange-500/15 to-yellow-600/10',  border: 'border-amber-400/20', dot: 'bg-amber-300' },
              { range: [12, 17], emoji: '🌤️',  msg: 'Good Afternoon', sub: "Hope you're having a great day!", bg: 'from-blue-500/25 via-blue-500/15 to-blue-600/10',      border: 'border-blue-400/20',  dot: 'bg-sky-300' },
              { range: [17, 21], emoji: '🌆',  msg: 'Good Evening',   sub: 'Time to wind down & socialize.',  bg: 'from-blue-600/25 via-blue-500/15 to-blue-400/10', border: 'border-blue-400/20', dot: 'bg-blue-200' },
              { range: [21, 24], emoji: '🌙',  msg: 'Good Night',     sub: 'Still up? We got you! 😄',        bg: 'from-blue-500/25 via-blue-800/15 to-blue-900/10',    border: 'border-blue-400/20', dot: 'bg-indigo-200' },
              { range: [0, 5],   emoji: '🌙',  msg: 'Good Night',     sub: 'Still up? We got you! 😄',        bg: 'from-blue-500/25 via-blue-800/15 to-blue-900/10',    border: 'border-blue-400/20', dot: 'bg-indigo-200' },
            ];
            const g = greetings.find(x => h >= x.range[0] && h < x.range[1])!;
            const displayName = activeUser.name?.split(' ')[0] || activeUser.username || 'Friend';
            return (
              <div className={`tpl-homecard relative mb-4 rounded-2xl bg-gradient-to-br ${g.bg} border ${g.border} backdrop-blur-sm overflow-hidden ${homeCardTplClass(tpl.homeCard)}`}>
                <div className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                  <div className="flex-1 min-w-0">
                    <p className="tpl-card-eyebrow text-sm font-bold text-blue-100 uppercase tracking-[0.15em] mb-0.5 truncate">{displayName}</p>
                    <p className="tpl-card-greeting text-lg sm:text-xl font-black text-white leading-tight tracking-tight">
                      {g.msg} <span className="inline-block">{g.emoji}</span>
                    </p>
                    <p className="tpl-card-sub text-xs sm:text-sm text-blue-100/90 font-medium mt-0.5">{g.sub}</p>
                  </div>
                  <div className="flex sm:flex-col items-center sm:items-end justify-between sm:justify-center border-t border-white/15 sm:border-none pt-2 sm:pt-0 shrink-0">
                    <p className="tpl-card-clock text-base sm:text-lg font-black text-white font-mono tabular-nums tracking-tight">{formattedTime}</p>
                    <div className="text-right sm:mt-0.5 flex flex-col items-end gap-1">
                      <p className="tpl-card-date text-xs sm:text-sm text-blue-100 font-bold whitespace-nowrap">{formattedDate}</p>
                      <span className="tpl-card-live inline-flex items-center gap-1 text-sm font-black uppercase tracking-widest px-2 py-0.5 rounded-full bg-white/20 text-white">
                        <span className={`inline-block w-1.5 h-1.5 rounded-full ${g.dot} animate-pulse`} />
                        Live
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            );
          })()}

          {announcement === null && (
            <div aria-label="Loading news" className="tpl-card-ticker bg-white/15 backdrop-blur-sm border border-white/20 rounded-xl px-3 py-2 flex items-center gap-3 overflow-hidden">
              <span className="h-6 w-16 shrink-0 animate-pulse rounded bg-white/70" />
              <span className="h-3.5 flex-1 animate-pulse rounded bg-white/40" />
            </div>
          )}
          {!!announcement && (
            <div className="tpl-card-ticker bg-white/15 backdrop-blur-sm border border-white/20 rounded-xl px-3 py-2 flex items-center gap-3 overflow-hidden">
              <span className="tpl-card-ticker-tag text-sm font-black uppercase tracking-widest text-blue-900 bg-white px-2 py-0.5 rounded shrink-0">📢 News</span>
              <div className="flex-1 overflow-hidden">
                <div className="whitespace-nowrap animate-marquee text-xs sm:text-sm text-white font-medium">{stripBBCode(announcement)}</div>
              </div>
            </div>
          )}

          {quizCounts && (quizCounts.running > 0 || quizCounts.upcoming > 0) && (
            <button
              type="button"
              onClick={() => navigate('/manual-quiz?tab=all')}
              aria-label={`Quiz Announcement: ${quizCounts.running} running, ${quizCounts.upcoming} scheduled`}
              className={`tpl-card-ticker w-full text-left bg-white/15 hover:bg-white/20 active:scale-[0.99] transition backdrop-blur-sm border border-white/20 rounded-xl px-3 py-2 flex items-center gap-3 overflow-hidden ${announcement ? 'mt-2' : ''}`}
            >
              <span className="tpl-card-ticker-tag text-sm font-black uppercase tracking-widest text-blue-900 bg-white px-2 py-0.5 rounded shrink-0">🏆 Quiz</span>
              <span className="flex-1 min-w-0 overflow-hidden">
                <span className="block whitespace-nowrap animate-marquee text-xs sm:text-sm text-white font-bold">
                  {(() => {
                    const fmtQuizTime = (ts: number) => new Date(ts).toLocaleString('en-GB', { timeZone: 'Asia/Dhaka', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });
                    const inText = (ts: number) => {
                      const mins = Math.max(0, Math.round((ts - nowMs) / 60000));
                      const d = Math.floor(mins / 1440); const h = Math.floor((mins % 1440) / 60); const m = mins % 60;
                      return d > 0 ? `${d}d ${h}h` : h > 0 ? `${h}h ${m}m` : `${m}m`;
                    };
                    const parts: string[] = [];
                    if (quizCounts.running > 0) parts.push(`${quizCounts.running} ${quizCounts.upcoming > 0 ? 'Running' : quizCounts.running === 1 ? 'Quiz Running' : 'Quizzes Running'}`);
                    if (quizCounts.upcoming > 0) parts.push(`${quizCounts.upcoming} ${quizCounts.running > 0 ? 'Scheduled' : quizCounts.upcoming === 1 ? 'Quiz Scheduled' : 'Quizzes Scheduled'}`);
                    if (quizCounts.running > 0 && quizCounts.runningEndsAt) parts.push(`⏰ Ends ${fmtQuizTime(quizCounts.runningEndsAt)} (${inText(quizCounts.runningEndsAt)} left)`);
                    if (quizCounts.upcoming > 0 && quizCounts.nextStartAt) parts.push(`🕐 ${quizCounts.running > 0 ? 'Next starts' : 'Starts'} ${fmtQuizTime(quizCounts.nextStartAt)} (in ${inText(quizCounts.nextStartAt)})`);
                    return parts.join(' • ');
                  })()}
                </span>
              </span>
            </button>
          )}

          {tournamentCounts && (tournamentCounts.running > 0 || tournamentCounts.upcoming > 0) && (
            <button
              type="button"
              onClick={() => navigate('/tournament-announcement?tab=all')}
              aria-label={`Tournament Announcement: ${tournamentCounts.running} matches running, ${tournamentCounts.upcoming} scheduled`}
              className={`tpl-card-ticker w-full text-left bg-white/15 hover:bg-white/20 active:scale-[0.99] transition backdrop-blur-sm border border-white/20 rounded-xl px-3 py-2 flex items-center gap-3 overflow-hidden ${(announcement || (quizCounts && (quizCounts.running > 0 || quizCounts.upcoming > 0))) ? 'mt-2' : ''}`}
            >
              <span className="tpl-card-ticker-tag text-sm font-black uppercase tracking-widest text-blue-900 bg-white px-2 py-0.5 rounded shrink-0">🏆 Tournament</span>
              <span className="flex-1 min-w-0 overflow-hidden">
                <span className="block whitespace-nowrap animate-marquee text-xs sm:text-sm text-white font-bold">
                  {(() => {
                    const fmtTime = (ts: number) => new Date(ts).toLocaleString('en-GB', { timeZone: 'Asia/Dhaka', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });
                    const inText = (ts: number) => {
                      const mins = Math.max(0, Math.round((ts - nowMs) / 60000));
                      const d = Math.floor(mins / 1440); const h = Math.floor((mins % 1440) / 60); const m = mins % 60;
                      return d > 0 ? `${d}d ${h}h` : h > 0 ? `${h}h ${m}m` : `${m}m`;
                    };
                    const parts: string[] = [];
                    if (tournamentCounts.running > 0) parts.push(`${tournamentCounts.running} ${tournamentCounts.upcoming > 0 ? 'Running' : tournamentCounts.running === 1 ? 'Match Running' : 'Matches Running'}`);
                    if (tournamentCounts.upcoming > 0) parts.push(`${tournamentCounts.upcoming} ${tournamentCounts.running > 0 ? 'Scheduled' : tournamentCounts.upcoming === 1 ? 'Match Scheduled' : 'Matches Scheduled'}`);
                    if (tournamentCounts.upcoming > 0 && tournamentCounts.nextStartAt) parts.push(`🕐 ${tournamentCounts.running > 0 ? 'Next match' : 'Next match'} ${fmtTime(tournamentCounts.nextStartAt)} (in ${inText(tournamentCounts.nextStartAt)})`);
                    return parts.join(' • ');
                  })()}
                </span>
              </span>
            </button>
          )}

          <div className="flex items-center gap-2 mt-3.5">
            <span className="relative flex h-2 w-2">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-300 opacity-75" />
              <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-400" />
            </span>
            <span className="tpl-card-online text-sm text-blue-100 font-bold uppercase tracking-widest">{usersLoaded ? `${totalOnline} online now` : <NumberSkeleton className="h-3.5 w-24 bg-white/40" label="Loading online count" />}</span>
          </div>
        </div>
      </header>

      <div className="relative z-10 mx-auto -mt-6 w-full max-w-[1232px] space-y-4 px-3 sm:px-4 lg:px-0">
        {/* Special Day banner (2026-12-16): full Asia/Dhaka day on a
            Bangladesh important day, auto-hidden at date change.
            Renders null otherwise, so no empty gap is left. */}
        <SpecialDayBanner />
        {/* Site banner (admin-set) */}
        {siteBanner && (
          <div className="bg-gradient-to-r from-[#2563eb] to-[#1e3a8a] text-white rounded-2xl px-4 py-3 flex items-center gap-3 shadow-sm">
            <span className="text-lg shrink-0">📣</span>
            <p className="text-sm font-bold leading-snug break-words flex-1 min-w-0">{siteBanner.text.replace(/Frirnds\s*Bd/gi, 'FriendsBD').replace(/FriendsBd/g, 'FriendsBD')}</p>
          </div>
        )}

        {/* Tools entries moved off Home (2026-12-23, user pick Option A):
            PC uses the sidebar "My Tools" section, mobile uses the header
            crown/shield icons in Layout. Permission-hidden there too. */}

        {/* Featured member of the week + birthdays + memories */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {featured?.user && (
            <div className="bg-white border border-amber-200 rounded-2xl p-4 shadow-sm">
              <p className="text-[11px] font-black text-amber-700 uppercase tracking-widest">⭐ Featured Member</p>
              <button onClick={() => navigate(`/profile/${featured.user.username || featured.user.id}`)} className="flex items-center gap-2.5 mt-2 min-w-0 w-full text-left">
                <Avatar src={featured.user.avatar} name={featured.user.name || featured.user.username} className="w-10 h-10 rounded-xl object-cover border-2 border-amber-300 shrink-0" />
                <span className="min-w-0">
                  <span className="block text-sm font-black text-slate-900 truncate">{featured.user.name || featured.user.username}</span>
                  <span className="block text-xs text-slate-500 truncate">@{featured.user.username}</span>
                </span>
              </button>
            </div>
          )}
          {/* Birthday wish card (2026-12-10): same-day only — hidden when
              nobody's birthday is today (hide-when-empty). Several birthdays
              on one day auto-swipe (~4s), with dots, arrows and touch swipe.
              Compact: small avatar left, wish + name beside, View Profile
              pill below — matches the approved preview. */}
          {todaysBirthdays.length > 0 && (
            <div
              className="bg-white border border-[#cfe0f5] rounded-2xl p-4 shadow-sm"
              onTouchStart={e => { birthdayTouchX.current = e.touches[0].clientX; }}
              onTouchEnd={e => {
                if (birthdayTouchX.current === null) return;
                const dx = e.changedTouches[0].clientX - birthdayTouchX.current;
                birthdayTouchX.current = null;
                if (Math.abs(dx) > 40 && todaysBirthdays.length > 1) {
                  setBirthdayIdx(i => dx < 0
                    ? (i + 1) % todaysBirthdays.length
                    : (i - 1 + todaysBirthdays.length) % todaysBirthdays.length);
                }
              }}
            >
              <p className="text-[11px] font-black text-slate-500 uppercase tracking-widest">🎂 Happy Birthday</p>
              <div className="flex items-center gap-3 mt-2">
                <Avatar src={todaysBirthdays[birthdaySafeIdx].avatar} name={todaysBirthdays[birthdaySafeIdx].name || todaysBirthdays[birthdaySafeIdx].username} className="w-14 h-14 rounded-full object-cover border-2 border-amber-300 shrink-0" />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-black text-slate-900 truncate">🎉 Happy Birthday, {todaysBirthdays[birthdaySafeIdx].name || todaysBirthdays[birthdaySafeIdx].username}!</p>
                  <p className="text-xs text-slate-500 truncate">@{todaysBirthdays[birthdaySafeIdx].username}</p>
                </div>
                {todaysBirthdays.length > 1 && (
                  <div className="flex flex-col gap-1 shrink-0">
                    <button aria-label="Previous birthday" onClick={() => setBirthdayIdx(i => (i - 1 + todaysBirthdays.length) % todaysBirthdays.length)} className="w-7 h-7 rounded-full border border-[#cfe0f5] text-[#1e3a8a] font-black leading-none hover:bg-blue-50">‹</button>
                    <button aria-label="Next birthday" onClick={() => setBirthdayIdx(i => (i + 1) % todaysBirthdays.length)} className="w-7 h-7 rounded-full border border-[#cfe0f5] text-[#1e3a8a] font-black leading-none hover:bg-blue-50">›</button>
                  </div>
                )}
              </div>
              <button onClick={() => navigate(`/profile/${todaysBirthdays[birthdaySafeIdx].username}`)} className="mt-3 w-full text-center text-xs font-black text-white bg-[#2563eb] hover:bg-[#1e3a8a] rounded-full px-3 py-2">View Profile →</button>
              {todaysBirthdays.length > 1 && (
                <div className="flex items-center justify-center gap-1.5 mt-2.5">
                  {todaysBirthdays.map((_, i) => (
                    <button key={i} aria-label={`Birthday ${i + 1} of ${todaysBirthdays.length}`} onClick={() => setBirthdayIdx(i)} className={`h-1.5 rounded-full transition-all ${i === birthdaySafeIdx ? 'w-4 bg-[#2563eb]' : 'w-1.5 bg-slate-300'}`} />
                  ))}
                </div>
              )}
            </div>
          )}
          {memoriesCount !== null && memoriesCount > 0 && (
            <button onClick={() => navigate('/memories')} className="bg-white border border-[#cfe0f5] rounded-2xl p-4 shadow-sm text-left hover:border-blue-300 transition-all">
              <p className="text-[11px] font-black text-slate-500 uppercase tracking-widest">🕰️ Memories</p>
              <p className="text-sm font-bold text-slate-700 mt-2">
                {`You have ${memoriesCount} ${memoriesCount === 1 ? 'memory' : 'memories'} from this day in past years — take a look!`}
              </p>
              <p className="text-xs font-black text-blue-600 mt-1">View memories →</p>
            </button>
          )}
        </div>

        {/* Home Profile Card templates (2026-12-10): the inline profile
            banner is now the template-driven HomeProfileCard (Royal Navy /
            Clean Light / Compact Slim via the effective homeProfileCard
            template). No Sign Out on this card — sign-out lives on
            Profile/Settings. */}
        <HomeProfileCard user={activeUser} design={tpl.homeProfileCard} loading={!profileStatsLoaded} onNavigate={() => navigate('/profile/' + activeUser.username)} />

        {/* Quick stats — icon + number only (approved demo 2026-12-23):
            5 equal cards in ONE line on mobile and PC, no text labels.
            ONLINE counts only; tap opens Members filtered to those
            online members. Meaning lives in title/aria-label. */}
        <div className="w-full" style={{ display: 'flex', flexWrap: 'nowrap', gap: 4, width: '100%' }}>
          {[
            { icon: '🟢', label: 'Online', value: totalOnline, filter: 'online', color: 'bg-emerald-50 border-emerald-200' },
            { icon: '👑', label: 'Premium online', value: premiumOnlineCount, filter: 'premium', color: 'bg-amber-50 border-amber-200' },
            { icon: '🛡️', label: 'Staff online', value: staffOnlineCount, filter: 'staff', color: 'bg-blue-50 border-blue-200' },
            { icon: '👨', label: 'Male online', value: maleOnlineCount, filter: 'male', color: 'bg-sky-50 border-sky-200' },
            { icon: '👩', label: 'Female online', value: femaleOnlineCount, filter: 'female', color: 'bg-pink-50 border-pink-200' },
          ].map(s => (
            <button key={s.filter} onClick={() => navigate(`/members?filter=${s.filter}`)}
              title={usersLoaded ? `${s.label}: ${s.value}` : `${s.label}: loading`}
              aria-label={usersLoaded ? `${s.label}: ${s.value}` : `${s.label}: loading`}
              className={`${s.color} border rounded-xl px-0.5 py-2 sm:px-2 flex items-center justify-center gap-0.5 sm:gap-1.5 flex-nowrap whitespace-nowrap overflow-hidden active:scale-[0.97] transition-all cursor-pointer outline-none min-w-0`} style={{ flex: '1 1 0', minWidth: 0 }}>
              <span className="text-[13px] sm:text-base shrink-0 leading-none">{s.icon}</span>
              {usersLoaded ? <span className="text-[13px] sm:text-base font-black text-slate-900 leading-none tabular-nums min-w-0 overflow-hidden text-ellipsis">{s.value}</span> : <NumberSkeleton className="h-3.5 w-6 sm:h-4 sm:w-8" label={`Loading ${s.label}`} />}
            </button>
          ))}
        </div>

        {/* ── RP: Hall of Fame + Monthly Champion + Reward Feed ────────
            Winner Spotlight + Recent Rewards are NOT permanent Home
            cards: they show only inside the 30-minute window after a
            reward event, then hide again (user rule 2026-12-23).
            Hall of Fame is unchanged. */}
        {(hallOfFame.length > 0 || (rewardCardsVisible && (monthlyChampion || rpFeed.length > 0))) && (
          <div className="w-full space-y-3">
            {hallOfFame.length > 0 && (
              <div className="bg-white border border-blue-100 rounded-2xl p-3 shadow-sm shadow-blue-200/40"
                onTouchStart={pauseHallFame}
                onTouchEnd={() => resumeHallFame(4000)}
                onTouchCancel={() => resumeHallFame(4000)}
                onMouseEnter={pauseHallFame}
                onMouseLeave={() => resumeHallFame()}
                onFocus={pauseHallFame}
                onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) resumeHallFame(); }}>
                <div className="flex items-center justify-between mb-2">
                  <h3 className="text-[13px] sm:text-sm font-black text-slate-900 uppercase tracking-[0.18em] leading-none">🏆 Hall of Fame</h3>
                  <button onClick={() => navigate('/ranks')} className="text-[13px] sm:text-sm font-black text-blue-600 hover:text-blue-800 uppercase tracking-wider leading-none">Ranks →</button>
                </div>
                {/* Mobile: one compact Hall of Fame card at a time, auto-
                    swipe every 4s plus manual swipe/number selector.
                    PC: 3 in a row. */}
                <div ref={hallFameScrollRef}
                  onScroll={(e) => {
                    const el = e.currentTarget;
                    if (el.clientWidth > 0) setHallFameIdx(Math.max(0, Math.min(hallFameCount - 1, Math.round(el.scrollLeft / el.clientWidth))));
                  }}
                  className="flex overflow-x-auto snap-x snap-mandatory no-scrollbar sm:grid sm:grid-cols-3 sm:gap-2 sm:overflow-visible"
                  aria-label="Hall of Fame top 3">
                  {hallOfFame.slice(0, 3).map((h, i) => (
                    <button key={h.userId} onClick={() => navigate(`/profile/${h.userId}`)}
                      className="px-2.5 py-2 flex items-center gap-2 text-left bg-[#f0f7ff] border border-[#cfe0f5] hover:border-blue-300 rounded-xl min-w-0 basis-full shrink-0 snap-center sm:basis-auto">
                      <Avatar src={h.avatar} name={h.username} className="w-9 h-9 rounded-full shrink-0 border border-blue-200 object-cover" />
                      <span className="flex-1 min-w-0">
                        <span className="block text-xs sm:text-sm font-black text-slate-900 truncate leading-tight">{h.username}</span>
                        <span className="block text-[11px] sm:text-xs font-bold text-blue-700 leading-tight">{h.rp || 0} RP</span>
                      </span>
                      <span className="text-base shrink-0 leading-none" aria-hidden="true">{i === 0 ? '👑' : positionMedal(i + 1)}</span>
                    </button>
                  ))}
                </div>
                {hallOfFame.length > 1 && (
                  <div className="flex sm:hidden items-center justify-center gap-1.5 mt-1.5" style={{ height: 24 }} aria-label="Hall of Fame card selector">
                    {hallOfFame.slice(0, 3).map((h, i) => (
                      <button key={h.userId} type="button" aria-label={`Show Hall of Fame card ${i + 1}`}
                        aria-current={hallFameIdx === i}
                        onClick={() => {
                          setHallFameIdx(i);
                          setHallFameCycle(c => c + 1);
                          const el = hallFameScrollRef.current;
                          if (el) el.scrollTo({ left: i * el.clientWidth, behavior: 'smooth' });
                        }}
                        style={{ width: 24, height: 24, minWidth: 24, minHeight: 24, maxHeight: 24, padding: 0, flex: '0 0 24px' }}
                        className={`rounded-full text-[11px] font-black leading-none transition-all ${hallFameIdx === i ? 'bg-blue-600 text-white shadow-sm shadow-blue-300' : 'bg-blue-100 text-blue-700'}`}>{i + 1}</button>
                    ))}
                  </div>
                )}
                {rpSeason && (
                  <p className="text-[11px] sm:text-xs text-slate-500 font-bold mt-1.5 text-center leading-tight">
                    🗓️ {rpSeason.name || 'Current Season'}{rpSeason.endsAt ? ` · ends ${new Date(rpSeason.endsAt).toLocaleDateString()}` : ''}
                  </p>
                )}
              </div>
            )}

            {rewardCardsVisible && monthlyChampion && (
              <div className="bg-gradient-to-r from-[#2563eb] to-[#1e3a8a] rounded-2xl p-4 text-white flex flex-wrap items-center gap-3 shadow-sm">
                <span className="text-3xl">🌟</span>
                <div className="flex-1 min-w-0">
                  <p className="text-xs font-black uppercase tracking-widest text-blue-200">Winner Spotlight — Champion of the Month</p>
                  <p className="text-base font-black truncate">
                    {monthlyChampion.username || monthlyChampion.name} — {monthlyChampion.rp || monthlyChampion.totalRp || 0} RP this month
                  </p>
                  <p className="text-xs text-blue-100">Top RP earner this month earns the Champion badge.</p>
                </div>
                <button
                  onClick={() => navigate(`/profile/${monthlyChampion.userId || monthlyChampion.username}`)}
                  className="px-4 py-2.5 min-h-[44px] bg-white text-[#1e3a8a] text-sm font-black rounded-xl shrink-0"
                >
                  View profile
                </button>
              </div>
            )}

            {rewardCardsVisible && rpFeed.length > 0 && (
              <div className="bg-white border border-blue-100 rounded-2xl p-4 shadow-sm shadow-blue-200/40">
                <div className="flex items-center justify-between mb-3">
                  <h3 className="text-sm font-black text-slate-900 uppercase tracking-[0.2em]">🎉 Recent Rewards</h3>
                  <button onClick={() => navigate('/ranks')} className="text-sm font-black text-blue-600 hover:text-blue-800 uppercase tracking-wider">All →</button>
                </div>
                <div className="space-y-2">
                  {rpFeed.map((f, i) => (
                    <div key={f.id || i} className="flex items-center gap-2.5 min-w-0">
                      <span className="text-base shrink-0">{positionMedal(f.position)}</span>
                      <p className="text-sm text-slate-600 leading-normal truncate flex-1 min-w-0">
                        <span className="font-black text-slate-900">{f.username}</span>{' '}
                        {/* Bonus approvals have no placement — positionLabel
                            is '' for them, so no "nullth hoyeche". */}
                        {positionLabel(f.position) ? `finished ${positionLabel(f.position)} in ` : ''}{f.quiz_title ? `“${f.quiz_title}”` : 'a quiz'} —{' '}
                        <span className="font-black text-blue-700">+{f.rp_amount} RP</span>
                      </p>
                      {f.quiz_link && (
                        <a href={f.quiz_link} className="text-blue-600 text-sm font-black shrink-0">View →</a>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        <motion.div initial={{ opacity: 0, y: 15 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.1 }}
          className={`bg-white border border-blue-100 rounded-2xl sm:rounded-[2rem] overflow-hidden transition-colors shadow-sm shadow-blue-200/40 ${editingShout ? 'border-amber-300' : 'focus-within:border-blue-400'} w-full`}>
          {editingShout && (
            <div className="bg-amber-50 border-b border-amber-200 px-3 py-1.5 flex items-center justify-between">
              <span className="text-sm font-black uppercase tracking-widest text-amber-700">✏️ Editing</span>
              <button onClick={() => { setEditingShout(null); setShoutText(''); }} className="text-sm font-black text-slate-600 hover:text-slate-900 uppercase">Cancel</button>
            </div>
          )}

          {replyingTo && (
            <div className="bg-blue-50 border-b border-blue-100 px-3 py-2 flex items-center justify-between">
              <div className="min-w-0 flex-1 mr-2">
                <span className="text-sm font-black uppercase tracking-widest text-blue-700">↩️ Reply to @{replyingTo.username || replyingTo.user.toLowerCase().replace(/\s+/g, '')}</span>
                <p className="text-sm text-slate-600 truncate mt-0.5">{stripBBCode(replyingTo.content)}</p>
              </div>
              <button onClick={() => setReplyingTo(null)} className="text-xs sm:text-sm font-black text-slate-600 bg-white border border-blue-100 w-5 h-5 rounded-full flex items-center justify-center shrink-0">✕</button>
            </div>
          )}

          <div className="flex items-center gap-2.5 px-3 pt-2.5">
            <Avatar src={activeUser.avatar} fallbackSrc={activeUser.avatarThumb} fallbackSrcs={activeUser.avatarCandidates} name={activeUser.name} gender={activeUser.gender} className="w-8 h-8 rounded-lg object-cover border border-blue-100 shrink-0" />
            <div className="flex-1 min-w-0">
              <p className="text-sm font-black text-slate-900 truncate">{activeUser.name}</p>
            </div>
            <span className="text-sm font-black text-slate-500 font-mono">{shoutText.length} ch</span>
          </div>

          {['admin', 'moderator'].includes(activeUser.role || '') && (
            <div className="flex gap-1.5 px-3 pt-2 pb-0.5 overflow-x-auto no-scrollbar">
              <button type="button" onClick={() => setShoutType('normal')} aria-label="Normal shout" aria-pressed={shoutType === 'normal'} title="Normal shout"
                className={`w-8 h-8 rounded-lg text-base shrink-0 flex items-center justify-center transition-all ${shoutType === 'normal' ? 'bg-blue-600 text-white' : 'bg-blue-50 text-slate-600 hover:bg-blue-100'}`}>
                📢
              </button>
              <button type="button" onClick={() => setShoutType('quiz')} aria-label="Quiz shout (3 minutes)" aria-pressed={shoutType === 'quiz'} title="Quiz shout (3 minutes)"
                className={`w-8 h-8 rounded-lg text-base shrink-0 flex items-center justify-center transition-all ${shoutType === 'quiz' ? 'bg-blue-600 text-white' : 'bg-blue-50 text-slate-600 hover:bg-blue-100'}`}>
                ❓
              </button>
            </div>
          )}

          <div className="px-3 pt-1.5 pb-1">
            <textarea ref={textareaRef} value={shoutText} onChange={e => setShoutText(e.target.value)} disabled={isLockdown || isRestricted}
              placeholder={isLockdown ? '🔒 Posting is locked' : isRestricted ? '🔒 You are restricted from posting' : "What's on your mind?"} rows={2}
              className="w-full bg-transparent border-none text-sm text-slate-800 placeholder-slate-400 outline-none resize-none font-medium leading-normal" />
            <SmileySuggest beforeCaret={shoutText} onPick={(code) => setShoutText(prev => prev + `:${code}: `)} />
          </div>

          {showSmileyPicker && (
            <div className="px-3 pb-2">
              <SmileyPicker includeUnicodeEmojis onInsertText={(emoji) => setShoutText(prev => prev + emoji)} onInsert={(code) => setShoutText(prev => prev + `:${code}: `)} onClose={() => setShowSmileyPicker(false)} />
            </div>
          )}

          {/* Restricted notice */}
          {isRestricted && (
            <div className="mx-3 mb-2 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2 text-sm font-bold text-rose-700">
              🔒 Your posting is restricted{activeUser.restrictedReason ? `: ${activeUser.restrictedReason}` : ''} — until {new Date(activeUser.restrictedUntil!).toLocaleString()}.
            </div>
          )}

          {/* Compact composer toolbar: icon-only pills in one row.
              Schedule / shout-style inputs expand on tap only. */}
          <div className="flex items-center gap-1.5 px-3 py-2 border-t border-blue-100 flex-nowrap">
            <button type="button" onClick={() => { setAnonMode(!anonMode); setScheduleAt(''); setShowSchedule(false); }}
              disabled={isLockdown || isRestricted} aria-label="Anonymous shout" aria-pressed={anonMode}
              className={`w-8 h-8 shrink-0 rounded-lg flex items-center justify-center text-base transition-all ${anonMode ? 'bg-[#1e3a8a] text-white' : 'bg-blue-50 hover:bg-blue-100'} disabled:opacity-40`}
              title="Anonymous — needs approval, max 1/day">
              🕵️
            </button>
            <button type="button" onClick={() => setShowSchedule(v => !v)}
              disabled={isLockdown || isRestricted} aria-label="Schedule shout" aria-expanded={showSchedule}
              className={`w-8 h-8 shrink-0 rounded-lg flex items-center justify-center text-base transition-all ${scheduleAt || showSchedule ? 'bg-blue-600 text-white' : 'bg-blue-50 hover:bg-blue-100'} disabled:opacity-40`}
              title={scheduleAt ? `Scheduled: ${new Date(scheduleAt).toLocaleString()}` : 'Schedule this shout for later'}>
              📅
            </button>
            {ownedStyles.length > 0 && (
              <button type="button" onClick={() => setShowStylePicker(v => !v)}
                disabled={isLockdown || isRestricted} aria-label="Shout style" aria-expanded={showStylePicker}
                className={`w-8 h-8 shrink-0 rounded-lg flex items-center justify-center text-base transition-all ${selectedStyle || showStylePicker ? 'bg-blue-600 text-white' : 'bg-blue-50 hover:bg-blue-100'} disabled:opacity-40`}
                title="Shout style (owned from the Profile Shop)">
                🎨
              </button>
            )}
            {isPremiumActive(activeUser) && (
              <button type="button" onClick={() => setEliteStyle(v => !v)}
                disabled={isLockdown || isRestricted} aria-label="Elite style" aria-pressed={eliteStyle}
                className={`w-8 h-8 shrink-0 rounded-lg flex items-center justify-center text-base transition-all ${eliteStyle ? 'bg-amber-400' : 'bg-amber-50 hover:bg-amber-100'} disabled:opacity-40`}
                title="Elite style — gold border and crown">
                👑
              </button>
            )}
            <button onClick={() => !isLockdown && setShowSmileyPicker(v => !v)} disabled={isLockdown} title="Emoji picker" aria-label="Emoji picker"
              className={`w-8 h-8 shrink-0 rounded-lg flex items-center justify-center text-base active:scale-90 transition-all ${showSmileyPicker ? 'bg-blue-600 text-white' : 'bg-blue-50 hover:bg-blue-100'}`}>
              😊
            </button>
            <div className="flex-1 min-w-0" />
            <button onClick={handleAddShout} disabled={!shoutText.trim() || isLockdown || isRestricted}
              className="h-8 bg-gradient-to-r from-blue-600 to-indigo-600 text-white font-black text-xs uppercase tracking-wider px-3.5 rounded-lg shrink-0 active:scale-95 transition-all disabled:opacity-30 shadow-md shadow-blue-600/20">
              {editingShout ? 'Update' : 'SHOUT'}
            </button>
          </div>

          {(showSchedule || showStylePicker || anonMode) && (
            <div className="flex flex-wrap items-center gap-1.5 px-3 pb-2">
              {showSchedule && (
                <>
                  <input type="datetime-local" value={scheduleAt} onChange={e => { setScheduleAt(e.target.value); setAnonMode(false); }}
                    disabled={isLockdown || isRestricted} aria-label="Schedule date and time"
                    className="h-8 w-[190px] max-w-full bg-blue-50 border border-blue-100 rounded-lg px-2 text-xs font-bold text-slate-600 outline-none disabled:opacity-40" />
                  {scheduleAt && (
                    <button type="button" onClick={() => setScheduleAt('')} aria-label="Clear schedule"
                      className="h-8 px-2 rounded-lg bg-rose-50 text-rose-600 text-xs font-black">✕ Clear</button>
                  )}
                </>
              )}
              {showStylePicker && ownedStyles.length > 0 && (
                <select value={selectedStyle} onChange={e => setSelectedStyle(e.target.value)}
                  disabled={isLockdown || isRestricted} aria-label="Shout style"
                  className="h-8 max-w-[160px] bg-blue-50 border border-blue-100 rounded-lg px-2 text-xs font-bold text-slate-600 outline-none disabled:opacity-40">
                  <option value="">Default style</option>
                  {ownedStyles.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              )}
              {anonMode && <span className="text-[11px] text-slate-500 font-bold">🕵️ Anonymous — needs approval · max 1/day</span>}
            </div>
          )}
        </motion.div>

        {/* Live Quiz card — live-now / next scheduled / daily quiz (hides itself when none). */}
        {!QUIZ_SYSTEM_HIDDEN && <HomeQuizCard userId={activeUser?.id} />}

        <div className="w-full">
          <div className="flex items-center gap-1.5 mb-2.5 px-1">
            <span className="relative flex h-1.5 w-1.5">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-blue-400 opacity-75" />
              <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-blue-600" />
            </span>
            <h3 className="text-sm font-black text-slate-900 uppercase tracking-[0.2em]">Live Shout Stream</h3>
          </div>

          <AnimatePresence mode="popLayout">
            {!shoutsLoaded ? (
              // FIX-21: loading state for the feed — never the "No shouts
              // yet" empty state before the first poll resolves, and
              // never a permanent spinner: retry after 5s.
              <div className="py-6 sm:py-12 text-center bg-white rounded-2xl border border-blue-100 shadow-sm shadow-blue-200/40 w-full">
                {(feedTimedOut || shoutsError) ? (
                  <>
                    <span className="text-3xl block mb-2">⏱️</span>
                    <p className="text-sm font-black text-slate-500 uppercase tracking-widest">Could not load shouts</p>
                    <button onClick={() => { setShoutsError(false); setShoutRetryKey(k => k + 1); }} className="mt-3 bg-blue-600 text-white font-bold text-sm px-6 py-2.5 rounded-xl hover:bg-blue-500">Retry</button>
                  </>
                ) : (
                  <>
                    <div className="space-y-3 px-4 text-left" aria-label="Loading shouts">
                      {[0, 1, 2].map((i) => (
                        <div key={i} className="flex gap-3 rounded-2xl border border-blue-100 bg-[#f7fbff] p-3">
                          <div className="h-10 w-10 shrink-0 animate-pulse rounded-xl bg-blue-100" />
                          <div className="flex-1 space-y-2"><div className="h-3.5 w-32 animate-pulse rounded bg-blue-100" /><div className="h-3.5 w-full animate-pulse rounded bg-slate-100" /><div className="h-3.5 w-2/3 animate-pulse rounded bg-slate-100" /></div>
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </div>
            ) : sortedShouts.length > 0 ? (
              <div className="space-y-3 w-full">
                {sortedShouts.slice(0, 3).map(s => (
                  <ShoutCard key={s.id} shout={s} currentUser={activeUser} onReact={handleReact} onReply={handleReply}
                    muted={mutedShouts.includes(s.id)}
                    onToggleMute={handleToggleMute}
                    onReplyReact={handleReplyReact}
                    onDelete={id => {
                      // AP delete-reversal (2026-12-11): the server deducts
                      // the shout's recorded +0.3 from the AUTHOR on DELETE
                      // — no client-side deduction here, or the grant would
                      // be deducted twice.
                      mongoService.deleteShout(id);
                      setShouts(shouts.filter(x => x.id !== id));
                    }}
                    onPin={handlePin}
                    onToggleLock={id => {
                      const shout = shouts.find(x => x.id === id);
                      if (shout) pushShoutUpdate({ ...shout, isClosed: !shout.isClosed });
                    }}
                    onEdit={shout => { setEditingShout(shout); setShoutText(shout.content); window.scrollTo({ top: 0, behavior: 'smooth' }); }}
                    onSwipeReply={setReplyingTo}
                    onBoost={(id, boostUntil) => setShouts(prev => prev.map(x => x.id === id ? { ...x, boostUntil } : x))}
                  />
                ))}

                <motion.button initial={{ opacity: 0 }} animate={{ opacity: 1 }} onClick={() => navigate('/shouts')}
                  className="w-full flex items-center justify-between bg-white border border-blue-100 rounded-2xl p-3.5 group active:scale-[0.99] transition-all shadow-sm shadow-blue-200/40 hover:border-blue-300">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-8 h-8 rounded-lg bg-blue-50 border border-blue-100 flex items-center justify-center text-sm shrink-0">📣</div>
                    <div className="text-left min-w-0">
                      <p className="text-sm font-black text-slate-900">See All Shouts</p>
                      <p className="text-sm text-slate-500 font-bold truncate mt-0.5">
                        {shouts.length > 3 ? `${shouts.length - 3} more shouts in history` : 'View history'}
                      </p>
                    </div>
                  </div>
                  <span className="text-blue-600 text-sm font-black uppercase tracking-wider shrink-0">→</span>
                </motion.button>
              </div>
            ) : (
              <div className="py-6 sm:py-12 text-center bg-white rounded-2xl border border-blue-100 shadow-sm shadow-blue-200/40 w-full">
                <span className="text-3xl block mb-2">📣</span>
                <p className="text-sm font-black text-slate-500 uppercase tracking-widest">No shouts yet</p>
              </div>
            )}
          </AnimatePresence>
        </div>

        <div className="bg-white border border-blue-100 rounded-2xl p-4 w-full shadow-sm shadow-blue-200/40">
          <div className="flex items-center justify-between mb-3.5">
            <h3 className="text-sm font-black text-slate-900 uppercase tracking-[0.2em]">🕒 Recent Activity</h3>
            <button onClick={() => navigate('/timeline')} className="text-sm font-black text-blue-600 hover:text-blue-800 uppercase tracking-wider">All →</button>
          </div>
          {activities.length > 0 ? (
            <div className="space-y-2.5">
              {activities.slice(0, 5).map((act, i) => (
                <div key={act.id || i} className="flex items-start gap-2 min-w-0">
                  <span className="text-sm font-mono text-blue-700 bg-blue-50 border border-blue-100 px-1.5 py-0.5 rounded shrink-0 mt-0.5">{act.time}</span>
                  <p className="text-sm text-slate-600 leading-normal truncate flex-1 min-w-0 break-all">
                    <span onClick={() => navigate(`/profile/${act.username}`)} className="font-black text-slate-900 hover:text-blue-700 cursor-pointer">{act.username}</span>{' '}
                    {act.link ? (
                      <span onClick={() => navigate(act.link)} className="cursor-pointer hover:underline text-blue-600">
                        {act.isTopic ? `posted "${act.topicTitle}"` : act.msg}
                      </span>
                    ) : (
                      <span>{act.isTopic ? `posted "${act.topicTitle}"` : act.msg}</span>
                    )}
                  </p>
                </div>
              ))}
            </div>
            ) : (
              <p className="text-sm font-black text-slate-500 uppercase tracking-widest text-center py-4">No recent activity yet</p>
            )}
        </div>

        <div className="bg-white backdrop-blur-xl border border-blue-100 shadow-sm shadow-blue-200/40 rounded-2xl p-4 w-full relative overflow-hidden">
          <div className="flex items-center justify-between mb-3.5">
            <h3 className="text-sm font-black text-slate-900 uppercase tracking-[0.2em] flex items-center gap-1.5">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
              Highlights
            </h3>
            <span className="text-sm font-bold text-blue-700 bg-blue-50 px-2 py-0.5 rounded-full border border-blue-100">24H</span>
          </div>

          <div className="flex flex-col gap-2 w-full">
            {([
              { icon: '🏆', label: 'Top Shouter', value: topShouter.name, sub: `${topShouter.count} shouts`, onClick: () => navigate('/highlights?tab=shouter') },
              { icon: '👑', label: 'Top Members Today', value: topMemberToday ? `🥇 ${topMemberToday.user.name || topMemberToday.user.username}` : 'No activity yet today', sub: topMemberToday ? `${topMemberToday.xpToday} XP · ${formatAp(topMemberToday.apToday)} AP` : '', onClick: () => navigate('/highlights?tab=top-member') },
              { icon: '🕐', label: 'Top Online Today', value: topOnlineTodayRow ? `🥇 ${topOnlineTodayRow.user.name || topOnlineTodayRow.user.username}` : 'No online time yet today', sub: topOnlineTodayRow ? `${formatTotalOnlineTime(topOnlineTodayRow.onlineSecondsToday)} online` : '', onClick: () => navigate('/highlights/top-online') },
              { icon: '👥', label: 'Newest Member', value: newestUser.username || newestUser.name, sub: joinedAgoLabel(newestUser.createdAt, nowMs), avatar: newestUser.avatar, avatarName: newestUser.name || newestUser.username, onClick: () => navigate(`/profile/${encodeURIComponent(newestUser.username || newestUser.id)}`) },
              { icon: '📸', label: 'Gallery', value: `${todayPhotos.length} photos`, sub: 'View photos', onClick: () => navigate('/highlights?tab=photos') },
              { icon: '🟢', label: 'Today Active List', value: `${todayActiveCount} Active Today`, sub: 'View list →', onClick: () => navigate('/today-active') },
            ] as Array<{ icon: string; label: string; value: string; sub: string; avatar?: string; avatarName?: string; onClick: () => void }>).map(item => (
              <button key={item.label} onClick={item.onClick}
                className="w-full flex items-center gap-3 p-3 rounded-xl bg-blue-50/60 border border-blue-100 hover:bg-blue-50 hover:border-blue-300 text-left min-w-0">
                {item.avatar !== undefined
                  ? <Avatar src={item.avatar} name={item.avatarName} className="w-9 h-9 rounded-full shrink-0 border border-blue-200 object-cover" textClassName="text-xs" />
                  : <span className="text-xl shrink-0">{item.icon}</span>}
                <div className="flex-1 min-w-0">
                  <p className="text-sm text-slate-500 font-bold uppercase tracking-wider">{item.label}</p>
                  <p className="text-sm font-black text-slate-900 truncate break-all">{item.value}</p>
                  <p className="text-sm text-slate-500 font-medium truncate">{item.sub}</p>
                </div>
                <span className="text-blue-500 text-sm shrink-0">→</span>
              </button>
            ))}
          </div>
        </div>

        {(() => {
          const s = JSON.parse(localStorage.getItem('user_session') || '{}');
          const following = s.following || [];
          const suggested = usersList.filter(u => u.id !== s.id && !following.includes(u.id) && !u.isBot).slice(0, 5);
          if (suggested.length === 0) return null;
          return (
            <div className="bg-white backdrop-blur-xl border border-blue-100 rounded-2xl p-4 w-full shadow-sm shadow-blue-200/40">
              <h3 className="text-sm font-black text-slate-900 uppercase tracking-[0.2em] mb-3">👥 Suggested</h3>
              <div className="flex gap-2.5 overflow-x-auto pb-1.5 no-scrollbar w-full">
                {suggested.map(u => (
                  <button key={u.id} onClick={() => navigate(`/profile/${u.username}`)} className="w-24 p-2.5 text-center shrink-0 bg-blue-50/60 border border-blue-100 hover:border-blue-300 rounded-xl min-w-0">
                    <Avatar src={u.avatar} name={u.name} gender={u.gender} className="w-10 h-10 rounded-full mx-auto border border-blue-200 mb-1.5 object-cover" />
                    <p className="text-xs sm:text-sm font-bold text-slate-900 truncate">{u.name}</p>
                    <p className="text-sm text-slate-500 truncate">@{u.username}</p>
                  </button>
                ))}
              </div>
            </div>
          );
        })()}
      </div>
    </div>
  );
};

export default Home;
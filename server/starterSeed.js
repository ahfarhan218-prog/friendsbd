// server/starterSeed.js — FIX-14 / FIX-15 / FIX-17 (P2 empty sections).
//
// The live database already has users, so the cold-start seed in
// server/index.js (seedIfEmpty) never runs — it only seeds when the DB has
// zero users. These sections therefore stayed empty forever: no albums,
// no groups, no marketplace listings, no clans, no tournament event, and
// 8 of 9 forum categories with no topics.
//
// This module seeds ONLY clearly-official starter content, and ONLY when
// the matching collection is empty (or, for the forum, when a category has
// no threads at all). It never touches existing rows, never invents fake
// member content, and never awards AP/coins: every row is authored by the
// System Admin account (admin_user) or, if that account is missing, by the
// first admin-role user found. If no admin exists at all it logs a warning
// and seeds nothing.
//
// Wired in from server/index.js (long-lived server, ~8 s after boot) and
// from api/index.js (Vercel cold start), next to seedIfEmpty.

const ADMIN_ID = 'admin_user';

// Next Saturday 17:00 BDT, as a UTC epoch ms. BDT is UTC+6 with no DST.
function nextSaturday5pmBDT() {
  const now = Date.now();
  const dhaka = new Date(now + 6 * 60 * 60 * 1000); // view "now" in Dhaka wall time
  let daysUntilSaturday = (6 - dhaka.getUTCDay() + 7) % 7; // 6 = Saturday
  const saturday = new Date(Date.UTC(
    dhaka.getUTCFullYear(), dhaka.getUTCMonth(), dhaka.getUTCDate() + daysUntilSaturday,
    17, 0, 0, 0
  ));
  // If this Saturday 17:00 BDT is already past (or less than a day away),
  // take next Saturday so members always have time to register.
  if (saturday.getTime() - (now + 6 * 60 * 60 * 1000) < 24 * 60 * 60 * 1000) {
    saturday.setUTCDate(saturday.getUTCDate() + 7);
  }
  return saturday.getTime() - 6 * 60 * 60 * 1000;
}

// Same 9 default categories as server/routes/forum.js DEFAULT_CATEGORIES
// (kept in sync by hand; the forum route auto-inserts any that are missing).
const DEFAULT_CATEGORIES = [
  { id: '1', name: 'General Forum', description: 'Discuss anything and everything here', slug: 'general-forum', icon: '🌍', color: 'indigo', subCategories: [], order: 1 },
  { id: '2', name: 'Site Official', description: 'Official FriendsBD news, updates & announcements', slug: 'site-official', icon: '📢', color: 'blue', subCategories: [], order: 2 },
  { id: '3', name: 'Entertainment Forum', description: 'Movies, music, memes, fun & everything entertainment', slug: 'entertainment-forum', icon: '🎬', color: 'orange', subCategories: [], order: 3 },
  { id: '4', name: 'Tech Forum', description: 'Gadgets, software, apps & technology discussions', slug: 'tech-forum', icon: '💻', color: 'rose', subCategories: [], order: 4 },
  { id: '5', name: 'Culture n People', description: 'Culture, society, lifestyle & people', slug: 'culture-n-people', icon: '🏛️', color: 'teal', subCategories: [], order: 5 },
  { id: '6', name: 'FriendsBD Rules', description: 'Community guidelines, rules & policies', slug: 'friendsbd-rules', icon: '📜', color: 'amber', subCategories: [], order: 6 },
  { id: '7', name: 'FriendsBD All Quiz', description: 'Quizzes, trivia challenges & knowledge tests', slug: 'friendsbd-all-quiz', icon: '🧠', color: 'violet', subCategories: [], order: 7 },
  { id: '8', name: 'FriendsBD Game', description: 'Gaming discussions, reviews & community games', slug: 'friendsbd-game', icon: '🎮', color: 'green', subCategories: [], order: 8 },
  { id: 'cricket', name: 'Cricket Matches', description: 'Live cricket match forum threads & score tracking', slug: 'cricket-matches', icon: '🏏', color: 'teal', subCategories: [], order: 9 },
  { id: 'fbd-tournament', name: 'FBD Tournament', description: 'FriendsBD tournament match topics & schedules', slug: 'fbd-tournament', icon: '🏆', color: 'blue', subCategories: [], order: 10 },
];

// One official starter topic per category. Cricket Matches already has
// topics on live, so its entry is only used if that category is ever empty.
const STARTER_TOPICS = {
  '1': {
    title: '👋 Welcome to FriendsBD — introduce yourself!',
    content: 'Hello and welcome to FriendsBD! 🎉\n\nThis is the official welcome thread. Reply below and tell us a little about yourself — where you are from, what games you play, and what you love about cricket. Say hi and make your first friends here!',
  },
  '2': {
    title: '📢 FriendsBD Season 1 — what is new',
    content: 'Welcome to Season 1 of FriendsBD!\n\nThis thread is where the staff team posts official news, updates and announcements. New this season: the Super Over League tournament, Clan Wars, the Marketplace, and the Golden Coin daily event (5:00 PM – 12:00 AM BDT).\n\nKeep an eye on this category — every official announcement lands here first.',
  },
  '3': {
    title: '🎬 What are you watching this week?',
    content: 'Movies, music, memes — what is keeping you entertained this week?\n\nShare your current favourite film, song or series below and tell us why everyone else should check it out.',
  },
  '4': {
    title: '💻 Best apps & gadgets — share your setup',
    content: 'What phone, laptop or gadget are you using right now, and which app can you not live without?\n\nPost your setup below — photos welcome — and ask the community anything tech.',
  },
  '5': {
    title: '🏛️ Dhaka diaries — your city, your story',
    content: 'From Chanpara to Chittagong — every member has a story about home.\n\nShare a favourite place, a local food, or a memory from your city. This is the place for culture, society and lifestyle chat.',
  },
  '6': {
    title: '📜 FriendsBD Community Rules — please read first',
    content: 'Welcome! A few simple rules keep FriendsBD friendly for everyone:\n\n1. Be kind — no hate, harassment or personal attacks.\n2. No spam, scams or fake giveaways.\n3. Keep it clean — no adult or illegal content.\n4. Play fair — no cheating in games, quizzes or tournaments.\n5. Respect staff decisions; use Report if you see a problem.\n\nBreaking the rules can earn a strike. Three strikes = a ban. Enjoy the community!',
  },
  '7': {
    title: '🧠 Weekly Quiz Challenge — Season 1 kickoff',
    content: 'The Weekly Quiz Challenge is on! 🧠\n\nHead to the Quiz Area, test your knowledge, and post your best score in this thread. Top scorers each week earn AP and a place on the leaderboard. Good luck!',
  },
  '8': {
    title: '🎮 What are you playing right now?',
    content: 'Cricket PvP, District Conquest BD, Magic Mystery Castle, Monster Catcher — what is on your screen today?\n\nTell us what you are playing, your high score, and who wants a match. Challenge a friend below!',
  },
  'cricket': {
    title: '🏏 Cricket Matches — season discussion hub',
    content: 'This is the official hub for everything cricket on FriendsBD.\n\nMatch threads, score talk, tournament news and Super Over League updates all live in this category. Pick a team, follow the matches, and join the discussion!',
  },
};

async function seedStarterContent() {
  try {
    const User = require('./models/User');
    const Album = require('./models/Album');
    const Group = require('./models/Group');
    const MarketplaceItem = require('./models/MarketplaceItem');
    const Clan = require('./models/Clan');
    const Event = require('./models/Event');
    const { ForumCategory, ForumThread, ForumPost } = require('./models/Forum');

    // Official author: the System Admin account, else any admin.
    let admin = await User.findOne({ id: ADMIN_ID }).lean();
    if (!admin) admin = await User.findOne({ role: 'admin' }).sort({ createdAt: 1 }).lean();
    if (!admin) {
      console.warn('[StarterSeed] No admin account found — skipping official starter content.');
      return;
    }
    const authorId = admin.id;
    const authorName = admin.name || admin.username || 'System Admin';
    const authorAvatar = admin.avatar || 'https://picsum.photos/seed/admin/200';
    const now = Date.now();
    const seeded = [];

    // ── FIX-14: first official album ──────────────────────────────
    if ((await Album.countDocuments()) === 0) {
      const photos = [
        { url: 'https://picsum.photos/seed/friendsbd-welcome/600/400', caption: 'Welcome to FriendsBD! 🎉', uploadedAt: now },
        { url: 'https://picsum.photos/seed/friendsbd-cricket/600/400', caption: 'Super Over League — Season 1 🏏', uploadedAt: now },
        { url: 'https://picsum.photos/seed/friendsbd-dhaka/600/400', caption: 'A beautiful afternoon in Dhaka 🌅', uploadedAt: now },
      ];
      await Album.findOneAndUpdate(
        { id: 'alb_welcome' },
        {
          $setOnInsert: {
            id: 'alb_welcome', userId: authorId, title: 'Welcome to FriendsBD 📸',
            description: 'Official starter album — community moments, match days and meetups. Create your own album from the Gallery to add your photos.',
            photos, coverUrl: photos[0].url, createdAt: now,
          },
        },
        { upsert: true, new: true }
      );
      seeded.push('album "Welcome to FriendsBD"');
    }

    // ── FIX-14: first official group ─────────────────────────────
    if ((await Group.countDocuments()) === 0) {
      await Group.findOneAndUpdate(
        { id: 'grp_official' },
        {
          $setOnInsert: {
            id: 'grp_official', name: 'FriendsBD Official', description: 'The official FriendsBD community group — news, events and meetups. Everyone is welcome.',
            avatar: '', ownerId: authorId, ownerName: authorName,
            members: [{ userId: authorId, name: authorName, role: 'owner', joinedAt: now }],
            isPublic: true, createdAt: now,
          },
        },
        { upsert: true, new: true }
      );
      seeded.push('group "FriendsBD Official"');
    }

    // ── FIX-14: first official marketplace listings ──────────────
    if ((await MarketplaceItem.countDocuments({ status: 'active' })) === 0) {
      const listings = [
        { id: 'mkt_welcome_badge', title: '🎖️ FriendsBD Welcome Badge', description: 'Official Season 1 welcome badge for your profile. Listed by the FriendsBD team.', price: 10, currency: 'goldenCoins', type: 'badge' },
        { id: 'mkt_sticker_pack', title: '✨ Community Sticker Pack', description: 'Official FriendsBD sticker pack — cricket, coins and community favourites.', price: 5, currency: 'silverPoints', type: 'collectible' },
        { id: 'mkt_shoutout', title: '📣 Match-Day Shout-out', description: 'The FriendsBD team posts a shout-out for you on match day. One shout-out per purchase.', price: 20, currency: 'ap', type: 'service' },
      ];
      for (const item of listings) {
        await MarketplaceItem.findOneAndUpdate(
          { id: item.id },
          { $setOnInsert: { ...item, sellerId: authorId, sellerName: authorName, status: 'active', createdAt: now } },
          { upsert: true, new: true }
        );
      }
      seeded.push('3 official marketplace listings');
    }

    // ── FIX-15: first official clans (so Clan Wars has clans to fight) ──
    if ((await Clan.countDocuments()) === 0) {
      const clans = [
        { id: 'clan_tigers', name: 'FriendsBD Tigers', tag: 'TGR', description: 'Official FriendsBD clan — home of the Tigers. Open to all members: hit Join on the Clans page, then declare war from Clan Wars.' },
        { id: 'clan_lions', name: 'FriendsBD Lions', tag: 'LIO', description: 'Official FriendsBD clan — home of the Lions. Open to all members: hit Join on the Clans page, then declare war from Clan Wars.' },
      ];
      for (const clan of clans) {
        await Clan.findOneAndUpdate(
          { id: clan.id },
          {
            $setOnInsert: {
              ...clan, leaderId: authorId, leaderName: authorName,
              members: [{ userId: authorId, name: authorName, role: 'leader', joinedAt: now }],
              level: 1, xp: 0, isOpen: true, createdAt: now,
            },
          },
          { upsert: true, new: true }
        );
      }
      seeded.push('official clans "FriendsBD Tigers" and "FriendsBD Lions"');
    }

    // ── FIX-15: first real tournament event (register via /events/:id/register) ──
    if ((await Event.countDocuments({ type: 'tournament' })) === 0) {
      await Event.findOneAndUpdate(
        { id: 'evt_super_over_s1' },
        {
          $setOnInsert: {
            id: 'evt_super_over_s1', title: 'Super Over League — Season 1',
            description: 'Official FriendsBD cricket tournament. Single-elimination knockout, 6-over super matches. Register your team from the Tournaments page — 16 teams max, first come first served.',
            type: 'tournament', date: nextSaturday5pmBDT(),
            maxParticipants: 16, participants: [], status: 'upcoming',
            createdBy: authorId, createdAt: now,
          },
        },
        { upsert: true, new: true }
      );
      seeded.push('tournament event "Super Over League — Season 1"');
    }

    // ── FIX-17: one official starter topic per empty forum category ──
    for (const cat of DEFAULT_CATEGORIES) {
      await ForumCategory.findOneAndUpdate({ id: cat.id }, { $setOnInsert: cat }, { upsert: true, new: true });
    }
    // Next numeric thread id (existing threads use numeric string ids).
    const lastThread = await ForumThread.findOne().sort({ id: -1 }).collation({ locale: 'en_US', numericOrdering: true }).lean();
    let nextId = lastThread && !isNaN(parseInt(lastThread.id, 10)) ? parseInt(lastThread.id, 10) + 1 : 1;
    for (const cat of DEFAULT_CATEGORIES) {
      if ((await ForumThread.countDocuments({ categoryId: cat.id })) > 0) continue;
      const starter = STARTER_TOPICS[cat.id];
      if (!starter) continue;
      const threadId = String(nextId++);
      const thread = {
        id: threadId, categoryId: cat.id, authorId, authorName, authorAvatar,
        title: starter.title, tags: ['official'], isPinned: true, isLocked: false,
        views: 0, replyCount: 0, lastActivity: now, createdAt: now, type: 'normal',
      };
      await ForumThread.findOneAndUpdate({ id: threadId }, { $set: thread }, { upsert: true, new: true });
      await ForumPost.findOneAndUpdate(
        { id: `Pseed_${threadId}` },
        {
          $setOnInsert: {
            id: `Pseed_${threadId}`, threadId, authorId, authorName, authorAvatar,
            content: starter.content, timestamp: now, reactions: {}, userReactions: {}, likedBy: [],
            postType: 'text', isHidden: false, overNum: null,
          },
        },
        { upsert: true, new: true }
      );
      seeded.push(`forum topic "${starter.title}" in "${cat.name}"`);
    }

    if (seeded.length > 0) console.log(`🌱 [StarterSeed] Seeded official starter content: ${seeded.join('; ')}.`);
    else console.log('[StarterSeed] Starter content already present — nothing to seed.');
  } catch (err) {
    console.warn('[StarterSeed] error (non-fatal):', err.message);
  }
}

module.exports = { seedStarterContent };

const jwt = require('jsonwebtoken');
const User = require('./models/User');
const Conversation = require('./models/Conversation');
const ConferenceRoom = require('./models/ConferenceRoom');
const conferenceRules = require('./utils/conferenceRules');
const { JWT_SECRET } = require('./middleware/auth');
const { notifyFollowersOnline } = require('./utils/pushSender');
const { findExternalLink } = require('./utils/linkPolicy');

// H-11 / C-4: after the handshake, sockets used to be able to join ANY
// room (join:room), rebroadcast messages as anyone (chat:message), and
// forward visitor messages / WebRTC signals to any user. All of that is
// now server-authorized:
//  - No generic join:room / leave:room handler. Rooms are joined only via
//    the explicit handlers below, each of which checks authorization.
//    `user:<ownId>` is joined automatically on connect. `conv:<id>` joins
//    only through join:conv and only for participants.
//  - chat:message / chat:typing verify membership and stamp the sender
//    from socket.userId — client-supplied sender fields are ignored.
//  - visitor:message / webrtc:* require the target to be a real user.
//  - Every socket event is rate-limited (~30 events / 10 s per socket).
//  - disconnect only marks the user offline when no other socket of
//    theirs is still connected (multi-tab presence).

module.exports = function setupSocket(io) {
  // userId -> number of connected sockets for that user.
  const socketCounts = new Map();
  const getOnlineUsers = () => Array.from(socketCounts.keys());

  // ── Socket authentication (B6) ────────────────────
  // Previously any client could claim any userId via query.userId with no
  // credential at all. Now the JWT issued by server/middleware/auth.js
  // (generateToken, same JWT_SECRET) must be presented in the handshake
  // auth payload, and the userId it carries must match the claimed userId.
  // Rejected handshakes never reach the connection handler.
  io.use((socket, next) => {
    try {
      const token = socket.handshake.auth && socket.handshake.auth.token;
      const claimedUserId = (socket.handshake.auth && socket.handshake.auth.userId)
        || socket.handshake.query.userId;
      if (!token) return next(new Error('Authentication required: missing socket token'));
      const decoded = jwt.verify(token, JWT_SECRET);
      if (!decoded || !decoded.id || decoded.purpose) return next(new Error('Invalid socket token'));
      if (claimedUserId && String(decoded.id) !== String(claimedUserId)) {
        return next(new Error('Socket token does not match claimed userId'));
      }
      // Authenticated identity — handlers below must use this, never a
      // client-supplied id from a query string or event payload.
      socket.userId = decoded.id;
      socket.user = decoded;
      next();
    } catch (err) {
      next(new Error('Invalid or expired socket token'));
    }
  });

  // Same pm_ derivation as server/routes/messages.js: a missing
  // Conversation doc can only be (re)created from the id itself, and only
  // when the caller is one of the two encoded participants.
  async function isConversationParticipant(convId, userId) {
    if (typeof convId !== 'string' || !convId) return false;
    const conv = await Conversation.findOne({ id: convId }).lean().catch(() => null);
    if (conv) return (conv.participantIds || []).includes(userId);
    if (!convId.startsWith('pm_')) return false;
    const parts = convId.slice(3).split('_');
    for (let i = 1; i < parts.length; i++) {
      const a = parts.slice(0, i).join('_');
      const b = parts.slice(i).join('_');
      if (a === b) continue;
      const found = await User.find({ id: { $in: [a, b] } }).lean().select('id').catch(() => []);
      if (found.length === 2 && (a === userId || b === userId)) {
        await Conversation.findOneAndUpdate(
          { id: convId },
          { $setOnInsert: { id: convId, participantIds: [a, b], isGroup: false } },
          { upsert: true, new: true }
        ).catch(() => {});
        return true;
      }
    }
    return false;
  }

  async function isRealUser(userId) {
    if (typeof userId !== 'string' || !userId) return false;
    const u = await User.findOne({ id: userId }).lean().select('id').catch(() => null);
    return !!u;
  }

  io.on('connection', (socket) => {
    const userId = socket.userId;
    if (!userId) { socket.disconnect(); return; }

    socket.join(`user:${userId}`);
    // Subscribe to all real-time feeds
    socket.join('shouts');
    socket.join('activities');
    socket.join('users');
    socket.join('games'); // coin-dropped force-drop events (emitToAll('games', ...))
    socketCounts.set(userId, (socketCounts.get(userId) || 0) + 1);

    // Per-socket event rate limit: max ~30 events per 10 s, then events
    // are dropped (the socket itself is NOT disconnected — a burst from a
    // laggy client must not kill its session).
    const RATE_WINDOW_MS = 10 * 1000;
    const RATE_MAX_EVENTS = 30;
    const eventTimes = [];
    function allowEvent() {
      const now = Date.now();
      while (eventTimes.length > 0 && eventTimes[0] <= now - RATE_WINDOW_MS) eventTimes.shift();
      if (eventTimes.length >= RATE_MAX_EVENTS) return false;
      eventTimes.push(now);
      return true;
    }
    // Wrap a handler so it only runs inside the rate limit.
    function guarded(event, handler) {
      socket.on(event, (...args) => {
        if (!allowEvent()) return;
        handler(...args);
      });
    }
    function isValidId(v) {
      return typeof v === 'string' && v.length > 0 && v.length <= 200;
    }

    // Ghost mode (2026-12-16): presence is real for everyone — ghost
    // hides only which page the user is visiting (currentLocation is
    // stripped server-side for non-owners in routes/users.js).
    User.findOne({ id: userId }).lean().then((dbUser) => {
      const wasOnline = !!(dbUser && dbUser.isOnline);
      User.findOneAndUpdate({ id: userId }, { isOnline: true, lastActiveTime: Date.now() }).catch(() => {});
      io.to('users').emit('user:online', { userId, online: true });
      // Friend-online browser push on the offline → online transition
      // only (a second tab connecting finds isOnline already true, so
      // followers are not spammed). The REST heartbeat in
      // routes/users.js does the same for non-socket presence. Only
      // followers who opted in to friend-online get it (default off).
      if (!wasOnline) notifyFollowersOnline(userId).catch(() => {});
    }).catch(() => {});

    // NOTE: the generic `join:room` / `leave:room` handlers are GONE (C-4 /
    // H-11) — they let any socket join any `user:<victim>` or `conv:<dm>`
    // room. Join a DM only via `join:conv`, which checks membership; the
    // `user:<ownId>` room is joined automatically on connect above.
    // Frontend follow-up: services/socketService.ts subscribeToConv /
    // subscribeToUser still emit `join:room` and must switch to `join:conv`
    // (conv) / nothing (user room is automatic).
    guarded('join:conv', async (convId) => {
      if (!isValidId(convId)) return;
      if (await isConversationParticipant(convId, userId)) socket.join(`conv:${convId}`);
    });
    guarded('leave:conv', (convId) => {
      if (isValidId(convId)) socket.leave(`conv:${convId}`);
    });

    guarded('chat:message', async (data) => {
      const convId = data && data.convId;
      const incoming = data && data.message;
      if (!isValidId(convId) || !incoming || typeof incoming !== 'object') return;
      if (!(await isConversationParticipant(convId, userId))) return;
      if (findExternalLink(incoming.displayText || '') || (!incoming.isEncrypted && findExternalLink(incoming.text || ''))) {
        socket.emit('chat:error', { error: 'external-link-blocked', message: 'External website links are blocked to stop spam.' });
        return;
      }
      // Sender is stamped from the socket identity — a client-supplied
      // senderId / senderName / senderAvatar is ignored, so nobody can
      // send a DM appearing as someone else.
      const sender = await User.findOne({ id: userId }).lean().catch(() => null);
      const message = {
        id: typeof incoming.id === 'string' ? incoming.id : ('M' + Date.now()),
        convId,
        text: typeof incoming.text === 'string' ? incoming.text : '',
        time: incoming.time,
        timestamp: typeof incoming.timestamp === 'number' ? incoming.timestamp : Date.now(),
        senderPublicKey: incoming.senderPublicKey,
        isEncrypted: !!incoming.isEncrypted,
        displayText: typeof incoming.displayText === 'string' ? incoming.displayText : undefined,
        senderId: userId,
        senderName: sender?.name || sender?.username || 'Unknown',
        senderAvatar: sender?.avatar || '',
        isRead: false,
      };
      io.to(`conv:${convId}`).emit('chat:message', message);
    });

    guarded('chat:typing', async ({ convId, userName }) => {
      if (!isValidId(convId)) return;
      if (!(await isConversationParticipant(convId, userId))) return;
      // Use the authenticated userId, never a client-supplied one, so a
      // client cannot emit typing indicators as another user.
      socket.to(`conv:${convId}`).emit('chat:typing', { userId, userName });
    });

    guarded('notifications:subscribe', () => {
      socket.join(`notifications:${userId}`);
    });

    guarded('match:subscribe', (matchId) => {
      if (isValidId(matchId)) socket.join(`match:${matchId}`);
    });

    guarded('game:subscribe', (gameType) => {
      if (isValidId(gameType)) socket.join(`game:${gameType}`);
    });

    // ── WebRTC Signaling ──
    // The target must be a real user; the sender is always socket.userId.
    guarded('webrtc:offer', async ({ targetUserId, offer }) => {
      if (!offer || !(await isRealUser(targetUserId))) return;
      io.to(`user:${targetUserId}`).emit('webrtc:offer', { fromUserId: userId, offer });
    });
    guarded('webrtc:answer', async ({ targetUserId, answer }) => {
      if (!answer || !(await isRealUser(targetUserId))) return;
      io.to(`user:${targetUserId}`).emit('webrtc:answer', { fromUserId: userId, answer });
    });
    guarded('webrtc:ice', async ({ targetUserId, candidate }) => {
      if (!candidate || !(await isRealUser(targetUserId))) return;
      io.to(`user:${targetUserId}`).emit('webrtc:ice', { fromUserId: userId, candidate });
    });
    guarded('webrtc:end', async ({ targetUserId }) => {
      if (!(await isRealUser(targetUserId))) return;
      io.to(`user:${targetUserId}`).emit('webrtc:end', { fromUserId: userId });
    });

    // ── Live Quiz Rooms ──
    // Any authenticated user may join a quiz room: rooms carry only public
    // live state (question text, countdowns, leaderboard scores) — never
    // correct answers or other players' written answers. Written answers
    // are submitted over REST and visible only to the host (GET live-answers).
    guarded('quiz:join', (quizId) => { if (isValidId(quizId)) socket.join(`quiz:${quizId}`); });
    guarded('quiz:leave', (quizId) => { if (isValidId(quizId)) socket.leave(`quiz:${quizId}`); });

    // ── Clan War Signaling ──
    guarded('clanwar:join', (warId) => { if (isValidId(warId)) socket.join(`clanwar:${warId}`); });
    guarded('clanwar:leave', (warId) => { if (isValidId(warId)) socket.leave(`clanwar:${warId}`); });

    // ── Cricket Multiplayer ──
    guarded('cricket:join', (matchId) => { if (isValidId(matchId)) socket.join(`cricket:${matchId}`); });
    guarded('cricket:play', ({ matchId, digit }) => {
      if (!isValidId(matchId)) return;
      if (!socket.rooms.has(`cricket:${matchId}`)) return;
      io.to(`cricket:${matchId}`).emit('cricket:play', { userId, digit });
    });

    // ── Conference Events ──
    guarded('conference:join', async (roomId) => {
      if (!isValidId(roomId)) return;
      // Members (or admin) only — non-members cannot enter the socket room.
      const room = await ConferenceRoom.findOne({ id: roomId }).lean().catch(() => null);
      if (!room) return;
      const me = await User.findOne({ id: userId }).select('role').lean().catch(() => null);
      if (!conferenceRules.canSeeRoom(room, userId, me && me.role === 'admin')) return;
      socket.join(`conference:${roomId}`);
    });
    guarded('conference:leave', (roomId) => { if (isValidId(roomId)) socket.leave(`conference:${roomId}`); });
    guarded('conference:signal', ({ roomId, signal }) => {
      if (!isValidId(roomId) || !signal) return;
      if (!socket.rooms.has(`conference:${roomId}`)) return;
      socket.to(`conference:${roomId}`).emit('conference:signal', { userId, signal });
    });

    guarded('visitor:message', async ({ profileUserId, message }) => {
      if (!message || typeof message !== 'object') return;
      if (typeof message.text !== 'string' || message.text.length > 2000) return;
      // The target must be a real user, and the sender is stamped from
      // the socket — no forwarding an arbitrary payload to an arbitrary
      // `user:` room.
      if (findExternalLink(message.text)) return;
      if (!(await isRealUser(profileUserId))) return;
      const sender = await User.findOne({ id: userId }).lean().catch(() => null);
      io.to(`user:${profileUserId}`).emit('visitor:message', {
        ...message,
        text: message.text,
        senderId: userId,
        senderName: sender?.name || sender?.username || 'Someone',
        senderAvatar: sender?.avatar || '',
      });
    });

    socket.on('disconnect', async () => {
      // Only mark the user offline when their LAST socket disconnects —
      // the old code marked them offline on ANY disconnect, so a second
      // tab closing made a still-connected user look offline (presence
      // flapping).
      const remaining = (socketCounts.get(userId) || 1) - 1;
      if (remaining > 0) {
        socketCounts.set(userId, remaining);
        return;
      }
      socketCounts.delete(userId);
      await User.findOneAndUpdate({ id: userId }, { isOnline: false, lastActiveTime: Date.now() }).catch(() => {});
      io.to('users').emit('user:online', { userId, online: false });
    });
  });

  const emitToUser = (targetUserId, event, data) => {
    io.to(`user:${targetUserId}`).emit(event, data);
  };

  const emitToRoom = (room, event, data) => {
    io.to(room).emit(event, data);
  };

  const emitToAll = (room, event, data) => {
    io.to(room).emit(event, data);
  };

  return { emitToUser, emitToRoom, emitToAll, getOnlineUsers, io };
};

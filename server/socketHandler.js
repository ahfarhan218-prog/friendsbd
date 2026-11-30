const jwt = require('jsonwebtoken');
const User = require('./models/User');
const { JWT_SECRET } = require('./middleware/auth');

module.exports = function setupSocket(io) {
  const onlineUsers = new Map();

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
      if (!decoded || !decoded.id) return next(new Error('Invalid socket token'));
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

  io.on('connection', (socket) => {
    const userId = socket.userId;
    if (!userId) { socket.disconnect(); return; }

    socket.join(`user:${userId}`);
    // Subscribe to all real-time feeds
    socket.join('shouts');
    socket.join('activities');
    socket.join('users');
    onlineUsers.set(userId, { socketId: socket.id, lastSeen: Date.now() });

    // Ghost mode: a ghost user must never appear online. The REST
    // heartbeat already respects ghostMode, but socket connect used to
    // force isOnline=true for everyone — so a ghost user showed as online
    // on the Members page. Ghost users still join their rooms (they can
    // chat/receive events); only the presence marking is skipped.
    User.findOne({ id: userId }).lean().then((dbUser) => {
      if (dbUser && dbUser.ghostMode) return;
      User.findOneAndUpdate({ id: userId }, { isOnline: true, lastActiveTime: Date.now() }).catch(() => {});
      io.to('users').emit('user:online', { userId, online: true });
    }).catch(() => {});

    socket.on('join:room', (roomId) => { socket.join(roomId); });
    socket.on('leave:room', (roomId) => { socket.leave(roomId); });

    socket.on('chat:message', async (data) => {
      const { convId, message } = data;
      io.to(`conv:${convId}`).emit('chat:message', message);
    });

    socket.on('chat:typing', ({ convId, userName }) => {
      // Use the authenticated userId, never a client-supplied one, so a
      // client cannot emit typing indicators as another user.
      socket.to(`conv:${convId}`).emit('chat:typing', { userId, userName });
    });

    socket.on('notifications:subscribe', () => {
      socket.join(`notifications:${userId}`);
    });

    socket.on('match:subscribe', (matchId) => {
      socket.join(`match:${matchId}`);
    });

    socket.on('game:subscribe', (gameType) => {
      socket.join(`game:${gameType}`);
    });

    // ── WebRTC Signaling ──
    socket.on('webrtc:offer', ({ targetUserId, offer }) => {
      io.to(`user:${targetUserId}`).emit('webrtc:offer', { fromUserId: userId, offer });
    });
    socket.on('webrtc:answer', ({ targetUserId, answer }) => {
      io.to(`user:${targetUserId}`).emit('webrtc:answer', { fromUserId: userId, answer });
    });
    socket.on('webrtc:ice', ({ targetUserId, candidate }) => {
      io.to(`user:${targetUserId}`).emit('webrtc:ice', { fromUserId: userId, candidate });
    });
    socket.on('webrtc:end', ({ targetUserId }) => {
      io.to(`user:${targetUserId}`).emit('webrtc:end', { fromUserId: userId });
    });

    // ── Clan War Signaling ──
    socket.on('clanwar:join', (warId) => { socket.join(`clanwar:${warId}`); });
    socket.on('clanwar:leave', (warId) => { socket.leave(`clanwar:${warId}`); });

    // ── Cricket Multiplayer ──
    socket.on('cricket:join', (matchId) => { socket.join(`cricket:${matchId}`); });
    socket.on('cricket:play', ({ matchId, digit }) => {
      io.to(`cricket:${matchId}`).emit('cricket:play', { userId, digit });
    });

    // ── Conference Events ──
    socket.on('conference:join', (roomId) => { socket.join(`conference:${roomId}`); });
    socket.on('conference:leave', (roomId) => { socket.leave(`conference:${roomId}`); });
    socket.on('conference:signal', ({ roomId, signal }) => {
      socket.to(`conference:${roomId}`).emit('conference:signal', { userId, signal });
    });

    socket.on('visitor:message', ({ profileUserId, message }) => {
      io.to(`user:${profileUserId}`).emit('visitor:message', message);
    });

    socket.on('disconnect', async () => {
      onlineUsers.delete(userId);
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

  const getOnlineUsers = () => Array.from(onlineUsers.keys());

  return { emitToUser, emitToRoom, emitToAll, getOnlineUsers, io };
};

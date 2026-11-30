import { io, Socket } from 'socket.io-client';

// Socket.io URL priority:
//   1. VITE_SOCKET_URL — a long-lived Socket.io host (e.g. Railway/Render).
//      Set this ONLY if the backend runs on a host that supports WebSockets.
//   2. window.__API_BASE__ with the trailing /api stripped (same host as the API).
//   3. http://localhost:5000 — local dev fallback.
//
// NOTE (Vercel): the backend now runs as a Vercel Serverless Function, which
// cannot hold a Socket.io connection — there is no socket server at the
// same-origin /api host. connectSocket() is currently never called by the
// app (all live updates use polling), so nothing breaks; if it is wired up
// later, the connection will fail once, log, and stop retrying (see
// reconnection: false below). To restore live sockets, point
// VITE_SOCKET_URL at a long-lived host and set it there.
const API_BASE = (window as any).__API_BASE__ as string | undefined;
const SOCKET_URL =
  import.meta.env.VITE_SOCKET_URL ||
  (API_BASE ? API_BASE.replace(/\/api\/?$/, '') || window.location.origin : window.location.origin) ||
  'http://localhost:5000';

// Same-origin Vercel API (window.__API_BASE__ === '/api') means there is no
// socket server to connect to.
const IS_VERCEL_SAME_ORIGIN = API_BASE === '/api' && !import.meta.env.VITE_SOCKET_URL;

let socket: Socket | null = null;

export function connectSocket(userId: string): Socket {
  if (socket?.connected) return socket;

  if (IS_VERCEL_SAME_ORIGIN) {
    // No Socket.io server on Vercel serverless — try once, do not retry
    // forever. Live updates already fall back to polling elsewhere.
    console.warn('[Socket] No live socket server on Vercel (serverless). Live updates use polling.');
  }

  // Authenticate the handshake: the server (server/socketHandler.js) verifies
  // this JWT against the same secret as server/middleware/auth.js and
  // rejects the connection if the token's user id does not match userId.
  // The token is the JWT stored at login under 'auth_token'.
  const token = localStorage.getItem('auth_token');

  socket = io(SOCKET_URL, {
    auth: { token, userId },
    query: { userId },
    transports: ['websocket', 'polling'],
    // On Vercel (no socket server) do not reconnect in a loop.
    reconnection: !IS_VERCEL_SAME_ORIGIN
  });

  socket.on('connect', () => {
    console.log('[Socket] Connected');
    socket?.emit('notifications:subscribe');
  });

  socket.on('connect_error', (err: Error) => {
    console.error('[Socket] Connection failed:', err.message);
  });

  socket.on('disconnect', () => {
    console.log('[Socket] Disconnected');
  });

  return socket;
}

export function getSocket(): Socket | null {
  return socket;
}

export function disconnectSocket(): void {
  if (socket) {
    socket.disconnect();
    socket = null;
  }
}

export function subscribeToUser(userId: string): void {
  socket?.emit('join:room', `user:${userId}`);
}

export function subscribeToConv(convId: string): void {
  socket?.emit('join:room', `conv:${convId}`);
}

export function subscribeToMatch(matchId: string): void {
  socket?.emit('match:subscribe', matchId);
}

export function subscribeToGame(gameType: string): void {
  socket?.emit('game:subscribe', gameType);
}

export function sendChatMessage(convId: string, message: any): void {
  socket?.emit('chat:message', { convId, message });
}

export function sendTyping(convId: string, userId: string, userName: string): void {
  socket?.emit('chat:typing', { convId, userId, userName });
}

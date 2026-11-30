import { io, Socket } from 'socket.io-client';

// Socket.io URL priority:
//   1. VITE_SOCKET_URL — a long-lived Socket.io host. On Vercel set it to
//      https://friendsbd-backend.onrender.com (Render, no /api suffix).
//   2. window.__API_BASE__ with the trailing /api stripped (same host as
//      the API) — currently the Render backend, which supports WebSockets.
//   3. http://localhost:5000 — local dev fallback.
//
// NOTE: the Vercel Serverless Function cannot hold a Socket.io connection,
// so the backend moved to Render (long-lived server). The Vercel same-origin
// guard below only applies when __API_BASE__ is exactly '/api'.
const API_BASE = (window as any).__API_BASE__ as string | undefined;
const SOCKET_URL =
  import.meta.env.VITE_SOCKET_URL ||
  (API_BASE ? API_BASE.replace(/\/api\/?$/, '') || window.location.origin : window.location.origin) ||
  'http://localhost:5000';

// Same-origin Vercel API (window.__API_BASE__ === '/api') means there is no
// socket server to connect to. Not the case on Render: __API_BASE__ is the
// full Render URL, so SOCKET_URL below is the Render host.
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

export function subscribeToUser(_userId: string): void {
  // No-op (C-4 / H-11 final sweep): the server joins `user:<ownId>`
  // automatically on connect (server/socketHandler.js) and the generic
  // `join:room` handler is gone, so there is nothing to emit here.
  // Kept as a function so existing callers keep compiling.
}

export function subscribeToConv(convId: string): void {
  // C-4 / H-11 final sweep: the server removed the generic `join:room`
  // handler — a DM room is joined only via `join:conv`, which the server
  // checks for membership before joining.
  socket?.emit('join:conv', convId);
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

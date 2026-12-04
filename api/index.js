/**
 * Vercel Serverless Function entry for the FriendsBD Express API.
 *
 * Same Vercel project as the frontend: vercel.json rewrites /api/* here,
 * so the API is same-origin at https://friendsbd-hasu.vercel.app/api and
 * no CORS round-trip is needed for the frontend.
 *
 * Why this file is ESM: the repo root package.json has "type": "module",
 * so api/*.js is treated as ESM. The Express app itself is CommonJS
 * (server/package.json has "type": "commonjs"), so it is loaded with
 * createRequire. server/index.js does NOT call listen() when required —
 * it only listens when run directly (`node server/index.js`, e.g. Railway).
 *
 * Serverless limits that apply here (see PR notes):
 * - No Socket.io: there is no long-lived process. server/index.js installs
 *   no-op socket emitters on Vercel, and live updates fall back to polling.
 * - No timers: the event scheduler and the every-minute leaderboard reset
 *   do not run. Daily/weekly point resets happen lazily inside the routes.
 * - No persistent uploads: files land in /tmp and vanish after the
 *   invocation. Use external storage if uploads must persist.
 * - Cold start: the first request after idle connects to MongoDB Atlas
 *   (cached across warm invocations by server/db.js) and runs the
 *   one-time empty-DB seed. Set MONGODB_URI and JWT_SECRET in Vercel env.
 */
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { app, connectDB, seedIfEmpty, seedChannelsIfEmpty, seedStarterContent } = require('../server/index.js');

// Cold-start promise, shared by warm invocations of this function.
let ready = null;

async function ensureReady() {
  if (!ready) {
    ready = (async () => {
      await connectDB();
      // Seed only when the database is empty; seedIfEmpty / seedChannelsIfEmpty
      // no-op otherwise, and skip entirely when SEED_ADMIN_PASSWORD is unset.
      await seedIfEmpty().catch((err) => console.warn('Seed skipped:', err.message));
      await seedChannelsIfEmpty().catch((err) => console.warn('Channel seed skipped:', err.message));
      // FIX-14/15/17: official starter content when those collections are empty.
      await seedStarterContent().catch((err) => console.warn('Starter seed skipped:', err.message));
    })();
  }
  return ready;
}

export default async function handler(req, res) {
  await ensureReady();
  return app(req, res);
}

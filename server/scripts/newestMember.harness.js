// Newest Member joined-time (2026-12-26): real newest selection +
// relative label boundaries. The card used array-last + a permanent
// "Just joined!", so it never aged and could stay stale.
const fs = require('fs');
const ts = require('typescript');

const src = fs.readFileSync('utils/newestMember.ts', 'utf8');
const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
const mod = { exports: {} };
new Function('module', 'exports', js)(mod, mod.exports);
const { selectNewestMember, joinedAgoLabel } = mod.exports;

const home = fs.readFileSync('pages/Home.tsx', 'utf8');
const mongo = fs.readFileSync('services/mongoService.ts', 'utf8');

let pass = 0, fail = 0;
const t = (name, ok) => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); };

// 2026-12-26 15:00 Asia/Dhaka.
const now = Date.UTC(2026, 11, 26, 9, 0, 0);
const ago = (ms) => now - ms;
const M = 60_000, H = 60 * M, D = 24 * H;

t('59s = Just joined!', joinedAgoLabel(ago(59_000), now) === 'Just joined!');
t('60s = Joined 1m ago', joinedAgoLabel(ago(M), now) === 'Joined 1m ago');
t('59m = Joined 59m ago', joinedAgoLabel(ago(59 * M), now) === 'Joined 59m ago');
t('60m = Joined 1h ago', joinedAgoLabel(ago(H), now) === 'Joined 1h ago');
t('23h = Joined 23h ago', joinedAgoLabel(ago(23 * H), now) === 'Joined 23h ago');
t('25h previous Dhaka day = Joined yesterday', joinedAgoLabel(ago(25 * H), now) === 'Joined yesterday');
t('3 calendar days = Joined 3d ago', joinedAgoLabel(ago(3 * D), now) === 'Joined 3d ago');
t('6 calendar days = Joined 6d ago', joinedAgoLabel(ago(6 * D), now) === 'Joined 6d ago');
t('7 days = Dhaka date', joinedAgoLabel(ago(7 * D), now) === 'Joined 19 Dec 2026');
t('old = Dhaka date', joinedAgoLabel(Date.UTC(2025, 0, 2, 18, 30), now) === 'Joined 3 Jan 2025');
t('missing date = Joined recently', joinedAgoLabel(undefined, now) === 'Joined recently');
t('invalid date = Joined recently', joinedAgoLabel('not-a-date', now) === 'Joined recently');
t('far-future date = Joined recently', joinedAgoLabel(now + D, now) === 'Joined recently');
t('small clock skew = Just joined!', joinedAgoLabel(now + 2 * M, now) === 'Just joined!');
t('seconds epoch normalised', joinedAgoLabel(Math.floor(ago(2 * M) / 1000), now) === 'Joined 2m ago');
t('ISO string accepted', joinedAgoLabel(new Date(ago(2 * H)).toISOString(), now) === 'Joined 2h ago');

const thala = { username: 'thala', createdAt: ago(3 * D), userId: 40 };
const older = { username: 'older', createdAt: ago(30 * D), userId: 39 };
const bot = { username: 'chatgirl', createdAt: now, userId: 1, isBot: true };
t('unsorted list picks real newest, not array-last', selectNewestMember([thala, older]).username === 'thala');
t('bot never newest even with fresh createdAt', selectNewestMember([bot, older]).username === 'older');
t('new registration replaces previous newest', selectNewestMember([older, thala, { username: 'newbie', createdAt: ago(30_000), userId: 41 }]).username === 'newbie');
t('createdAt tie broken by serial', selectNewestMember([
  { username: 'a', createdAt: ago(D), userId: 50 },
  { username: 'b', createdAt: ago(D), userId: 51 },
]).username === 'b');
t('missing createdAt falls back to highest serial', selectNewestMember([
  { username: 'a', userId: 50 },
  { username: 'b', userId: 51 },
]).username === 'b');
t('dated user beats undated lower serial', selectNewestMember([
  { username: 'undated', userId: 10 },
  { username: 'dated', createdAt: ago(90 * D), userId: 11 },
]).username === 'dated');
t('empty list = null', selectNewestMember([]) === null);
t('bot-only list = null', selectNewestMember([bot]) === null);

t('home uses selector + derived label, no permanent Just joined', home.includes('selectNewestMember(usersList)') && home.includes('joinedAgoLabel(newestUser.createdAt, nowMs)') && !home.includes("sub: 'Just joined!'"));
t('home newest avatar + profile click preserved', home.includes('avatar: newestUser.avatar') && home.includes('encodeURIComponent(newestUser.username || newestUser.id)'));
t('users poll 15s lite fresh replaces cache paint', mongo.includes("createCachedPoller<User[]>('/users?lite=1', CACHE_TTL.users, callback, 15000, normalizeUsers)") && mongo.includes('const fresh = await get<any>(path);'));
t('label clock ticks every second', home.includes('setInterval(() => setCurrentTime(new Date()), 1000)'));

console.log(`\n${pass}/${pass + fail} pass`);
process.exit(fail ? 1 : 0);

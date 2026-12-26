// Inbox last "Loading name" row (admin recheck 2026-12-26 after
// PR #270): 19 rows, 2 Deleted user resolved, 1 row stuck on the
// loading skeleton ("You: hi", 16 Dec) after ~1 minute. Cause: a
// conversation whose participantIds carry no usable other id
// (null/missing/self-only/legacy) fell into the client's empty-name
// placeholder, which the terminal fallback never touched.
const fs = require('fs'); const path = require('path');
const root = path.join(__dirname, '..', '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
let pass = 0, fail = 0;
const ok = (name, cond) => { if (cond) pass++; else { fail++; console.log('FAIL', name); } };
const inbox = read('pages/Inbox.tsx');
const messages = read('server/routes/messages.js');

// 1. Server normalizes every participant shape
ok('normIds guards array+null+empty', messages.includes('Array.isArray(c.participantIds)') && messages.includes("typeof id === 'string' && id.trim()"));
ok('self-only detected', messages.includes('selfOnly') && messages.includes('!c.participantIds.some(id => id !== uid0)'));
ok('other derived from latest non-caller sender', messages.includes('senderId: { $ne: uid0 }') && messages.includes('derived[m.convId]'));
ok('placeholder deleted participant', messages.includes('`deleted_${c.id}`'));
ok('participantIds rewritten with other', messages.includes('c.participantIds = [uid0, other]'));
ok('profiles cover derived/placeholder', messages.includes('c.participantIds.filter(id => id !== uid0)'));

// Shape simulation of the server normalization
const norm = (ids) => [...new Set((Array.isArray(ids) ? ids : []).filter(id => typeof id === 'string' && id.trim()))];
ok('null ids dropped', JSON.stringify(norm(['me', null, undefined, ''])) === '["me"]');
ok('missing array empty', norm(undefined).length === 0 && norm('me').length === 0);
ok('duplicates deduped', JSON.stringify(norm(['me', 'me', 'x', 'x'])) === '["me","x"]');
const selfOnly = (ids, uid, isGroup) => !isGroup && !norm(ids).some(id => id !== uid);
ok('self-only true', selfOnly(['me'], 'me') && selfOnly(['me', null], 'me') && selfOnly(undefined, 'me'));
ok('normal conv not self-only', !selfOnly(['me', 'x'], 'me'));
ok('group exempt', !selfOnly(['me'], 'me', true));

// 2. Client terminal fallback is unconditional after sync
ok('no conditional skeleton branch', !inbox.includes('sc.participantProfiles || allUsers.length > 0'));
ok('no empty-name participant constructed', !inbox.includes("name: '', username:"));
ok('unresolved resolves Deleted user', inbox.includes("name: id === 'bot_chatgirl' ? 'Chatgirl' : 'Deleted user'"));
ok('safeParticipants sanitizes local empty name', inbox.includes("p.name && p.name !== 'Member' ? p"));
ok('local-only draft sanitized', inbox.includes('stale cache'));
ok('cache paint sanitized', inbox.includes('v3 rows are only written post-sync'));

// 3. Cache v3 + purge v2
ok('cache v3 key', inbox.includes('friends_bd_conversations:v3:${uid}'));
ok('v2 cache purged', inbox.includes('localStorage.removeItem(`friends_bd_conversations:v2:${user.id}`)'));

console.log(`inboxLoadingNameLast: ${pass}/${pass + fail}`);
process.exit(fail ? 1 : 0);

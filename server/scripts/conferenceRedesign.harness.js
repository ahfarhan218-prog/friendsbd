const fs = require('fs');
const read = p => fs.readFileSync(p, 'utf8');
let pass = 0, fail = 0;
const ok = (name, cond) => { cond ? pass++ : (fail++, console.log('FAIL', name)); };
const list = read('pages/ConferenceList.tsx');
const thread = read('pages/Conference.tsx');
const server = read('server/routes/conference.js');
const types = read('types.ts');

// Rules preserved: no Join, creator adds, members only, admin all
ok('no join button list', !/>\s*Join\s*</.test(list));
ok('no join button thread', !/>\s*Join\s*</.test(thread));
ok('creator adds copy', list.includes('ask a creator to add you'));
ok('add member creator only UI', thread.includes('showAdd && isOwner'));
ok('rename creator only UI', thread.includes('showRename && isOwner'));
ok('remove creator only UI', thread.includes('isOwner && mid !== room.creatorId'));
ok('admin all section', list.includes('All Conferences — Admin'));
ok('server member gate', server.includes('isMember(room, userId)'));
ok('server creator add gate', server.includes('canAddMember'));
ok('server rename gate', server.includes('canRename'));
ok('server delete room gate', server.includes('canDeleteRoom'));
ok('server pin gate', server.includes('canPinMessage'));
ok('server edit gate', server.includes('canEditMessage'));

// Demo port: list
ok('compact gradient header', list.includes('from-[#1e3a8a] to-[#2563eb]'));
ok('avatar stack', list.includes('-space-x-2.5'));
ok('unread badge', list.includes('unreadCount'));
ok('last message preview', list.includes('lastSenderName'));
ok('relative time', list.includes('relTime(room.lastMessageAt'));
ok('creator crown', list.includes('👑'));
ok('pinned count', list.includes('pinnedCount'));
ok('online count', list.includes("presenceState(p as any) === 'online'"));
ok('search', list.includes('Search conferences'));
ok('skeleton', list.includes('Loading conferences'));
ok('error retry', list.includes('Could not load conferences') && list.includes('Retry'));
ok('sort by last activity', list.includes('b.lastMessageAt'));

// Demo port: thread
ok('pc two column', thread.includes('lg:grid-cols-[320px_minmax(0,1fr)]'));
ok('pc aside list', thread.includes('hidden lg:block'));
ok('member strip', thread.includes('Member strip'));
ok('date separator', thread.includes('dayLabel'));
ok('pinned section', thread.includes('pinnedMessages.map'));
ok('pager preserved', thread.includes('Page {safePage}/{totalPages}'));
ok('composer below pager', thread.indexOf('aria-label="Pages"') < thread.indexOf('Write a post'));
ok('bbcode parser', thread.includes('BBCodeParser'));
ok('bbcode toolbar pc', thread.includes('hidden sm:flex'));
ok('emoji insert', thread.includes("['😊','👍','❤️','🎉','🔥']"));
ok('menu creator section', thread.includes('>Creator</p>'));
ok('menu admin section', thread.includes('>Admin</p>'));
ok('thread skeleton', thread.includes('Loading conference'));
ok('reactions preserved', thread.includes('handleReact'));

// Server enrichment + types
ok('server memberProfiles', server.includes('memberProfiles'));
ok('server unread', server.includes('unreadCount: a.unread'));
ok('server pinned', server.includes('pinnedCount: a.pinned'));
ok('server avatar cap', server.includes('u.avatar.length <= 300'));
ok('types enrichment', types.includes('memberProfiles?') && types.includes('unreadCount?'));

console.log(`conferenceRedesign ${pass}/${pass + fail}`);
process.exit(fail ? 1 : 0);

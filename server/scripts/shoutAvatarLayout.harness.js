// Shout avatar beside name + proper Chatgirl avatar.
const fs=require('fs');let pass=0,fail=0;const ok=(n,c)=>{c?pass++:fail++;console.log((c?'PASS':'FAIL')+' '+n)};
const card=fs.readFileSync('components/ShoutCard.tsx','utf8');
ok('header nowrap',card.includes('flex flex-nowrap items-start justify-between'));
ok('avatar row nowrap shrinkable',card.includes('flex flex-nowrap items-center gap-3 min-w-0 flex-1'));
ok('name block min-w-0',card.includes('<div className="min-w-0 flex-1">'));
ok('avatar shrink-0',card.includes('border-blue-100 shrink-0'));
ok('online dot kept',card.includes("title={shout.authorOnline ? 'Online' : 'Offline'}"));
ok('chatgirl avatar override',card.includes('isChatgirl(shout.userId, shout.username) ? CHATGIRL_AVATAR'));
const {CHATGIRL_AVATAR}=require('../utils/chatgirlAvatar');
ok('avatar is inline svg bot',CHATGIRL_AVATAR.startsWith('data:image/svg+xml'));
for(const f of ['server/utils/systemShout.js','server/utils/chatgirlMessage.js','server/utils/staffPinNotify.js','server/utils/magicMysteryCastle.js','server/index.js']){
 const s=fs.readFileSync(f,'utf8');ok(f+' no picsum chatgirl',!s.includes('picsum.photos/seed/chatgirl'));}
const sys=fs.readFileSync('server/utils/systemShout.js','utf8');
ok('migration fixes user+shout avatar',sys.includes('avatar: /picsum')&&sys.includes('User.updateOne'));
ok('legacy bot avatar ignored',sys.includes("!String(bot.avatar).includes('picsum.photos')"));
console.log(`\n${pass}/${pass+fail} pass`);process.exit(fail?1:0);

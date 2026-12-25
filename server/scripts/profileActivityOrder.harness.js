// Profile Activity topics: order by last activity, never negative replies.
const fs=require('fs'),path=require('path');let pass=0,fail=0;
const t=(n,c)=>{c?pass++:fail++;console.log((c?'PASS':'FAIL')+' '+n)};
const D=s=>Date.parse(s);
// Screenshot data (2026-12-25): old quiz replied today.
const topics=[
 {title:'Mixed Quiz test',createdAt:D('2026-12-24'),lastActivity:D('2026-12-24'),replyCount:4},
 {title:'FBD Morning Quiz',createdAt:D('2026-12-12'),lastActivity:D('2026-12-25'),replyCount:1},
 {title:'Test post - please ignore',createdAt:D('2026-12-11'),lastActivity:D('2026-12-11'),replyCount:-1},
 {title:'RP Check',createdAt:D('2026-12-06'),lastActivity:D('2026-12-12'),replyCount:1},
];
const sorted=[...topics].sort((a,b)=>((b.lastActivity||b.createdAt||0)-(a.lastActivity||a.createdAt||0)));
t('today-active old topic first (resurface explained by Last date)',sorted[0].title==='FBD Morning Quiz');
t('then newest activity desc',sorted.map(x=>x.title).join('|')==='FBD Morning Quiz|Mixed Quiz test|RP Check|Test post - please ignore');
t('missing lastActivity falls back to createdAt',[{createdAt:5},{lastActivity:9,createdAt:1}].sort((a,b)=>((b.lastActivity||b.createdAt||0)-(a.lastActivity||a.createdAt||0)))[0].lastActivity===9);
t('-1 replies clamp to 0',Math.max(0,topics[2].replyCount||0)===0);
const root=path.join(__dirname,'..','..');
const up=fs.readFileSync(path.join(root,'pages/UserProfile.tsx'),'utf8');
const pr=fs.readFileSync(path.join(root,'pages/Profile.tsx'),'utf8');
const sp=fs.readFileSync(path.join(root,'utils/safeProfile.ts'),'utf8');
t('UserProfile sorts by lastActivity',up.includes('b.lastActivity || b.createdAt'));
t('UserProfile clamps replies',up.includes('Math.max(0, t.replyCount || 0)'));
t('own Profile activity timestamp = lastActivity',pr.includes('timestamp:t.lastActivity||t.createdAt||0'));
t('normalizeThread clamps legacy -1',sp.includes('Math.max(0, out.replyCount)'));
console.log(`\n${pass}/${pass+fail} passed`);process.exit(fail?1:0);

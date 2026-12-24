const fs=require('fs');let p=0,f=0;const t=(n,c)=>{c?p++:(f++,console.log('FAIL',n))};
const card=fs.readFileSync('components/HomeProfileCard.tsx','utf8'),home=fs.readFileSync('pages/Home.tsx','utf8'),xp=fs.readFileSync('server/utils/xp.js','utf8');
t('today xp not total',card.includes('user.todayXpDate === today')&&!card.includes('const xp = user.points'));
t('today xp title',card.includes('title="Today XP"'));
t('xp grant today',xp.includes('todayXpSet')&&xp.includes('recordXpEarned'));
t('5 cards flex nowrap',home.includes("flexWrap: 'nowrap'")&&home.includes("flex: '1 1 0'"));
t('5 filters', ['online','premium','staff','male','female'].every(x=>home.includes(`filter: '${x}'`)));
console.log(`homeTodayXpOnlineCards ${p}/${p+f}`);process.exit(f?1:0);

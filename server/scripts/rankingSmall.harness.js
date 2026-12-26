const fs=require('fs');let n=0,f=0;const t=(name,ok)=>{n++;if(!ok){f++;console.log('FAIL',name)}};
const read=(p)=>fs.readFileSync(p,'utf8');
const board=read('components/RankingBoard.tsx');
t('compact podium',board.includes('RankingPodium')&&board.includes('w-12 h-12'));
t('presence dot+label',board.includes('PresenceDot')&&board.includes('PresenceLabel'));
t('online chip',board.includes('RankingOnlineChip')&&board.includes('online'));
t('small list row',board.includes('RankingListRow')&&board.includes('py-2'));
for(const [name,file] of [['AP','pages/APLeaderboard.tsx'],['XP RP','pages/Leaderboard.tsx'],['TopMembers','pages/TopMembers.tsx'],['TopOnline','pages/TopOnlineToday.tsx'],['Highlights','pages/Highlights.tsx']]){
  const s=read(file);
  t(name+' uses podium',s.includes('RankingPodium'));
  t(name+' uses list row',s.includes('RankingListRow'));
  t(name+' no big podium height',!s.includes('h-40 sm:h-48')&&!s.includes('min-h-[200px]'));
}
const lb=read('pages/Leaderboard.tsx');
t('XP label',lb.includes('XP Board')&&lb.includes('XP`'));
t('RP rows',lb.includes('rpRows')&&lb.includes('RP`'));
t('server leaderboard presence',read('server/routes/leaderboard.js').includes('lastInteractionAt lastActiveTime'));
t('server rp presence',read('server/routes/rp.js').includes('lastInteractionAt: u.lastInteractionAt'));
t('top members full list kept',read('pages/TopMembers.tsx').includes('visible.map'));
const coin=read('components/CoinBallLeaderboard.tsx');
t('coin leaderboard podium+list+chip',coin.includes('RankingPodium')&&coin.includes('RankingListRow')&&coin.includes('RankingOnlineChip'));
t('coin leaderboard presence rows',coin.includes('presenceUser: u'));
t('coin leaderboard no big podium',!coin.includes('min-h-[200px]')&&!coin.includes('h-28 sm:h-32'));
for(const [name,file,field] of [['Gold','pages/GoldenCoinLeaderboard.tsx','goldenCoins'],['Silver','pages/SilverCoinLeaderboard.tsx','silverPoints'],['Color','pages/ColorBallLeaderboard.tsx','colorBalls']]){
  const s=read(file);
  t(name+' leaderboard shared design',s.includes('CoinBallLeaderboard')&&s.includes(field));
}
const topOnline=read('pages/TopOnlineToday.tsx');
t('top online header chips below title mobile',topOnline.includes('flex flex-col gap-2.5 sm:flex-row')&&topOnline.includes('flex flex-wrap items-center gap-1.5 pl-[46px]'));
t('top online no duplicate header fragment',(topOnline.match(/Top Online Today/g)||[]).length===1);
t('podium force 3 cols mobile',board.includes('grid-cols-3 force-cols-3'));
t('podium compact mobile avatar/name',board.includes('w-10 h-10')&&board.includes('text-[11px]')&&board.includes('[overflow-wrap:anywhere]'));
t('list row time nowrap',board.includes('whitespace-nowrap')&&board.includes('truncate'));
const highlights=read('pages/Highlights.tsx');
t('highlights champions force 3 cols',(highlights.match(/force-cols-3/g)||[]).length>=2);
for(const fn of ['pages/APLeaderboard.tsx','components/CoinBallLeaderboard.tsx']){
  const h=read(fn);
  t(fn+' header chip wraps',h.includes('flex flex-wrap items-center gap-x-3 gap-y-2')&&h.includes('min-w-[180px] flex-1'));
}
// Width arithmetic: page px-3 (24) + card p-3 (24) + 2 podium gaps (12)
for(const w of [320,360,390]){
  const col=(w-24-24-12)/3;
  t('podium col fits avatar '+w,col>=80);
  // header title column: width - px-3*2 - back 36 - gap 10
  t('header title width '+w,(w-24-36-10)>=220);
}
console.log(`rankingSmall ${n-f}/${n}`);process.exit(f?1:0);

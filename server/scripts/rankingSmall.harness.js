const fs=require('fs');let n=0,f=0;const t=(name,ok)=>{n++;if(!ok){f++;console.log('FAIL',name)}};
const read=(p)=>fs.readFileSync(p,'utf8');
const board=read('components/RankingBoard.tsx');
t('compact podium',board.includes('RankingPodium')&&board.includes('w-14 h-14'));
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
console.log(`rankingSmall ${n-f}/${n}`);process.exit(f?1:0);

import React from 'react';
import CoinBallLeaderboard from '../components/CoinBallLeaderboard';

const SilverCoinLeaderboard: React.FC = () => (
  <CoinBallLeaderboard
    title="Silver Leaderboard"
    subtitle="Top silver earners"
    icon="🥈"
    unit="pts"
    fields={{ alltime: 'silverPoints', weekly: 'weeklySilverPoints', daily: 'dailySilverPoints' }}
    emptyText="No silver earners yet"
  />
);

export default SilverCoinLeaderboard;

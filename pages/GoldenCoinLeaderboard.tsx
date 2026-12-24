import React from 'react';
import CoinBallLeaderboard from '../components/CoinBallLeaderboard';

const GoldenCoinLeaderboard: React.FC = () => (
  <CoinBallLeaderboard
    title="Coin Leaderboard"
    subtitle="Top coin grabbers"
    icon="🪙"
    unit="coins"
    fields={{ alltime: 'goldenCoins', weekly: 'weeklyGoldenCoins', daily: 'dailyGoldenCoins' }}
    emptyText="No coin grabbers yet"
  />
);

export default GoldenCoinLeaderboard;

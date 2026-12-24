import React from 'react';
import CoinBallLeaderboard from '../components/CoinBallLeaderboard';

const ColorBallLeaderboard: React.FC = () => (
  <CoinBallLeaderboard
    title="Color Ball Leaderboard"
    subtitle="Top ball collectors"
    icon="🎨"
    unit="balls"
    fields={{ alltime: 'colorBalls', weekly: 'weeklyColorBalls', daily: 'dailyColorBalls' }}
    emptyText="No ball collectors yet"
  />
);

export default ColorBallLeaderboard;

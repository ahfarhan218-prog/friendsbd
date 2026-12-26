import React from 'react';
import { presenceState, presenceLabel } from '../services/presence';

// Shared presence indicator: 🟢 Online (<5 min) · 🟡 Idle (5–30 min) ·
// 🔴 Offline (>30 min). Dot sits on the avatar corner; label variant
// shows the word beside the name.
export function PresenceDot({ user, className = 'w-3.5 h-3.5' }: { user: any; className?: string }) {
  const state = presenceState(user);
  return (
    <span
      title={presenceLabel(user)}
      aria-label={presenceLabel(user)}
      className={`absolute -bottom-0.5 -right-0.5 rounded-full border-2 border-white ${className} ${
        state === 'online' ? 'bg-emerald-500 animate-pulse' : state === 'idle' ? 'bg-amber-400' : 'bg-red-500'
      }`}
    />
  );
}

export function PresenceLabel({ user, className = '' }: { user: any; className?: string }) {
  const state = presenceState(user);
  const icon = state === 'online' ? '🟢' : state === 'idle' ? '🟡' : '🔴';
  return <span className={className}>{icon} {presenceLabel(user)}</span>;
}

export default PresenceDot;

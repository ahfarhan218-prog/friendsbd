// TopReactedShoutCard — "Most loved shout this week" (idea 8).
// Fetches GET /api/shouts/top-reacted?period=week and renders the shout
// through the existing ShoutCard (same reaction/reply actions). Renders
// NOTHING when the endpoint returns null / {shout: null} — no fake card.
import React, { useState, useEffect } from 'react';
import { ShoutEntry, User } from '../types';
import ShoutCard from './ShoutCard';
import { shoutNotifApi } from '../services/siteFeatures';

interface Props {
  currentUser: User;
  onReact: (id: string, type: string) => void;
  onReply: (id: string, content: string, quote?: string) => void;
  onDelete?: (id: string) => void;
  onPin?: (id: string, minutes?: number) => void;
  onToggleLock?: (id: string) => void;
  onEdit?: (shout: ShoutEntry) => void;
  onSwipeReply?: (shout: ShoutEntry) => void;
  onBoost?: (id: string, boostUntil: number) => void;
  mutedIds?: string[];
  onToggleMute?: (id: string) => void;
  onReplyReact?: (shoutId: string, replyId: string, reaction: string, reactions?: Record<string, any>) => void;
}

const TopReactedShoutCard: React.FC<Props> = (props) => {
  const [shout, setShout] = useState<ShoutEntry | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    shoutNotifApi.topReacted('week')
      .then((res: any) => {
        if (cancelled) return;
        // Contract: a shout doc, or {shout: null} when nothing qualifies.
        const doc = res && typeof res === 'object' && 'shout' in res ? res.shout : res;
        if (doc && doc.id) setShout(doc as ShoutEntry);
      })
      .catch(() => {})
      .finally(() => { if (!cancelled) setLoaded(true); });
    return () => { cancelled = true; };
  }, []);

  if (!loaded || !shout) return null;

  return (
    <div>
      <div className="flex items-center gap-1.5 mb-2.5 px-1">
        <span className="text-sm">❤️</span>
        <h3 className="text-sm font-black text-slate-900 uppercase tracking-[0.2em]">Most loved shout this week</h3>
      </div>
      <ShoutCard
        shout={shout}
        currentUser={props.currentUser}
        onReact={props.onReact}
        onReply={props.onReply}
        onDelete={props.onDelete}
        onPin={props.onPin}
        onToggleLock={props.onToggleLock}
        onEdit={props.onEdit}
        onSwipeReply={props.onSwipeReply}
        onBoost={props.onBoost}
        muted={(props.mutedIds || []).includes(shout.id)}
        onToggleMute={props.onToggleMute}
        onReplyReact={props.onReplyReact}
      />
    </div>
  );
};

export default TopReactedShoutCard;

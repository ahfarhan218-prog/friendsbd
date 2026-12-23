// TopReactedShoutCard — "Most loved shout this week" (idea 8).
// Fetches GET /api/shouts/top-reacted?period=week and renders the shout
// through the existing ShoutCard (same reaction/reply actions).
// Moved from Home to the History page (2026-12-23) by user order; the
// section now shows loading / empty / error states instead of hiding,
// so its place on History is always clear.
import React, { useState, useEffect, useCallback } from 'react';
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
  const [failed, setFailed] = useState(false);

  const load = useCallback(() => {
    let cancelled = false;
    setLoaded(false);
    setFailed(false);
    shoutNotifApi.topReacted('week')
      .then((res: any) => {
        if (cancelled) return;
        const doc = res && typeof res === 'object' && 'shout' in res ? res.shout : res;
        setShout(doc && doc.id ? (doc as ShoutEntry) : null);
      })
      .catch(() => { if (!cancelled) setFailed(true); })
      .finally(() => { if (!cancelled) setLoaded(true); });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => load(), [load]);

  return (
    <section aria-label="Most loved shout this week" className="w-full">
      <div className="flex items-center gap-1.5 mb-2.5 px-1">
        <span className="text-sm">❤️</span>
        <h3 className="text-sm font-black text-slate-900 uppercase tracking-[0.2em]">Most loved shout this week</h3>
      </div>
      {!loaded ? (
        <div className="bg-white border border-[#cfe0f5] rounded-3xl shadow-sm py-8 text-center">
          <div className="w-8 h-8 mx-auto border-2 border-rose-500/30 border-t-rose-500 rounded-full animate-spin" />
          <p className="text-xs font-black text-slate-500 uppercase tracking-widest mt-3">Loading most loved shout…</p>
        </div>
      ) : failed ? (
        <div className="bg-white border border-[#cfe0f5] rounded-3xl shadow-sm py-8 px-4 text-center">
          <p className="text-sm font-black text-slate-500 uppercase tracking-widest">Could not load the most loved shout</p>
          <button type="button" onClick={load} className="mt-4 min-h-[44px] bg-[#2563eb] text-white font-bold text-sm px-6 py-2.5 rounded-xl hover:bg-blue-500 active:scale-95 transition-all">Retry</button>
        </div>
      ) : !shout ? (
        <div className="bg-white border border-[#cfe0f5] rounded-3xl shadow-sm py-8 px-4 text-center">
          <span className="text-3xl block mb-2">❤️</span>
          <p className="text-sm font-black text-slate-500 uppercase tracking-widest">No loved shout yet this week</p>
          <p className="text-xs text-slate-500 font-bold mt-1">React to shouts and the most loved one will appear here.</p>
        </div>
      ) : (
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
      )}
    </section>
  );
};

export default TopReactedShoutCard;

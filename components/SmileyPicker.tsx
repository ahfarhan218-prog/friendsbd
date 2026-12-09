// SmileyPicker — composer picker (tabs, search, favourites, sticker
// mode) + SmileySuggest — the :code: / phrase auto-suggest dropdown.
//
// The picker inserts ":code:" into the composer; with sticker mode ON
// (chat only) a tap sends the smiley immediately as a Big Sticker.
import React, { useMemo, useState } from 'react';
import { useSmileys, toggleFavourite, isFavourite, getSmileySuggestions } from '../services/smileyService';
import type { SmileyItem } from '../services/smileyService';
import { SmileyFace } from './SmileyFace';
import { sessionUser } from '../services/siteFeatures';
import { isPremiumActive } from '../services/membership';

type Tab = 'default' | 'elite' | 'user' | 'fav';

function Face({ item, size = 28 }: { item: SmileyItem; size?: number }) {
  if (item.src) {
    return (
      <img
        src={item.src}
        alt={`:${item.code}:`}
        width={size}
        height={size}
        style={{ width: size, height: size }}
        className="object-contain"
        loading="lazy"
      />
    );
  }
  if (item.faceSpec) {
    return <SmileyFace spec={item.faceSpec} size={size} title={item.name} />;
  }
  return (
    <span role="img" aria-label={item.name} style={{ fontSize: size, lineHeight: 1 }}>
      🙂
    </span>
  );
}

export const SmileyPicker: React.FC<{
  onInsert: (code: string) => void;
  onSendSticker?: (code: string) => void;
  onClose?: () => void;
}> = ({ onInsert, onSendSticker, onClose }) => {
  const { defaults, elite, uploads, favourites } = useSmileys();
  const [tab, setTab] = useState<Tab>('default');
  const [query, setQuery] = useState('');
  const [stickerMode, setStickerMode] = useState(false);
  const [favTick, setFavTick] = useState(0);
  // ── Elite Member Tools (Phase 4: SOCIAL) ──────────────────────────
  // The Elite pack tab exists only for active Elite members (live
  // Elite status from the session user). Non-Elite callers never see
  // the pack here — and the server 403s a non-Elite POST /smileys/use
  // with an Elite code even if one is typed by hand.
  const showEliteTab = isPremiumActive(sessionUser());

  const list = useMemo(() => {
    const pool = tab === 'default' ? defaults : tab === 'elite' ? elite : tab === 'user' ? uploads : favourites;
    const q = query.trim().toLowerCase();
    const filtered = q
      ? pool.filter((i) => i.name.toLowerCase().includes(q) || i.code.includes(q))
      : pool;
    return filtered.slice(0, 60);
  }, [tab, query, defaults, elite, uploads, favourites, favTick]);

  const pick = (item: SmileyItem) => {
    if (stickerMode && onSendSticker) onSendSticker(item.code);
    else onInsert(item.code);
  };

  const tabs: { id: Tab; label: string; count: number }[] = [
    { id: 'default', label: 'Default', count: defaults.length },
    ...(showEliteTab ? [{ id: 'elite' as Tab, label: '👑 Elite', count: elite.length }] : []),
    { id: 'user', label: 'User Uploads', count: uploads.length },
    { id: 'fav', label: '★ Favourites', count: favourites.length },
  ];

  return (
    <div className="bg-white border border-[#cfe0f5] rounded-2xl shadow-lg p-3 w-full max-w-sm">
      <div className="flex items-center gap-2 mb-2">
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search smileys..."
          className="flex-1 min-w-0 bg-[#f0f7ff] border border-[#cfe0f5] rounded-full px-3 h-9 text-sm outline-none focus:border-blue-400"
        />
        {onClose && (
          <button onClick={onClose} aria-label="Close picker" className="w-9 h-9 shrink-0 rounded-full hover:bg-blue-50 text-slate-500">
            ✕
          </button>
        )}
      </div>
      <div className="flex gap-1 mb-2">
        {tabs.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            aria-pressed={tab === t.id}
            className={`flex-1 px-2 py-1.5 rounded-full text-xs font-bold transition-all ${
              tab === t.id ? 'bg-blue-600 text-white' : 'bg-[#f0f7ff] text-slate-600 hover:bg-blue-100'
            }`}
          >
            {t.label} ({t.count})
          </button>
        ))}
      </div>
      {onSendSticker && (
        <button
          onClick={() => setStickerMode(!stickerMode)}
          aria-pressed={stickerMode}
          className={`w-full mb-2 px-3 py-1.5 rounded-full text-xs font-bold transition-all ${
            stickerMode ? 'bg-amber-400 text-white' : 'bg-[#f0f7ff] text-slate-600 hover:bg-amber-100'
          }`}
        >
          {stickerMode ? '🖼️ Sticker mode ON — tap a smiley to send it big' : '🖼️ Sticker mode OFF — tap to insert :code:'}
        </button>
      )}
      {list.length === 0 ? (
        <p className="text-center text-sm text-slate-400 py-6">
          {tab === 'fav' ? 'No favourites yet — tap ★ on a smiley to save it here.' : 'No smileys found.'}
        </p>
      ) : (
        <div className="grid grid-cols-6 gap-1 max-h-56 overflow-y-auto pr-1">
          {list.map((item) => (
            <div key={item.code} className="relative group">
              <button
                onClick={() => pick(item)}
                title={`${item.name} :${item.code}:`}
                className="w-full aspect-square rounded-xl hover:bg-blue-50 flex items-center justify-center active:scale-90 transition-all"
              >
                <Face item={item} />
              </button>
              <button
                onClick={async (e) => {
                  e.stopPropagation();
                  await toggleFavourite(item.code);
                  setFavTick((t) => t + 1);
                }}
                aria-label={isFavourite(item.code) ? 'Remove from favourites' : 'Add to favourites'}
                className={`absolute top-0 right-0 text-[10px] leading-none ${
                  isFavourite(item.code) ? 'opacity-100 text-amber-500' : 'opacity-0 group-hover:opacity-100 text-slate-300 hover:text-amber-500'
                }`}
              >
                ★
              </button>
            </div>
          ))}
        </div>
      )}
      <p className="text-[11px] text-slate-400 mt-2 px-1">Tip: type :code: in your message — e.g. :gm: for Good Morning.</p>
    </div>
  );
};

// Auto-suggest dropdown under a composer. `beforeCaret` is the text
// before the caret; onPick receives the chosen code.
export const SmileySuggest: React.FC<{
  beforeCaret: string;
  onPick: (code: string) => void;
}> = ({ beforeCaret, onPick }) => {
  const suggestions = useMemo(() => getSmileySuggestions(beforeCaret), [beforeCaret]);
  if (!suggestions.length) return null;
  return (
    <div className="bg-white border border-[#cfe0f5] rounded-xl shadow-lg py-1 w-full max-w-xs">
      {suggestions.map((s) => (
        <button
          key={s.code}
          onMouseDown={(e) => {
            e.preventDefault();
            onPick(s.code);
          }}
          className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-blue-50 text-left"
        >
          <Face item={s} size={22} />
          <span className="text-sm font-bold text-slate-700">{s.name}</span>
          <span className="text-xs text-slate-400 font-mono">:{s.code}:</span>
        </button>
      ))}
    </div>
  );
};

export default SmileyPicker;

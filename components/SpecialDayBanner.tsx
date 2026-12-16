import React, { useEffect, useState } from 'react';
import {
  specialDaysApi, dhakaDateString, visibleSpecialDayBanners,
  specialDayDismissKey, SpecialDayBanner as BannerDay,
} from '../services/specialDays';

// Special Day banner (2026-12-16): shown on Home for the full
// Asia/Dhaka day (00:00–23:59) of a Bangladesh important day, then
// auto-hidden when the date changes. The server decides what "today"
// is; this component re-checks every minute (and on tab focus) so an
// open Home page drops the banner at Dhaka midnight without a refresh.
// When there is no active day — or the member dismissed it — it renders
// null, so the layout collapses and no empty gap is left behind.
// Design: user-approved preview on the FriendsBD light-blue theme
// (bg #f0f7ff, primary #2563eb, navy #1e3a8a) with a tasteful flag
// accent (green field + red disc); mourning days use a muted slate
// treatment with a respect message, never celebratory styling.
// All text is rendered as plain React text (no HTML injection).
const SpecialDayBanner: React.FC = () => {
  const [days, setDays] = useState<BannerDay[]>([]);
  const [today, setToday] = useState<string>(() => dhakaDateString());
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());

  useEffect(() => {
    let alive = true;
    const load = () => {
      specialDaysApi.today()
        .then((r) => {
          if (!alive) return;
          setToday(r.date || dhakaDateString());
          const list = Array.isArray(r.days) ? r.days : [];
          setDays(list);
          // Restore this occurrence's dismissals (per date + day).
          const keys = new Set<string>();
          for (const d of list) {
            try {
              if (localStorage.getItem(specialDayDismissKey(d.date, d.id)) === '1') {
                keys.add(`${d.date}:${d.id}`);
              }
            } catch (_) { /* storage unavailable — banner just shows */ }
          }
          setDismissed(keys);
        })
        .catch(() => { /* best-effort: no banner rather than a broken Home */ });
    };
    load();
    // Date-change auto-hide: re-check each minute; the Dhaka date in
    // state also rolls over so a stale payload can never linger.
    const timer = setInterval(() => { setToday(dhakaDateString()); load(); }, 60000);
    const onVisible = () => { if (document.visibilityState === 'visible') load(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { alive = false; clearInterval(timer); document.removeEventListener('visibilitychange', onVisible); };
  }, []);

  const visible = visibleSpecialDayBanners(days, today, dismissed);
  if (visible.length === 0) return null;

  const dismiss = (d: BannerDay) => {
    try { localStorage.setItem(specialDayDismissKey(d.date, d.id), '1'); } catch (_) {}
    setDismissed((prev) => new Set(prev).add(`${d.date}:${d.id}`));
  };

  return (
    <>
      {visible.map((d) => (
        <div
          key={`${d.date}:${d.id}`}
          role="region"
          aria-label={d.name}
          className={`relative overflow-hidden rounded-2xl border shadow-sm ${
            d.mourning ? 'bg-white border-slate-300' : 'bg-white border-[#cfe0f5]'
          }`}
        >
          {/* Flag accent: green field + red disc (muted slate on mourning days) */}
          <div className={`absolute inset-y-0 left-0 w-2.5 ${d.mourning ? 'bg-slate-700' : 'bg-[#006a4e]'}`} aria-hidden="true" />
          <div
            className={`absolute -left-5 top-1/2 -translate-y-1/2 w-16 h-16 rounded-full opacity-15 ${d.mourning ? 'bg-slate-700' : 'bg-[#f42a41]'}`}
            aria-hidden="true"
          />
          <div className="relative flex items-start gap-3 pl-6 pr-3 py-4 sm:pl-8 sm:pr-4">
            <span className="text-2xl sm:text-3xl leading-none shrink-0" aria-hidden="true">
              {d.mourning ? '🕯️' : '🇧🇩'}
            </span>
            <div className="flex-1 min-w-0">
              <p className={`text-[11px] font-black uppercase tracking-[0.15em] ${d.mourning ? 'text-slate-500' : 'text-[#2563eb]'}`}>
                {d.kicker}
              </p>
              <h2 className="text-lg sm:text-xl font-black text-[#1e3a8a] leading-tight mt-0.5 break-words">
                {d.title}
              </h2>
              <p className={`text-sm sm:text-base font-bold mt-0.5 break-words ${d.mourning ? 'text-slate-700' : 'text-[#006a4e]'}`}>
                {d.bn}
              </p>
              <p className="text-sm text-slate-600 font-medium leading-snug mt-1 break-words">{d.message}</p>
            </div>
            <button
              type="button"
              onClick={() => dismiss(d)}
              aria-label={`Dismiss ${d.name} banner`}
              className="shrink-0 w-9 h-9 rounded-full border border-[#cfe0f5] bg-[#f0f7ff] text-slate-500 font-black leading-none hover:bg-blue-100 active:scale-90 transition-all"
            >
              ✕
            </button>
          </div>
        </div>
      ))}
    </>
  );
};

export default SpecialDayBanner;

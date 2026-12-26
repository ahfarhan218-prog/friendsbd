// District Conquest BD — Admin Panel control room (2026-12-23).
// ALL admin controls live here in the Admin Panel (Staff PIN +
// game.manage permission server-side). The game page has no admin
// controls; it only shows player-facing effects (announcement, Boss
// District, Gift Drop, Division War, crown, frozen notice).
import React, { useCallback, useEffect, useState } from 'react';
import { API_BASE, getAuthHeaders } from '../services/mongoService';

type Any = any;
const NAVY = '#1e3a8a';
const card = 'bg-white rounded-2xl border border-[#cfe0f5] p-4 shadow-sm';
const input = 'w-full bg-white border border-[#cfe0f5] rounded-xl px-3 py-3 text-base text-slate-900 outline-none focus:border-[#2563eb]';
const btn = 'min-h-[44px] px-4 py-2.5 rounded-xl bg-[#2563eb] text-white text-sm font-black disabled:opacity-50 whitespace-normal';
const btnGhost = 'min-h-[44px] px-4 py-2.5 rounded-xl bg-white text-[#1e3a8a] border border-[#cfe0f5] text-sm font-black disabled:opacity-50 whitespace-normal';
const btnGold = 'min-h-[44px] px-4 py-2.5 rounded-xl bg-amber-500 text-white text-sm font-black disabled:opacity-50 whitespace-normal';
const btnRed = 'min-h-[44px] px-4 py-2.5 rounded-xl bg-rose-600 text-white text-sm font-black disabled:opacity-50 whitespace-normal';
const label = 'block text-xs font-black uppercase tracking-widest text-slate-500 mb-1';
const when = (t: number) => (t ? new Date(t).toLocaleString() : '—');

export default function DistrictConquestAdmin() {
  const [data, setData] = useState<Any>(null);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState('');
  const [announce, setAnnounce] = useState('');
  const [annHours, setAnnHours] = useState(24);
  const [evType, setEvType] = useState('border-rush');
  const [evMins, setEvMins] = useState(60);
  const [districtId, setDistrictId] = useState('');
  const [bossBonus, setBossBonus] = useState(100);
  const [giftBonus, setGiftBonus] = useState(50);
  const [giftIn, setGiftIn] = useState(0);
  const [warHours, setWarHours] = useState(48);
  const [schedKind, setSchedKind] = useState('treasure');
  const [schedIn, setSchedIn] = useState(60);
  const [playerId, setPlayerId] = useState('');
  const [reason, setReason] = useState('');
  const [points, setPoints] = useState(0);
  const [prizeRp, setPrizeRp] = useState(0);
  const [eco, setEco] = useState<Any>({});
  const [q, setQ] = useState<Any>({ text: '', options: ['', '', '', ''], correctIndex: 0, category: 'Bangladesh', difficulty: 'Normal' });
  const [editQId, setEditQId] = useState('');

  const load = useCallback(async () => {
    try {
      const r = await fetch(`${API_BASE}/district-conquest/admin/overview`, { headers: getAuthHeaders() });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d?.error || `Overview unavailable (${r.status})`);
      setData(d); setErr('');
      setEco((prev: Any) => (Object.keys(prev).length ? prev : {
        treasureBonus: d.economy?.treasureBonus ?? 30, supplyBonus: d.economy?.supplyBonus ?? 25,
        bossBonus: d.economy?.bossBonus ?? 100, giftBonus: d.economy?.giftBonus ?? 50,
      }));
      if (!districtId && d.districts?.length) setDistrictId(d.districts[0].id);
      if (!playerId && d.players?.length) setPlayerId(d.players[0].id);
    } catch (e: Any) { setErr(e?.message || 'Overview unavailable.'); }
  }, [districtId, playerId]);

  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const control = async (payload: Any, confirmText?: string) => {
    if (confirmText && !window.confirm(confirmText)) return;
    setBusy(payload.action); setMsg('');
    try {
      const r = await fetch(`${API_BASE}/district-conquest/admin/control`, {
        method: 'POST', headers: getAuthHeaders(), body: JSON.stringify(payload),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d?.error || `Action failed (${r.status})`);
      setMsg(d.message || 'Done.');
      await load();
    } catch (e: Any) { setMsg(e?.message || 'Action failed.'); }
    finally { setBusy(''); }
  };

  if (!data) return (
    <div className={card}>
      <h3 className="font-black" style={{ color: NAVY }}>🗺 District Conquest BD — Admin Control</h3>
      <p className="text-sm text-slate-600">{err || 'Loading District Conquest admin data…'}</p>
      {err && <button className={btn + ' mt-3'} onClick={load}>Retry</button>}
    </div>
  );

  const districts: Any[] = data.districts || [];
  const players: Any[] = data.players || [];
  const player = players.find((p) => p.id === playerId) || null;
  const districtSelect = (
    <select className={input} value={districtId} onChange={(e) => setDistrictId(e.target.value)} aria-label="District">
      {districts.map((d) => <option key={d.id} value={d.id}>{d.name} ({d.division}){d.ownerName ? ` — ${d.ownerName}` : ' — Empty'}</option>)}
    </select>
  );

  return (
    <div className="space-y-4">
      <div className="rounded-2xl p-4 text-white" style={{ background: 'linear-gradient(135deg,#1e3a8a,#2563eb)' }}>
        <h3 className="text-lg font-black">🗺 District Conquest BD — Admin Control Room</h3>
        <p className="text-sm opacity-90">Controls are here in the Admin Panel only — not on the game page. Staff PIN + game.manage permission required. No free admin points or claims; weekly winner auto-reward is +2 RP, +2 Golden Balls and +10 Plusses, extra RP prizes are manual.</p>
        <p className="text-sm font-bold mt-2">
          {data.season?.name} · {data.season?.status}{data.season?.is2x ? ' · ⚡ 2X LIVE' : ''} · Players {data.economy?.players} ·
          Owned {data.economy?.ownedDistricts}/64 ({data.economy?.ownershipPercent}%) · Earn {data.economy?.totalEarnPoints} · Spend {data.economy?.totalSpendPoints} ·
          Inactive today {data.economy?.inactivePlayers}
        </p>
        <button className={btnGhost + ' mt-3'} onClick={load}>↻ Refresh</button>
      </div>
      {msg && <p className="rounded-xl bg-blue-50 border border-[#cfe0f5] px-4 py-3 text-sm font-bold" style={{ color: NAVY }}>{msg}</p>}
      {err && <p className="rounded-xl bg-rose-50 border border-rose-200 px-4 py-3 text-sm font-bold text-rose-700">{err}</p>}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <section className={card}>
          <h4 className="font-black mb-3" style={{ color: NAVY }}>📢 Announcement + Events</h4>
          {data.announcement?.text && <p className="text-sm mb-2">Live: <b>{data.announcement.text}</b> (until {when(data.announcement.expiresAt)})</p>}
          <label className={label}>Announcement text (empty = clear)</label>
          <input className={input} value={announce} onChange={(e) => setAnnounce(e.target.value)} placeholder="Message shown on the game page" />
          <div className="flex flex-wrap gap-2 mt-2 items-end">
            <div className="flex-1 min-w-[110px]"><label className={label}>Hours</label>
              <input className={input} type="number" min={1} max={168} value={annHours} onChange={(e) => setAnnHours(Number(e.target.value))} /></div>
            <button className={btn} disabled={!!busy} onClick={() => control({ action: 'announcement', text: announce, hours: annHours })}>Post / Clear</button>
          </div>
          <hr className="my-4 border-[#e2e8f0]" />
          <label className={label}>Flash event / 2X / Treasure</label>
          <select className={input} value={evType} onChange={(e) => setEvType(e.target.value)}>
            <option value="border-rush">Border Rush (capture 40)</option>
            <option value="supply-drop">Supply Drop</option>
            <option value="lock-sale">Lock Sale</option>
            <option value="revenge-hour">Revenge Hour (revenge 15)</option>
            <option value="2x">2X Event (income + quiz)</option>
            <option value="treasure">Treasure District</option>
          </select>
          <div className="mt-2">{districtSelect}</div>
          <div className="flex flex-wrap gap-2 mt-2 items-end">
            <div className="flex-1 min-w-[110px]"><label className={label}>Minutes</label>
              <input className={input} type="number" min={5} max={10080} value={evMins} onChange={(e) => setEvMins(Number(e.target.value))} /></div>
            <button className={btn} disabled={!!busy} onClick={() => control({ action: 'event-start', type: evType, minutes: evMins, districtId })}>Start Event</button>
            <button className={btnGhost} disabled={!!busy} onClick={() => control({ action: 'event-stop', type: evType })}>Stop Event</button>
          </div>
          {(data.events || []).map((e: Any) => <p key={e.id} className="text-sm mt-2">🎉 {e.label} · until {when(e.endsAt)}</p>)}
          <hr className="my-4 border-[#e2e8f0]" />
          <label className={label}>Schedule Treasure / Supply</label>
          <div className="flex flex-wrap gap-2">
            <select className={input + ' flex-1 min-w-[140px]'} value={schedKind} onChange={(e) => setSchedKind(e.target.value)}>
              <option value="treasure">Treasure District</option><option value="supply">Supply Drop</option>
            </select>
            <input className={input + ' flex-1 min-w-[110px]'} type="number" min={0} max={10080} value={schedIn}
              onChange={(e) => setSchedIn(Number(e.target.value))} aria-label="Starts in minutes" />
            <button className={btn} disabled={!!busy} onClick={() => control({ action: 'schedule', kind: schedKind, districtId, startsInMinutes: schedIn })}>Schedule</button>
          </div>
          {(data.schedules || []).map((x: Any) => (
            <p key={x.id} className="text-sm mt-2 flex flex-wrap gap-2 items-center">
              <span className="flex-1">⏰ {x.kind} {x.districtId ? districts.find((d) => d.id === x.districtId)?.name : ''} at {when(x.startsAt)}</span>
              <button className={btnGhost} disabled={!!busy} onClick={() => control({ action: 'schedule-cancel', scheduleId: x.id })}>Cancel</button>
            </p>
          ))}
        </section>

        <section className={card}>
          <h4 className="font-black mb-3" style={{ color: NAVY }}>👑 Boss District + Gift Drop + Division War</h4>
          <label className={label}>District</label>{districtSelect}
          <div className="flex flex-wrap gap-2 mt-3 items-end">
            <div className="flex-1 min-w-[110px]"><label className={label}>Boss bonus</label>
              <input className={input} type="number" min={10} max={500} value={bossBonus} onChange={(e) => setBossBonus(Number(e.target.value))} /></div>
            <button className={btnGold} disabled={!!busy} onClick={() => control({ action: 'boss-set', districtId, bonus: bossBonus })}>Set Boss District</button>
            <button className={btnGhost} disabled={!!busy} onClick={() => control({ action: 'boss-clear' })}>Clear Boss</button>
          </div>
          {data.boss && <p className="text-sm mt-2">👑 Boss live: <b>{districts.find((d) => d.id === data.boss.districtId)?.name}</b> (+{data.boss.bonus})</p>}
          <div className="flex flex-wrap gap-2 mt-3 items-end">
            <div className="flex-1 min-w-[100px]"><label className={label}>Gift bonus</label>
              <input className={input} type="number" min={10} max={200} value={giftBonus} onChange={(e) => setGiftBonus(Number(e.target.value))} /></div>
            <div className="flex-1 min-w-[100px]"><label className={label}>Starts in (min)</label>
              <input className={input} type="number" min={0} max={10080} value={giftIn} onChange={(e) => setGiftIn(Number(e.target.value))} /></div>
            <button className={btn} disabled={!!busy} onClick={() => control({ action: 'gift-schedule', districtId, bonus: giftBonus, startsInMinutes: giftIn })}>Schedule Gift Drop</button>
            <button className={btnGhost} disabled={!!busy} onClick={() => control({ action: 'gift-clear' })}>Clear Gift</button>
          </div>
          {data.giftDrop && <p className="text-sm mt-2">🎁 Gift: <b>{districts.find((d) => d.id === data.giftDrop.districtId)?.name}</b> (+{data.giftDrop.bonus}) at {when(data.giftDrop.startsAt)}{data.giftDrop.claimedBy ? ' · claimed' : ''}</p>}
          <hr className="my-4 border-[#e2e8f0]" />
          <div className="flex flex-wrap gap-2 items-end">
            <div className="flex-1 min-w-[110px]"><label className={label}>Division War hours</label>
              <input className={input} type="number" min={1} max={168} value={warHours} onChange={(e) => setWarHours(Number(e.target.value))} /></div>
            <button className={btn} disabled={!!busy} onClick={() => control({ action: 'division-war-start', hours: warHours })}>Start Division War</button>
            <button className={btnGhost} disabled={!!busy} onClick={() => control({ action: 'division-war-stop' }, 'Stop Division War and award the winning division badge?')}>Stop + Award</button>
          </div>
          {data.divisionWar && (
            <div className="mt-2 text-sm">
              <p>⚔ {data.divisionWar.status}{data.divisionWar.winningDivision ? ` · Winner: ${data.divisionWar.winningDivision}` : ''} · ends {when(data.divisionWar.endsAt)}</p>
              <div className="flex flex-wrap gap-1 mt-1">
                {(data.divisionWar.scores || []).map((x: Any) => <span key={x.name} className="px-2 py-1 rounded-full bg-[#f0f7ff] border border-[#cfe0f5] text-xs font-bold">{x.name}: {x.score}</span>)}
              </div>
            </div>
          )}
          <p className="text-xs text-slate-500 mt-3">Admin-owned districts show a gold crown 👑 on the map. Boss/Gift bonus never pays the admin who set it.</p>
        </section>

        <section className={card}>
          <h4 className="font-black mb-3" style={{ color: NAVY }}>🚩 Anti-Cheat Audit</h4>
          <p className="text-xs text-slate-500 mb-2">Ledger reconciliation, impossible income, quiz too-fast, shared IP/device, capture funnel, burst actions, new-account review. Auto-freeze happens only on impossible ledger/income mismatch — flags alone never ban.</p>
          {(data.flags || []).length === 0 ? <p className="text-sm">✅ No flags. Clean game!</p>
            : (data.flags || []).map((f: Any, i: number) => (
              <button key={i} className="w-full text-left rounded-xl border px-3 py-2 mb-2 min-h-[44px]"
                style={{ borderColor: f.severity === 'impossible' ? '#fca5a5' : '#fcd34d', background: f.severity === 'impossible' ? '#fef2f2' : '#fffbeb' }}
                onClick={() => setPlayerId(f.userId)}>
                <b>{f.name}</b> — {f.reason}
                {(f.sharedWith || []).length > 0 && <span className="block text-xs text-slate-500">Shared with: {f.sharedWith.join(', ')}</span>}
              </button>
            ))}
          <h4 className="font-black mt-4 mb-2" style={{ color: NAVY }}>⚔ Live War Monitor</h4>
          <div className="max-h-64 overflow-y-auto space-y-1">
            {(data.warMonitor || []).map((w: Any) => (
              <p key={w.id} className="text-sm border-b border-[#eef2f7] py-1">{w.text} <span className="text-xs text-slate-400">{when(w.at)}</span></p>
            ))}
            {(data.warMonitor || []).length === 0 && <p className="text-sm">No war activity yet.</p>}
          </div>
        </section>

        <section className={card}>
          <h4 className="font-black mb-3" style={{ color: NAVY }}>🔎 Player Inspector + Game-Only Moderation</h4>
          <label className={label}>Player</label>
          <select className={input} value={playerId} onChange={(e) => setPlayerId(e.target.value)}>
            {players.map((p) => <option key={p.id} value={p.id}>#{p.rank} {p.name} (@{p.username}) · {p.walletPointsExact} pts · {p.districtCount} districts{p.frozen ? ' · FROZEN' : ''}</option>)}
          </select>
          {player && (
            <div className="text-sm mt-3 space-y-1">
              <p>Balance <b>{player.walletPointsExact} pts</b> · Score {player.score} · Income earned {player.incomePoints} · Bonus {player.bonusPoints}</p>
              <p>Districts: {(player.districts || []).map((id: string) => districts.find((d) => d.id === id)?.name || id).join(', ') || 'none'}</p>
              <p>Squad: {player.squadName || 'none'} · Streak {player.streak} · Quiz correct {player.quizCorrectTotal} · Captures {player.captureCount} · Revenges {player.revengeCount}</p>
              <p>Role {player.role} · IP {player.lastLoginIp || '—'} · Signup IP {player.signupIp || '—'} · Devices {player.deviceCount} · Account {player.accountCreatedAt ? when(player.accountCreatedAt) : '—'}</p>
              {player.frozen && <p className="text-rose-700 font-bold">🧊 Frozen: {player.frozen.reason} ({when(player.frozen.at)})</p>}
              {(player.warnings || []).map((w: Any, i: number) => <p key={i} className="text-amber-700">⚠ {w.reason} · {when(w.at)}</p>)}
              <details><summary className="font-bold cursor-pointer py-2">Ledger (latest 50)</summary>
                {(player.ledger || []).map((l: Any) => <p key={l.id} className="py-0.5">{l.reason}: <b>{l.changeMilli / 1000}</b> → {l.balanceMilli / 1000} · {when(l.at)}</p>)}
              </details>
              <details><summary className="font-bold cursor-pointer py-2">War history</summary>
                {(player.war || []).map((w: Any) => <p key={w.id} className="py-0.5">{w.text} · {when(w.at)}</p>)}
              </details>
            </div>
          )}
          <label className={label + ' mt-3'}>Reason (required for warn / freeze / points)</label>
          <input className={input} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason shown to player + audit log" />
          <div className="flex flex-wrap gap-2 mt-2">
            <button className={btnGold} disabled={!!busy || !playerId || !reason.trim()} onClick={() => control({ action: 'player-warn', targetId: playerId, reason })}>Warn</button>
            <button className={btnRed} disabled={!!busy || !playerId || !reason.trim()} onClick={() => control({ action: 'player-freeze', targetId: playerId, reason }, 'Freeze this player in District Conquest only? They cannot earn, spend or claim. FriendsBD account stays active.')}>Freeze (game only)</button>
            <button className={btnGhost} disabled={!!busy || !playerId} onClick={() => control({ action: 'player-unfreeze', targetId: playerId })}>Unfreeze</button>
          </div>
          <div className="flex flex-wrap gap-2 mt-3 items-end">
            <div className="flex-1 min-w-[110px]"><label className={label}>Points (+ / −)</label>
              <input className={input} type="number" min={-1000} max={1000} value={points} onChange={(e) => setPoints(Number(e.target.value))} /></div>
            <button className={btn} disabled={!!busy || !playerId || !points || !reason.trim()} onClick={() => control({ action: 'player-adjust', targetId: playerId, points, reason })}>Adjust Points</button>
            <button className={btnRed} disabled={!!busy || !playerId || !points || !reason.trim()} onClick={() => control({ action: 'player-remove-points', targetId: playerId, points: Math.abs(points), reason })}>Remove Points</button>
          </div>
        </section>

        <section className={card}>
          <h4 className="font-black mb-3" style={{ color: NAVY }}>🏆 Season Control Room + Prizes</h4>
          <p className="text-sm">Champion preview: {(data.championPreview || []).map((c: Any) => `#${c.rank} ${c.name} (${c.score})`).join(' · ') || 'none'}</p>
          <p className="text-sm">Reset preview: {data.resetPreview?.players} players, {data.resetPreview?.ownedDistricts} owned districts, {data.resetPreview?.squads} squads will reset.</p>
          <div className="flex flex-wrap gap-2 mt-3">
            <button className={btnGhost} disabled={!!busy} onClick={() => control({ action: 'season-pause' })}>⏸ Pause Season</button>
            <button className={btnGhost} disabled={!!busy} onClick={() => control({ action: 'season-resume' })}>▶ Resume</button>
            <button className={btnGold} disabled={!!busy} onClick={() => control({ action: 'season-freeze' }, 'Freeze the season? Final standings, champion badge/frame, Hall of Fame and weekly winner auto-reward (+2 RP, +2 Golden Balls, +10 Plusses) will be recorded.')}>❄ Freeze + Ceremony</button>
            <button className={btn} disabled={!!busy} onClick={() => control({ action: 'champion-ceremony' })}>🏆 Champion Ceremony</button>
            <button className={btnRed} disabled={!!busy} onClick={() => control({ action: 'season-reset', confirm: true }, 'Reset the season? All districts, wallets, squads and scores reset. This cannot be undone.')}>↻ Reset Season</button>
          </div>
          <hr className="my-4 border-[#e2e8f0]" />
          <label className={label}>Extra manual prize winner (selected player above)</label>
          <div className="flex flex-wrap gap-2 items-end">
            <div className="flex-1 min-w-[110px]"><label className={label}>Extra RP (manual)</label>
              <input className={input} type="number" min={0} max={10000} value={prizeRp} onChange={(e) => setPrizeRp(Number(e.target.value))} /></div>
            <button className={btnGold} disabled={!!busy || !playerId} onClick={() => control({ action: 'prize-select', targetId: playerId, rp: prizeRp })}>Record Extra Prize (pending manual RP)</button>
          </div>
          {(data.prizes || []).map((p: Any) => (
            <p key={p.id} className="text-sm mt-2 flex flex-wrap gap-2 items-center">
              <span className="flex-1">🏆 {p.name} · {p.kind === 'district-weekly-auto'
                ? `${p.rp} RP + ${p.goldenBalls} Golden Balls + ${p.plusses} Plusses`
                : `${p.rp} RP`} · {p.status} · {p.seasonName}</span>
              {p.kind !== 'district-weekly-auto' && (
                <button className={btnGhost} disabled={!!busy} onClick={() => control({ action: 'prize-status', prizeId: p.id, status: p.status === 'paid-manual' ? 'pending-manual' : 'paid-manual' })}>
                  Mark {p.status === 'paid-manual' ? 'Pending' : 'Paid (manual)'}
                </button>
              )}
            </p>
          ))}
          <h4 className="font-black mt-4 mb-2" style={{ color: NAVY }}>Hall of Fame</h4>
          {(data.hallOfFame || []).map((h: Any, i: number) => <p key={i} className="text-sm">👑 {h.championName || '—'} · {h.seasonName} · {h.score}</p>)}
        </section>

        <section className={card}>
          <h4 className="font-black mb-3" style={{ color: NAVY }}>❓ Quiz Manager Pro</h4>
          <p className="text-sm mb-2">{(data.quizBank || []).filter((x: Any) => x.active !== false).length} active / {(data.quizBank || []).length} total questions. Answers are never sent to players.</p>
          <input className={input} placeholder="Question text" value={q.text} onChange={(e) => setQ({ ...q, text: e.target.value })} />
          {q.options.map((o: string, i: number) => (
            <div key={i} className="flex gap-2 items-center mt-2">
              <input type="radio" name="dc-admin-correct" checked={q.correctIndex === i} onChange={() => setQ({ ...q, correctIndex: i })}
                aria-label={`Option ${'ABCD'[i]} correct`} style={{ width: 24, height: 24, flex: '0 0 auto' }} />
              <input className={input} placeholder={`Option ${'ABCD'[i]}`} value={o}
                onChange={(e) => setQ({ ...q, options: q.options.map((x: string, j: number) => (j === i ? e.target.value : x)) })} />
            </div>
          ))}
          <div className="flex flex-wrap gap-2 mt-2">
            <input className={input + ' flex-1 min-w-[130px]'} placeholder="Category" value={q.category} onChange={(e) => setQ({ ...q, category: e.target.value })} />
            <select className={input + ' flex-1 min-w-[130px]'} value={q.difficulty} onChange={(e) => setQ({ ...q, difficulty: e.target.value })}>
              <option>Easy</option><option>Normal</option><option>Hard</option>
            </select>
          </div>
          <div className="flex flex-wrap gap-2 mt-3">
            <button className={btn} disabled={!!busy || !q.text.trim() || q.options.some((o: string) => !o.trim())}
              onClick={async () => { await control({ action: editQId ? 'quiz-edit' : 'quiz-add', questionId: editQId, ...q }); setQ({ text: '', options: ['', '', '', ''], correctIndex: 0, category: 'Bangladesh', difficulty: 'Normal' }); setEditQId(''); }}>
              {editQId ? 'Save Question' : 'Add Question'}
            </button>
            {editQId && <button className={btnGhost} onClick={() => { setEditQId(''); setQ({ text: '', options: ['', '', '', ''], correctIndex: 0, category: 'Bangladesh', difficulty: 'Normal' }); }}>Cancel Edit</button>}
          </div>
          <div className="max-h-72 overflow-y-auto mt-3 space-y-1">
            {(data.quizBank || []).map((x: Any) => (
              <div key={x.id} className="flex flex-wrap gap-2 items-center border-b border-[#eef2f7] py-2">
                <span className="flex-1 text-sm min-w-[180px]">{x.active === false ? '🚫 ' : ''}{x.text} <span className="text-xs text-slate-400">{x.category} · {x.difficulty || 'Normal'}</span></span>
                <button className={btnGhost} onClick={() => { setEditQId(x.id); setQ({ text: x.text, options: [...x.options], correctIndex: x.correctIndex, category: x.category, difficulty: x.difficulty || 'Normal' }); }}>Edit</button>
                <button className={btnGhost} disabled={!!busy} onClick={() => control({ action: 'quiz-toggle', questionId: x.id, active: x.active === false })}>{x.active === false ? 'Enable' : 'Disable'}</button>
              </div>
            ))}
          </div>
        </section>

        <section className={card}>
          <h4 className="font-black mb-3" style={{ color: NAVY }}>💰 Economy Tuner (safe limits)</h4>
          <div className="grid grid-cols-2 gap-3">
            {[['treasureBonus', 'Treasure bonus (0–100)'], ['supplyBonus', 'Supply bonus (0–100)'], ['bossBonus', 'Boss bonus (10–500)'], ['giftBonus', 'Gift bonus (10–200)']].map(([k, lbl]) => (
              <div key={k}><label className={label}>{lbl}</label>
                <input className={input} type="number" value={eco[k] ?? ''} onChange={(e) => setEco({ ...eco, [k]: Number(e.target.value) })} /></div>
            ))}
          </div>
          <button className={btn + ' mt-3'} disabled={!!busy} onClick={() => control({ action: 'economy', ...eco })}>Save Economy Rates</button>
          <h4 className="font-black mt-5 mb-2" style={{ color: NAVY }}>📋 Admin Audit Log</h4>
          <div className="max-h-64 overflow-y-auto space-y-1">
            {(data.audit || []).map((a: Any) => (
              <p key={a.id || a.at} className="text-sm border-b border-[#eef2f7] py-1">
                <b>{a.byName || a.by}</b> · {a.action}{a.reason ? ` · ${a.reason}` : ''} <span className="text-xs text-slate-400">{when(a.at)}</span>
              </p>
            ))}
            {(data.audit || []).length === 0 && <p className="text-sm">No admin actions yet.</p>}
          </div>
        </section>
      </div>
    </div>
  );
}

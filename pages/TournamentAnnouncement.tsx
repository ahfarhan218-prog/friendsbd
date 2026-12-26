import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { API_BASE, getAuthHeaders } from '../services/mongoService';
import { triggerToast } from '../components/NotificationToast';
import { useStaffPinAction, isStaffPinRequiredError } from '../components/StaffPinGate';
import { GameClosedCard, formatDhakaDateTime } from '../components/GameClosedCard';

// Tournament Announcement (2026-12-25): match schedule board.
// Staff create a tournament (teams, captain/vice, player lists), then
// add matches synced to it; adding a match auto-creates its forum
// topic in the FBD Tournament category. No match reward — reward is
// given after the tournament ends. One player, one team per
// tournament (server-enforced; the picker mirrors it).
type Tab = 'all' | 'upcoming' | 'running' | 'closed';
interface Person { userId: string; name: string; username?: string; avatar?: string }
interface Team { id: string; name: string; captain: Person | null; viceCaptain: Person | null; players: Person[] }
interface Tournament {
  id: string; fullName: string; shortName: string; season: number;
  teams: Team[]; canManage: boolean; createdByName?: string;
}
interface Match {
  id: string; tournamentId: string; tournamentFullName: string; tournamentShortName: string;
  season: number; matchNo: number; team1: Team; team2: Team; playerNumber: number;
  startAt: number; status: 'running' | 'upcoming' | 'closed' | 'cancelled';
  topicId: string; topicTitle: string; topicLink: string; hostName?: string;
  canManage: boolean; canClose: boolean; canSelectWinner: boolean; isAdmin: boolean;
  closedAt?: number; winnerTeamId?: string | null; winnerTeamName?: string | null;
}

const TABS: { id: Tab; label: string; icon: string }[] = [
  { id: 'all', label: 'All', icon: '📋' },
  { id: 'upcoming', label: 'Upcoming', icon: '⏳' },
  { id: 'running', label: 'Running', icon: '🟢' },
  { id: 'closed', label: 'Closed', icon: '🔒' },
];

async function api(path: string, init?: RequestInit) {
  const res = await fetch(`${API_BASE}${path}`, { headers: getAuthHeaders(), ...init });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `Request failed (${res.status})`), { code: data.code, status: res.status });
  return data;
}
const post = (path: string, body: any = {}) => api(path, { method: 'POST', body: JSON.stringify(body) });
const patch = (path: string, body: any = {}) => api(path, { method: 'PATCH', body: JSON.stringify(body) });

function toast(message: string) {
  triggerToast({ id: 'ta-' + Date.now(), senderId: 'system', senderName: 'Tournament', senderAvatar: '', type: 'SYSTEM', message, timestamp: Date.now(), isRead: false } as any);
}
function fmtTime(ts?: number) {
  if (!ts) return '—';
  return new Date(ts).toLocaleString('en-GB', { timeZone: 'Asia/Dhaka', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });
}
function countdown(target: number, now: number) {
  const diff = Math.max(0, target - now);
  const d = Math.floor(diff / 86400000);
  const h = Math.floor((diff % 86400000) / 3600000);
  const m = Math.floor((diff % 3600000) / 60000);
  const s = Math.floor((diff % 60000) / 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return d > 0 ? `${d}d ${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(h)}:${pad(m)}:${pad(s)}`;
}
function toLocalInput(ts: number) {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
const squadOf = (team?: Team | null): Person[] => {
  const byId = new Map<string, Person>();
  for (const p of [team?.captain, team?.viceCaptain, ...(team?.players || [])]) {
    if (p && p.userId && !byId.has(p.userId)) byId.set(p.userId, p);
  }
  return Array.from(byId.values());
};
const inputCls = 'w-full mt-1 rounded-xl border border-[#cfe0f5] bg-[#f0f7ff] px-3 py-2.5 text-sm font-bold text-[#1e3a8a] outline-none';
const labelCls = 'text-[11px] font-black uppercase tracking-wide text-slate-400';

const Row: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <div className="flex items-center justify-between gap-3 py-1 border-b border-[#eef4fd] last:border-0">
    <span className="text-[11px] font-black uppercase tracking-wide text-slate-400 shrink-0">{label}</span>
    <span className="text-[13px] font-bold text-[#1e3a8a] text-right min-w-0 truncate">{children}</span>
  </div>
);

const PersonLink: React.FC<{ person?: Person | null }> = ({ person }) => (
  person
    ? <Link to={`/profile/${person.username || person.userId}`} className="text-[#2563eb] hover:underline">{person.name}</Link>
    : <span>—</span>
);

// Member search picker. excludeIds mirrors the one-player-one-team
// rule so a used player cannot even be picked for another team.
const UserPicker: React.FC<{
  label: string; value: Person | null; excludeIds: Set<string>;
  onPick: (p: Person | null) => void; placeholder?: string;
}> = ({ label, value, excludeIds, onPick, placeholder }) => {
  const [q, setQ] = useState('');
  const [results, setResults] = useState<Person[]>([]);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (q.trim().length < 2) { setResults([]); return; }
    const t = setTimeout(async () => {
      try {
        const data = await api(`/search?q=${encodeURIComponent(q.trim())}&type=users`);
        setResults((data.users || []).map((u: any) => ({
          userId: u.id, name: u.name || u.username, username: u.username, avatar: u.avatar,
        })));
        setOpen(true);
      } catch { setResults([]); }
    }, 300);
    return () => clearTimeout(t);
  }, [q]);
  return (
    <div className="relative">
      <label className={labelCls}>{label}</label>
      {value ? (
        <div className="mt-1 flex items-center gap-2 rounded-xl border border-[#cfe0f5] bg-white px-3 py-2">
          {value.avatar
            ? <img src={value.avatar} alt="" className="h-6 w-6 rounded-full object-cover" />
            : <span className="grid h-6 w-6 place-items-center rounded-full bg-[#dbeafe] text-xs">👤</span>}
          <span className="flex-1 min-w-0 truncate text-sm font-black text-[#1e3a8a]">{value.name}</span>
          <button type="button" onClick={() => onPick(null)} className="text-red-500 font-black text-sm px-1" aria-label={`Remove ${label}`}>✕</button>
        </div>
      ) : (
        <input value={q} onChange={e => setQ(e.target.value)} onFocus={() => setOpen(true)}
          placeholder={placeholder || 'Search member name…'} className={inputCls} />
      )}
      {open && !value && results.length > 0 && (
        <div className="absolute z-30 mt-1 w-full max-h-52 overflow-y-auto rounded-xl border border-[#cfe0f5] bg-white shadow-xl">
          {results.map(u => {
            const used = excludeIds.has(u.userId);
            return (
              <button key={u.userId} type="button" disabled={used}
                onClick={() => { onPick(u); setQ(''); setOpen(false); }}
                className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-[#eff6ff] disabled:opacity-40">
                {u.avatar
                  ? <img src={u.avatar} alt="" className="h-6 w-6 rounded-full object-cover" />
                  : <span className="grid h-6 w-6 place-items-center rounded-full bg-[#dbeafe] text-xs">👤</span>}
                <span className="flex-1 min-w-0 truncate text-sm font-bold text-[#1e3a8a]">{u.name}</span>
                {used && <span className="text-[10px] font-black uppercase text-red-500">Already in a team</span>}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};

interface TeamDraft { id: string; name: string; captain: Person | null; viceCaptain: Person | null; players: Person[] }
const emptyTeam = (): TeamDraft => ({
  id: `team_${Math.random().toString(36).slice(2, 10)}`, name: '', captain: null, viceCaptain: null, players: [],
});

const TournamentAnnouncement: React.FC = () => {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const initialTab = (['all', 'upcoming', 'running', 'closed'].includes(params.get('tab') || '')
    ? params.get('tab') : 'all') as Tab;
  const [tab, setTab] = useState<Tab>(initialTab);
  const [tournaments, setTournaments] = useState<Tournament[]>([]);
  const [matches, setMatches] = useState<Match[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({ running: 0, upcoming: 0, closed: 0, all: 0 });
  const [viewer, setViewer] = useState<any>(null);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [now, setNow] = useState(Date.now());
  const [busyId, setBusyId] = useState('');

  // Tournament form
  const [showTournamentForm, setShowTournamentForm] = useState(false);
  const [editingTournament, setEditingTournament] = useState<Tournament | null>(null);
  const [fullName, setFullName] = useState('');
  const [shortName, setShortName] = useState('');
  const [shortTouched, setShortTouched] = useState(false);
  const [season, setSeason] = useState('1');
  const [teamDrafts, setTeamDrafts] = useState<TeamDraft[]>([emptyTeam(), emptyTeam()]);
  const [tournamentBusy, setTournamentBusy] = useState(false);

  // Match form
  const [showMatchForm, setShowMatchForm] = useState(false);
  const [editingMatch, setEditingMatch] = useState<Match | null>(null);
  const [matchTournamentId, setMatchTournamentId] = useState('');
  const [matchNo, setMatchNo] = useState('');
  const [team1Id, setTeam1Id] = useState('');
  const [team2Id, setTeam2Id] = useState('');
  const [playerNumber, setPlayerNumber] = useState('6');
  const [matchLocal, setMatchLocal] = useState(() => toLocalInput(Date.now() + 2 * 60 * 60000));
  const [matchBusy, setMatchBusy] = useState(false);

  // Winner selection
  const [winnerMatch, setWinnerMatch] = useState<Match | null>(null);
  const [winnerBusy, setWinnerBusy] = useState(false);
  const winnerParamHandled = useRef(false);
  const { runWithPin, pinModal } = useStaffPinAction();

  const load = useCallback(async (t: Tab, q: string) => {
    try {
      const [board, list] = await Promise.all([
        api('/tournament-announcements'),
        api(`/tournament-announcements/matches?tab=${t}${q ? `&q=${encodeURIComponent(q)}` : ''}`),
      ]);
      setTournaments(Array.isArray(board.tournaments) ? board.tournaments : []);
      setViewer(board.viewer || null);
      setMatches(Array.isArray(list.matches) ? list.matches : []);
      setCounts(list.counts || board.counts || {});
      setError('');
    } catch (e: any) {
      setError(e?.message || 'Could not load tournament matches.');
    } finally { setLoaded(true); }
  }, []);

  useEffect(() => { load(tab, search); }, [tab]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const t = setTimeout(() => load(tab, search), 350);
    return () => clearTimeout(t);
  }, [search]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 1000);
    const refresh = setInterval(() => load(tab, search), 30000);
    return () => { clearInterval(tick); clearInterval(refresh); };
  }, [tab, search, load]);

  // Topic 3-dot Winner Selection deep link: ?tab=closed&winners=<id>
  useEffect(() => {
    const winnersId = params.get('winners');
    if (!winnersId || winnerParamHandled.current || !loaded) return;
    const match = matches.find(m => m.id === winnersId);
    if (match) {
      winnerParamHandled.current = true;
      if (match.canSelectWinner) setWinnerMatch(match);
    }
  }, [params, matches, loaded]);

  const pickTab = (t: Tab) => { setTab(t); setParams({ tab: t }, { replace: true }); };
  const isStaff = !!viewer?.isStaff;
  const matchTournament = useMemo(
    () => tournaments.find(t => t.id === matchTournamentId) || null, [tournaments, matchTournamentId]);
  const matchTeam1 = matchTournament?.teams.find(t => t.id === team1Id) || null;
  const matchTeam2 = matchTournament?.teams.find(t => t.id === team2Id) || null;
  const nextMatchNo = useMemo(() => {
    if (!matchTournamentId) return 1;
    return matches.filter(m => m.tournamentId === matchTournamentId)
      .reduce((max, m) => Math.max(max, m.matchNo), 0) + 1;
  }, [matches, matchTournamentId]);

  // ── Tournament form ──────────────────────────────────────────────
  const openAddTournament = () => {
    setEditingTournament(null); setFullName(''); setShortName(''); setShortTouched(false);
    setSeason('1'); setTeamDrafts([emptyTeam(), emptyTeam()]); setShowTournamentForm(true);
  };
  const openEditTournament = (t: Tournament) => {
    setEditingTournament(t); setFullName(t.fullName); setShortName(t.shortName);
    setShortTouched(true); setSeason(String(t.season));
    setTeamDrafts(t.teams.map(team => ({
      id: team.id, name: team.name, captain: team.captain, viceCaptain: team.viceCaptain,
      players: squadOf(team).filter(p => p.userId !== team.captain?.userId && p.userId !== team.viceCaptain?.userId),
    })));
    setShowTournamentForm(true);
  };
  const usedPlayerIds = (exceptTeamId?: string, exceptUserId?: string) => {
    const used = new Set<string>();
    for (const team of teamDrafts) {
      if (team.id === exceptTeamId) continue;
      for (const p of squadOf(team as Team)) used.add(p.userId);
    }
    if (exceptUserId) used.delete(exceptUserId);
    return used;
  };
  const updateTeam = (id: string, patchTeam: Partial<TeamDraft>) =>
    setTeamDrafts(prev => prev.map(t => (t.id === id ? { ...t, ...patchTeam } : t)));

  const doSubmitTournament = async () => {
    setTournamentBusy(true);
    try {
      const body = {
        fullName: fullName.trim(), shortName: shortName.trim(), season: Number(season),
        teams: teamDrafts.map(t => ({
          id: t.id, name: t.name.trim(), captain: t.captain, viceCaptain: t.viceCaptain,
          players: t.players,
        })),
      };
      const data = editingTournament
        ? await patch(`/tournament-announcements/tournaments/${editingTournament.id}`, body)
        : await post('/tournament-announcements/tournaments', body);
      toast(editingTournament ? '🏆 Tournament updated.' : '🏆 Tournament created.');
      setShowTournamentForm(false);
      await load(tab, search);
      if (!editingTournament && data.tournament?.id) openAddMatch(data.tournament.id);
    } catch (e: any) { if (isStaffPinRequiredError(e)) throw e; toast(e?.message || 'Could not save tournament.'); }
    finally { setTournamentBusy(false); }
  };
  const submitTournament = () => runWithPin(doSubmitTournament);

  const doDeleteTournament = async (t: Tournament) => {
    setBusyId(t.id);
    try {
      await api(`/tournament-announcements/tournaments/${t.id}`, { method: 'DELETE' });
      toast('Tournament deleted.');
      await load(tab, search);
    } catch (e: any) { if (isStaffPinRequiredError(e)) throw e; toast(e?.message || 'Could not delete tournament.'); }
    finally { setBusyId(''); }
  };
  const deleteTournament = (t: Tournament) => {
    if (!window.confirm(`Delete ${t.fullName} Season ${t.season}?`)) return;
    runWithPin(() => doDeleteTournament(t));
  };

  // ── Match form ───────────────────────────────────────────────────
  const openAddMatch = (tournamentId?: string) => {
    setEditingMatch(null);
    const t = tournaments.find(x => x.id === tournamentId) || tournaments[0] || null;
    setMatchTournamentId(t?.id || '');
    setTeam1Id(t?.teams[0]?.id || ''); setTeam2Id(t?.teams[1]?.id || '');
    setMatchNo(''); setPlayerNumber('6');
    setMatchLocal(toLocalInput(Date.now() + 2 * 60 * 60000));
    setShowMatchForm(true);
  };
  const openEditMatch = (m: Match) => {
    setEditingMatch(m); setMatchTournamentId(m.tournamentId);
    setTeam1Id(m.team1.id); setTeam2Id(m.team2.id);
    setMatchNo(String(m.matchNo)); setPlayerNumber(String(m.playerNumber));
    setMatchLocal(toLocalInput(m.startAt));
    setShowMatchForm(true);
  };
  const pickMatchTournament = (id: string) => {
    setMatchTournamentId(id);
    const t = tournaments.find(x => x.id === id);
    setTeam1Id(t?.teams[0]?.id || ''); setTeam2Id(t?.teams[1]?.id || '');
    setMatchNo('');
  };

  const doSubmitMatch = async () => {
    setMatchBusy(true);
    try {
      const body = {
        tournamentId: matchTournamentId, team1Id, team2Id,
        playerNumber: Number(playerNumber),
        matchNo: matchNo.trim() ? Number(matchNo) : undefined,
        startAt: new Date(matchLocal).getTime(),
      };
      const data = editingMatch
        ? await patch(`/tournament-announcements/matches/${editingMatch.id}`, body)
        : await post('/tournament-announcements/matches', body);
      toast(editingMatch ? '🏆 Match updated — topic refreshed.' : '🏆 Match added — forum topic created in FBD Tournament.');
      setShowMatchForm(false);
      await load('upcoming', search);
      setTab('upcoming'); setParams({ tab: 'upcoming' }, { replace: true });
      if (!editingMatch && data.match?.topicLink) navigate(data.match.topicLink);
    } catch (e: any) { if (isStaffPinRequiredError(e)) throw e; toast(e?.message || 'Could not save match.'); }
    finally { setMatchBusy(false); }
  };
  const submitMatch = () => runWithPin(doSubmitMatch);

  const doCancelMatch = async (m: Match) => {
    setBusyId(m.id);
    try {
      await patch(`/tournament-announcements/matches/${m.id}`, { cancel: true });
      toast('Match cancelled.');
      await load(tab, search);
    } catch (e: any) { if (isStaffPinRequiredError(e)) throw e; toast(e?.message || 'Could not cancel match.'); }
    finally { setBusyId(''); }
  };
  const cancelMatch = (m: Match) => {
    if (!window.confirm(`Cancel Match ${m.matchNo} (${m.team1.name} vs ${m.team2.name})? The topic will stay.`)) return;
    runWithPin(() => doCancelMatch(m));
  };

  const doCloseMatch = async (m: Match) => {
    setBusyId(m.id);
    try {
      await post(`/tournament-announcements/matches/${m.id}/close`);
      toast('🔒 Match closed — topic locked. Select the winner team now.');
      await load('closed', search);
      setTab('closed'); setParams({ tab: 'closed' }, { replace: true });
    } catch (e: any) { if (isStaffPinRequiredError(e)) throw e; toast(e?.message || 'Could not close match.'); }
    finally { setBusyId(''); }
  };
  const closeMatch = (m: Match) => {
    if (!window.confirm(`Close Match ${m.matchNo}? The forum topic will lock.`)) return;
    runWithPin(() => doCloseMatch(m));
  };

  const doSelectWinner = async (team: Team) => {
    if (!winnerMatch) return;
    setWinnerBusy(true);
    try {
      await post(`/tournament-announcements/matches/${winnerMatch.id}/winner`, { teamId: team.id });
      toast(`🏆 ${team.name} selected as winner.`);
      setWinnerMatch(null);
      await load(tab, search);
    } catch (e: any) { if (isStaffPinRequiredError(e)) throw e; toast(e?.message || 'Could not select winner.'); }
    finally { setWinnerBusy(false); }
  };
  const selectWinner = (team: Team) => runWithPin(() => doSelectWinner(team));

  const statusPill = (m: Match) => {
    if (m.status === 'running') return <span className="rounded-full bg-emerald-100 text-emerald-700 px-2 py-0.5 text-[11px] font-black">🟢 RUNNING</span>;
    if (m.status === 'upcoming') return <span className="rounded-full bg-blue-100 text-[#1e3a8a] px-2 py-0.5 text-[11px] font-black">⏳ {countdown(m.startAt, now)}</span>;
    return <span className="rounded-full bg-slate-200 text-slate-600 px-2 py-0.5 text-[11px] font-black">🔒 CLOSED</span>;
  };

  const teamPreview = (team: Team | null, label: string) => (
    <div className="rounded-2xl border border-[#dbe7f5] bg-[#f8fbff] px-3 py-2">
      <p className={labelCls}>{label}</p>
      {team ? (
        <>
          <p className="text-sm font-black text-[#1e3a8a]">{team.name}</p>
          <p className="text-xs font-bold text-slate-500">👑 <PersonLink person={team.captain} />
            {team.viceCaptain && <> · ⭐ <PersonLink person={team.viceCaptain} /></>}</p>
          <p className="text-xs font-medium text-slate-500">👥 Squad {squadOf(team).length}: {squadOf(team).map(p => p.name).join(', ')}</p>
        </>
      ) : <p className="text-xs font-bold text-slate-400">Select a team</p>}
    </div>
  );

  const modalShell = (title: string, onClose: () => void, body: React.ReactNode) => (
    <div className="fixed inset-0 z-[120] flex items-end sm:items-center justify-center bg-[#0f2148]/60 p-0 sm:p-4" onClick={onClose}>
      <div className="w-full max-w-2xl max-h-[100dvh] sm:max-h-[92dvh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-white shadow-2xl"
        onClick={e => e.stopPropagation()}>
        <div className="sticky top-0 z-10 flex items-center gap-3 bg-gradient-to-r from-[#1e3a8a] to-[#2563eb] px-5 py-3.5 text-white">
          <h2 className="flex-1 text-base font-black">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Close"
            className="grid h-8 w-8 place-items-center rounded-full bg-white/20 font-black">✕</button>
        </div>
        <div className="px-5 py-4">{body}</div>
      </div>
    </div>
  );

  const tournamentFormBody = (
    <div className="space-y-3">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="sm:col-span-1">
          <label className={labelCls}>Tournament Full Name</label>
          <input value={fullName} placeholder="FBD Cricket League" className={inputCls}
            onChange={e => {
              setFullName(e.target.value);
              if (!shortTouched) {
                setShortName(e.target.value.split(/\s+/).filter(Boolean).map(w => w[0].toUpperCase()).join('').slice(0, 10));
              }
            }} />
        </div>
        <div>
          <label className={labelCls}>Short Name</label>
          <input value={shortName} placeholder="FCL" className={inputCls}
            onChange={e => { setShortName(e.target.value); setShortTouched(true); }} />
        </div>
        <div>
          <label className={labelCls}>Season</label>
          <input type="number" min={1} value={season} className={inputCls}
            onChange={e => setSeason(e.target.value)} />
        </div>
      </div>

      <p className="text-xs font-bold text-slate-500">
        👥 One player can play for only one team in this tournament — captain and vice captain included.
      </p>

      {teamDrafts.map((team, index) => {
        const usedElsewhere = usedPlayerIds(team.id);
        const ownIds = new Set(squadOf(team as Team).map(p => p.userId));
        return (
          <div key={team.id} className="rounded-2xl border border-[#dbe7f5] bg-[#f8fbff] p-3 space-y-3">
            <div className="flex items-end gap-2">
              <div className="flex-1">
                <label className={labelCls}>Team {index + 1} Name</label>
                <input value={team.name} placeholder="Team name" className={inputCls}
                  onChange={e => updateTeam(team.id, { name: e.target.value })} />
              </div>
              {teamDrafts.length > 2 && (
                <button type="button" onClick={() => setTeamDrafts(prev => prev.filter(t => t.id !== team.id))}
                  className="rounded-xl bg-red-50 text-red-600 px-3 py-2.5 text-xs font-black">Remove Team</button>
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <UserPicker label="👑 Captain" value={team.captain}
                excludeIds={new Set([...usedElsewhere, ...(team.viceCaptain ? [team.viceCaptain.userId] : [])])}
                onPick={p => updateTeam(team.id, {
                  captain: p,
                  players: team.players.filter(x => x.userId !== p?.userId),
                })} />
              <UserPicker label="⭐ Vice Captain" value={team.viceCaptain}
                excludeIds={new Set([...usedElsewhere, ...(team.captain ? [team.captain.userId] : [])])}
                onPick={p => updateTeam(team.id, {
                  viceCaptain: p,
                  players: team.players.filter(x => x.userId !== p?.userId),
                })} />
            </div>
            <div>
              <label className={labelCls}>Player List ({squadOf(team as Team).length} in squad)</label>
              <div className="mt-1 flex flex-wrap gap-1.5">
                {squadOf(team as Team).map(p => (
                  <span key={p.userId} className="inline-flex items-center gap-1 rounded-full bg-white border border-[#cfe0f5] px-2.5 py-1 text-xs font-black text-[#1e3a8a]">
                    {p.userId === team.captain?.userId ? '👑 ' : p.userId === team.viceCaptain?.userId ? '⭐ ' : ''}{p.name}
                    {p.userId !== team.captain?.userId && p.userId !== team.viceCaptain?.userId && (
                      <button type="button" aria-label={`Remove ${p.name}`}
                        onClick={() => updateTeam(team.id, { players: team.players.filter(x => x.userId !== p.userId) })}
                        className="text-red-500 font-black">✕</button>
                    )}
                  </span>
                ))}
                {squadOf(team as Team).length === 0 && <span className="text-xs font-bold text-slate-400">No players yet</span>}
              </div>
              <div className="mt-2">
                <UserPicker label="Add Player" value={null}
                  excludeIds={new Set([...usedElsewhere, ...ownIds])}
                  placeholder="Search member to add…"
                  onPick={p => { if (p) updateTeam(team.id, { players: [...team.players, p] }); }} />
              </div>
            </div>
          </div>
        );
      })}

      <button type="button" onClick={() => setTeamDrafts(prev => [...prev, emptyTeam()])}
        className="w-full rounded-2xl border-2 border-dashed border-[#93c5fd] py-2.5 text-sm font-black text-[#2563eb] hover:bg-[#eff6ff]">
        + Add Team
      </button>

      <div className="sticky bottom-0 -mx-5 px-5 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] bg-white/95 backdrop-blur border-t border-[#e3eefb]">
        <button type="button" disabled={tournamentBusy} onClick={submitTournament}
          className="w-full min-h-[54px] rounded-2xl bg-gradient-to-r from-[#1e3a8a] via-[#2563eb] to-[#0ea5e9] text-white font-black text-base shadow-lg shadow-blue-300/70 transition hover:brightness-110 active:scale-[0.98] disabled:opacity-60">
          {tournamentBusy ? 'Saving…' : editingTournament ? '💾 Save Tournament' : '🏆 Create Tournament'}
        </button>
      </div>
    </div>
  );

  const matchFormBody = (
    <div className="space-y-3">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div>
          <label className={labelCls}>Tournament</label>
          <select value={matchTournamentId} disabled={!!editingMatch} className={inputCls}
            onChange={e => pickMatchTournament(e.target.value)}>
            <option value="">Select tournament</option>
            {tournaments.map(t => (
              <option key={t.id} value={t.id}>{t.fullName} ({t.shortName})</option>
            ))}
          </select>
        </div>
        <div>
          <label className={labelCls}>Season (sync)</label>
          <input readOnly value={matchTournament ? `Season ${matchTournament.season}` : '—'}
            className="w-full mt-1 rounded-xl border border-[#cfe0f5] bg-white px-3 py-2.5 text-sm font-bold text-slate-600 outline-none" />
        </div>
        <div>
          <label className={labelCls}>Match No</label>
          <input type="number" min={1} value={matchNo} placeholder={`Auto (${nextMatchNo})`} className={inputCls}
            onChange={e => setMatchNo(e.target.value)} />
        </div>
      </div>

      {!matchTournament && (
        <p className="rounded-2xl bg-amber-50 border border-amber-200 px-3 py-2 text-xs font-bold text-amber-700">
          Age ekta Tournament create koro — team, captain, player sob sekhan thekei sync hobe.
        </p>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label className={labelCls}>Team 1</label>
          <select value={team1Id} className={inputCls} onChange={e => setTeam1Id(e.target.value)}>
            <option value="">Select team</option>
            {(matchTournament?.teams || []).map(t => (
              <option key={t.id} value={t.id} disabled={t.id === team2Id}>{t.name}</option>
            ))}
          </select>
        </div>
        <div>
          <label className={labelCls}>Team 2</label>
          <select value={team2Id} className={inputCls} onChange={e => setTeam2Id(e.target.value)}>
            <option value="">Select team</option>
            {(matchTournament?.teams || []).map(t => (
              <option key={t.id} value={t.id} disabled={t.id === team1Id}>{t.name}</option>
            ))}
          </select>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {teamPreview(matchTeam1, 'Team 1 · Captain / Vice / Squad (sync)')}
        {teamPreview(matchTeam2, 'Team 2 · Captain / Vice / Squad (sync)')}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label className={labelCls}>Player Number</label>
          <select value={playerNumber} className={inputCls} onChange={e => setPlayerNumber(e.target.value)}>
            <option value="4">4/4</option>
            <option value="5">5/5</option>
            <option value="6">6/6</option>
          </select>
        </div>
        <div>
          <label className={labelCls}>Match Time</label>
          <input type="datetime-local" value={matchLocal} className={inputCls}
            onChange={e => setMatchLocal(e.target.value)} />
        </div>
      </div>

      <p className="text-xs font-medium text-slate-500">
        📌 Create dile <b>FBD Tournament</b> forum e auto topic create hobe, captain mention jabe.
        🔔 Captain push 10m age · member push 5m age · Running push start e. Match e kono reward nai.
      </p>

      <div className="sticky bottom-0 -mx-5 px-5 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] bg-white/95 backdrop-blur border-t border-[#e3eefb]">
        <button type="button" disabled={matchBusy || !matchTournament} onClick={submitMatch}
          className="w-full min-h-[54px] rounded-2xl bg-gradient-to-r from-[#1e3a8a] via-[#2563eb] to-[#0ea5e9] text-white font-black text-base shadow-lg shadow-blue-300/70 transition hover:brightness-110 active:scale-[0.98] disabled:opacity-60">
          {matchBusy ? 'Saving…' : editingMatch ? '💾 Save Match' : '🏆 Create Match + Topic'}
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#f0f7ff] px-3 sm:px-6 py-4 pb-28 sm:pb-10">
      <div className="max-w-[1232px] mx-auto space-y-3">
        <div className="rounded-3xl bg-gradient-to-r from-[#1e3a8a] to-[#2563eb] text-white px-4 sm:px-6 py-4 shadow-lg shadow-blue-200/60">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex-1 min-w-[180px]">
              <p className="text-[11px] font-black uppercase tracking-[0.2em] text-blue-200">FriendsBD · Match Schedule</p>
              <h1 className="text-xl sm:text-2xl font-black leading-tight">🏆 Tournament Announcement</h1>
              <p className="text-xs sm:text-sm text-blue-100 font-medium">
                Match schedule — reward tournament seshe deya hobe, match e reward nai.
              </p>
            </div>
            <div className="flex gap-2 text-center">
              {TABS.slice(0, 3).map(t => (
                <div key={t.id} className="bg-white/15 rounded-2xl px-3 py-2 min-w-[64px]">
                  <div className="text-lg font-black leading-none">{counts[t.id] || 0}</div>
                  <div className="text-[10px] font-black uppercase tracking-wide text-blue-100">{t.label}</div>
                </div>
              ))}
            </div>
            {isStaff && (
              <div className="flex gap-2">
                <button type="button" onClick={openAddTournament}
                  className="rounded-2xl bg-white/15 px-4 py-2.5 text-sm font-black text-white ring-1 ring-white/50 transition hover:bg-white/25 active:scale-95">
                  + Add Tournament
                </button>
                <button type="button" onClick={() => openAddMatch()}
                  className="rounded-2xl bg-gradient-to-r from-white via-[#dbeafe] to-white px-4 py-2.5 text-sm font-black text-[#1e3a8a] shadow-lg transition hover:-translate-y-0.5 active:scale-95">
                  + Add Match
                </button>
              </div>
            )}
          </div>
          <input value={search} onChange={e => setSearch(e.target.value)}
            placeholder="Search tournament, team, Match 1, Topic ID…"
            className="w-full mt-3 rounded-xl bg-white px-3 py-2.5 text-sm font-bold text-[#1e3a8a] placeholder:text-slate-400 outline-none" />
        </div>

        <div className="flex gap-1.5 bg-white border border-[#cfe0f5] rounded-2xl p-1.5 overflow-x-auto">
          {TABS.map(t => (
            <button key={t.id} onClick={() => pickTab(t.id)}
              className={`flex-1 whitespace-nowrap px-3 py-2 rounded-xl text-sm font-black transition ${tab === t.id ? 'bg-[#2563eb] text-white shadow' : 'text-[#1e3a8a] hover:bg-[#eff6ff]'}`}>
              {t.icon} {t.label} <span className="opacity-70">({counts[t.id] || 0})</span>
            </button>
          ))}
        </div>

        {error && <div className="bg-white border border-red-200 text-red-600 font-bold text-sm rounded-2xl px-4 py-3">{error}</div>}
        {!loaded && <div className="bg-white border border-[#cfe0f5] rounded-2xl px-4 py-8 text-center font-black text-slate-400 animate-pulse">Loading matches…</div>}
        {loaded && matches.length === 0 && (
          <div className="bg-white border border-[#cfe0f5] rounded-2xl px-4 py-10 text-center">
            <div className="text-4xl">🏆</div>
            <p className="font-black text-[#1e3a8a] mt-2">No {tab === 'all' ? '' : tab} match yet</p>
            <p className="text-sm text-slate-500 font-medium">Staff will announce the next tournament match here.</p>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          {matches.map(m => {
            const needsStaffControls = m.canManage || m.canClose || m.canSelectWinner;
            if (m.status !== 'running' && !needsStaffControls) {
              return (
                <GameClosedCard
                  key={m.id}
                  icon="🏆"
                  name={`${m.team1.name} vs ${m.team2.name}`}
                  pill={m.status}
                  tone={m.status === 'upcoming' ? 'waiting' : 'closed'}
                  meta={<>{m.tournamentShortName} · Season {m.season} · Match {m.matchNo}<br />{m.status === 'upcoming'
                    ? <>Match time {formatDhakaDateTime(m.startAt)}</>
                    : m.status === 'closed'
                      ? <>{m.winnerTeamName ? `🏆 Winner: ${m.winnerTeamName}` : 'Winner not selected yet'}</>
                      : <>This match was cancelled.</>}</>}
                  countdownLabel={m.status === 'upcoming' ? 'Starts in' : undefined}
                  countdown={m.status === 'upcoming' ? countdown(m.startAt, now) : undefined}
                  actionLabel={m.status === 'closed' ? 'View Result' : 'Open Match Topic'}
                  actionTo={m.topicLink}
                />
              );
            }
            return (
            <article key={m.id} className="bg-white border border-[#cfe0f5] rounded-3xl p-4 shadow-sm">
              <div className="flex items-start gap-2">
                <div className="flex-1 min-w-0">
                  <p className="text-[11px] font-black uppercase tracking-wide text-slate-400">
                    {m.tournamentShortName} · Season {m.season} · Match {m.matchNo}
                  </p>
                  <Link to={m.topicLink} className="block truncate text-base font-black text-[#1e3a8a] hover:text-[#2563eb]">
                    {m.team1.name} <span className="text-slate-400">vs</span> {m.team2.name}
                  </Link>
                </div>
                {statusPill(m)}
              </div>
              <div className="mt-2">
                <Row label="Tournament">{m.tournamentFullName}</Row>
                <Row label="Captain">
                  <PersonLink person={m.team1.captain} /> <span className="text-slate-400">vs</span> <PersonLink person={m.team2.captain} />
                </Row>
                {(m.team1.viceCaptain || m.team2.viceCaptain) && (
                  <Row label="Vice Captain">
                    <PersonLink person={m.team1.viceCaptain} /> <span className="text-slate-400">vs</span> <PersonLink person={m.team2.viceCaptain} />
                  </Row>
                )}
                <Row label="Players">{m.playerNumber}/{m.playerNumber}</Row>
                <Row label="Match Time">{fmtTime(m.startAt)}</Row>
                {m.status === 'upcoming' && <Row label="Starts In">{countdown(m.startAt, now)}</Row>}
                {m.status === 'closed' && (
                  <Row label="Winner">{m.winnerTeamName ? `🏆 ${m.winnerTeamName}` : 'Not selected yet'}</Row>
                )}
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <button type="button" onClick={() => navigate(m.topicLink)}
                  className="rounded-xl bg-[#2563eb] px-3.5 py-2 text-xs font-black text-white shadow hover:bg-[#1d4ed8] active:scale-95">
                  📌 Open Match Topic
                </button>
                {m.canManage && m.status === 'upcoming' && (
                  <>
                    <button type="button" onClick={() => openEditMatch(m)}
                      className="rounded-xl bg-[#eff6ff] px-3.5 py-2 text-xs font-black text-[#1e3a8a] active:scale-95">✏️ Edit</button>
                    <button type="button" disabled={busyId === m.id} onClick={() => cancelMatch(m)}
                      className="rounded-xl bg-red-50 px-3.5 py-2 text-xs font-black text-red-600 active:scale-95 disabled:opacity-60">Cancel</button>
                  </>
                )}
                {m.canClose && (
                  <button type="button" disabled={busyId === m.id} onClick={() => closeMatch(m)}
                    className="rounded-xl bg-slate-800 px-3.5 py-2 text-xs font-black text-white active:scale-95 disabled:opacity-60">🔒 Close Match</button>
                )}
                {m.canSelectWinner && (
                  <button type="button" onClick={() => setWinnerMatch(m)}
                    className="rounded-xl bg-amber-400 px-3.5 py-2 text-xs font-black text-amber-950 active:scale-95">
                    🏆 {m.winnerTeamName ? 'Change Winner' : 'Select Winner Team'}
                  </button>
                )}
              </div>
            </article>
            );
          })}
        </div>

        {tournaments.length > 0 && (
          <section className="space-y-3 pt-2">
            <h2 className="text-sm font-black uppercase tracking-wide text-[#1e3a8a]">🏆 Tournaments</h2>
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              {tournaments.map(t => (
                <article key={t.id} className="bg-white border border-[#cfe0f5] rounded-3xl p-4 shadow-sm">
                  <div className="flex items-start gap-2">
                    <div className="flex-1 min-w-0">
                      <p className="truncate text-base font-black text-[#1e3a8a]">{t.fullName}</p>
                      <p className="text-xs font-bold text-slate-500">{t.shortName} · Season {t.season} · {t.teams.length} teams</p>
                    </div>
                    {isStaff && (
                      <button type="button" onClick={() => openAddMatch(t.id)}
                        className="rounded-xl bg-[#eff6ff] px-3 py-1.5 text-xs font-black text-[#2563eb] active:scale-95">+ Match</button>
                    )}
                  </div>
                  <div className="mt-2 space-y-1">
                    {t.teams.map(team => (
                      <div key={team.id} className="flex items-center justify-between gap-2 rounded-xl bg-[#f8fbff] border border-[#eef4fd] px-3 py-1.5">
                        <span className="truncate text-[13px] font-black text-[#1e3a8a]">{team.name}</span>
                        <span className="shrink-0 text-xs font-bold text-slate-500">
                          👑 {team.captain?.name || '—'} · 👥 {squadOf(team).length}
                        </span>
                      </div>
                    ))}
                  </div>
                  {t.canManage && (
                    <div className="mt-3 flex gap-2">
                      <button type="button" onClick={() => openEditTournament(t)}
                        className="rounded-xl bg-[#eff6ff] px-3.5 py-2 text-xs font-black text-[#1e3a8a] active:scale-95">✏️ Edit Tournament</button>
                      <button type="button" disabled={busyId === t.id} onClick={() => deleteTournament(t)}
                        className="rounded-xl bg-red-50 px-3.5 py-2 text-xs font-black text-red-600 active:scale-95 disabled:opacity-60">Delete</button>
                    </div>
                  )}
                </article>
              ))}
            </div>
          </section>
        )}
      </div>

      {showTournamentForm && modalShell(
        editingTournament ? '✏️ Edit Tournament' : '🏆 Add Tournament',
        () => setShowTournamentForm(false),
        tournamentFormBody,
      )}
      {showMatchForm && modalShell(
        editingMatch ? '✏️ Edit Match' : '🏆 Add Match',
        () => setShowMatchForm(false),
        matchFormBody,
      )}
      {winnerMatch && modalShell(
        '🏆 Select Winner Team',
        () => setWinnerMatch(null),
          <div className="space-y-3">
            <p className="text-sm font-bold text-slate-600">
              {winnerMatch.tournamentShortName} · Season {winnerMatch.season} · Match {winnerMatch.matchNo} — winner team select koro.
              Match e reward nai; reward tournament seshe deya hobe.
            </p>
            {[winnerMatch.team1, winnerMatch.team2].map(team => (
              <button key={team.id} type="button" disabled={winnerBusy} onClick={() => selectWinner(team)}
                className={`w-full rounded-2xl border-2 px-4 py-3 text-left transition active:scale-[0.98] disabled:opacity-60 ${
                  winnerMatch.winnerTeamId === team.id
                    ? 'border-amber-400 bg-amber-50' : 'border-[#dbe7f5] bg-[#f8fbff] hover:border-[#93c5fd]'}`}>
                <span className="block text-base font-black text-[#1e3a8a]">🏆 {team.name}</span>
                <span className="block text-xs font-bold text-slate-500">
                  👑 {team.captain?.name || '—'} · 👥 Squad {squadOf(team).length}
                </span>
              </button>
            ))}
          </div>,
      )}
      {pinModal}
    </div>
  );
};

export default TournamentAnnouncement;

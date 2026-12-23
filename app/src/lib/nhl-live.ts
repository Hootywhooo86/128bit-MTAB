/**
 * NHL games for the scorebug, from the official NHL feed (api-web.nhle.com), the same one
 * bitsports reads: score, shots, period and clock, power plays and every goal with its
 * scorer. One fetch of today's scores serves every game on screen.
 */
import type { LiveScore } from './sports-score';

export type NhlTeamLine = {
  abbr: string;
  name: string;
  score: number;
  sog?: number;
  color?: string;
};

export type NhlGoal = {
  /** Abbrev of the scoring team. */
  team: string;
  scorer: string;
  goalsToDate?: number;
  assists: string[];
  /** 'ev' | 'pp' | 'sh' | 'en'… as the NHL writes it. */
  strength: string;
  modifier: string;
  period: number;
  time: string;
  awayScore: number;
  homeScore: number;
};

export type NhlSnapshot = {
  id: number;
  /** FUT, PRE, LIVE, CRIT, FINAL, OFF. */
  state: string;
  period: number;
  periodType: string;
  clock?: { seconds: number; running: boolean; intermission: boolean };
  away: NhlTeamLine;
  home: NhlTeamLine;
  /** A power play: who has it and how long it has left (when the NHL says). */
  pp?: { team: string; seconds?: number; label: string };
  /** An empty net: whose. */
  emptyNet?: string;
  goals: NhlGoal[];
  startUtc?: string;
  fetchedAt: number;
};

type Raw = {
  id: number;
  gameState: string;
  period?: number;
  startTimeUTC?: string;
  periodDescriptor?: { number?: number; periodType?: string };
  clock?: { secondsRemaining?: number; running?: boolean; inIntermission?: boolean };
  situation?: { situationCode?: string; timeRemaining?: string };
  awayTeam: { abbrev: string; name?: { default?: string }; score?: number; sog?: number };
  homeTeam: { abbrev: string; name?: { default?: string }; score?: number; sog?: number };
  goals?: {
    period?: number;
    periodDescriptor?: { number?: number };
    timeInPeriod?: string;
    name?: { default?: string };
    teamAbbrev?: string;
    goalsToDate?: number;
    assists?: { name?: { default?: string } }[];
    strength?: string;
    goalModifier?: string;
    awayScore?: number;
    homeScore?: number;
  }[];
};

const SCORE_URL = 'https://api-web.nhle.com/v1/score/now';
/** The NHL updates its feed every few seconds; we ask at most every 8 s. */
const CACHE_MS = 8_000;
let cache: { at: number; games: Promise<Raw[]> } | null = null;

function todays(): Promise<Raw[]> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.games;
  const games = fetch(SCORE_URL)
    .then((r) => (r.ok ? r.json() : { games: [] }))
    .then((d: { games?: Raw[] }) => d.games ?? [])
    .catch(() => [] as Raw[]);
  cache = { at: Date.now(), games };
  return games;
}

const mmss = (s: string | undefined) => {
  const m = s?.match(/^(\d+):(\d{2})$/);
  return m ? Number(m[1]) * 60 + Number(m[2]) : undefined;
};

/** situationCode "1451": away goalie, away skaters, home skaters, home goalie. */
export function readSituation(code: string | undefined, away: string, home: string) {
  if (!code || code.length !== 4) return {};
  const [ag, as, hs, hg] = code.split('').map(Number);
  const out: { pp?: { team: string; label: string }; emptyNet?: string } = {};
  // A pulled goalie adds a skater: that's an empty net, not a power play.
  const awaySk = as - (ag === 0 ? 1 : 0);
  const homeSk = hs - (hg === 0 ? 1 : 0);
  if (awaySk !== homeSk) {
    const team = awaySk > homeSk ? away : home;
    out.pp = { team, label: `${Math.max(awaySk, homeSk)}ON${Math.min(awaySk, homeSk)}` };
  }
  if (ag === 0) out.emptyNet = away;
  else if (hg === 0) out.emptyNet = home;
  return out;
}

function same(a: string, b: string) {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/** The NHL's copy of the game ESPN matched (same nicknames, or same abbreviations). */
function pick(games: Raw[], espn: LiveScore): Raw | undefined {
  const byName = (g: Raw) =>
    same(g.awayTeam.name?.default ?? '', espn.away.name) && same(g.homeTeam.name?.default ?? '', espn.home.name);
  const byAbbr = (g: Raw) => g.awayTeam.abbrev.startsWith(espn.away.abbr) && g.homeTeam.abbrev.startsWith(espn.home.abbr);
  return games.find(byName) ?? games.find(byAbbr);
}

export async function nhlSnapshot(espn: LiveScore): Promise<NhlSnapshot | null> {
  if (espn.league !== 'NHL') return null;
  const g = pick(await todays(), espn);
  if (!g) return null;
  const away = g.awayTeam.abbrev;
  const home = g.homeTeam.abbrev;
  const sit = readSituation(g.situation?.situationCode, away, home);
  return {
    id: g.id,
    state: g.gameState,
    period: g.periodDescriptor?.number ?? g.period ?? 0,
    periodType: g.periodDescriptor?.periodType ?? 'REG',
    clock: g.clock
      ? {
          seconds: g.clock.secondsRemaining ?? 0,
          running: !!g.clock.running,
          intermission: !!g.clock.inIntermission,
        }
      : undefined,
    away: {
      abbr: away,
      name: g.awayTeam.name?.default ?? espn.away.name,
      score: g.awayTeam.score ?? 0,
      sog: g.awayTeam.sog,
      color: espn.away.color,
    },
    home: {
      abbr: home,
      name: g.homeTeam.name?.default ?? espn.home.name,
      score: g.homeTeam.score ?? 0,
      sog: g.homeTeam.sog,
      color: espn.home.color,
    },
    pp: sit.pp ? { ...sit.pp, seconds: mmss(g.situation?.timeRemaining) } : undefined,
    emptyNet: sit.emptyNet,
    goals: (g.goals ?? []).map((x) => ({
      team: x.teamAbbrev ?? '',
      scorer: x.name?.default ?? '',
      goalsToDate: x.goalsToDate,
      assists: (x.assists ?? []).map((a) => a.name?.default ?? '').filter(Boolean),
      strength: (x.strength ?? 'ev').toLowerCase(),
      modifier: x.goalModifier ?? 'none',
      period: x.periodDescriptor?.number ?? x.period ?? 0,
      time: x.timeInPeriod ?? '',
      awayScore: x.awayScore ?? 0,
      homeScore: x.homeScore ?? 0,
    })),
    startUtc: g.startTimeUTC,
    fetchedAt: Date.now(),
  };
}

/** "1ST", "2ND", "3RD", "OT", "2OT", "SO". */
export function periodLabel(n: number, type: string) {
  if (type === 'SO') return 'SO';
  if (type === 'OT' || n > 3) return n > 4 ? `${n - 3}OT` : 'OT';
  return ['', '1ST', '2ND', '3RD'][n] ?? `P${n}`;
}

export const clockText = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

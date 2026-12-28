/**
 * Live scores for the sports overlay in the player — the bitsports scoreboard,
 * inside 128bitPlay. bitsports (the family's sports app) reads the same source:
 * ESPN's public scoreboard (no key). Unofficial, so everything here fails quietly:
 * no match, no overlay.
 *
 * A sports stream only has a title ("Washington Capitals vs Toronto Maple Leafs",
 * "NHL: WSH @ TOR"), so we find the game whose two teams both appear in it.
 */

export type ScoreTeam = { name: string; abbr: string; score: string; color?: string; logo?: string };

export type LiveScore = {
  league: string;
  /** 'pre' | 'in' | 'post' (ESPN's game state). */
  state: string;
  /** "8:24 - 1st", "Final", "7:00 PM EST". */
  detail: string;
  away: ScoreTeam;
  home: ScoreTeam;
  /** When the score was fetched, so the overlay can say how old it is. */
  fetchedAt: number;
};

/** Leagues searched, most likely first. Path under site.api.espn.com/apis/site/v2/sports/. */
const LEAGUES: { path: string; label: string }[] = [
  { path: 'hockey/nhl', label: 'NHL' },
  { path: 'football/nfl', label: 'NFL' },
  { path: 'basketball/nba', label: 'NBA' },
  { path: 'baseball/mlb', label: 'MLB' },
  { path: 'basketball/wnba', label: 'WNBA' },
  { path: 'football/college-football', label: 'NCAAF' },
  { path: 'basketball/mens-college-basketball', label: 'NCAAM' },
  { path: 'soccer/eng.1', label: 'EPL' },
  { path: 'soccer/usa.1', label: 'MLS' },
  { path: 'soccer/uefa.champions', label: 'UCL' },
  { path: 'soccer/esp.1', label: 'LaLiga' },
];

type EspnTeam = {
  displayName?: string;
  shortDisplayName?: string;
  name?: string;
  location?: string;
  abbreviation?: string;
  color?: string;
  logo?: string;
};
type EspnEvent = {
  id: string;
  /** Start time, ISO. */
  date?: string;
  status?: { type?: { state?: string; shortDetail?: string } };
  competitions?: { competitors?: { homeAway?: string; score?: string; team?: EspnTeam }[] }[];
};

const BASE = 'https://site.api.espn.com/apis/site/v2/sports/';
/** One scoreboard fetch per league per 20 s, shared by everything on screen. */
const CACHE_MS = 20_000;
const boards = new Map<string, { at: number; events: Promise<EspnEvent[]> }>();

function board(path: string): Promise<EspnEvent[]> {
  const hit = boards.get(path);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.events;
  const events = fetch(`${BASE}${path}/scoreboard`)
    .then((r) => (r.ok ? r.json() : { events: [] }))
    .then((d: { events?: EspnEvent[] }) => d.events ?? [])
    .catch(() => [] as EspnEvent[]);
  boards.set(path, { at: Date.now(), events });
  return events;
}

export function normalize(s: string) {
  return ` ${s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()} `;
}

/** Does the stream title name this team? Full name, nickname, or its abbreviation in capitals. */
export function namesTeam(title: string, t: EspnTeam): boolean {
  const n = normalize(title);
  const names = [t.displayName, t.shortDisplayName, t.name].filter(
    (x): x is string => !!x && x.length >= 4,
  );
  if (names.some((x) => n.includes(normalize(x)))) return true;
  // "WSH @ TOR": abbreviations only count as a whole word, in capitals, so "tor" in a word doesn't.
  const abbr = t.abbreviation;
  return !!abbr && abbr.length >= 2 && new RegExp(`(^|[^A-Za-z])${abbr}([^A-Za-z]|$)`).test(title);
}

function toScore(ev: EspnEvent, league: string): LiveScore | null {
  const cs = ev.competitions?.[0]?.competitors ?? [];
  const side = (h: string): ScoreTeam | null => {
    const c = cs.find((x) => x.homeAway === h);
    if (!c?.team) return null;
    return {
      name: c.team.shortDisplayName ?? c.team.displayName ?? '',
      abbr: c.team.abbreviation ?? '',
      score: c.score ?? '0',
      color: c.team.color ? `#${c.team.color}` : undefined,
      logo: c.team.logo,
    };
  };
  const away = side('away');
  const home = side('home');
  if (!away || !home) return null;
  return {
    league,
    state: ev.status?.type?.state ?? 'pre',
    detail: ev.status?.type?.shortDetail ?? '',
    away,
    home,
    fetchedAt: Date.now(),
  };
}

/** Pick the game a title is about: both teams named wins; one team only if it's that team's only game today. */
export function pickGame(title: string, events: EspnEvent[]): EspnEvent | null {
  let single: EspnEvent[] = [];
  for (const ev of events.filter(isAroundToday)) {
    const teams = (ev.competitions?.[0]?.competitors ?? []).map((c) => c.team ?? {});
    const hits = teams.filter((t) => namesTeam(title, t)).length;
    if (hits >= 2) return ev;
    if (hits === 1) single.push(ev);
  }
  // A title naming one team ("Maple Leafs live") is fine if only one game has them.
  single = single.filter((e, i, a) => a.indexOf(e) === i);
  return single.length === 1 ? single[0] : null;
}

/** Remembered per title, so polling asks one league, not all of them. */
const leagueFor = new Map<string, string | null>();

/**
 * The live (or today's) score for a stream title, or null when no game matches.
 * The first call looks through every league; later calls only the one that matched.
 */
export async function findScore(title: string): Promise<LiveScore | null> {
  const known = leagueFor.get(title);
  if (known === null) return null;
  const leagues = known ? LEAGUES.filter((l) => l.path === known) : LEAGUES;
  const boardsList = await Promise.all(leagues.map((l) => board(l.path)));
  for (let i = 0; i < leagues.length; i++) {
    const ev = pickGame(title, boardsList[i]);
    if (ev) {
      leagueFor.set(title, leagues[i].path);
      return toScore(ev, leagues[i].label);
    }
  }
  // Nothing anywhere: stop asking for this title (until the app restarts).
  if (!known) leagueFor.set(title, null);
  return null;
}

/** GoalPix, the family's sports app, was called bitsports: every version of it answers bitsports://game. */
export function bitsportsLink(s: LiveScore) {
  const q = new URLSearchParams({ league: s.league, away: s.away.name, home: s.home.name });
  return `bitsports://game?${q.toString()}`;
}

/**
 * Off-season boards list games months away, and NFL's lists the whole week:
 * keep games on now, and ones that start (or started) within about a day.
 */
function isAroundToday(ev: EspnEvent) {
  if (ev.status?.type?.state === 'in') return true;
  const t = ev.date ? Date.parse(ev.date) : NaN;
  if (!Number.isFinite(t)) return false;
  const h = (t - Date.now()) / 3_600_000;
  return h > -14 && h < 18;
}

export type GameRow = LiveScore & { id: string; teams: EspnTeam[] };
export type LeagueGames = { league: string; games: GameRow[] };

/**
 * Today's games in every league that has any, for the Sports tab's sections.
 * Live games first, then upcoming, then finals.
 */
export async function todaysGames(): Promise<LeagueGames[]> {
  const boardsList = await Promise.all(LEAGUES.map((l) => board(l.path)));
  const order: Record<string, number> = { in: 0, pre: 1, post: 2 };
  return LEAGUES.map((l, i) => ({
    league: l.label,
    games: boardsList[i]
      .filter(isAroundToday)
      .map((ev) => {
        const s = toScore(ev, l.label);
        if (!s) return null;
        const teams = (ev.competitions?.[0]?.competitors ?? []).map((c) => c.team ?? {});
        return { ...s, id: `${l.label}:${ev.id}`, teams };
      })
      .filter((g): g is GameRow => !!g)
      .sort((a, b) => (order[a.state] ?? 3) - (order[b.state] ?? 3)),
  })).filter((l) => l.games.length > 0);
}

/** Which game a stream title is about, among today's games (both teams named, or one team with one game). */
export function gameForTitle(title: string, leagues: LeagueGames[]): GameRow | null {
  const single: GameRow[] = [];
  for (const l of leagues) {
    for (const g of l.games) {
      const hits = g.teams.filter((t) => namesTeam(title, t)).length;
      if (hits >= 2) return g;
      if (hits === 1) single.push(g);
    }
  }
  return single.length === 1 ? single[0] : null;
}

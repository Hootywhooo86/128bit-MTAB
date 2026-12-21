/**
 * XP, levels and badges: a game layer on top of the statistics (lib/stats.ts).
 *
 * Everything is worked out from the stored stats each time, so it counts what you did before
 * this existed and needs nothing new synced. The only thing kept is what was last celebrated
 * (`128bit.xp.seen`), so a level or badge pops up once, when it's earned.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';

import { emitFx } from './fx-events';
import { dayKey, getStats, onStatsChange, streaks, type Stats } from './stats';

const SEEN_KEY = '128bit.xp.seen';

// --- XP rules -------------------------------------------------------------------------------

export const XP_RULES = {
  /** Per minute listened (audiobooks). */
  listenMinute: 1,
  /** Per minute watched (movies, episodes, live TV). */
  watchMinute: 1,
  /** Per comic / manga chapter read. */
  chapter: 15,
  bookFinished: 250,
  movieFinished: 60,
  episodeFinished: 25,
  /** Every day with something listened, watched or read. */
  activeDay: 20,
  /** Each day of a run of days in a row: +5 per day the run has lasted, up to +50. */
  streakDay: 5,
  streakDayMax: 50,
} as const;

export type XpBreakdown = {
  listen: number;
  watch: number;
  reading: number;
  finishes: number;
  days: number;
  total: number;
};

const isActive = (d?: Stats['days'][string]) => !!d && (d.listen + d.watch >= 60 || d.chapters > 0);

export function computeXp(s: Stats): XpBreakdown {
  const days = Object.values(s.days);
  const listen = Math.floor(days.reduce((n, d) => n + d.listen, 0) / 60) * XP_RULES.listenMinute;
  const watch = Math.floor(days.reduce((n, d) => n + d.watch, 0) / 60) * XP_RULES.watchMinute;
  const reading = days.reduce((n, d) => n + d.chapters, 0) * XP_RULES.chapter;
  const watched = Object.values(s.watched).filter((w) => w.finished);
  const finishes =
    Object.values(s.books).filter((b) => b.finished).length * XP_RULES.bookFinished +
    watched.filter((w) => w.kind === 'movie').length * XP_RULES.movieFinished +
    watched.filter((w) => w.kind === 'episode').length * XP_RULES.episodeFinished;
  // Active days, with a growing bonus for each day a run of days in a row keeps going.
  let dayXp = 0;
  let run = 0;
  let prev = 0;
  for (const k of Object.keys(s.days).sort()) {
    if (!isActive(s.days[k])) continue;
    const t = new Date(`${k}T12:00:00`).getTime();
    run = prev && Math.round((t - prev) / 86_400_000) === 1 ? run + 1 : 1;
    prev = t;
    dayXp += XP_RULES.activeDay + Math.min(XP_RULES.streakDayMax, (run - 1) * XP_RULES.streakDay);
  }
  return { listen, watch, reading, finishes, days: dayXp, total: listen + watch + reading + finishes + dayXp };
}

// --- Levels ---------------------------------------------------------------------------------

export const MAX_LEVEL = 99;

/** XP to go from `level` to the next: 100, 150, 200, … */
export const xpForNext = (level: number) => 100 + (level - 1) * 50;

const TITLES: [number, string][] = [
  [1, 'Rookie'],
  [3, 'Explorer'],
  [5, 'Regular'],
  [8, 'Enthusiast'],
  [12, 'Binger'],
  [16, 'Veteran'],
  [20, 'Expert'],
  [25, 'Master'],
  [32, 'Grandmaster'],
  [40, 'Legend'],
  [55, 'Mythic'],
  [75, '128-bit God'],
];

export const levelTitle = (level: number) => TITLES.filter(([l]) => l <= level).pop()![1];

export type LevelInfo = {
  xp: number;
  level: number;
  title: string;
  /** XP into this level, and needed for the next. */
  into: number;
  need: number;
  /** 0..1 across this level. */
  progress: number;
};

export function levelFor(xp: number): LevelInfo {
  let level = 1;
  let left = xp;
  while (level < MAX_LEVEL && left >= xpForNext(level)) {
    left -= xpForNext(level);
    level++;
  }
  const need = xpForNext(level);
  return {
    xp,
    level,
    title: levelTitle(level),
    into: left,
    need,
    progress: level >= MAX_LEVEL ? 1 : Math.min(1, left / need),
  };
}

// --- Badges ---------------------------------------------------------------------------------

/** Facts the badges are checked against, worked out once per check. */
type Facts = {
  stats: Stats;
  books: number;
  movies: number;
  episodes: number;
  chapters: number;
  series: number;
  hours: number;
  longestStreak: number;
  bestEpisodeDay: number;
  bestChapterDay: number;
  finishHours: number[];
  allRounderDay: boolean;
  level: number;
};

export type BadgeId =
  | 'first-book'
  | 'bookworm'
  | 'librarian'
  | 'first-movie'
  | 'cinephile'
  | 'binge'
  | 'season-pass'
  | 'first-chapter'
  | 'manga-marathon'
  | 'collector'
  | 'streak-7'
  | 'streak-30'
  | 'hours-10'
  | 'hours-100'
  | 'night-owl'
  | 'early-bird'
  | 'all-rounder'
  | 'level-10';

export type BadgeDef = { id: BadgeId; name: string; desc: string; test: (f: Facts) => boolean };

export const BADGES: BadgeDef[] = [
  { id: 'first-book', name: 'First book', desc: 'Finish an audiobook', test: (f) => f.books >= 1 },
  { id: 'bookworm', name: 'Bookworm', desc: 'Finish 10 audiobooks', test: (f) => f.books >= 10 },
  { id: 'librarian', name: 'Librarian', desc: 'Finish 25 audiobooks', test: (f) => f.books >= 25 },
  { id: 'first-movie', name: 'Popcorn', desc: 'Watch a movie to the end', test: (f) => f.movies >= 1 },
  { id: 'cinephile', name: 'Cinephile', desc: 'Watch 25 movies', test: (f) => f.movies >= 25 },
  { id: 'binge', name: 'Binge', desc: '5 episodes in one day', test: (f) => f.bestEpisodeDay >= 5 },
  { id: 'season-pass', name: 'Season pass', desc: 'Watch 100 episodes', test: (f) => f.episodes >= 100 },
  { id: 'first-chapter', name: 'Page turner', desc: 'Read a comic chapter', test: (f) => f.chapters >= 1 },
  { id: 'manga-marathon', name: 'Manga marathon', desc: '20 chapters in one day', test: (f) => f.bestChapterDay >= 20 },
  { id: 'collector', name: 'Collector', desc: 'Read 10 comic series', test: (f) => f.series >= 10 },
  { id: 'streak-7', name: 'On fire', desc: '7-day streak', test: (f) => f.longestStreak >= 7 },
  { id: 'streak-30', name: 'Unstoppable', desc: '30-day streak', test: (f) => f.longestStreak >= 30 },
  { id: 'hours-10', name: 'Time well spent', desc: '10 hours in all', test: (f) => f.hours >= 10 },
  { id: 'hours-100', name: 'Centurion', desc: '100 hours in all', test: (f) => f.hours >= 100 },
  { id: 'night-owl', name: 'Night owl', desc: 'Finish something after midnight', test: (f) => f.finishHours.some((h) => h < 5) },
  { id: 'early-bird', name: 'Early bird', desc: 'Finish something before 8 am', test: (f) => f.finishHours.some((h) => h >= 5 && h < 8) },
  { id: 'all-rounder', name: 'All-rounder', desc: 'Listen, watch and read in one day', test: (f) => f.allRounderDay },
  { id: 'level-10', name: 'Double digits', desc: 'Reach level 10', test: (f) => f.level >= 10 },
];

function facts(s: Stats, level: number): Facts {
  const watched = Object.values(s.watched).filter((w) => w.finished);
  const finishedBooks = Object.values(s.books).filter((b) => b.finished);
  const episodesByDay = new Map<string, number>();
  for (const w of watched) {
    if (w.kind !== 'episode') continue;
    const k = dayKey(new Date(w.finishedAt ?? w.at));
    episodesByDay.set(k, (episodesByDay.get(k) ?? 0) + 1);
  }
  const days = Object.values(s.days);
  const finishTimes = [...finishedBooks.map((b) => b.finishedAt), ...watched.map((w) => w.finishedAt)].filter(
    (t): t is number => !!t,
  );
  return {
    stats: s,
    books: finishedBooks.length,
    movies: watched.filter((w) => w.kind === 'movie').length,
    episodes: watched.filter((w) => w.kind === 'episode').length,
    chapters: days.reduce((n, d) => n + d.chapters, 0),
    series: Object.keys(s.comics).length,
    hours: days.reduce((n, d) => n + d.listen + d.watch, 0) / 3600,
    longestStreak: streaks(s).longest,
    bestEpisodeDay: Math.max(0, ...episodesByDay.values()),
    bestChapterDay: Math.max(0, ...days.map((d) => d.chapters)),
    finishHours: finishTimes.map((t) => new Date(t).getHours()),
    allRounderDay: days.some((d) => d.listen >= 60 && d.watch >= 60 && d.chapters > 0),
    level,
  };
}

// --- Everything at once ---------------------------------------------------------------------

export type Progress = LevelInfo & {
  breakdown: XpBreakdown;
  badges: (BadgeDef & { unlocked: boolean })[];
  unlocked: number;
};

export function computeProgress(s: Stats): Progress {
  const breakdown = computeXp(s);
  const lv = levelFor(breakdown.total);
  const f = facts(s, lv.level);
  const badges = BADGES.map((b) => ({ ...b, unlocked: b.test(f) }));
  return { ...lv, breakdown, badges, unlocked: badges.filter((b) => b.unlocked).length };
}

// --- Watching for new levels and badges -----------------------------------------------------

type Seen = { level: number; badges: string[] };

let latest: Progress | null = null;
const listeners = new Set<(p: Progress) => void>();
let checkTimer: ReturnType<typeof setTimeout> | null = null;
let watching = false;

async function check() {
  const s = await getStats();
  const p = computeProgress(s);
  latest = p;
  listeners.forEach((l) => l(p));
  let seen: Seen | null = null;
  try {
    const raw = await AsyncStorage.getItem(SEEN_KEY);
    seen = raw ? JSON.parse(raw) : null;
  } catch {}
  const now = p.badges.filter((b) => b.unlocked).map((b) => b.id);
  // First time: everything earned so far counts as already celebrated, so no flood of pop-ups.
  if (seen) {
    const fresh = p.badges.filter((b) => b.unlocked && !seen.badges.includes(b.id));
    if (p.level > seen.level) emitFx({ kind: 'levelUp', level: p.level, title: p.title });
    for (const b of fresh.slice(0, 3)) emitFx({ kind: 'badge', badge: b.id, name: b.name, desc: b.desc });
  }
  // Kept as it is now, so a reset of the stats lets you earn them all again.
  if (!seen || seen.level !== p.level || seen.badges.join() !== now.join()) {
    AsyncStorage.setItem(SEEN_KEY, JSON.stringify({ level: p.level, badges: now } satisfies Seen)).catch(() => {});
  }
}

function scheduleCheck(delay = 2500) {
  // Not reset by each new tick, so it still runs while something plays.
  if (checkTimer) return;
  checkTimer = setTimeout(() => {
    checkTimer = null;
    check().catch(() => {});
  }, delay);
}

/** Starts watching stats for level-ups and new badges (once, from the root FxOverlay). */
export function startXpWatch() {
  if (watching) return;
  watching = true;
  onStatsChange(() => scheduleCheck());
  scheduleCheck(0);
}

/** Your level, XP and badges; updates as stats are recorded. Null until first loaded. */
export function useLevel(): Progress | null {
  const [p, setP] = useState<Progress | null>(latest);
  useEffect(() => {
    listeners.add(setP);
    getStats()
      .then((s) => setP(computeProgress(s)))
      .catch(() => {});
    return () => {
      listeners.delete(setP);
    };
  }, []);
  return p;
}

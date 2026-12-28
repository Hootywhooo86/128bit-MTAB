/**
 * One app-wide audiobook player, so playback keeps going while you browse — and
 * when you close the app.
 *
 * Android tears the app's screens down when you swipe it away, so the player and
 * everything that keeps a book going (next chapter, saving your place, the sleep
 * timer, the lock-screen buttons) live here at module level, outside any screen.
 * The lock-screen controls keep the app alive; reopening it picks the same player
 * back up. React only reads this state (PlayerProvider / usePlayer).
 *
 * A book is a list of files ("chapters"). A single file can also hold its own
 * chapter markers (an .m4b); those are found in the background the first time
 * the file plays, and next/previous then jump between them.
 */
import {
  createAudioPlayer,
  setAudioModeAsync,
  useAudioPlayerStatus,
  type AudioMetadata,
  type AudioPlayer,
  type AudioStatus,
} from 'expo-audio';
import { Asset } from 'expo-asset';
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useSyncExternalStore,
  type ReactNode,
} from 'react';

import { absReportProgress, absResumePoint, isAbsBook } from './audiobookshelf';
import { findCover } from './covers';
import { reportBookProgress } from './tracker-live';
import { onSessionTime, registerSessionProbe, sessionEnd, sessionTick } from './sessions';
import { emitFx } from './fx-events';
import { addListening, getStats, markBookFinished } from './stats';
import { addBookmark as storeBookmark } from './bookmarks';
import { chapterUrl, getDownloadedBooks, localChapterUri, localRangeReader, updateDownloadedBook } from './downloads';
import { httpRangeReader, readMp4Chapters } from './mp4-chapters';
import { onWidgetAction, setWidgetPlayerReady, updateWidget } from './play-widget';
import { readPrefs, usePrefs } from './prefs';
import { addToLibrary, bookFraction, getLibrary, getProgress, getProgressMany, saveProgress } from './storage';
import { askBackgroundPlaybackOnce } from './torrent-device';
import type { Chapter, PlayableBook } from './types';

const SAVE_EVERY_MS = 10_000;
/** Pressing "previous" this far into a chapter restarts it instead of going back. */
const RESTART_THRESHOLD_S = 3;
const MP4_AUDIO = /^(m4b|m4a|mp4|aac)$/i;

export type Sleep = { kind: 'minutes'; at: number; minutes: number } | { kind: 'chapter' } | null;

export type Mark = { title: string; start: number; index: number };

/** Pixel-art artwork for the lock screen when a book has no cover. */
let fallbackArt: string | undefined;
Asset.fromModule(require('../../assets/images/pixel-cover.png'))
  .downloadAsync()
  .then((a) => {
    fallbackArt = a.localUri ?? a.uri;
  })
  .catch(() => {});

/** What the lock screen / notification shows: the chapter, book, author and cover. */
function lockScreenInfo(book: PlayableBook, chapterIndex: number, mark: Mark | null): AudioMetadata {
  const chapter = book.chapters[chapterIndex];
  const marks = chapter?.marks;
  const count = marks?.length ? marks.length : book.chapters.length;
  const n = marks?.length && mark ? mark.index + 1 : chapterIndex + 1;
  const name = mark?.title ?? chapter?.title ?? `Chapter ${n}`;
  return {
    title: name,
    artist: [book.author, `Ch. ${n} of ${count}`].filter(Boolean).join(' · '),
    albumTitle: book.title,
    artworkUrl: book.cover ?? fallbackArt,
  };
}

function currentMark(chapter: Chapter | undefined, position: number): Mark | null {
  const marks = chapter?.marks;
  if (!marks?.length) return null;
  let index = 0;
  for (let i = 0; i < marks.length; i++) if (marks[i].start <= position + 0.25) index = i;
  return { ...marks[index], index };
}

function looksLikeMp4(chapter: Chapter) {
  if (chapter.ext) return MP4_AUDIO.test(chapter.ext);
  if (chapter.ref.type === 'url') return /\.(m4b|m4a|mp4)(\?|$)/i.test(chapter.ref.url);
  return false;
}

// --- The engine (module level: survives the app's screens closing) --------------

type EngineState = {
  book: PlayableBook | null;
  chapterIndex: number;
  loading: boolean;
  error: string | null;
  rate: number;
  sleep: Sleep;
};

let state: EngineState = {
  book: null,
  chapterIndex: 0,
  loading: false,
  error: null,
  rate: 1,
  sleep: null,
};
const listeners = new Set<() => void>();

function update(patch: Partial<EngineState>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};
const snapshot = () => state;

/** Settings the engine needs, copied in from preferences by PlayerProvider. */
const options = { autoNextChapter: true, rateSet: false };

let pendingSeek: number | null = null;
let lastSave = 0;
let finished = false;
/** A book counts as finished at 98%: the last minutes are often credits or an outro. */
const DONE_AT = 0.98;
/** The book whose BOOK COMPLETE has already shown while it plays. */
let celebrated: string | null = null;
let lastTick = 0;
let listenedSeconds = 0;
/** Listening sittings (lib/sessions.ts): when we last looked, and whether it was playing. */
let lastSample = 0;
let lastPlaying = false;
/** When the book was last heard playing (stale TorBox links: see resume). */
let lastPlayingAt = 0;
/** TorBox stream links stop working after a while: past this long paused, fetch a fresh one. */
const STALE_LINK_MS = 30 * 60_000;
/** Right after a resume seek the position is still settling: don't record it yet. */
let settleUntil = 0;
/**
 * Switching chapter or book: until the new file is in, status updates still describe the old
 * one (its position, its end). They must not be saved under the new chapter, or a Next near
 * the end of a chapter reads as "98% of the book" (BOOK COMPLETE, and done on the trackers).
 */
let switchingUntil = 0;
/** A streamed chapter that failed (expired link, dropped connection): reload tries so far. */
let recoverTries = 0;
let recoverTimer: ReturnType<typeof setTimeout> | null = null;
let lastRecoverAt = 0;
/** The last position heard while playing, so a reload picks up right there. */
let lastGood = { key: '', chapter: -1, position: 0 };
const MAX_RECOVER_TRIES = 2;
let lastLockKey = '';
let sleepMark: number | null = null;
let lockScreenOn = false;
let sleepTimer: ReturnType<typeof setTimeout> | null = null;

let audio: AudioPlayer | null = null;

/**
 * Playing, or meant to be: buffering (after a seek, a stall, a new chapter) counts, so Pause
 * pressed then still pauses. `playing` alone is false while buffering.
 */
function wantsToPlay(a: AudioPlayer): boolean {
  try {
    if (a.playing) return true;
    // playWhenReady comes from the expo-audio patch (older builds: buffering counts).
    const ready = (a as unknown as { playWhenReady?: boolean }).playWhenReady;
    return a.isBuffering && (typeof ready === 'boolean' ? ready : true);
  } catch {
    return false;
  }
}

/**
 * Loudness of 16 frequency bands of the book, ~20×/s (Android; see the expo-audio patch).
 * Sampling runs only while someone is listening for it.
 */
export function onAudioLevels(f: (levels: number[]) => void) {
  const a = getAudio();
  try {
    a.setAudioSamplingEnabled(true);
  } catch {
    return () => {};
  }
  const sub = a.addListener('audioSampleUpdate', (s) => f(s.channels[0]?.frames ?? []));
  return () => {
    sub.remove();
    try {
      a.setAudioSamplingEnabled(false);
    } catch {
      // released
    }
  };
}

function getAudio(): AudioPlayer {
  if (audio) return audio;
  audio = createAudioPlayer(null, { updateInterval: 500 });
  setAudioModeAsync({
    playsInSilentMode: true,
    shouldPlayInBackground: true,
    interruptionMode: 'doNotMix',
  }).catch(() => {});
  audio.addListener('playbackStatusUpdate', onStatus);
  // Previous / next chapter buttons on the lock screen and notification.
  type Remote = { addListener(e: 'remoteChapter', fn: (dir: string) => void): { remove(): void } };
  (audio as unknown as Remote).addListener('remoteChapter', (dir) =>
    dir === 'next' ? next() : previous(),
  );
  // Home screen widget buttons.
  onWidgetAction(async (action) => {
    const a = getAudio();
    if (!state.book) {
      await resumeLastBook();
      return;
    }
    if (action === 'toggle') {
      if (wantsToPlay(a)) a.pause();
      else await resume();
      return;
    }
    const prefs = await readPrefs();
    const by = action === 'back' ? -prefs.skipBack : prefs.skipForward;
    a.seekTo(Math.min(Math.max(0, a.currentTime + by), a.duration || Infinity));
  });
  return audio;
}

/** Everything that has to keep happening while a book plays, screen or no screen. */
function onStatus(s: AudioStatus) {
  const p = getAudio();
  const { book, chapterIndex } = state;
  // Resume where we left off once the new chapter has loaded.
  let seekedNow = false;
  if (s.isLoaded && pendingSeek !== null) {
    const to = pendingSeek;
    pendingSeek = null;
    p.seekTo(to);
    settleUntil = Date.now() + 1500;
    seekedNow = true;
  }
  if (!book) {
    setWidgetPlayerReady(false);
    return;
  }
  // The widget can play/pause the player directly only while it holds a playable chapter.
  setWidgetPlayerReady(
    !state.loading && !s.error && (s.playbackState === 'ready' || s.playbackState === 'buffering'),
  );
  // Mid-switch: these updates are about the file being replaced (see switchingUntil).
  if (state.loading || Date.now() < switchingUntil) return;
  if (s.playing) lastPlayingAt = Date.now();
  if (s.isLoaded && s.playing && s.currentTime > 0) {
    lastGood = { key: book.key, chapter: chapterIndex, position: s.currentTime };
    // Playing fine for a while again: a later failure gets its retries afresh.
    if (recoverTries && Date.now() - lastRecoverAt > 60_000) recoverTries = 0;
  }
  // A streamed chapter stopped working (an expired TorBox link, a dropped connection), however
  // it was started (lock screen, headset, after a call): reload it with a fresh link.
  if (s.error || (s.playbackState === 'idle' && Date.now() - lastPlayingAt < 10_000)) {
    recoverStream(book, chapterIndex);
    return;
  }
  if (s.didJustFinish) {
    // The file ended: its last second is where this part of the sitting stopped.
    listenSample({ pos: s.duration || s.currentTime, dur: s.duration });
    onFinish();
    return;
  }
  const chapter = book.chapters[chapterIndex];
  const mark = currentMark(chapter, s.currentTime);

  // Keep the lock screen on the current chapter (in-file chapters included).
  const lockKey = `${book.key}|${chapterIndex}|${mark?.index ?? -1}|${book.cover ?? ''}`;
  if (lockKey !== lastLockKey) {
    lastLockKey = lockKey;
    p.updateLockScreenMetadata(lockScreenInfo(book, chapterIndex, mark));
  }

  // The home screen widget: cover, title, chapter, play/pause.
  updateWidget({
    key: book.key,
    title: book.title,
    subtitle: mark?.title ?? chapter?.title,
    cover: book.cover,
    playing: s.playing,
  }).catch(() => {});

  // Sleep at the end of an in-file chapter: pause as soon as the next marker starts.
  if (state.sleep?.kind === 'chapter' && mark) {
    if (sleepMark === null) sleepMark = mark.index;
    else if (mark.index !== sleepMark) {
      p.pause();
      setSleep(null);
      emitFx({ kind: 'sleep' });
    }
  }

  // Save progress regularly while playing, and when paused.
  const now = Date.now();
  // (Not from the update that just asked for the resume seek: its position is the file's start.)
  if (s.isLoaded && !finished && !seekedNow && (!s.playing || now - lastSave > SAVE_EVERY_MS)) {
    lastSave = now;
    const fraction = bookFraction(book, chapterIndex, s.currentTime, s.duration);
    saveProgress(book.key, {
      chapter: chapterIndex,
      position: s.currentTime,
      fraction,
      finished: false,
    });
    if (isAbsBook(book)) absReportProgress(book, chapterIndex, s.currentTime, false);
    // Every few minutes while listening, and right away when you pause.
    const done = fraction >= DONE_AT;
    reportBookProgress(book, done ? 1 : fraction, done, !s.playing);
    // 98% in: BOOK COMPLETE now, like EPISODE CLEAR at 90% of an episode.
    if (done) bookDone(book, true);
  }

  // Statistics and the timeline: tick time while playing (the fallback), and a look at
  // the position every 10 s, on play/pause, and around jumps (lib/sessions.ts turns
  // positions into real time — ticks alone miss everything played with the screen off).
  if (s.playing) {
    if (lastTick) listenedSeconds += Math.min(5, (now - lastTick) / 1000);
    lastTick = now;
  } else {
    lastTick = 0;
  }
  if (s.isLoaded && pendingSeek === null && now >= settleUntil) {
    if (s.playing !== lastPlaying || (s.playing && now - lastSample >= 10_000)) {
      listenSample({ pos: s.currentTime, dur: s.duration, playing: s.playing });
    }
  }
}

/** Reloads the current streamed chapter at the last good spot, a couple of times, with a pause between. */
function recoverStream(book: PlayableBook, chapterIndex: number) {
  const chapter = book.chapters[chapterIndex];
  if (!chapter || recoverTimer || recoverTries >= MAX_RECOVER_TRIES) return;
  // A downloaded file won't get better by reloading it.
  if (localChapterUri(book.key, chapter)) return;
  recoverTries++;
  lastRecoverAt = Date.now();
  const at = lastGood.key === book.key && lastGood.chapter === chapterIndex ? lastGood.position : 0;
  recoverTimer = setTimeout(
    () => {
      recoverTimer = null;
      if (state.book?.key !== book.key || state.chapterIndex !== chapterIndex || state.loading) return;
      loadChapter(state.book, chapterIndex, at, true, true, true);
    },
    recoverTries === 1 ? 1500 : 5000,
  );
}

/** Saves where the current book is, before something replaces it. */
function saveCurrentSpot() {
  const { book, chapterIndex } = state;
  if (!book || !audio || finished || state.loading || Date.now() < switchingUntil) return;
  try {
    if (!audio.isLoaded) return;
    const position = audio.currentTime;
    const fraction = bookFraction(book, chapterIndex, position, audio.duration);
    // Never "finished" from here: that's for the real end (onStatus / onFinish).
    if (fraction >= DONE_AT) return;
    saveProgress(book.key, { chapter: chapterIndex, position, fraction, finished: false });
    if (isAbsBook(book)) absReportProgress(book, chapterIndex, position, false);
  } catch {
    // released
  }
}

/** Book details for the stats, by key (a sitting can end after you switched books). */
const listenedBooks = new Map<string, { key: string; title: string; author?: string }>();
/** Fractions of a second waiting to be added to the stats. */
const pendingStats = new Map<string, number>();

/** Where the book is now → the listening sitting (and so the stats, via onSessionTime). */
function listenSample(
  extra: { pos?: number; dur?: number; playing?: boolean; jumped?: boolean; finished?: boolean } = {},
) {
  const { book, chapterIndex, rate } = state;
  if (!book) return;
  const p = getAudio();
  let pos = extra.pos;
  let dur = extra.dur;
  try {
    pos ??= p.currentTime;
    dur ??= p.duration;
  } catch {
    // released
  }
  listenedBooks.set(book.key, { key: book.key, title: book.title, author: book.author });
  sessionTick(book.key, 'listen.session', { title: book.title, author: book.author, poster: book.cover }, {
    seconds: listenedSeconds,
    pct: pos != null ? bookFraction(book, chapterIndex, pos, dur ?? 0) * 100 : undefined,
    pos,
    ch: chapterIndex,
    dur,
    rate,
    playing: extra.playing ?? true,
    jumped: extra.jumped,
    finished: extra.finished,
  });
  listenedSeconds = 0;
  lastSample = Date.now();
  lastPlaying = extra.playing ?? true;
}

/** About to seek or switch chapters: record where we were, and start fresh after. */
function markJump() {
  const { book } = state;
  if (!book) return;
  let playing = false;
  try {
    if (!getAudio().isLoaded) return;
    playing = getAudio().playing;
  } catch {
    return;
  }
  listenSample({ playing, jumped: true });
  // Look again as soon as the new position is in.
  lastSample = 0;
  settleUntil = Date.now() + 1500;
}

// Play's "time listened" gets exactly what the timeline sittings get.
onSessionTime('listen.session', (key, seconds) => {
  const b = listenedBooks.get(key) ?? (state.book?.key === key ? state.book : null);
  if (!b) return;
  const total = (pendingStats.get(key) ?? 0) + seconds;
  const whole = Math.floor(total);
  pendingStats.set(key, total - whole);
  if (whole > 0) addListening(b, whole);
});

// When a timer fires late (screen was off) or the app comes back: where is the book now?
registerSessionProbe('listen.session', (key) => {
  const { book, chapterIndex, rate } = state;
  if (!book || book.key !== key || !audio) return null;
  try {
    if (!audio.isLoaded) return null;
    return { pos: audio.currentTime, ch: chapterIndex, dur: audio.duration, playing: audio.playing, rate };
  } catch {
    return null;
  }
});

/** A file ended: stop for the sleep timer, go to the next one, or finish the book. */
function onFinish() {
  const { book, chapterIndex } = state;
  if (!book) return;
  if (state.sleep?.kind === 'chapter') {
    setSleep(null);
    emitFx({ kind: 'sleep' });
    return;
  }
  if (chapterIndex + 1 < book.chapters.length) {
    if (options.autoNextChapter) loadChapter(book, chapterIndex + 1, 0, true, true);
    return;
  }
  finished = true;
  saveProgress(book.key, { chapter: 0, position: 0, fraction: 1, finished: true });
  if (isAbsBook(book)) absReportProgress(book, chapterIndex, getAudio().duration, true);
  reportBookProgress(book, 1, true);
  const end = getAudio().duration;
  listenSample({ pos: end, dur: end, playing: false, finished: true });
  sessionEnd(book.key);
  bookDone(book, false);
}

/**
 * "BOOK COMPLETE!" with how many you've finished in all, once per book while it plays.
 * At 98% (`early`) only for a book not finished before, so a re-listen pops at the real end.
 */
function bookDone(book: PlayableBook, early: boolean) {
  if (celebrated === book.key) return;
  celebrated = book.key;
  getStats()
    .then((before) => (early && before.books[book.key]?.finished ? null : markBookFinished(book).then(getStats)))
    .then((s) => {
      if (!s) return;
      emitFx({
        kind: 'bookComplete',
        title: book.title,
        cover: book.cover,
        count: Object.values(s.books).filter((b) => b.finished).length,
      });
    })
    .catch(() => {});
}

/** Looks for chapter markers inside an .m4b-style file once, and remembers them. */
async function detectMarks(target: PlayableBook, index: number, uri: string) {
  const chapter = target.chapters[index];
  if (!chapter || chapter.marksChecked || !looksLikeMp4(chapter)) return;
  let marks: Chapter['marks'] = [];
  try {
    const reader = localChapterUri(target.key, chapter)
      ? localRangeReader(target.key, chapter)
      : httpRangeReader(uri);
    marks = await readMp4Chapters(reader);
  } catch {
    // No markers (or the server can't do ranges): carry on without them.
  }
  const updated: PlayableBook = {
    ...target,
    chapters: target.chapters.map((c, i) =>
      i === index ? { ...c, marks: marks.length > 1 ? marks : undefined, marksChecked: true } : c,
    ),
  };
  if (state.book?.key === updated.key) update({ book: updated });
  addToLibrary(updated);
  updateDownloadedBook(updated);
}

async function loadChapter(
  target: PlayableBook,
  index: number,
  startAt = 0,
  autoPlay = true,
  auto = false,
  /** A reload after a failure (recoverStream): keeps its retry count. */
  recovery = false,
) {
  const chapter = target.chapters[index];
  if (!chapter) {
    if (state.loading) update({ loading: false });
    return;
  }
  const p = getAudio();
  // You picked another chapter (not the next one playing on): a jump, not listening.
  if (!auto && state.book?.key === target.key) markJump();
  if (!recovery) recoverTries = 0;
  if (recoverTimer) {
    clearTimeout(recoverTimer);
    recoverTimer = null;
  }
  update({ loading: true, error: null, chapterIndex: index });
  try {
    const uri = await chapterUrl(target.key, chapter);
    pendingSeek = startAt > 0 ? startAt : null;
    // Updates already on their way still describe the old file: ignore them for a moment.
    switchingUntil = Date.now() + 1500;
    p.replace({ uri });
    // A fresh link (see resume).
    lastPlayingAt = Date.now();
    p.setPlaybackRate(state.rate);
    // Opening a book from the library just shows where you are; it plays when you tap Play.
    if (autoPlay) p.play();
    lastLockKey = '';
    // Set up the lock screen / notification once. Doing it again (new book or chapter) makes
    // expo-audio rebuild its media session without staying a foreground service, and Android
    // then stops the app in the background a few minutes later. After that, only update it.
    if (!lockScreenOn) {
      lockScreenOn = true;
      p.setActiveForLockScreen(true, lockScreenInfo(target, index, null), {
        showSeekForward: true,
        showSeekBackward: true,
      });
    } else {
      p.updateLockScreenMetadata(lockScreenInfo(target, index, null));
    }
    finished = false;
    saveProgress(target.key, {
      chapter: index,
      position: startAt,
      fraction: bookFraction(target, index, startAt, 0),
      finished: false,
    });
    detectMarks(target, index, uri);
  } catch (e) {
    update({ error: e instanceof Error ? e.message : String(e) });
  } finally {
    update({ loading: false });
  }
}

async function playBook(nextBook: PlayableBook, chapter?: number, autoPlay = true) {
  if (autoPlay) askBackgroundPlaybackOnce().catch(() => {});
  // Keep the exact spot of what was playing (saves only run every 10 s), and stop it while the
  // new book's place and link are looked up.
  saveCurrentSpot();
  if (state.book && state.book.key !== nextBook.key && audio) {
    try {
      if (wantsToPlay(audio)) audio.pause();
    } catch {
      // released
    }
  }
  // No cover (e.g. a TorBox download)? Find one, for the app and the lock screen.
  // Looked up alongside, so playing never waits on it (the widget's Play used to).
  if (!nextBook.cover) {
    const key = nextBook.key;
    findCover(nextBook.title, nextBook.author)
      .then((cover) => {
        if (!cover || state.book?.key !== key) return;
        const withCover = { ...state.book, cover };
        update({ book: withCover });
        addToLibrary(withCover);
      })
      .catch(() => {});
  }
  // loading until loadChapter is done: the old file's updates must not be saved as this book's.
  update({ book: nextBook, loading: true });
  addToLibrary(nextBook);
  if (chapter !== undefined) return loadChapter(nextBook, chapter, 0, autoPlay);
  const saved = await getProgress(nextBook.key).catch(() => null);
  let index = saved && saved.chapter < nextBook.chapters.length ? saved.chapter : 0;
  let position = saved?.position ?? 0;
  // Audiobookshelf keeps its own position (e.g. from its web player); use it if newer.
  if (isAbsBook(nextBook)) {
    const remote = await absResumePoint(nextBook).catch(() => null);
    if (remote && (!saved || remote.updatedAt > saved.updatedAt)) {
      index = remote.chapter;
      position = remote.position;
    }
  }
  return loadChapter(nextBook, index, position, autoPlay);
}

/**
 * Play from where you are. After a long pause a streamed (TorBox) chapter's link has usually
 * expired and the player would sit there loading, so the chapter reloads with a fresh link at
 * the same spot. Nothing loaded yet: the last book.
 */
async function resume() {
  const a = getAudio();
  const { book, chapterIndex } = state;
  if (!book) return void (await resumeLastBook());
  const chapter = book.chapters[chapterIndex];
  const streamed = !!chapter && chapter.ref.type === 'torbox' && !localChapterUri(book.key, chapter);
  // Nothing playable in the player (a failed or never-loaded file): load the chapter again.
  const dead = !a.isLoaded && !a.isBuffering && !state.loading;
  if (dead || (streamed && (!a.isLoaded || Date.now() - lastPlayingAt > STALE_LINK_MS))) {
    let at = a.currentTime;
    if (!(at > 0)) {
      if (lastGood.key === book.key && lastGood.chapter === chapterIndex) at = lastGood.position;
      else {
        const saved = await getProgress(book.key).catch(() => null);
        if (saved && saved.chapter === chapterIndex) at = saved.position;
      }
    }
    return loadChapter(book, chapterIndex, at, true, true);
  }
  a.play();
}

/** The widget's play with nothing loaded: the book you listened to most recently, from your spot. */
export async function resumeLastBook(key?: string) {
  const books = [...(await getLibrary()), ...(await getDownloadedBooks().catch(() => []))];
  let book = key ? books.find((b) => b.key === key) : undefined;
  if (!book) {
    const progress = await getProgressMany(books.map((b) => b.key));
    book = books
      .filter((b) => progress[b.key] && !progress[b.key].finished)
      .sort((a, b) => progress[b.key].updatedAt - progress[a.key].updatedAt)[0];
  }
  if (book) await playBook(book);
  return !!book;
}

/** Opens a book at your saved spot without playing (already open? leaves it as it is). */
async function openBook(nextBook: PlayableBook) {
  if (state.book?.key === nextBook.key && getAudio().isLoaded) return;
  return playBook(nextBook, undefined, false);
}

async function jumpTo(index: number, position: number) {
  const { book, chapterIndex } = state;
  if (!book) return;
  const p = getAudio();
  if (index === chapterIndex && p.isLoaded) {
    markJump();
    p.seekTo(position);
    if (!p.playing) p.play();
  } else {
    await loadChapter(book, index, position);
  }
}

function next() {
  const { book, chapterIndex } = state;
  if (!book) return;
  const p = getAudio();
  const marks = book.chapters[chapterIndex]?.marks ?? [];
  const mark = currentMark(book.chapters[chapterIndex], p.currentTime);
  if (mark && mark.index + 1 < marks.length) {
    markJump();
    p.seekTo(marks[mark.index + 1].start);
  }
  else if (chapterIndex + 1 < book.chapters.length) loadChapter(book, chapterIndex + 1);
}

// Like a CD player: restart the current chapter, or go back one if you're at its start.
function previous() {
  const { book, chapterIndex } = state;
  if (!book) return;
  const p = getAudio();
  const marks = book.chapters[chapterIndex]?.marks ?? [];
  const mark = currentMark(book.chapters[chapterIndex], p.currentTime);
  const chapterStart = mark?.start ?? 0;
  if (p.isLoaded) markJump();
  if (p.currentTime - chapterStart > RESTART_THRESHOLD_S) p.seekTo(chapterStart);
  else if (mark && mark.index > 0) p.seekTo(marks[mark.index - 1].start);
  else if (chapterIndex > 0) loadChapter(book, chapterIndex - 1);
  else p.seekTo(0);
}

/** The sleep timer turns the book down over its last seconds instead of cutting it off. */
const SLEEP_FADE_MS = 10_000;
let fadeTimer: ReturnType<typeof setInterval> | null = null;
/** The volume before the fade, put back once paused (or when the timer is changed). */
let fadeFrom: number | null = null;

function stopFade() {
  if (fadeTimer) clearInterval(fadeTimer);
  fadeTimer = null;
  if (fadeFrom !== null) {
    try {
      getAudio().volume = fadeFrom;
    } catch {
      // released
    }
    fadeFrom = null;
  }
}

function sleepNow() {
  getAudio().pause();
  setSleep(null);
  emitFx({ kind: 'sleep' });
}

function startFade() {
  const a = getAudio();
  let from = 1;
  try {
    from = a.volume;
  } catch {
    // keep 1
  }
  fadeFrom = from;
  const start = Date.now();
  fadeTimer = setInterval(() => {
    const t = (Date.now() - start) / SLEEP_FADE_MS;
    if (t >= 1) return sleepNow();
    try {
      a.volume = from * (1 - t);
    } catch {
      // released
    }
  }, 250);
}

function setSleep(sleep: Sleep) {
  if (sleepTimer) clearTimeout(sleepTimer);
  sleepTimer = null;
  stopFade();
  sleepMark = null;
  if (sleep?.kind === 'minutes') {
    sleepTimer = setTimeout(
      () => {
        sleepTimer = null;
        startFade();
      },
      Math.max(0, sleep.at - Date.now() - SLEEP_FADE_MS),
    );
  }
  update({ sleep });
}

function setRate(rate: number) {
  update({ rate });
  getAudio().setPlaybackRate(rate);
}

// --- React ----------------------------------------------------------------------

type PlayerContextValue = {
  book: PlayableBook | null;
  chapterIndex: number;
  /** The in-file chapter being played, when the file has markers. */
  mark: Mark | null;
  playing: boolean;
  loading: boolean;
  error: string | null;
  rate: number;
  sleep: Sleep;
  playBook: (book: PlayableBook, chapter?: number) => Promise<void>;
  /** Loads a book at your saved spot, paused (play with the Play button). */
  openBook: (book: PlayableBook) => Promise<void>;
  playChapter: (index: number) => Promise<void>;
  jumpTo: (chapter: number, position: number) => Promise<void>;
  next: () => void;
  previous: () => void;
  hasNext: boolean;
  hasPrevious: boolean;
  toggle: () => void;
  pause: () => void;
  seekTo: (seconds: number) => void;
  seekBy: (seconds: number) => void;
  setRate: (rate: number) => void;
  setSleep: (sleep: Sleep) => void;
  addBookmark: (note?: string) => Promise<void>;
};

const PlayerContext = createContext<PlayerContextValue | null>(null);

export function usePlayer() {
  const ctx = useContext(PlayerContext);
  if (!ctx) throw new Error('usePlayer must be used inside <PlayerProvider>');
  return ctx;
}

type PlayerClock = { position: number; duration: number };
const ClockContext = createContext<PlayerClock>({ position: 0, duration: 0 });

/**
 * Where the book is, in seconds: changes twice a second while it plays, so only small parts
 * that show the time should use it (everything else is in usePlayer, which stays put).
 */
export const usePlayerClock = () => useContext(ClockContext);

/** The time through what the bar shows: the in-file chapter when the file has markers, else the file. */
export function useChapterClock() {
  const { book, chapterIndex, mark } = usePlayer();
  const { position, duration } = usePlayerClock();
  const start = mark?.start ?? 0;
  const end = mark ? (book?.chapters[chapterIndex]?.marks?.[mark.index + 1]?.start ?? duration) : duration;
  const length = Math.max(0, end - start);
  const at = Math.max(0, position - start);
  return { start, length, at, left: Math.max(0, length - at), fraction: length ? Math.min(1, at / length) : 0 };
}

export function PlayerProvider({ children }: { children: ReactNode }) {
  const player = getAudio();
  const status = useAudioPlayerStatus(player);
  const engine = useSyncExternalStore(subscribe, snapshot, snapshot);
  const { prefs } = usePrefs();

  // Preferences the engine uses while no screen is open.
  useEffect(() => {
    options.autoNextChapter = prefs.autoNextChapter;
    if (!options.rateSet) {
      options.rateSet = true;
      if (!state.book) update({ rate: prefs.defaultRate });
    }
  }, [prefs.autoNextChapter, prefs.defaultRate]);

  const { book, chapterIndex } = engine;
  const chapter = book?.chapters[chapterIndex];
  const markIndex = currentMark(chapter, status.currentTime)?.index ?? -1;
  const { playing } = status;
  const loading = engine.loading || (status.isBuffering && !status.playing);
  const error = engine.error ?? status.error ?? null;
  const { rate, sleep } = engine;

  // Only rebuilt when something other than the time changes: the ticks go to ClockContext.
  const value = useMemo<PlayerContextValue>(() => {
    const marks = book?.chapters[chapterIndex]?.marks ?? [];
    const mark = marks[markIndex] ? { ...marks[markIndex], index: markIndex } : null;
    return {
    book,
    chapterIndex,
    mark,
    playing,
    loading,
    error,
    rate,
    sleep,
    playBook,
    openBook,
    playChapter: async (index: number) => {
      if (state.book) await loadChapter(state.book, index);
    },
    jumpTo,
    next,
    previous,
    hasNext: !!book && ((!!mark && mark.index + 1 < marks.length) || chapterIndex + 1 < book.chapters.length),
    hasPrevious: !!book,
    toggle: () => (wantsToPlay(player) ? player.pause() : void resume()),
    pause: () => player.pause(),
    seekTo: (s) => {
      markJump();
      player.seekTo(Math.max(0, s));
    },
    seekBy: (s) => {
      markJump();
      player.seekTo(Math.min(Math.max(0, player.currentTime + s), player.duration || Infinity));
    },
    setRate,
    setSleep,
    addBookmark: async (note?: string) => {
      if (!book) return;
      await storeBookmark(book.key, {
        chapter: chapterIndex,
        position: player.currentTime,
        label: mark?.title ?? book.chapters[chapterIndex]?.title ?? `Chapter ${chapterIndex + 1}`,
        note: note?.trim() || undefined,
      });
    },
    };
  }, [book, chapterIndex, markIndex, playing, loading, error, rate, sleep, player]);

  const { currentTime: position, duration } = status;
  const clock = useMemo(() => ({ position, duration }), [position, duration]);

  return (
    <PlayerContext.Provider value={value}>
      <ClockContext.Provider value={clock}>{children}</ClockContext.Provider>
    </PlayerContext.Provider>
  );
}

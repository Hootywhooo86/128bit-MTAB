import Ionicons from '@/components/pixel-icons';
import { useEvent } from 'expo';
import { router, Stack } from 'expo-router';
import {
  useVideoPlayer,
  VideoView,
  type AudioTrack,
  type SubtitleTrack,
  type VideoPlayer,
  type VideoSource,
} from 'expo-video';
import { Image } from 'expo-image';
import { useKeepAwake } from 'expo-keep-awake';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, BackHandler, Platform, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { TrackSheet, type SubtitleChoice } from '@/components/track-sheet';
import { EmptyState } from '@/components/ui';
import { PixelFont, PixelFontBold, Spacing, makeStyles, tvFont, useColors } from '@/constants/theme';
import { IS_TV } from '@/constants/tv';
import { usePlayer } from '@/lib/player';
import { usePrefs } from '@/lib/prefs';
import {
  cueAt,
  fetchAddonSubtitles,
  findPreferred,
  languageName,
  loadSubtitle,
  sortSubtitles,
  type AddonSubtitle,
  type Cue,
} from '@/lib/subtitles';
import { MANUAL_SKIP_S, MANUAL_WINDOW_S, getSegments, type Segment } from '@/lib/skip';
import { addWatching, markWatched, type WatchKind } from '@/lib/stats';
import { watchedDetails } from '@/lib/family';
import { simklScrobble } from '@/lib/simkl';
import { reportWatchProgress } from '@/lib/tracker-live';
import { sessionEnd, sessionTick } from '@/lib/sessions';
import { scrobble } from '@/lib/trakt';
import { episodeFinished } from '@/lib/trakt-library';
import { keepNextEpisodes } from '@/lib/keep-next';
import { PixelBurst, PixelSpinner } from '@/components/fx';
import { rememberFailed, rememberLiked } from '@/lib/stream-memory';
import { getVideoDownload } from '@/lib/video-downloads';
import {
  checkTorboxStream,
  getNowWatching,
  getWatchProgress,
  isAnime,
  nextEpisode,
  pickNextStream,
  resolveStream,
  saveWatchProgress,
  streamsRoute,
  WATCHED_AT,
  type NextPick,
  type StreamResult,
  type WatchItem,
} from '@/lib/video';
import { Pressable } from '@/components/focusable';
import { ScoreBug } from '@/components/score-bug';
import { createClock, useClock, type Clock } from '@/lib/video-clock';
import { SPORT_TYPES } from '@/lib/addons';

const SAVE_EVERY_S = 10;
type NextButtonPlayer = {
  nextAvailable: boolean;
  addListener?: (event: 'nextPress', f: () => void) => { remove(): void };
};

/** False if the player is gone. (Module-level: React state rules don't allow it in effects.) */
function setNextButton(player: unknown, on: boolean) {
  try {
    (player as NextButtonPlayer).nextAvailable = on;
    return true;
  } catch {
    return false;
  }
}

/** Show "Next episode" this many seconds before the end. */
const NEXT_WINDOW_S = 45;
/** How long the top bar stays up after a video starts. */
const TOP_BAR_MS = 4000;
const SUB_SIZES = { small: 16, medium: 20, large: 26 };

const toSource = (item: WatchItem): VideoSource => ({
  uri: item.uri,
  headers: item.headers,
  contentType: /\.m3u8(\?|$)/i.test(item.uri) ? 'hls' : 'auto',
  metadata: { title: item.title, artist: item.subtitle, artwork: item.poster },
});

// Track switching mutates the native player; kept outside the component for the React Compiler.
function setSubtitleTrack(player: VideoPlayer, track: SubtitleTrack | null) {
  player.subtitleTrack = track;
}

function setAudioTrack(player: VideoPlayer, track: AudioTrack) {
  player.audioTrack = track;
}

function setUpdateInterval(player: VideoPlayer, seconds: number) {
  try {
    player.timeUpdateEventInterval = seconds;
  } catch {
    // Released.
  }
}

function seekTo(player: VideoPlayer, t: number) {
  try {
    player.currentTime = t;
  } catch {
    // Released.
  }
}

/** A released player throws on every read; treat that as "unknown". */
function safeDuration(player: VideoPlayer) {
  try {
    return Number.isFinite(player.duration) ? player.duration : 0;
  } catch {
    return 0;
  }
}

const isEnglish = (t: { language?: string | null; label?: string | null }) =>
  /^en(g|-|_|$)/i.test(t.language ?? '') || /\b(english|eng)\b/i.test(t.label ?? '');

/** Best English subtitle track: full dialogue before "signs & songs" / forced tracks. */
function englishSubtitle(tracks: SubtitleTrack[]) {
  const en = tracks.filter(isEnglish);
  return en.find((t) => !/sign|song|forced/i.test(t.label ?? '')) ?? en[0];
}

type NextState =
  | { status: 'idle' }
  | { status: 'loading'; label: string }
  | { status: 'downloading'; label: string; progress: number }
  | { status: 'error'; message: string };

/** Full-screen video player for movies, episodes and live channels. */
export default function WatchScreen() {
  const Colors = useColors();
  const styles = useStyles();
  const [item, setItem] = useState<WatchItem | null>(getNowWatching);
  const [inPip, setInPip] = useState(false);
  // In picture-in-picture the screen is paused (Android: "background"). The window can open
  // without its start event (the PiP button's fallback), so that counts as small-window too;
  // back in the app, it's over whatever the events said.
  const [appActive, setAppActive] = useState(() => AppState.currentState === 'active');
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      setAppActive(s === 'active');
      if (s === 'active') setInPip(false);
    });
    return () => sub.remove();
  }, []);
  // "EPISODE CLEAR!": a pixel burst when you pass 90% of an episode or movie.
  const [cleared, setCleared] = useState(0);
  useEffect(() => {
    if (!cleared) return;
    const t = setTimeout(() => setCleared(0), 2600);
    return () => clearTimeout(t);
  }, [cleared]);
  const audio = usePlayer();
  const { prefs } = usePrefs();

  // The player is made once, from the first video; Next episode / channel up-down swap the
  // video in it (replaceAsync). Feeding it each new item's source would tear it down and build
  // another (a double load, a burst of the old sound, picture-in-picture lost).
  const [firstSource] = useState(() => (item ? toSource(item) : null));
  const player = useVideoPlayer(firstSource, (p) => {
    // Once a second is enough for the clock, Skip intro and Next episode; addon subtitles ask
    // for 4×/s below (each update redraws the screen).
    p.timeUpdateEventInterval = 1;
    p.showNowPlayingNotification = true;
    // Start as soon as a couple of seconds are buffered instead of waiting for more.
    p.bufferOptions = {
      minBufferForPlayback: 2,
      preferredForwardBufferDuration: 30,
      waitsToMinimizeStalling: false,
    };
    p.play();
  });

  // Video needs the screen: keep it on while watching. (Only audiobooks play with it off.)
  useKeepAwake();

  // Android back (button or swipe from the edge) leaves the player, back to the episodes.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      try {
        player.pause();
      } catch {
        // Already released.
      }
      if (router.canGoBack()) router.back();
      else router.replace('/');
      return true;
    });
    return () => sub.remove();
  }, [player]);

  const { status, error } = useEvent(player, 'statusChange', { status: player.status });
  // Time ticks go here, not into this screen's state: see lib/video-clock.ts.
  const [clock] = useState(createClock);
  const resumedFor = useRef<string | null>(null);
  // Last known position/length. Leaving the screen releases the player before the
  // cleanups below run, and reading a released player throws (that crashed the app on
  // back), so the cleanups use these instead.
  const known = useRef({ time: 0, duration: 0 });
  // Swapping to another video (next episode, another channel): from just before the swap until
  // the new item's effects are set up, the clock belongs to the new video, but the old item's
  // cleanups (save, Trakt, Tracker, stats) still need the old one's position. Frozen meanwhile.
  const switching = useRef(false);
  useEffect(() => {
    const sub = player.addListener('timeUpdate', ({ currentTime: t }) => {
      if (switching.current) return;
      const d = safeDuration(player);
      known.current = { time: t, duration: d || known.current.duration };
      clock.set({ t, d });
    });
    return () => sub.remove();
  }, [player, clock]);
  const lastSaved = useRef(0);
  // A new item: its own clock from here (the old item's cleanups have run by now).
  useEffect(() => {
    if (!switching.current) return;
    switching.current = false;
    known.current = { time: 0, duration: 0 };
    clock.set({ t: 0, d: 0 });
    lastSaved.current = 0;
  }, [item, clock]);
  /** Before swapping the video: the old one's exact spot, then the clock stops for it. */
  const freezeForSwitch = useCallback(() => {
    try {
      known.current = { time: player.currentTime, duration: safeDuration(player) || known.current.duration };
    } catch {
      // released: keep the last known spot
    }
    switching.current = true;
  }, [player]);

  // --- Tracks & subtitles ---
  const [sheetOpen, setSheetOpen] = useState(false);
  const [addonSubs, setAddonSubs] = useState<AddonSubtitle[]>([]);
  const [subtitle, setSubtitle] = useState<SubtitleChoice>({ kind: 'off' });
  const [cues, setCues] = useState<Cue[]>([]);
  const [delay, setDelay] = useState(0);
  const [subError, setSubError] = useState<string | null>(null);
  // Addon subtitles need the clock 4×/s to line up; otherwise once a second saves redraws.
  const fineClock = subtitle.kind === 'addon';
  useEffect(() => setUpdateInterval(player, fineClock ? 0.25 : 1), [player, fineClock]);
  const { availableSubtitleTracks } = useEvent(player, 'availableSubtitleTracksChange', {
    availableSubtitleTracks: [],
  });
  const { availableAudioTracks } = useEvent(player, 'availableAudioTracksChange', {
    availableAudioTracks: [],
  });

  // Show the poster until the picture actually starts (not just "ready").
  const [startedFor, setStartedFor] = useState<string | null>(null);
  const startedKey = item?.key;
  useEffect(() => {
    const sub = player.addListener('playingChange', ({ isPlaying }) => {
      if (isPlaying && startedKey) setStartedFor(startedKey);
    });
    return () => sub.remove();
  }, [player, startedKey]);

  // From Continue watching: if the saved stream errors or hasn't started in 30 s, go to
  // the stream picker for this episode instead.
  const fallbackFor = item?.fallback ? item : null;
  const started = startedFor === item?.key;

  // The top bar (back, title, CC) gets out of the way while the video plays: it shows while
  // loading, for a few seconds after the start, when paused (tap the video, then pause), and
  // in menus.
  const { isPlaying } = useEvent(player, 'playingChange', { isPlaying: player.playing });
  const [quietFor, setQuietFor] = useState<string | null>(null);
  useEffect(() => {
    if (!started || !item) return;
    const key = item.key;
    const t = setTimeout(() => setQuietFor(key), TOP_BAR_MS);
    return () => clearTimeout(t);
  }, [started, item]);
  const topBar =
    Platform.OS === 'web' || !started || quietFor !== item?.key || !isPlaying || sheetOpen;
  const failed = status === 'error';
  useEffect(() => {
    if (!fallbackFor || started) return;
    const go = () => {
      try {
        player.pause();
      } catch {
        // Already released.
      }
      router.replace(streamsRoute(fallbackFor));
    };
    if (failed) {
      go();
      return;
    }
    const t = setTimeout(go, 30_000);
    return () => clearTimeout(t);
  }, [fallbackFor, started, failed, player]);

  // Stream memory: a stream that errors is hidden next time; one that plays for a minute
  // is what this show prefers from now on (release group, quality, addon).
  const memStream = item?.live ? undefined : item?.stream;
  const memAddon = item?.source?.addonId;
  const memKey = item?.key;
  useEffect(() => {
    if (failed && memStream) rememberFailed(memStream).catch(() => {});
  }, [failed, memStream]);
  useEffect(() => {
    if (!started || !memStream || !memAddon || !memKey) return;
    const t = setTimeout(() => rememberLiked(memKey, memStream, memAddon).catch(() => {}), 60_000);
    return () => clearTimeout(t);
  }, [started, memStream, memAddon, memKey]);

  // Keep the next few episodes downloaded (Settings → Playback), once this one is playing.
  const keepNext = prefs.keepNextEpisodes;
  useEffect(() => {
    if (started && item && keepNext) keepNextEpisodes(item, keepNext).catch(() => {});
    // Once per episode.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [started, item?.key, keepNext]);

  // --- Skip intro ---
  const [segments, setSegments] = useState<{ key: string; list: Segment[] } | null>(null);
  const skippedFor = useRef<string | null>(null);
  const segKey = item && !item.live && item.link?.type !== 'movie' ? item.key : null;
  const segLink = item?.link;
  const segReady = status === 'readyToPlay';
  useEffect(() => {
    if (!segKey || !segReady) return;
    let cancelled = false;
    (async () => {
      const anime = await isAnime(segLink).catch(() => false);
      const list = await getSegments(segKey, anime, known.current.duration);
      if (!cancelled) setSegments({ key: segKey, list });
    })();
    return () => {
      cancelled = true;
    };
  }, [segKey, segLink, segReady]);
  const skipList = segments && segments.key === segKey ? segments.list : null;
  const segIndex = useClock(clock, ({ t }) =>
    skipList ? skipList.findIndex((s) => s.kind !== 'outro' && t >= s.start - 0.5 && t < s.end - 2) : -1,
  );
  const inSegment = segIndex >= 0 ? skipList?.[segIndex] : undefined;
  const canSkipByHand = !!segKey && skipList !== null && !skipList.some((s) => s.kind === 'intro');
  const manualSkip = useClock(clock, ({ t }) => canSkipByHand && t > 2 && t < MANUAL_WINDOW_S);
  const skipTo = useCallback((t: number) => seekTo(player, t), [player]);
  // Auto-skip (Settings → Playback): once per segment.
  const autoSkip = prefs.autoSkipIntro && inSegment ? `${segKey}:${inSegment.start}` : null;
  useEffect(() => {
    if (!autoSkip || !inSegment || skippedFor.current === autoSkip) return;
    skippedFor.current = autoSkip;
    skipTo(inSegment.end);
  }, [autoSkip, inSegment, skipTo]);

  // English first (Settings → Playback, on by default): the English audio track when the
  // video has one, and English subtitles on whenever there are any — for every video.
  const englishFirst = prefs.englishFirst;
  // Subtitles only turn on by themselves for what Settings → Playback says (anime only by
  // default; shows and movies start without). null until we know whether this is anime.
  const [animeFor, setAnimeFor] = useState<{ key: string; anime: boolean } | null>(null);
  const subsKey = item?.live ? undefined : item?.key;
  const subsLink = item?.link;
  useEffect(() => {
    if (!subsKey) return;
    let cancelled = false;
    isAnime(subsLink)
      .catch(() => false)
      .then((anime) => !cancelled && setAnimeFor({ key: subsKey, anime }));
    return () => {
      cancelled = true;
    };
  }, [subsKey, subsLink]);
  // Subtitles you turned on yourself stay on for the next episode (and off stays off).
  const [carrySubs, setCarrySubs] = useState(false);
  const subsWanted: boolean | null = carrySubs
    ? true
    : prefs.subtitlesFor === 'off'
      ? false
      : prefs.subtitlesFor === 'all'
        ? true
        : animeFor && animeFor.key === subsKey
          ? animeFor.anime
          : null;
  const userPickedSubs = useRef(false);
  const audioSetFor = useRef<string | null>(null);
  const subsSetFor = useRef<string | null>(null);

  // --- Next episode ---
  const [next, setNext] = useState<NextState>({ status: 'idle' });
  const nextTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const upNext = item ? nextEpisode(item) : undefined;

  // Three quarters through an episode, find the next one's stream in the background, so Next (and
  // autoplay) starts it straight away instead of searching your addons then.
  const nextPick = useRef<{ id: string; at: number; pick: Promise<NextPick | null> } | null>(null);
  const upNextId = upNext?.id;
  const itemSource = item?.source;
  const isLive = !!item?.live;
  const mostlyDone = useClock(clock, ({ t, d }) => d > 0 && t / d >= 0.75);
  const nearEnd = useClock(clock, ({ t, d }) => !!upNextId && d > 0 && d - t < NEXT_WINDOW_S);
  useEffect(() => {
    if (!mostlyDone || isLive || !upNextId || nextPick.current?.id === upNextId) return;
    const pick = pickNextStream(upNextId, itemSource);
    pick.catch(() => {});
    nextPick.current = { id: upNextId, at: Date.now(), pick };
  }, [mostlyDone, upNextId, itemSource, isLive]);

  // No audiobook over a video: pause it on open, and again if it starts (or finishes
  // loading) while you watch.
  const { playing: bookPlaying, pause: pauseBook } = audio;
  useEffect(() => {
    if (bookPlaying) pauseBook();
  }, [bookPlaying, pauseBook]);

  // Resume where you left off (not for live TV).
  useEffect(() => {
    if (!item || item.live || !prefs.resumeVideos || status !== 'readyToPlay') return;
    if (resumedFor.current === item.key) return;
    resumedFor.current = item.key;
    getWatchProgress().then((all) => {
      const saved = all.find((p) => p.key === item.key);
      // Trakt entries store a percentage (duration 100), which isn't a real position.
      if (saved && saved.position > 30 && saved.duration !== 100)
        try {
          player.currentTime = saved.position;
        } catch {
          // Left the player already.
        }
    });
  }, [status, item, player, prefs.resumeVideos]);

  // Remember the position every few seconds, and when leaving.
  useEffect(() => {
    if (!item || item.live) return;
    const save = () => {
      const { time, duration } = known.current;
      if (duration > 0) {
        saveWatchProgress({
          key: item.key,
          title: item.title,
          subtitle: item.subtitle,
          poster: item.poster,
          position: time,
          duration,
          link: item.link,
          stream: item.stream,
          source: item.source,
          series: item.series,
        });
      }
    };
    const sub = player.addListener('timeUpdate', ({ currentTime: t }) => {
      // Mid-swap the clock is the next video's: don't save it as this one's.
      if (switching.current) return;
      known.current = { time: t, duration: safeDuration(player) || known.current.duration };
      if (Math.abs(t - lastSaved.current) >= SAVE_EVERY_S) {
        lastSaved.current = t;
        save();
      }
    });
    return () => {
      sub.remove();
      save();
    };
  }, [item, player]);

  // Statistics: count watch time while playing; "watched" once you're near the end.
  useEffect(() => {
    if (!item) return;
    const kind: WatchKind = item.live ? 'live' : item.link?.type === 'movie' ? 'movie' : 'episode';
    const entry = { key: item.key, title: item.title, subtitle: item.subtitle, kind };
    // One timeline entry per sitting: how long, from where to where, finished or not.
    const session = item.live
      ? null
      : {
          kind,
          ...(kind === 'movie' ? { title: item.title } : { show: item.title, episode: item.subtitle }),
          ...watchedDetails(item.key, { series: item.series, poster: item.poster }),
        };
    let counted = false;
    let statSeconds = 0;
    const tick = setInterval(() => {
      let playing = false;
      try {
        playing = player.playing;
      } catch {
        return; // released
      }
      if (!playing) return;
      if (session) {
        const { time, duration } = known.current;
        let rate = 1;
        try {
          rate = player.playbackRate || 1;
        } catch {
          // released
        }
        // The sitting's time comes from the position (lib/sessions.ts); stats get the same.
        statSeconds += sessionTick(item.key, 'watch.session', session, {
          seconds: 10,
          pct: duration > 0 ? (time / duration) * 100 : undefined,
          pos: time,
          dur: duration || undefined,
          rate,
        });
        const whole = Math.floor(statSeconds);
        statSeconds -= whole;
        if (whole > 0) addWatching(entry, whole);
      } else {
        addWatching(entry, 10);
      }
      if (
        !counted &&
        !item.live &&
        known.current.duration > 0 &&
        known.current.time / known.current.duration >= WATCHED_AT
      ) {
        counted = true;
        setCleared(Date.now());
        if (session) sessionTick(item.key, 'watch.session', session, { finished: true, pos: known.current.time });
        isAnime(item.link)
          .catch(() => false)
          .then((anime) => markWatched(entry, watchedDetails(item.key, { series: item.series, anime, poster: item.poster })));
        // Tick the episode on Trakt (scrobbling records it itself, past 80%).
        if (kind === 'episode') {
          if (prefs.traktScrobble) scrobble('stop', item.key, item.link?.type, 95).catch(() => {});
          episodeFinished(item.key, prefs.traktScrobble).catch(() => {});
        }
      }
    }, 10_000);
    return () => {
      clearInterval(tick);
      if (session && known.current.time > 0) {
        const left = sessionTick(item.key, 'watch.session', session, { pos: known.current.time, playing: false });
        if (left >= 1) addWatching(entry, Math.round(left));
      }
      sessionEnd(item.key);
    };
  }, [item, player, prefs.traktScrobble]);

  // Tell Trakt what's playing (start / pause / stop).
  useEffect(() => {
    if (!item || item.live || !prefs.traktScrobble) return;
    const percent = () => {
      const { time, duration } = known.current;
      return duration > 0 ? (time / duration) * 100 : 0;
    };
    const send = (action: 'start' | 'pause' | 'stop') =>
      scrobble(action, item.key, item.link?.type, percent()).catch(() => {});
    const sub = player.addListener('playingChange', ({ isPlaying }) =>
      send(isPlaying ? 'start' : 'pause'),
    );
    return () => {
      sub.remove();
      send('stop');
    };
  }, [item, player, prefs.traktScrobble]);

  // Same for Simkl (only does anything when Simkl is connected).
  useEffect(() => {
    if (!item || item.live) return;
    const percent = () => {
      const { time, duration } = known.current;
      return duration > 0 ? (time / duration) * 100 : 0;
    };
    const send = (action: 'start' | 'pause' | 'stop') =>
      simklScrobble(action, item.key, item.link?.type, percent()).catch(() => {});
    const sub = player.addListener('playingChange', ({ isPlaying }) =>
      send(isPlaying ? 'start' : 'pause'),
    );
    return () => {
      sub.remove();
      send('stop');
    };
  }, [item, player]);

  // And 128bit Tracker: where you are, every few minutes and right away on pause / leaving.
  useEffect(() => {
    if (!item || item.live) return;
    const send = (urgent: boolean) => reportWatchProgress(item, known.current.time, known.current.duration, urgent);
    const sub = player.addListener('playingChange', ({ isPlaying }) => send(!isPlaying));
    const tick = setInterval(() => send(false), 60_000);
    return () => {
      sub.remove();
      clearInterval(tick);
      send(true);
    };
  }, [item, player]);

  // Switch to the English audio track once the video is ready (expo-video ignores a track
  // change made before that, which is why the anime dub wasn't being picked).
  const playingKey = item?.key;
  useEffect(() => {
    if (!englishFirst || !playingKey || status !== 'readyToPlay') return;
    if (audioSetFor.current === playingKey || !availableAudioTracks.length) return;
    audioSetFor.current = playingKey;
    const english = availableAudioTracks.find(isEnglish);
    if (english && !isEnglish(player.audioTrack ?? {})) setAudioTrack(player, english);
  }, [englishFirst, playingKey, status, availableAudioTracks, player]);

  const chooseSubtitle = useCallback(
    async (choice: SubtitleChoice) => {
      setSubError(null);
      setSubtitle(choice);
      setCues([]);
      setSubtitleTrack(player, choice.kind === 'embedded' ? choice.track : null);
      if (choice.kind === 'addon') {
        try {
          setCues(await loadSubtitle(choice.sub.url));
        } catch (e) {
          setSubError(e instanceof Error ? e.message : String(e));
        }
      }
    },
    [player],
  );

  // English subtitles always on, even with English audio: the video's own English track
  // first; otherwise an English one from your subtitle addons (below).
  useEffect(() => {
    if (!englishFirst || subsWanted !== true || !playingKey || userPickedSubs.current || subsSetFor.current === playingKey) return;
    if (status !== 'readyToPlay') return;
    const track = englishSubtitle(availableSubtitleTracks);
    if (!track) return;
    subsSetFor.current = playingKey;
    // After this render (the tracks just arrived).
    Promise.resolve().then(() => chooseSubtitle({ kind: 'embedded', track }));
  }, [englishFirst, subsWanted, playingKey, status, availableSubtitleTracks, chooseSubtitle]);

  // Load addon subtitles for this movie/episode, and turn on the preferred language if wanted.
  const itemKey = item?.key;
  const itemType = item?.live ? undefined : item?.link?.type;
  useEffect(() => {
    if (!itemKey || !itemType || subsWanted === null) return;
    let cancelled = false;
    fetchAddonSubtitles(itemType, itemKey).then((subs) => {
      if (cancelled) return;
      const sorted = sortSubtitles(subs, prefs.subtitleLanguage);
      setAddonSubs(sorted);
      // Listed either way (pick one with the CC button); only turned on when wanted.
      const preferred = subsWanted ? findPreferred(sorted, englishFirst ? 'en' : prefs.subtitleLanguage) : undefined;
      // An addon subtitle only if the video's own English track isn't already on.
      if (userPickedSubs.current || subsSetFor.current === itemKey) return;
      if (preferred) chooseSubtitle({ kind: 'addon', sub: preferred });
    });
    return () => {
      cancelled = true;
    };
  }, [itemKey, itemType, prefs.subtitleLanguage, subsWanted, chooseSubtitle, englishFirst]);

  // --- Next episode ---
  // --- Live TV: channel up/down through the list the channel was opened from ---
  const switchChannel = useCallback(
    async (step: 1 | -1) => {
      const list = item?.channels;
      if (!item || !list?.length) return;
      const i = list.findIndex((c) => c.key === item.key);
      const c = list[(i + step + list.length) % list.length];
      const nextItem: WatchItem = { ...item, ...c, live: true, headers: undefined };
      freezeForSwitch();
      try {
        await player.replaceAsync(toSource(nextItem));
        player.play();
      } catch {
        switching.current = false;
        return; // left the player
      }
      setItem(nextItem);
    },
    [item, player, freezeForSwitch],
  );

  // The screen is gone: a next-episode download being waited on stops checking.
  const alive = useRef(true);
  useEffect(
    () => () => {
      alive.current = false;
    },
    [],
  );

  /** Swaps in the next episode, keeping your subtitle choice. */
  const startNext = useCallback(
    async (nextItem: WatchItem) => {
      if (!alive.current) return;
      freezeForSwitch();
      try {
        await player.replaceAsync(toSource(nextItem));
        player.play();
      } catch (e) {
        switching.current = false;
        throw e;
      }
      // Picked subtitles yourself: on stays on (the next episode's best match), off stays off.
      if (userPickedSubs.current && subtitle.kind !== 'off') {
        userPickedSubs.current = false;
        setCarrySubs(true);
      }
      setItem(nextItem);
      setAddonSubs([]);
      setSubtitle({ kind: 'off' });
      setCues([]);
      setNext({ status: 'idle' });
    },
    [player, freezeForSwitch, subtitle.kind],
  );

  const playNext = useCallback(async () => {
    if (!item || !upNext || next.status === 'loading' || next.status === 'downloading') return;
    if (nextTimer.current) clearTimeout(nextTimer.current);
    setNext({ status: 'loading', label: upNext.label });
    const fail = (e: unknown) =>
      setNext({ status: 'error', message: e instanceof Error ? e.message : String(e) });
    try {
      // Already on the phone ("Keep next episodes", or saved by hand): play that.
      const saved = await getVideoDownload(upNext.id);
      if (saved?.state === 'done' && saved.file) {
        const nextItem: WatchItem = { ...item, key: upNext.id, subtitle: upNext.label, uri: saved.file, headers: undefined, stream: saved.stream, fallback: false };
        await startNext(nextItem);
        return;
      }
      const early = nextPick.current;
      const pick =
        (early && early.id === upNext.id && Date.now() - early.at < 20 * 60_000
          ? await early.pick.catch(() => null)
          : null) ?? (await pickNextStream(upNext.id, item.source));
      // Nothing from the same source for the next episode: let them pick from the list.
      if (!pick?.match) {
        setNext({ status: 'idle' });
        router.replace({
          pathname: '/streams',
          params: {
            type: item.link?.type ?? 'series',
            id: upNext.id,
            title: item.title,
            subtitle: upNext.label,
            poster: item.poster ?? '',
            linkId: item.link?.id ?? item.series?.metaId ?? '',
          },
        });
        return;
      }
      const start = async (result: StreamResult): Promise<void> => {
        if (!alive.current) return;
        if (result.status === 'ready') {
          const nextItem: WatchItem = {
            ...item,
            key: upNext.id,
            subtitle: upNext.label,
            uri: result.uri,
            headers: result.headers,
            source: { addonId: pick.addonId, bingeGroup: pick.stream.behaviorHints?.bingeGroup },
            stream: pick.stream,
            fallback: false,
          };
          await startNext(nextItem);
        } else if (result.status === 'downloading') {
          setNext({ status: 'downloading', label: upNext.label, progress: result.progress });
          nextTimer.current = setTimeout(
            () => {
              if (!alive.current) return;
              checkTorboxStream(result.itemId, pick.stream)
                .then(start)
                .catch((e) => alive.current && fail(e));
            },
            5000,
          );
        } else {
          throw new Error('The next episode’s stream opens outside the app');
        }
      };
      await start(await resolveStream(pick.stream, `${item.title} ${upNext.label}`));
    } catch (e) {
      fail(e);
    }
  }, [item, upNext, next.status, startNext]);

  // The controls' ⏭ button (see the expo-video patch): on when there's a next episode.
  useEffect(() => {
    if (!setNextButton(player, !!upNext)) return;
    const sub = (player as unknown as NextButtonPlayer).addListener?.('nextPress', () => playNext());
    return () => sub?.remove();
  }, [player, playNext, upNext]);

  useEffect(() => {
    if (!prefs.autoPlayNextEpisode || !upNext) return;
    const sub = player.addListener('playToEnd', () => playNext());
    return () => sub.remove();
  }, [player, playNext, prefs.autoPlayNextEpisode, upNext]);

  useEffect(
    () => () => {
      if (nextTimer.current) clearTimeout(nextTimer.current);
    },
    [],
  );

  if (!item) return <EmptyState icon="play" title="Nothing to play" />;

  const hasTracks =
    !item.live || availableSubtitleTracks.length > 0 || availableAudioTracks.length > 1;

  return (
    <View style={styles.screen}>
      <Stack.Screen options={{ headerShown: false }} />
      <VideoView
        player={player}
        style={styles.video}
        nativeControls
        contentFit="contain"
        allowsPictureInPicture
        // Leave the app mid-video (home, swipe up, another app): it keeps playing in a small window.
        startsPictureInPictureAutomatically
        onPictureInPictureStart={() => setInPip(true)}
        onPictureInPictureStop={() => setInPip(false)}
        fullscreenOptions={{ enable: true }}
      />
      {/* In picture-in-picture only the video shows; our buttons would crowd the small window. */}
      {inPip || (Platform.OS === 'android' && !appActive) ? null : (
        <>
      {cleared ? (
        <View pointerEvents="none" style={styles.clear}>
          <PixelBurst key={cleared} size={120} />
          <Text style={styles.clearText}>{kindLabel(item)} CLEAR!</Text>
        </View>
      ) : null}
      {startedFor !== item.key && status !== 'error' ? (
        <View style={styles.loadingArt} pointerEvents="none">
          {item.poster ? (
            <Image source={{ uri: item.poster }} style={StyleSheet.absoluteFill} contentFit="cover" />
          ) : null}
          <View style={styles.loadingShade} />
          <PixelSpinner size="large" color={Colors.accent} />
          <Text style={styles.loadingTitle} numberOfLines={2}>
            {item.title}
          </Text>
          {item.subtitle ? (
            <Text style={styles.loadingSub} numberOfLines={1}>
              {item.subtitle}
            </Text>
          ) : null}
        </View>
      ) : null}
      {status === 'error' ? (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>Couldn’t play this stream.</Text>
          {error?.message ? <Text style={styles.errorDetail}>{error.message}</Text> : null}
          <Pressable onPress={() => router.back()} style={styles.errorBack} hasTVPreferredFocus={IS_TV}>
            <Text style={styles.errorBackText}>‹ Back to pick another stream</Text>
          </Pressable>
        </View>
      ) : null}

      {/* Sports overlay: the live score from bitsports' scoreboard over a sports stream. */}
      {prefs.sportsOverlay && item.live && item.link && SPORT_TYPES.includes(item.link.type) ? (
        <ScoreBug title={[item.title, item.subtitle].filter(Boolean).join(' ')} controlsShown={topBar} />
      ) : null}

      {subtitle.kind === 'addon' ? (
        <SubtitleLine clock={clock} cues={cues} delay={delay} fontSize={SUB_SIZES[prefs.subtitleSize]} />
      ) : null}

      {topBar || status === 'error' ? (
      <SafeAreaView edges={['top']} style={styles.top} pointerEvents="box-none">
        <Pressable onPress={() => router.back()} hitSlop={12} accessibilityLabel="Close">
          <Ionicons name="arrow-back" size={28} color="#fff" />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={styles.title} numberOfLines={1}>
            {item.title}
          </Text>
          {item.subtitle ? (
            <Text style={styles.subtitle} numberOfLines={1}>
              {item.subtitle}
            </Text>
          ) : null}
        </View>
        {item.live ? <Text style={styles.live}>● LIVE</Text> : null}
        {item.live && (item.channels?.length ?? 0) > 1 ? (
          <>
            <Pressable onPress={() => switchChannel(-1)} hitSlop={12} accessibilityLabel="Previous channel" style={styles.channelButton}>
              <Ionicons name="chevron-up" size={22} color="#fff" />
              <Text style={styles.channelText}>CH</Text>
            </Pressable>
            <Pressable onPress={() => switchChannel(1)} hitSlop={12} accessibilityLabel="Next channel" style={styles.channelButton}>
              <Text style={styles.channelText}>CH</Text>
              <Ionicons name="chevron-down" size={22} color="#fff" />
            </Pressable>
          </>
        ) : null}
        {hasTracks ? (
          // Subtitles (and audio language): a clear CC button that says what's on.
          <Pressable
            onPress={() => setSheetOpen(true)}
            hitSlop={12}
            style={[styles.ccButton, subtitle.kind !== 'off' && { borderColor: Colors.accent }]}
            accessibilityLabel="Subtitles and audio">
            <Text style={[styles.ccBadge, subtitle.kind !== 'off' && { backgroundColor: Colors.accent, color: Colors.accentText }]}>CC</Text>
            <Text style={styles.ccText} numberOfLines={1}>
              {subtitle.kind === 'off'
                ? 'Off'
                : subtitle.kind === 'addon'
                  ? languageName(subtitle.sub.lang)
                  : (subtitle.track.label ?? subtitle.track.language ?? 'On')}
            </Text>
          </Pressable>
        ) : null}
      </SafeAreaView>
      ) : null}

      {inSegment && !prefs.autoSkipIntro ? (
        <Pressable style={styles.skipButton} onPress={() => skipTo(inSegment.end)} hasTVPreferredFocus={IS_TV}>
          <Text style={styles.skipText}>{inSegment.kind === 'recap' ? 'SKIP RECAP ▶▶' : 'SKIP INTRO ▶▶'}</Text>
        </Pressable>
      ) : manualSkip && !inSegment ? (
        <Pressable style={[styles.skipButton, styles.skipManual]} onPress={() => skipTo(clock.get().t + MANUAL_SKIP_S)} hasTVPreferredFocus={IS_TV}>
          <Text style={styles.skipText}>+{MANUAL_SKIP_S}s ▶▶</Text>
        </Pressable>
      ) : null}

      {upNext && (nearEnd || next.status !== 'idle') ? (
        <View style={styles.nextWrap}>
          {next.status === 'idle' ? (
            <Pressable style={styles.nextButton} onPress={playNext} hasTVPreferredFocus={IS_TV}>
              <Text style={styles.nextLabel} numberOfLines={1}>
                Next: {upNext.label}
              </Text>
              <Ionicons name="play-skip-forward" size={18} color={Colors.accentText} />
            </Pressable>
          ) : (
            <View style={styles.nextStatus}>
              {next.status === 'error' ? (
                <Text style={styles.nextStatusText}>{next.message}</Text>
              ) : (
                <>
                  <PixelSpinner size="small" color="#fff" />
                  <Text style={styles.nextStatusText} numberOfLines={1}>
                    {next.status === 'downloading'
                      ? `TorBox is fetching ${next.label} · ${Math.round(next.progress * 100)}%`
                      : `Loading ${next.label}…`}
                  </Text>
                </>
              )}
            </View>
          )}
        </View>
      ) : null}

      <TrackSheet
        visible={sheetOpen}
        onClose={() => setSheetOpen(false)}
        embedded={availableSubtitleTracks}
        addon={addonSubs}
        current={subtitle}
        onChoose={(c) => {
          userPickedSubs.current = true;
          chooseSubtitle(c);
        }}
        audioTracks={availableAudioTracks}
        currentAudio={player.audioTrack}
        onChooseAudio={(t) => setAudioTrack(player, t)}
        delay={delay}
        onDelay={setDelay}
        error={subError}
      />
        </>
      )}
    </View>
  );
}

/** "EPISODE" or "MOVIE" for the clear burst. */
const kindLabel = (item: WatchItem | null) => (item?.link?.type === 'movie' ? 'MOVIE' : 'EPISODE');

/** The addon subtitle for right now; redraws only when the line changes. */
function SubtitleLine({ clock, cues, delay, fontSize }: { clock: Clock; cues: Cue[]; delay: number; fontSize: number }) {
  const styles = useStyles();
  const line = useClock(clock, ({ t }) => cueAt(cues, t - delay));
  if (!line) return null;
  return (
    <View style={styles.subtitleWrap} pointerEvents="none">
      <Text style={[styles.plainSubtitleText, { fontSize }]}>{line}</Text>
    </View>
  );
}

const useStyles = makeStyles((Colors) => ({
  clear: { position: 'absolute', top: 70, alignSelf: 'center', width: 260, height: 120, alignItems: 'center', justifyContent: 'center' },
  clearText: {
    color: Colors.accent,
    fontFamily: PixelFont,
    fontSize: 22,
    textShadowColor: '#000',
    textShadowOffset: { width: 2, height: 2 },
    textShadowRadius: 1, // Android draws no shadow at 0
  },
  screen: { flex: 1, backgroundColor: '#000' },
  skipButton: {
    position: 'absolute',
    right: Spacing.four,
    bottom: 96,
    backgroundColor: Colors.accent,
    borderWidth: 3,
    borderColor: '#fff',
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
  },
  skipManual: { backgroundColor: 'rgba(0,0,0,0.7)', borderColor: Colors.accent },
  skipText: { color: '#fff', fontFamily: PixelFont, fontSize: 16 },
  video: { position: 'absolute', top: 0, left: 0, width: '100%', height: '100%' },
  top: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
    paddingHorizontal: Spacing.three,
    paddingBottom: Spacing.two,
  },
  title: { color: '#fff', fontSize: tvFont(16), fontFamily: PixelFont },
  subtitle: { color: '#ddd', fontSize: tvFont(12) },
  ccButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderWidth: 2,
    borderColor: '#ffffff88',
    backgroundColor: '#000000AA',
    maxWidth: 200,
  },
  ccBadge: {
    color: '#000',
    backgroundColor: '#fff',
    fontFamily: PixelFontBold,
    fontSize: IS_TV ? 18 : 13,
    paddingHorizontal: 5,
  },
  ccText: { color: '#fff', fontFamily: PixelFont, fontSize: IS_TV ? 18 : 14 },
  live: { color: Colors.danger, fontSize: 12, fontFamily: PixelFont },
  channelButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingHorizontal: Spacing.two,
    paddingVertical: 4,
    borderWidth: 2,
    borderColor: '#fff',
  },
  channelText: { color: '#fff', fontSize: 12, fontFamily: PixelFont },
  errorBox: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    padding: Spacing.four,
  },
  errorText: { color: '#fff', fontSize: 16, fontFamily: PixelFont },
  loadingArt: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.three,
    backgroundColor: '#000',
  },
  loadingShade: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(0,0,0,0.55)' },
  loadingTitle: { color: '#fff', fontFamily: PixelFont, fontSize: 22, lineHeight: 32, textAlign: 'center', paddingHorizontal: Spacing.four },
  loadingSub: { color: '#ddd', fontFamily: PixelFont, fontSize: 14, lineHeight: 22 },
  errorDetail: { color: '#aaa', fontSize: 12, marginTop: 6, textAlign: 'center' },
  errorBack: { marginTop: Spacing.three, borderWidth: 2, borderColor: '#fff', paddingHorizontal: Spacing.three, paddingVertical: Spacing.two },
  errorBackText: { color: '#fff', fontFamily: PixelFont },
  subtitleWrap: {
    position: 'absolute',
    left: Spacing.four,
    right: Spacing.four,
    bottom: 96,
    alignItems: 'center',
  },
  plainSubtitleText: {
    color: '#fff',
    textAlign: 'center',
    fontWeight: '600',
    backgroundColor: 'rgba(0,0,0,0.55)',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 0,
    textShadowColor: '#000',
    textShadowOffset: { width: 2, height: 2 },
    textShadowRadius: 1, // Android draws no shadow at 0
  },
  nextWrap: { position: 'absolute', right: Spacing.three, bottom: 110, maxWidth: '80%' },
  nextButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    backgroundColor: Colors.accent,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two + 2,
    borderRadius: 0,
    borderWidth: 2,
    borderColor: '#000',
    boxShadow: '3px 3px 0px #000000',
  },
  nextLabel: { color: Colors.accentText, flexShrink: 1, fontFamily: PixelFont },
  nextStatus: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    backgroundColor: 'rgba(0,0,0,0.75)',
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two + 2,
    borderRadius: 0,
  },
  nextStatusText: { color: '#fff', fontWeight: '600', flexShrink: 1 },
}));

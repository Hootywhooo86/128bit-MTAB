/**
 * Today: the phone's front page. What you were listening to, what's next to watch, what's
 * new this week and the comic you're in the middle of, each a tap away. Every section hides
 * itself when it has nothing to show; with nothing at all, a few doors into the app.
 */
import Ionicons from '@/components/pixel-icons';
import { Image } from 'expo-image';
import { router, useFocusEffect, type Href } from 'expo-router';
import { useCallback, useEffect, useState, type ComponentProps, type ReactNode } from 'react';
import { FlatList, ScrollView, StyleSheet, Text, View } from 'react-native';

import { dayLabel, useCalendar } from '@/components/calendar';
import { Pressable } from '@/components/focusable';
import { FadeIn, PixelSpinner } from '@/components/fx';
import { Body, Card, Cover, Heading, ProgressBar } from '@/components/ui';
import {
  MaxContentWidth,
  Pixel,
  PixelFont,
  PixelFontBold,
  PosterSize,
  Spacing,
  TvRowPad,
  makeStyles,
  useColors,
} from '@/constants/theme';
import { HAS_BOOKS, HAS_COMICS } from '@/constants/tv';
import { comicImage, getAllComicProgress, getComicLibrary, type Comic, type ReadProgress } from '@/lib/comics';
import { getDownloadedBooks } from '@/lib/downloads';
import { resumeLastBook, usePlayer, usePlayerClock } from '@/lib/player';
import { usePrefs } from '@/lib/prefs';
import { bookFraction, getLibrary, getProgressMany, type Progress } from '@/lib/storage';
import { asRowItems, getTrackerInProgress, getTrackerUpNext, trackerSignedIn, type TrackerItem, type TrackerRowItem } from '@/lib/tracker';
import type { PlayableBook } from '@/lib/types';
import {
  getHiddenContinue,
  getWatchProgress,
  isDone,
  resumeSavedStream,
  streamsRoute,
  type WatchProgress,
} from '@/lib/video';

type IconName = ComponentProps<typeof Ionicons>['name'];

export default function HomeScreen() {
  const styles = useStyles();
  const [empty, setEmpty] = useState<Record<string, boolean>>({});
  // Each section says whether it has something; with nothing anywhere, show the way in.
  const report = useCallback((key: string, has: boolean) => setEmpty((e) => (e[key] === !has ? e : { ...e, [key]: !has })), []);
  const sections = ['listen', 'watch', 'week', 'read'].filter((k) => (k === 'listen' ? HAS_BOOKS : k === 'read' ? HAS_COMICS : true));
  const nothing = sections.every((k) => empty[k]);

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <Greeting />
      {HAS_BOOKS ? <NowListening report={report} /> : null}
      <UpNext report={report} />
      <NewThisWeek report={report} />
      {HAS_COMICS ? <KeepReading report={report} /> : null}
      {nothing ? <StartHere /> : null}
    </ScrollView>
  );
}

type Report = (key: string, has: boolean) => void;

// --- Greeting ------------------------------------------------------------------------

function greetingFor(h: number) {
  if (h < 5) return 'Up late?';
  if (h < 12) return 'Good morning';
  if (h < 18) return 'Good afternoon';
  return 'Good evening';
}

/** The pixel logo, a hello for the time of day, and today's date. */
function Greeting() {
  const styles = useStyles();
  const [now, setNow] = useState(() => new Date());
  // Coming back to the tab later (or after midnight): the hello and the date catch up.
  useFocusEffect(useCallback(() => setNow(new Date()), []));
  const day = now.toLocaleDateString(undefined, { weekday: 'long' });
  const date = now.toLocaleDateString(undefined, { month: 'long', day: 'numeric' });
  return (
    <FadeIn style={styles.greeting}>
      <View style={styles.logoBox}>
        <Image source={require('../../../assets/images/splash-icon.png')} style={styles.logo} contentFit="contain" />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={styles.hello}>{greetingFor(now.getHours())}</Text>
        <Text style={styles.date}>
          <Text style={styles.dateAccent}>{day.toUpperCase()}</Text> · {date}
        </Text>
      </View>
    </FadeIn>
  );
}

// --- Section frame -------------------------------------------------------------------

function Section({ title, icon, more, onMore, children }: { title: string; icon: IconName; more?: string; onMore?: () => void; children: ReactNode }) {
  const styles = useStyles();
  const Colors = useColors();
  return (
    <FadeIn style={{ gap: Spacing.two }}>
      <View style={styles.sectionHead}>
        <View style={styles.sectionIcon}>
          <Ionicons name={icon} size={14} color={Colors.accentText} />
        </View>
        <Heading style={{ flex: 1 }}>{title}</Heading>
        {more && onMore ? (
          <Pressable onPress={onMore} hitSlop={8} style={styles.moreButton} accessibilityRole="button">
            <Text style={styles.moreText}>{more}</Text>
            <Ionicons name="chevron-forward" size={14} color={Colors.text} />
          </Pressable>
        ) : null}
      </View>
      {children}
    </FadeIn>
  );
}

// --- Now listening -------------------------------------------------------------------

type LastBook = { book: PlayableBook; progress: Progress };

/** The book you listened to most recently and haven't finished (what the widget's play resumes). */
async function findLastBook(): Promise<LastBook | null> {
  const library = await getLibrary();
  const downloaded = await getDownloadedBooks().catch(() => [] as PlayableBook[]);
  const books = [...library, ...downloaded.filter((d) => !library.some((b) => b.key === d.key))];
  const progress = await getProgressMany(books.map((b) => b.key));
  const book = books
    .filter((b) => progress[b.key] && !progress[b.key].finished)
    .sort((a, b) => progress[b.key].updatedAt - progress[a.key].updatedAt)[0];
  return book ? { book, progress: progress[book.key] } : null;
}

/** How far through the book: live for the loaded one, else the saved spot. */
function BookProgress({ book, saved }: { book: PlayableBook; saved: number | null }) {
  const styles = useStyles();
  const { chapterIndex, playing } = usePlayer();
  const { position, duration } = usePlayerClock();
  const fraction = saved ?? bookFraction(book, chapterIndex, position, duration);
  return (
    <>
      <ProgressBar value={fraction} blocks={16} />
      <Text style={styles.percent}>{`${Math.round(fraction * 100)}% · ${saved !== null ? 'READY' : playing ? 'PLAYING' : 'PAUSED'}`}</Text>
    </>
  );
}

function NowListening({ report }: { report: Report }) {
  const styles = useStyles();
  const Colors = useColors();
  const player = usePlayer();
  const [last, setLast] = useState<LastBook | null | undefined>(undefined);
  const [starting, setStarting] = useState(false);

  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      findLastBook()
        .then((l) => !cancelled && setLast(l))
        .catch(() => !cancelled && setLast(null));
      return () => {
        cancelled = true;
      };
    }, []),
  );

  const loaded = player.book;
  const book = loaded ?? last?.book;
  useEffect(() => {
    if (loaded || last !== undefined) report('listen', !!book);
  }, [loaded, last, book, report]);
  if (!book) return null;

  const chapterIndex = loaded ? player.chapterIndex : (last?.progress.chapter ?? 0);
  const chapter = book.chapters[chapterIndex];
  const part = loaded && player.mark ? player.mark.title : chapter?.title;
  const playing = loaded ? player.playing : false;
  const busy = (loaded && player.loading) || starting;

  async function play() {
    if (loaded) return player.toggle();
    setStarting(true);
    await resumeLastBook(book!.key).catch(() => false);
    setStarting(false);
  }

  async function open() {
    // Not loaded yet: open it at your spot (without playing) so the player has it.
    if (!loaded) await player.openBook(book!).catch(() => {});
    router.push('/player');
  }

  return (
    <Section title="Now listening" icon="headset">
      <Pressable onPress={open} accessibilityLabel={`Open ${book.title}`} style={({ pressed }) => [styles.listenCard, pressed && styles.pressed]}>
        <View style={styles.coverFrame}>
          <Cover uri={book.cover} size={104} title={book.title} author={book.author} />
        </View>
        <View style={{ flex: 1, gap: 4 }}>
          <Text numberOfLines={2} style={styles.bookTitle}>
            {book.title}
          </Text>
          {book.author ? (
            <Text numberOfLines={1} style={styles.muted}>
              {book.author}
            </Text>
          ) : null}
          {part ? (
            <Text numberOfLines={1} style={styles.chapter}>
              {`CH ${chapterIndex + 1}/${book.chapters.length} · ${part}`}
            </Text>
          ) : null}
          <View style={{ marginTop: 'auto', gap: 4 }}>
            <BookProgress book={book} saved={loaded ? null : (last?.progress.fraction ?? 0)} />
          </View>
        </View>
        <Pressable
          onPress={play}
          accessibilityRole="button"
          accessibilityLabel={playing ? 'Pause' : 'Play'}
          hitSlop={8}
          style={({ pressed }) => [styles.bigPlay, pressed && styles.pressed]}>
          {busy ? (
            <PixelSpinner size="small" color={Colors.accentText} />
          ) : (
            <Ionicons name={playing ? 'pause' : 'play'} size={34} color={Colors.accentText} style={playing ? undefined : { marginLeft: 4 }} />
          )}
        </Pressable>
      </Pressable>
    </Section>
  );
}

// --- Up next (Continue watching + Tracker's up next) ---------------------------------

type Upcoming = { kind: 'continue'; item: WatchProgress } | { kind: 'tracker'; item: TrackerRowItem; next?: TrackerItem['next'] };

function UpNext({ report }: { report: Report }) {
  const styles = useStyles();
  const Colors = useColors();
  const { prefs } = usePrefs();
  const [items, setItems] = useState<Upcoming[] | null>(null);
  const [starting, setStarting] = useState<string | null>(null);

  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      (async () => {
        const [local, hidden] = await Promise.all([getWatchProgress(), getHiddenContinue()]);
        const cont = local.filter((p) => !hidden.has(p.key) && !isDone(p)).slice(0, 10);
        const first: Upcoming[] = cont.map((item) => ({ kind: 'continue', item }));
        if (!cancelled) setItems(first);
        // Tracker's up next (signed in): the next episode of shows you're not already partway through.
        if (!prefs.trackerUpNext || !(await trackerSignedIn().catch(() => false))) return;
        try {
          const [up, inProgress] = await Promise.all([getTrackerUpNext(), getTrackerInProgress().catch(() => [] as TrackerItem[])]);
          const watching = new Set(cont.map((p) => p.link?.id ?? p.key.split(':')[0]));
          const busy = new Set(inProgress.map((i) => i.id));
          const aired = up.filter((i) => (i.type === 'show' || i.type === 'anime') && !(i.next?.air_date && i.next.air_date > today()));
          const fresh = aired.filter((i) => !busy.has(i.id) && !(i.ids?.imdb && watching.has(i.ids.imdb))).slice(0, 10);
          const rows = await asRowItems(fresh);
          const byId = new Map(fresh.map((i) => [i.title, i.next]));
          const extra: Upcoming[] = rows
            .filter((r) => !watching.has(r.id))
            .map((item) => ({ kind: 'tracker', item, next: byId.get(item.title) }));
          if (!cancelled) setItems([...first, ...extra]);
        } catch {
          // Tracker not reachable: Continue watching alone.
        }
      })();
      return () => {
        cancelled = true;
      };
    }, [prefs.trackerUpNext]),
  );

  useEffect(() => {
    if (items) report('watch', items.length > 0);
  }, [items, report]);
  if (!items?.length) return null;

  async function open(u: Upcoming) {
    if (u.kind === 'tracker') {
      router.push({ pathname: '/title', params: { type: u.item.openType, id: u.item.id } });
      return;
    }
    const item = u.item;
    if (starting) return;
    if (item.stream) {
      setStarting(item.key);
      const ok = await resumeSavedStream(item).catch(() => false);
      setStarting(null);
      router.push(ok ? '/watch' : streamsRoute(item));
      return;
    }
    if (item.link) router.push({ pathname: '/title', params: { type: item.link.type, id: item.link.id } });
    else router.push(streamsRoute(item));
  }

  return (
    <Section title="Up next" icon="play-forward" more="Shows" onMore={() => router.push('/shows')}>
      <FlatList
        horizontal
        data={items}
        keyExtractor={(u) => `${u.kind}:${u.kind === 'continue' ? u.item.key : u.item.id}`}
        showsHorizontalScrollIndicator={false}
        initialNumToRender={4}
        contentContainerStyle={[styles.row, TvRowPad]}
        renderItem={({ item: u }) => {
          const cont = u.kind === 'continue' ? u.item : null;
          const title = cont ? cont.title : (u.item as TrackerRowItem).title;
          const poster = cont ? cont.poster : (u.item as TrackerRowItem).poster;
          const next = u.kind === 'tracker' ? u.next : undefined;
          const sub = cont ? cont.subtitle : next ? `Next: S${next.season} E${next.number}` : 'Up next';
          const key = cont ? cont.key : (u.item as TrackerRowItem).id;
          return (
            <Pressable style={({ pressed }) => [{ width: 208, gap: 6 }, pressed && styles.pressed]} onPress={() => open(u)}>
              <View style={styles.landscape}>
                {poster ? (
                  <Image source={{ uri: poster }} style={StyleSheet.absoluteFill} contentFit="cover" cachePolicy="memory-disk" recyclingKey={key} />
                ) : (
                  <Ionicons name="film-outline" size={32} color={Colors.textSecondary} />
                )}
                <View style={styles.tag}>
                  <Text style={styles.tagText}>{cont ? 'RESUME' : 'NEW EP'}</Text>
                </View>
                {starting === key ? (
                  <View style={[StyleSheet.absoluteFill, styles.dim]}>
                    <PixelSpinner />
                  </View>
                ) : null}
              </View>
              {cont ? <ProgressBar value={cont.duration ? cont.position / cont.duration : 0} /> : null}
              <Text numberOfLines={1} style={styles.tileTitle}>
                {title}
              </Text>
              {sub ? (
                <Text numberOfLines={1} style={styles.tileSub}>
                  {sub}
                </Text>
              ) : null}
            </Pressable>
          );
        }}
      />
    </Section>
  );
}

function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// --- New this week (the calendar) ----------------------------------------------------

function NewThisWeek({ report }: { report: Report }) {
  const styles = useStyles();
  const { entries } = useCalendar(7);
  useEffect(() => {
    if (entries) report('week', entries.length > 0);
  }, [entries, report]);
  if (!entries?.length) return null;

  async function open(item?: TrackerItem | null) {
    if (!item) return router.push('/calendar');
    const [row] = await asRowItems([item]).catch(() => []);
    if (row) router.push({ pathname: '/title', params: { type: row.openType, id: row.id } });
    else router.push('/calendar');
  }

  return (
    <Section title="New this week" icon="calendar" more="Calendar" onMore={() => router.push('/calendar')}>
      <FlatList
        horizontal
        data={entries}
        keyExtractor={(e, i) => `${e.date}:${e.title}:${i}`}
        showsHorizontalScrollIndicator={false}
        initialNumToRender={5}
        contentContainerStyle={[styles.row, TvRowPad]}
        renderItem={({ item: e }) => {
          const label = dayLabel(e.date);
          return (
            <Pressable style={({ pressed }) => [{ width: PosterSize.width, gap: 4 }, pressed && styles.pressed]} onPress={() => open(e.item)}>
              <View style={styles.poster}>
                {e.item?.poster ? (
                  <Image source={{ uri: e.item.poster }} style={StyleSheet.absoluteFill} contentFit="cover" cachePolicy="memory-disk" />
                ) : null}
                <Text style={[styles.day, label === 'Today' && styles.dayToday]}>{label.toUpperCase()}</Text>
              </View>
              <Text style={styles.tileTitle} numberOfLines={1}>
                {e.item?.title ?? e.title}
              </Text>
              {e.detail ? (
                <Text style={styles.tileSub} numberOfLines={1}>
                  {e.detail}
                </Text>
              ) : null}
            </Pressable>
          );
        }}
      />
    </Section>
  );
}

// --- Keep reading (comics) -----------------------------------------------------------

type Reading = { comic: Comic; progress: ReadProgress };

function KeepReading({ report }: { report: Report }) {
  const styles = useStyles();
  const Colors = useColors();
  const [reading, setReading] = useState<Reading[] | null>(null);

  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      (async () => {
        const [library, progress] = await Promise.all([getComicLibrary(), getAllComicProgress()]);
        const list = library
          .filter((c) => progress[c.id])
          .map((comic) => ({ comic, progress: progress[comic.id] }))
          .sort((a, b) => b.progress.updatedAt - a.progress.updatedAt)
          .slice(0, 3);
        if (!cancelled) setReading(list);
      })().catch(() => !cancelled && setReading([]));
      return () => {
        cancelled = true;
      };
    }, []),
  );

  useEffect(() => {
    if (reading) report('read', reading.length > 0);
  }, [reading, report]);
  if (!reading?.length) return null;
  const [top, ...rest] = reading;

  const resume = (r: Reading) =>
    router.push({ pathname: '/comics/read', params: { id: r.comic.id, chapter: r.progress.chapterId, resume: '1' } });

  return (
    <Section title="Keep reading" icon="book" more="Comics" onMore={() => router.push('/comics')}>
      <Pressable
        onPress={() => resume(top)}
        onLongPress={() => router.push({ pathname: '/comics/[id]', params: { id: top.comic.id } })}
        style={({ pressed }) => [styles.readCard, pressed && styles.pressed]}>
        <View style={styles.comicCover}>
          {top.comic.cover ? (
            <Image source={comicImage(top.comic.cover)} style={StyleSheet.absoluteFill} contentFit="cover" recyclingKey={top.comic.id} />
          ) : (
            <Text style={styles.comicFallback}>{top.comic.title.slice(0, 2).toUpperCase()}</Text>
          )}
        </View>
        <View style={{ flex: 1, gap: 4 }}>
          <Text numberOfLines={2} style={styles.bookTitle}>
            {top.comic.title}
          </Text>
          <Text numberOfLines={1} style={styles.chapter}>
            {top.progress.chapterLabel}
          </Text>
          <View style={{ marginTop: 'auto', gap: 4 }}>
            <ProgressBar value={top.progress.pages ? (top.progress.page + 1) / top.progress.pages : 0} blocks={16} />
            <Text style={styles.percent}>{`PAGE ${top.progress.page + 1}/${top.progress.pages || '?'}`}</Text>
          </View>
        </View>
        <View style={styles.readGo}>
          <Ionicons name="arrow-forward" size={22} color={Colors.accentText} />
        </View>
      </Pressable>
      {rest.length ? (
        <View style={styles.readMore}>
          {rest.map((r) => (
            <Pressable key={r.comic.id} onPress={() => resume(r)} style={({ pressed }) => [styles.readSmall, pressed && styles.pressed]}>
              <Text numberOfLines={1} style={styles.tileTitle}>
                {r.comic.title}
              </Text>
              <Text numberOfLines={1} style={styles.tileSub}>
                {r.progress.chapterLabel}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : null}
    </Section>
  );
}

// --- Nothing yet ---------------------------------------------------------------------

/** A fresh install: nothing to resume yet, so the ways in. */
function StartHere() {
  const styles = useStyles();
  const Colors = useColors();
  const doors: { label: string; icon: IconName; href: Href }[] = [
    ...(HAS_BOOKS ? [{ label: 'Audiobooks', icon: 'headset-outline' as IconName, href: '/audiobooks' as Href }] : []),
    { label: 'Shows', icon: 'tv-outline', href: '/shows' },
    { label: 'Movies', icon: 'film-outline', href: '/movies' },
    { label: 'Anime', icon: 'sparkles-outline', href: '/anime' },
    ...(HAS_COMICS ? [{ label: 'Comics', icon: 'book-outline' as IconName, href: '/comics' as Href }] : []),
  ];
  return (
    <FadeIn>
      <Card style={{ gap: Spacing.three, marginHorizontal: Spacing.three }}>
        <Heading>Press start</Heading>
        <Body muted>Start a book, an episode or a comic and it waits for you here.</Body>
        <View style={styles.doors}>
          {doors.map((d) => (
            <Pressable key={d.label} onPress={() => router.push(d.href)} style={({ pressed }) => [styles.door, pressed && styles.pressed]}>
              <Ionicons name={d.icon} size={22} color={Colors.accent} />
              <Text style={styles.doorText}>{d.label}</Text>
            </Pressable>
          ))}
        </View>
      </Card>
    </FadeIn>
  );
}

const useStyles = makeStyles((Colors) => ({
  screen: { flex: 1, backgroundColor: Colors.background },
  content: {
    paddingVertical: Spacing.three,
    gap: Spacing.four,
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
  },
  greeting: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three, paddingHorizontal: Spacing.three },
  logoBox: {
    width: 56,
    height: 56,
    backgroundColor: Colors.surface,
    borderWidth: Pixel.border,
    borderColor: Colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    boxShadow: `${Pixel.shadow}px ${Pixel.shadow}px 0px #000000`,
  },
  logo: { width: 48, height: 48 },
  hello: { color: Colors.text, fontFamily: PixelFontBold, fontSize: 26 },
  date: { color: Colors.textSecondary, fontFamily: PixelFont, fontSize: 14 },
  dateAccent: { color: Colors.accent },
  sectionHead: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, paddingHorizontal: Spacing.three },
  sectionIcon: { width: 22, height: 22, backgroundColor: Colors.accent, alignItems: 'center', justifyContent: 'center' },
  moreButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderWidth: Pixel.border,
    borderColor: Colors.border,
    backgroundColor: Colors.surfaceRaised,
  },
  moreText: { color: Colors.text, fontFamily: PixelFont, fontSize: 13 },
  pressed: { transform: [{ translateX: Pixel.shadow }, { translateY: Pixel.shadow }], boxShadow: 'none' },
  listenCard: {
    marginHorizontal: Spacing.three,
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: Spacing.three,
    padding: Spacing.three,
    backgroundColor: Colors.surface,
    borderWidth: Pixel.border,
    borderColor: Colors.accent,
    boxShadow: `${Pixel.shadow + 1}px ${Pixel.shadow + 1}px 0px #000000`,
  },
  coverFrame: { borderWidth: Pixel.border, borderColor: Colors.border, alignSelf: 'flex-start' },
  bookTitle: { color: Colors.text, fontFamily: PixelFontBold, fontSize: 18, lineHeight: 22 },
  muted: { color: Colors.textSecondary, fontSize: 13 },
  chapter: { color: Colors.accent, fontFamily: PixelFont, fontSize: 13 },
  percent: { color: Colors.textSecondary, fontFamily: PixelFont, fontSize: 11, letterSpacing: 0.5 },
  bigPlay: {
    alignSelf: 'center',
    width: 64,
    height: 64,
    backgroundColor: Colors.accent,
    borderWidth: Pixel.border,
    borderColor: Colors.text,
    alignItems: 'center',
    justifyContent: 'center',
    boxShadow: `${Pixel.shadow}px ${Pixel.shadow}px 0px #000000`,
  },
  row: { paddingHorizontal: Spacing.three, gap: Spacing.three },
  landscape: {
    width: 208,
    height: 117,
    backgroundColor: Colors.surfaceRaised,
    borderWidth: Pixel.border,
    borderColor: Colors.border,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  tag: { position: 'absolute', top: 6, left: 6, backgroundColor: Colors.accent, paddingHorizontal: 6, paddingVertical: 2 },
  tagText: { color: Colors.accentText, fontFamily: PixelFont, fontSize: 11 },
  dim: { alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.55)' },
  tileTitle: { color: Colors.text, fontSize: 13, fontWeight: '600' },
  tileSub: { color: Colors.textSecondary, fontSize: 12 },
  poster: {
    width: PosterSize.width,
    height: PosterSize.height,
    backgroundColor: Colors.surfaceRaised,
    borderWidth: Pixel.border,
    borderColor: Colors.border,
    overflow: 'hidden',
    justifyContent: 'flex-end',
  },
  day: {
    alignSelf: 'flex-start',
    margin: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
    backgroundColor: Colors.surface,
    color: Colors.text,
    fontFamily: PixelFont,
    fontSize: 12,
  },
  dayToday: { backgroundColor: Colors.accent, color: Colors.accentText },
  readCard: {
    marginHorizontal: Spacing.three,
    flexDirection: 'row',
    gap: Spacing.three,
    padding: Spacing.three,
    backgroundColor: Colors.surface,
    borderWidth: Pixel.border,
    borderColor: Colors.border,
    boxShadow: `${Pixel.shadow}px ${Pixel.shadow}px 0px #000000`,
  },
  comicCover: {
    width: 72,
    height: 104,
    backgroundColor: Colors.surfaceRaised,
    borderWidth: Pixel.border,
    borderColor: Colors.border,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  comicFallback: { color: Colors.accent, fontFamily: PixelFontBold, fontSize: 20 },
  readGo: {
    alignSelf: 'center',
    width: 44,
    height: 44,
    backgroundColor: Colors.accent,
    borderWidth: Pixel.border,
    borderColor: Colors.text,
    alignItems: 'center',
    justifyContent: 'center',
  },
  readMore: { flexDirection: 'row', gap: Spacing.two, paddingHorizontal: Spacing.three },
  readSmall: {
    flex: 1,
    gap: 2,
    padding: Spacing.two,
    backgroundColor: Colors.surfaceRaised,
    borderWidth: Pixel.border,
    borderColor: Colors.border,
  },
  doors: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  door: {
    flexGrow: 1,
    flexBasis: '30%',
    alignItems: 'center',
    gap: 6,
    paddingVertical: Spacing.three,
    backgroundColor: Colors.surfaceRaised,
    borderWidth: Pixel.border,
    borderColor: Colors.border,
    boxShadow: `${Pixel.shadow}px ${Pixel.shadow}px 0px #000000`,
  },
  doorText: { color: Colors.text, fontFamily: PixelFont, fontSize: 14 },
}));

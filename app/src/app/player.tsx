import Ionicons from '@/components/pixel-icons';
import { router } from 'expo-router';
import { memo, useCallback, useEffect, useMemo, useState, type ComponentProps } from 'react';
import {
  Alert,
  Animated,
  Modal,
  Platform,
  ScrollView,
  Text,
  TextInput,
  View,
  useWindowDimensions,
  type GestureResponderEvent,
  type LayoutChangeEvent,
} from 'react-native';

import { Starfield, ZoomIn, useBounce, PixelSpinner } from '@/components/fx';
import { PixelFrame } from '@/components/pixel-frame';
import {
  BigCoverLook,
  CassetteLook,
  HandheldLook,
  LookPicker,
  type CassetteSkin,
  type LookProps,
} from '@/components/player-looks';
import { Body, Button, Cover, EmptyState, Title, formatTime } from '@/components/ui';
import { PixelFont, Radius, Spacing, makeStyles, useColors } from '@/constants/theme';
import { getBookmarks, removeBookmark, type Bookmark } from '@/lib/bookmarks';
import { usePlayer, type Sleep } from '@/lib/player';
import type { PlayableBook } from '@/lib/types';
import { usePrefs } from '@/lib/prefs';
import { Pressable } from '@/components/focusable';

const RATES = [0.8, 1, 1.25, 1.5, 1.75, 2];
const SLEEP_CHOICES: { label: string; value: Sleep | 'minutes'; minutes?: number }[] = [
  { label: 'Off', value: null },
  { label: '15 min', value: 'minutes', minutes: 15 },
  { label: '30 min', value: 'minutes', minutes: 30 },
  { label: '45 min', value: 'minutes', minutes: 45 },
  { label: '60 min', value: 'minutes', minutes: 60 },
  { label: 'End of chapter', value: { kind: 'chapter' } },
];

type Tab = 'chapters' | 'bookmarks';

export default function PlayerScreen() {
  const Colors = useColors();
  const styles = useStyles();
  const p = usePlayer();
  const { prefs, setPref } = usePrefs();
  const [lookOpen, setLookOpen] = useState(false);
  const [barWidth, setBarWidth] = useState(1);
  const [tab, setTab] = useState<Tab>('chapters');
  const [bookmarks, setBookmarks] = useState<Bookmark[]>([]);
  const [noteOpen, setNoteOpen] = useState(false);
  const [note, setNote] = useState('');
  // Sideways (e.g. in a car mount): controls on the left, big; the chapter list on the right.
  const { width, height } = useWindowDimensions();
  // Side by side when there is room: landscape, or an unfolded foldable (almost square).
  const wide = width > height || width >= 600;
  const playBounce = useBounce();

  const bookKey = p.book?.key;
  const loadBookmarks = useCallback(() => {
    if (bookKey) getBookmarks(bookKey).then(setBookmarks);
  }, [bookKey]);
  useEffect(loadBookmarks, [loadBookmarks]);

  if (!p.book) return <EmptyState icon="headset-outline" title="Nothing playing" body="Pick a book from Audiobooks." />;
  const book = p.book;
  const chapter = book.chapters[p.chapterIndex];
  const marks = chapter?.marks ?? [];

  // With in-file chapters, the bar shows progress through the current one.
  const segStart = p.mark?.start ?? 0;
  const segEnd = p.mark ? (marks[p.mark.index + 1]?.start ?? p.duration) : p.duration;
  const segPos = Math.max(0, p.position - segStart);
  const segLen = Math.max(0, segEnd - segStart);

  const onSeek = (e: GestureResponderEvent) => {
    if (segLen) p.seekTo(segStart + (e.nativeEvent.locationX / barWidth) * segLen);
  };

  const nextRate = RATES[(RATES.indexOf(p.rate) + 1) % RATES.length] ?? 1;
  const sleepIndex =
    p.sleep === null
      ? 0
      : p.sleep.kind === 'chapter'
        ? SLEEP_CHOICES.length - 1
        : SLEEP_CHOICES.findIndex((c) => c.minutes === (p.sleep as { minutes: number }).minutes);
  const cycleSleep = () => {
    const next = SLEEP_CHOICES[(sleepIndex + 1) % SLEEP_CHOICES.length];
    p.setSleep(
      next.value === 'minutes'
        ? { kind: 'minutes', minutes: next.minutes!, at: Date.now() + next.minutes! * 60_000 }
        : next.value,
    );
  };

  const saveBookmark = async () => {
    await p.addBookmark(note);
    setNote('');
    setNoteOpen(false);
    setTab('bookmarks');
    loadBookmarks();
  };

  const deleteBookmark = (b: Bookmark) => {
    const go = async () => setBookmarks(await removeBookmark(book.key, b.id));
    if (Platform.OS === 'web') {
      if (window.confirm('Delete this bookmark?')) go();
      return;
    }
    Alert.alert('Delete bookmark', b.note ?? b.label, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: go },
    ]);
  };

  const heading = p.mark
    ? `${p.mark.title} (${p.mark.index + 1}/${marks.length})`
    : `${chapter?.title} (${p.chapterIndex + 1}/${book.chapters.length})`;

  const cover = (
    <ZoomIn>
    <PixelFrame playing={p.playing}>
      <View style={styles.coverFrame}>
        <View style={styles.coverShadow} />
        <View style={styles.coverInner}>
          <Cover uri={book.cover} size={212} title={book.title} author={book.author} />
        </View>
      </View>
      <View style={{ alignItems: 'center', gap: Spacing.two }}>
        <Text style={styles.bookTitle}>{book.title}</Text>
        {book.author ? <Body muted>{book.author}</Body> : null}
      </View>
    </PixelFrame>
    </ZoomIn>
  );

  const chapterTag = (
    <View style={styles.chapterTag}>
      <Text style={styles.chapterText} numberOfLines={2}>
        ▶ {heading}
      </Text>
    </View>
  );

  // A smaller cover with the title beside it, so the controls fit when sideways.
  const wideHeader = (
    <View style={styles.wideHeader}>
      <ZoomIn style={styles.wideCover}>
        <Cover uri={book.cover} size={96} title={book.title} author={book.author} />
      </ZoomIn>
      <View style={{ flex: 1, gap: Spacing.two }}>
        <Text style={styles.bookTitle} numberOfLines={2}>
          {book.title}
        </Text>
        {book.author ? (
          <Body muted numberOfLines={1}>
            {book.author}
          </Body>
        ) : null}
        {chapterTag}
      </View>
    </View>
  );

  const progress = (
    <View style={{ alignSelf: 'stretch', gap: Spacing.one }}>
      <Pressable
        onPress={onSeek}
        onLayout={(e: LayoutChangeEvent) => setBarWidth(e.nativeEvent.layout.width || 1)}
        style={{ paddingVertical: Spacing.two }}>
        <PixelBar value={segLen ? segPos / segLen : 0} />
      </Pressable>
      <View style={styles.times}>
        <Text style={styles.time}>{formatTime(segPos)}</Text>
        <Text style={styles.time}>-{formatTime(segLen - segPos)}</Text>
      </View>
    </View>
  );

  const big = wide ? 44 : 28;
  const controls = (
    <View style={styles.controls}>
      <IconButton name="play-skip-back" size={big} label="Previous chapter" onPress={p.previous} />
      <IconButton
        name="play-back"
        size={big}
        caption={String(prefs.skipBack)}
        label={`Back ${prefs.skipBack} seconds`}
        onPress={() => p.seekBy(-prefs.skipBack)}
      />
      <Animated.View style={{ transform: [{ scale: playBounce.scale }] }}>
      <Pressable
        style={[styles.playButton, wide && styles.playButtonWide]}
        onPress={() => {
          playBounce.bounce();
          p.toggle();
        }}
        accessibilityLabel={p.playing ? 'Pause' : 'Play'}>
        {p.loading ? (
          <PixelSpinner color={Colors.accentText} size={wide ? 'large' : 'small'} />
        ) : (
          <Ionicons name={p.playing ? 'pause' : 'play'} size={wide ? 56 : 36} color={Colors.accentText} />
        )}
      </Pressable>
      </Animated.View>
      <IconButton
        name="play-forward"
        size={big}
        caption={String(prefs.skipForward)}
        label={`Forward ${prefs.skipForward} seconds`}
        onPress={() => p.seekBy(prefs.skipForward)}
      />
      <IconButton
        name="play-skip-forward"
        size={big}
        label="Next chapter"
        disabled={!p.hasNext}
        onPress={p.next}
      />
    </View>
  );

  const pills = (
    <View style={styles.pills}>
      <Pressable style={styles.pill} onPress={() => p.setRate(nextRate)}>
        <Text style={styles.pillText}>{p.rate}×</Text>
      </Pressable>
      <Pressable style={styles.pill} onPress={cycleSleep} accessibilityLabel="Sleep timer">
        <Ionicons name="moon" size={14} color={p.sleep ? Colors.accent : Colors.text} />
        <Text style={styles.pillText}>{p.sleep ? SLEEP_CHOICES[sleepIndex].label : 'Sleep'}</Text>
      </Pressable>
      <Pressable
        style={styles.pill}
        onPress={() => setNoteOpen(true)}
        accessibilityLabel="Add bookmark">
        <Ionicons name="bookmark" size={14} color={Colors.text} />
        <Text style={styles.pillText}>Bookmark</Text>
      </Pressable>
      <Pressable style={styles.pill} onPress={() => router.push('/car')} accessibilityLabel="Car mode">
        <Ionicons name="car-sport" size={14} color={Colors.text} />
        <Text style={styles.pillText}>Car</Text>
      </Pressable>
      <Pressable style={styles.pill} onPress={() => setLookOpen(true)} accessibilityLabel="Player look">
        <Ionicons name="color-palette" size={14} color={Colors.text} />
        <Text style={styles.pillText}>Look</Text>
      </Pressable>
    </View>
  );

  const error = p.error ? <Body style={{ color: Colors.danger }}>{p.error}</Body> : null;

  // The chosen look (components/player-looks.tsx) for the upright screen.
  const look = prefs.playerLook;
  const lookProps: LookProps = {
    book,
    chapterTitle: p.mark?.title ?? chapter?.title ?? '',
    chapterNo: p.mark ? p.mark.index + 1 : p.chapterIndex + 1,
    chapterCount: p.mark ? marks.length : book.chapters.length,
    flipKey: `${p.chapterIndex}|${p.mark?.index ?? -1}`,
    playing: p.playing,
    loading: p.loading,
    fraction: segLen ? Math.min(1, segPos / segLen) : 0,
    posText: formatTime(segPos),
    leftText: formatTime(Math.max(0, segLen - segPos)),
    skipBack: prefs.skipBack,
    skipForward: prefs.skipForward,
    hasNext: p.hasNext,
    onToggle: p.toggle,
    onBack: () => p.seekBy(-prefs.skipBack),
    onForward: () => p.seekBy(prefs.skipForward),
    onPrevious: p.previous,
    onNext: p.next,
    onSleep: cycleSleep,
    sleepLabel: p.sleep ? SLEEP_CHOICES[sleepIndex].label.toUpperCase() : 'SLEEP',
    onRate: () => p.setRate(nextRate),
    rateLabel: `${p.rate}×`,
    onBookmark: () => setNoteOpen(true),
  };
  const upright =
    look === 'cover' ? (
      <>
        <BigCoverLook {...lookProps} />
        <View style={{ alignItems: 'center', alignSelf: 'stretch' }}>{chapterTag}</View>
        {progress}
        {error}
        {controls}
        {pills}
      </>
    ) : look === 'handheld' ? (
      <>
        <HandheldLook {...lookProps} />
        {error}
        {pills}
      </>
    ) : look.startsWith('cassette-') ? (
      <>
        <CassetteLook {...lookProps} skin={look.slice('cassette-'.length) as CassetteSkin} />
        {error}
        {pills}
      </>
    ) : (
      <>
        {cover}
        <View style={{ alignItems: 'center', gap: Spacing.two, alignSelf: 'stretch' }}>{chapterTag}</View>
        {progress}
        {error}
        {controls}
        {pills}
      </>
    );

  const list = (
    <>
      <View style={styles.tabs}>
        {(['chapters', 'bookmarks'] as const).map((t) => (
          <Pressable key={t} onPress={() => setTab(t)} style={styles.tab}>
            <Text style={[styles.tabText, tab === t && { color: Colors.text }]}>
              {t === 'chapters'
                ? 'Chapters'
                : `Bookmarks${bookmarks.length ? ` (${bookmarks.length})` : ''}`}
            </Text>
            <View style={[styles.tabLine, tab === t && { backgroundColor: Colors.accent }]} />
          </Pressable>
        ))}
      </View>

      <View style={{ alignSelf: 'stretch' }}>
        {tab === 'chapters' ? (
          <ChapterList
            book={book}
            chapterIndex={p.chapterIndex}
            markIndex={p.mark?.index}
            onJump={p.jumpTo}
          />
        ) : null}
        {tab === 'bookmarks' ? (
          bookmarks.length === 0 ? (
            <Body muted style={{ textAlign: 'center', padding: Spacing.three }}>
              Tap Bookmark to save your place, with an optional note.
            </Body>
          ) : (
            bookmarks.map((b) => (
              <Pressable
                key={b.id}
                style={styles.listRow}
                onPress={() => p.jumpTo(b.chapter, b.position)}
                onLongPress={() => deleteBookmark(b)}>
                <Ionicons name="bookmark" size={16} color={Colors.accent} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.listTitle} numberOfLines={1}>
                    {b.label} · {formatTime(b.position)}
                  </Text>
                  {b.note ? <Text style={styles.note}>{b.note}</Text> : null}
                </View>
                <Pressable
                  hitSlop={10}
                  onPress={() => deleteBookmark(b)}
                  accessibilityLabel="Delete bookmark">
                  <Ionicons name="close" size={18} color={Colors.textSecondary} />
                </Pressable>
              </Pressable>
            ))
          )
        ) : null}
      </View>
    </>
  );

  return (
    <>
      {wide ? (
        <View style={[styles.screen, styles.wide]}>
          <Starfield playing={p.playing} />
          <ScrollView style={{ flex: 1.15 }} contentContainerStyle={styles.wideLeft}>
            {wideHeader}
            {progress}
            {error}
            {controls}
          </ScrollView>
          <ScrollView style={styles.wideRight} contentContainerStyle={{ gap: Spacing.three }}>
            {pills}
            {list}
          </ScrollView>
        </View>
      ) : (
        <View style={styles.screen}>
        <Starfield playing={p.playing} />
        <ScrollView style={{ flex: 1 }} contentContainerStyle={styles.content}>
          {upright}
          {list}
        </ScrollView>
        </View>
      )}

      <LookPicker visible={lookOpen} value={look} onPick={(id) => setPref('playerLook', id)} onClose={() => setLookOpen(false)} />
      <Modal
        visible={noteOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setNoteOpen(false)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modal}>
            <Title style={{ fontSize: 20 }}>Add bookmark</Title>
            <Body muted>
              {p.mark?.title ?? chapter?.title} · {formatTime(p.position)}
            </Body>
            <TextInput
              style={styles.noteInput}
              placeholder="Note (optional)"
              placeholderTextColor={Colors.textSecondary}
              value={note}
              onChangeText={setNote}
              multiline
              autoFocus
            />
            <Button label="Save bookmark" onPress={saveBookmark} />
            <Button label="Cancel" variant="secondary" onPress={() => setNoteOpen(false)} />
          </View>
        </View>
      </Modal>
    </>
  );
}

/** A chunky, block-by-block progress bar. */
/**
 * The chapter list (or in-file chapters), numbered once per book. Drawn again only when
 * the chapter changes, not on every position tick while playing.
 */
const ChapterList = memo(function ChapterList({
  book,
  chapterIndex,
  markIndex,
  onJump,
}: {
  book: PlayableBook;
  chapterIndex: number;
  markIndex: number | undefined;
  onJump: (chapter: number, position: number) => void;
}) {
  const Colors = useColors();
  const styles = useStyles();
  const rows = useMemo(() => {
    const out: { key: string; title: string; chapter: number; mark?: number; start: number; num: number }[] = [];
    book.chapters.forEach((c, i) => {
      if (c.marks?.length) {
        c.marks.forEach((m, j) =>
          out.push({ key: `${i}:${j}`, title: m.title, chapter: i, mark: j, start: m.start, num: out.length + 1 }),
        );
      } else {
        out.push({ key: `${i}`, title: c.title, chapter: i, start: 0, num: out.length + 1 });
      }
    });
    return out;
  }, [book]);
  return rows.map((row) => {
    const active = row.chapter === chapterIndex && (row.mark === undefined || row.mark === markIndex);
    return (
      <Pressable key={row.key} style={styles.listRow} onPress={() => onJump(row.chapter, row.start)}>
        <Text style={[styles.listNum, active && { color: Colors.accent }]}>{row.num}</Text>
        <Text numberOfLines={2} style={[styles.listTitle, active && { color: Colors.accent }]}>
          {row.title}
        </Text>
      </Pressable>
    );
  });
});

function PixelBar({ value }: { value: number }) {
  const styles = useStyles();
  const blocks = 24;
  const filled = Math.round(Math.min(1, Math.max(0, value)) * blocks);
  return (
    <View style={styles.pixelBar}>
      {Array.from({ length: blocks }, (_, i) => (
        <View key={i} style={[styles.pixelBlock, i < filled && styles.pixelBlockOn]} />
      ))}
    </View>
  );
}

function IconButton({
  name,
  caption,
  label,
  onPress,
  disabled,
  size = 28,
}: {
  name: ComponentProps<typeof Ionicons>['name'];
  size?: number;
  caption?: string;
  label: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  const Colors = useColors();
  const styles = useStyles();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      hitSlop={size > 28 ? 16 : 8}
      accessibilityLabel={label}
      style={{ alignItems: 'center', opacity: disabled ? 0.3 : 1 }}>
      <Ionicons name={name} size={size} color={Colors.text} />
      {caption ? <Text style={styles.iconLabel}>{caption}</Text> : null}
    </Pressable>
  );
}

const useStyles = makeStyles((Colors) => ({
  screen: { flex: 1, backgroundColor: Colors.background },
  content: { padding: Spacing.four, gap: Spacing.four, alignItems: 'center' },
  times: { flexDirection: 'row', justifyContent: 'space-between' },
  time: { color: Colors.textSecondary, fontSize: 14, fontFamily: PixelFont },
  coverFrame: { width: 224, height: 224 },
  coverShadow: { position: 'absolute', left: 8, top: 8, width: 216, height: 216, backgroundColor: Colors.accent, opacity: 0.35 },
  coverInner: { width: 216, height: 216, borderWidth: 2, borderColor: Colors.accent, backgroundColor: Colors.background },
  bookTitle: { color: Colors.text, fontFamily: PixelFont, fontSize: 22, lineHeight: 32, textAlign: 'center' },
  chapterTag: {
    borderWidth: 2,
    borderColor: Colors.accent,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
    maxWidth: '100%',
  },
  chapterText: { color: Colors.accent, fontFamily: PixelFont, fontSize: 14, lineHeight: 22, textAlign: 'center' },
  pixelBar: { flexDirection: 'row', gap: 2, height: 12 },
  pixelBlock: { flex: 1, backgroundColor: Colors.surfaceRaised },
  pixelBlockOn: { backgroundColor: Colors.accent },
  controls: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    alignSelf: 'stretch',
  },
  playButton: {
    width: 76,
    height: 76,
    borderRadius: 0,
    borderWidth: 3,
    borderColor: Colors.text,
    boxShadow: `6px 6px 0px ${Colors.surfaceRaised}`,
    backgroundColor: Colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  wide: { flexDirection: 'row' },
  wideLeft: { padding: Spacing.three, gap: Spacing.three, justifyContent: 'center', flexGrow: 1 },
  wideRight: { flex: 1, borderLeftWidth: 2, borderColor: Colors.border, paddingHorizontal: Spacing.three, paddingTop: Spacing.three },
  wideHeader: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three, alignSelf: 'stretch' },
  wideCover: { borderWidth: 2, borderColor: Colors.accent },
  playButtonWide: { width: 104, height: 104, borderWidth: 4 },
  iconLabel: { color: Colors.textSecondary, fontSize: 12, fontFamily: PixelFont, marginTop: 4 },
  pills: { flexDirection: 'row', gap: Spacing.two, flexWrap: 'wrap', justifyContent: 'center' },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
    borderRadius: 0,
    borderWidth: 2,
    borderColor: Colors.border,
    backgroundColor: Colors.surfaceRaised,
  },
  pillText: { color: Colors.text, fontFamily: PixelFont, fontSize: 14 },
  tabs: { flexDirection: 'row', alignSelf: 'stretch' },
  tab: { flex: 1, alignItems: 'center', gap: Spacing.two },
  tabText: { color: Colors.textSecondary, fontFamily: PixelFont, fontSize: 16 },
  tabLine: { height: 4, alignSelf: 'stretch', backgroundColor: Colors.border },
  listRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
    paddingVertical: Spacing.two + 2,
    borderBottomWidth: 1,
    borderColor: Colors.border,
  },
  listNum: { color: Colors.textSecondary, width: 32, fontFamily: PixelFont, fontSize: 14 },
  listTitle: { color: Colors.text, flex: 1, fontSize: 15 },
  note: { color: Colors.textSecondary, fontSize: 13, marginTop: 2 },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.6)',
    justifyContent: 'center',
    padding: Spacing.four,
  },
  modal: {
    backgroundColor: Colors.surface,
    borderRadius: Radius.lg,
    padding: Spacing.four,
    gap: Spacing.three,
  },
  noteInput: {
    backgroundColor: Colors.surfaceRaised,
    color: Colors.text,
    borderRadius: Radius.md,
    padding: Spacing.three,
    minHeight: 80,
    textAlignVertical: 'top',
    fontSize: 15,
  },
}));

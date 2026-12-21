import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { FlatList, ScrollView, Text, View, useWindowDimensions } from 'react-native';

import { ComicFind } from '@/components/comic-find';
import { ComicTile } from '@/components/comic-tile';
import { ComicWanted } from '@/components/comic-wanted';
import { Body, Heading, Input } from '@/components/ui';
import { PixelFont, Radius, Spacing, gridColumns, makeStyles, useColors } from '@/constants/theme';
import {
  browseSuwayomi,
  getAllComicProgress,
  getComicLibrary,
  listComics,
  searchComics,
  type Comic,
  type ReadProgress,
} from '@/lib/comics';
import { usePrefs } from '@/lib/prefs';
import {
  comicDownloadsSupported,
  getComicDownloads,
  importCbz,
  onComicDownloads,
  type LocalSeries,
} from '@/lib/comic-downloads';
import { getSuwayomi, listSources, type SuwaSource } from '@/lib/suwayomi';
import { searchWeebCentral } from '@/lib/weebcentral';
import { searchWebtoons } from '@/lib/webtoons';
import { Pressable } from '@/components/focusable';
import { PixelSpinner } from '@/components/fx';

const MANGADEX = 'mangadex';
const WEBTOONS = 'webtoons';
/** Weeb Central: the full manga catalogue (JJK, Solo Leveling…) that MangaDex no longer has. */
const MANGA = 'weebcentral';
/** Find's sources: GetComics + Pirate Bay (download to the phone), MangaDex, Suwayomi sources. */
const WEB = 'web';
const SECTIONS = ['Library', 'Find', 'Wanted'] as const;
type Section = (typeof SECTIONS)[number];

/** Comics tab: your comics, what you're reading, and MangaDex to browse and search. */
export default function ComicsScreen() {
  // Covers fill the row evenly: as many ~108-wide columns as fit (3 on a phone, more unfolded).
  const { width: screenWidth } = useWindowDimensions();
  const cols = gridColumns(screenWidth - Spacing.three * 2, 108, Spacing.three, 3);
  const tileWidth = Math.floor((screenWidth - Spacing.three * 2 - Spacing.three * (cols - 1)) / cols);
  const Colors = useColors();
  const styles = useStyles();
  const [section, setSection] = useState<Section>('Library');
  const [query, setQuery] = useState('');
  const [submitted, setSubmitted] = useState('');
  const [results, setResults] = useState<Comic[] | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [progress, setProgress] = useState<Record<string, ReadProgress>>({});
  /** WEBTOON / Weeb Central series you're reading online (not on the phone). */
  const [online, setOnline] = useState<Comic[]>([]);
  const [sources, setSources] = useState<SuwaSource[]>([]);
  const [onPhone, setOnPhone] = useState<LocalSeries[]>([]);
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);

  useEffect(() => {
    getComicDownloads().then((l) => setOnPhone([...l]));
    return onComicDownloads((l) => setOnPhone([...l]));
  }, []);

  async function importFiles() {
    setImporting(true);
    setImportError(null);
    try {
      const series = await importCbz();
      if (series) router.push({ pathname: '/comics/[id]', params: { id: series.comic.id } });
    } catch (e) {
      setImportError(e instanceof Error ? e.message : String(e));
    } finally {
      setImporting(false);
    }
  }
  const [source, setSource] = useState(WEB);

  useFocusEffect(
    useCallback(() => {
      getAllComicProgress().then(setProgress);
      getComicLibrary().then((l) => setOnline(l.filter((c) => /^(wt|wc):/.test(c.id))));
      // Sources from your Suwayomi extensions (Keiyoushi etc.), when a server is connected.
      getSuwayomi().then((c) =>
        c ? listSources().then(setSources, () => setSources([])) : setSources([]),
      );
    }, []),
  );

  const { prefs } = usePrefs();
  const shownSources = prefs.comicAllLanguages
    ? sources
    : sources.filter((s) => ['en', 'all', 'multi', 'other'].includes(s.lang));
  const current = shownSources.find((s) => s.id === source);

  useEffect(() => {
    if (!submitted) return;
    let cancelled = false;
    (source === WEBTOONS
      ? searchWebtoons(submitted)
      : source === MANGA
        ? searchWeebCentral(submitted)
      : current
        ? browseSuwayomi(current.id, 'SEARCH', 1, submitted).then((r) => r.comics)
        : searchComics(submitted)
    ).then(
      (r) => !cancelled && setResults(r),
      (e) => !cancelled && setSearchError(e.message),
    );
    return () => {
      cancelled = true;
    };
  }, [submitted, current, source]);

  function search() {
    const q = query.trim();
    setResults(null);
    setSearchError(null);
    setSubmitted(q);
  }

  const tabs = (
    <View style={styles.sections}>
      {SECTIONS.map((t) => (
        <Pressable
          key={t}
          onPress={() => setSection(t)}
          style={[styles.section, section === t && styles.sectionOn]}>
          <Text style={[styles.sectionText, section === t && { color: Colors.accentText }]}>
            {t.toUpperCase()}
          </Text>
        </Pressable>
      ))}
    </View>
  );

  if (section === 'Wanted') {
    return (
      <ScrollView style={styles.screen} contentContainerStyle={{ paddingVertical: Spacing.three, gap: Spacing.four }}>
        {tabs}
        <ComicWanted />
      </ScrollView>
    );
  }

  if (section === 'Library') {
    // Only comics that are on the phone: downloaded, grabbed or imported. Last read first.
    const sorted = [...onPhone]
      .filter((s) => s.chapters.some((c) => c.state === 'done'))
      .sort((a, b) => (progress[b.comic.id]?.updatedAt ?? 0) - (progress[a.comic.id]?.updatedAt ?? 0));
    // Read online and not downloaded (downloaded ones show under On this phone).
    const onlineOnly = online.filter((c) => !sorted.some((x) => x.comic.id === c.id));
    return (
      <ScrollView style={styles.screen} contentContainerStyle={{ paddingVertical: Spacing.three, gap: Spacing.four }}>
        {tabs}
        {onlineOnly.length ? (
          <View style={{ gap: Spacing.two }}>
            <Heading style={{ paddingHorizontal: Spacing.three }}>Reading online</Heading>
            <View style={styles.grid}>
              {onlineOnly
                .sort((a, b) => (progress[b.id]?.updatedAt ?? 0) - (progress[a.id]?.updatedAt ?? 0))
                .map((c) => (
                  <ComicTile
                    key={c.id}
                    comic={c}
                    width={tileWidth}
                    resume={progress[c.id]}
                    note={progress[c.id]?.chapterLabel ?? 'Not started'}
                  />
                ))}
            </View>
            {sorted.length ? <Heading style={{ paddingHorizontal: Spacing.three }}>On this phone</Heading> : null}
          </View>
        ) : null}
        {sorted.length ? (
          <View style={styles.grid}>
            {sorted.map((s) => (
              <ComicTile
                key={s.comic.id}
                comic={s.comic}
                width={tileWidth}
                resume={progress[s.comic.id]}
                note={
                  progress[s.comic.id]?.chapterLabel ??
                  `${s.chapters.filter((c) => c.state === 'done').length} ch. · new`
                }
              />
            ))}
          </View>
        ) : onlineOnly.length ? null : (
          <Body muted style={{ paddingHorizontal: Spacing.three }}>
            Nothing downloaded yet. Use Find to get comics (GetComics, Pirate Bay, MangaDex…), or
            import CBZ/CBR files below.
          </Body>
        )}
        {comicDownloadsSupported ? (
          <View style={{ paddingHorizontal: Spacing.three, gap: Spacing.two }}>
            <Pressable style={styles.importButton} onPress={importFiles} disabled={importing}>
              {importing ? (
                <PixelSpinner size="small" color={Colors.accent} />
              ) : (
                <Text style={styles.importText}>＋ Import CBZ / CBR files from this phone</Text>
              )}
            </Pressable>
            {importError ? <Body style={{ color: Colors.danger, fontSize: 12 }}>{importError}</Body> : null}
          </View>
        ) : null}
      </ScrollView>
    );
  }

  // Find
  const chips = (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={{ paddingHorizontal: Spacing.three, gap: Spacing.two }}>
      {[{ id: WEB, displayName: 'GetComics + Pirate Bay' }, { id: MANGA, displayName: 'Manga' }, { id: WEBTOONS, displayName: 'WEBTOON' }, { id: MANGADEX, displayName: 'MangaDex' }, ...shownSources].map((s) => (
        <Pressable
          key={s.id}
          onPress={() => {
            setSource(s.id);
            setResults(null);
          }}
          style={[styles.chip, source === s.id && { backgroundColor: Colors.accent }]}>
          <Text style={[styles.chipText, source === s.id && { color: Colors.accentText }]}>
            {s.displayName}
          </Text>
        </Pressable>
      ))}
    </ScrollView>
  );

  if (source === WEB) {
    return (
      <ScrollView
        style={styles.screen}
        contentContainerStyle={{ paddingVertical: Spacing.three, gap: Spacing.four }}
        keyboardShouldPersistTaps="handled">
        {tabs}
        {chips}
        <ComicFind onGrabbed={() => {}} />
      </ScrollView>
    );
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={{ paddingVertical: Spacing.three, gap: Spacing.four }}>
      {tabs}
      {chips}
      <View style={{ paddingHorizontal: Spacing.three }}>
        <Input
          placeholder={`Search ${source === MANGA ? 'manga (e.g. Jujutsu Kaisen, Solo Leveling)' : source === WEBTOONS ? 'WEBTOON (e.g. Dungeon Crawler Carl)' : current ? current.name : 'MangaDex'}`}
          value={query}
          onChangeText={(t) => {
            setQuery(t);
            if (!t) setSubmitted('');
          }}
          returnKeyType="search"
          onSubmitEditing={search}
          clearButtonMode="while-editing"
        />
      </View>

      {submitted ? (
        <View style={{ gap: Spacing.two }}>
          <Heading style={{ paddingHorizontal: Spacing.three }}>“{submitted}”</Heading>
          {searchError ? (
            <Body style={{ color: Colors.danger, paddingHorizontal: Spacing.three }}>{searchError}</Body>
          ) : !results ? (
            <PixelSpinner size="small" color={Colors.accent} />
          ) : results.length === 0 ? (
            <Body muted style={{ paddingHorizontal: Spacing.three }}>No results.</Body>
          ) : (
            <View style={styles.grid}>
              {results.map((c) => (
                <ComicTile key={c.id} comic={c} width={tileWidth} />
              ))}
            </View>
          )}
        </View>
      ) : source === MANGA ? (
        <>
          <ListRow key="wc:popular" title="Popular manga" load={(page) => searchWeebCentral('', 'Popularity', (page - 1) * 32)} />
          <ListRow key="wc:latest" title="Latest updates" load={(page) => searchWeebCentral('', 'Latest Updates', (page - 1) * 32)} />
          <Body muted style={{ fontSize: 12, paddingHorizontal: Spacing.three }}>
            Manga and manhwa from Weeb Central (the full catalogue: Jujutsu Kaisen, Solo Leveling,
            One Piece…). Read online, or download chapters to the phone from the comic’s page.
          </Body>
        </>
      ) : source === WEBTOONS ? (
        <Body muted style={{ fontSize: 12, paddingHorizontal: Spacing.three }}>
          WEBTOON series read online (nothing is downloaded): search for one, open it, tap an
          episode. The end of each episode has a Next button, and it shows up in your Library
          under Reading online.
        </Body>
      ) : current ? (
        <>
          <ListRow
            key={`${current.id}:popular`}
            title={`Popular on ${current.name}`}
            load={async (page) => (await browseSuwayomi(current.id, 'POPULAR', page)).comics}
          />
          {current.supportsLatest ? (
            <ListRow
              key={`${current.id}:latest`}
              title="Latest updates"
              load={async (page) => (await browseSuwayomi(current.id, 'LATEST', page)).comics}
            />
          ) : null}
        </>
      ) : (
        <>
          <ListRow key="md:popular" title="Popular" load={(page) => listComics('popular', (page - 1) * 24)} />
          <ListRow key="md:latest" title="Latest updates" load={(page) => listComics('latest', (page - 1) * 24)} />
          <ListRow key="md:top" title="Top rated" load={(page) => listComics('top', (page - 1) * 24)} />
          <Body muted style={{ fontSize: 12, paddingHorizontal: Spacing.three }}>
            Comics and manga from MangaDex. Big licensed series (Jujutsu Kaisen, Solo Leveling…)
            have been taken down here: use the Manga chip for those. For Mihon extensions
            (Keiyoushi), connect Suwayomi in Settings → Comics.
          </Body>
        </>
      )}
    </ScrollView>
  );
}

function ListRow({ title, load }: { title: string; load: (page: number) => Promise<Comic[]> }) {
  const Colors = useColors();
  const [items, setItems] = useState<Comic[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [page, setPage] = useState(1);

  useEffect(() => {
    let cancelled = false;
    load(1).then(
      (r) => !cancelled && setItems(r),
      (e) => !cancelled && setError(e.message),
    );
    return () => {
      cancelled = true;
    };
    // Each row loads once; its key changes when the source does.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function more() {
    if (!items || loadingMore) return;
    setLoadingMore(true);
    try {
      const next = await load(page + 1);
      setPage(page + 1);
      setItems((cur) => [...(cur ?? []), ...next.filter((n) => !cur?.some((c) => c.id === n.id))]);
    } catch {
      // Keep what we have.
    } finally {
      setLoadingMore(false);
    }
  }

  return (
    <View style={{ gap: Spacing.two }}>
      <Heading style={{ paddingHorizontal: Spacing.three }}>{title}</Heading>
      {error ? (
        <Body style={{ color: Colors.danger, paddingHorizontal: Spacing.three }}>{error}</Body>
      ) : !items ? (
        <PixelSpinner size="small" color={Colors.accent} style={{ alignSelf: 'flex-start', marginLeft: Spacing.three }} />
      ) : (
        <FlatList
          horizontal
          // Rows of posters: only keep the visible ones (and a little either side) mounted.
          initialNumToRender={6}
          maxToRenderPerBatch={6}
          windowSize={5}
          data={items}
          keyExtractor={(c) => c.id}
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ paddingHorizontal: Spacing.three, gap: Spacing.three }}
          onEndReached={more}
          onEndReachedThreshold={0.5}
          renderItem={({ item }) => <ComicTile comic={item} />}
          ListFooterComponent={loadingMore ? <PixelSpinner size="small" color={Colors.accent} /> : null}
        />
      )}
    </View>
  );
}

const useStyles = makeStyles((Colors) => ({
  screen: { flex: 1, backgroundColor: Colors.background },
  importButton: {
    borderWidth: 1,
    borderColor: Colors.border,
    borderStyle: 'dashed',
    borderRadius: Radius.lg,
    padding: Spacing.three,
    alignItems: 'center',
  },
  importText: { color: Colors.accent, fontWeight: '700' },
  chip: {
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
    borderRadius: 0,
    backgroundColor: Colors.surfaceRaised,
  },
  chipText: { color: Colors.text, fontWeight: '700', fontSize: 13 },
  sections: { flexDirection: 'row', gap: Spacing.two, paddingHorizontal: Spacing.three },
  section: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: Spacing.two + 2,
    borderWidth: 2,
    borderColor: Colors.border,
  },
  sectionOn: { backgroundColor: Colors.accent, borderColor: Colors.accent },
  sectionText: { color: Colors.text, fontFamily: PixelFont, fontSize: 14 },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.three,
    paddingHorizontal: Spacing.three,
  },
}));

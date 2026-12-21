import Ionicons from '@/components/pixel-icons';
import { Image } from 'expo-image';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import {
  BackHandler,
  Animated,
  Alert,
  FlatList,
  Platform,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { CalendarRow } from '@/components/calendar';
import { FadeIn, PosterSkeletons, usePressScale, PixelSpinner } from '@/components/fx';
import { Body, Button, EmptyState, Heading, Input, Notches, ProgressBar } from '@/components/ui';
import { Pixel, PosterSize, Radius, Spacing, makeStyles, tvFont, useColors, TvRowPad } from '@/constants/theme';
import { IS_TV } from '@/constants/tv';
import { fetchMetas, isBrowsable, supportsSearch, catalogTab } from '@/lib/addons';
import { useAddons } from '@/lib/hooks';
import { searchAnilist } from '@/lib/anilist';
import { searchKitsu } from '@/lib/kitsu';
import type { CatalogDef, InstalledAddon, MetaPreview } from '@/lib/types';
import { usePrefs } from '@/lib/prefs';
import { getPlayback, isConnected, traktConfigured } from '@/lib/trakt';
import { getPlaybackRows, linkedAnimeImdb, removePlayback } from '@/lib/trakt-library';
import {
  getHiddenContinue,
  getWatchProgress,
  isDone,
  markAnime,
  removeWatchProgress,
  resumeSavedStream,
  streamsRoute,
  type WatchProgress,
  isAnime,
} from '@/lib/video';

import { TraktRows, TraktSearchRow } from './trakt-rows';
import { TrackerRows } from './tracker-rows';
import { Pressable } from '@/components/focusable';

type Props = { type: 'movie' | 'series' | 'anime'; noun: string };

/** Continue watching tiles are 16:9; bigger on a TV across the room (like PosterSize). */
const CONTINUE_WIDTH = IS_TV ? 270 : 200;

/** Home screen for Shows and Movies: search, continue watching, then every addon catalog as a row. */
export function VideoBrowse({ type, noun }: Props) {
  const Colors = useColors();
  const styles = useStyles();
  const { addons, loaded } = useAddons();
  const [query, setQuery] = useState('');
  const [submitted, setSubmitted] = useState('');
  // TV: the search box only shows after Search (in the tab bar) is pressed, so the remote
  // starts on a poster instead of the keyboard.
  const { search: searchAsked } = useLocalSearchParams<{ search?: string }>();
  const showSearch = !IS_TV || !!searchAsked || !!query || !!submitted;
  const [continueCount, setContinueCount] = useState(0);
  const hasContinue = continueCount > 0;
  // Searching Shows is TV only (anime catalogs would bury it; the Anime tab has its own search).
  // Searching Anime also searches the show catalogs (Cinemeta, AIOMetadata… often know an
  // anime Kitsu doesn't).
  const inTab = (tab: string) =>
    tab === type || tab === 'all' || (!!submitted && type === 'anime' && tab === 'series');
  const rows = addons.flatMap((addon) =>
    addon.manifest.catalogs
      .filter((c) => inTab(catalogTab(addon, c)) && (submitted ? supportsSearch(c) : isBrowsable(c)))
      .map((catalog) => ({ addon, catalog })),
  );
  // Anime search: every search above plus Kitsu's and AniList's own, as one row (AnimeSearchRow).
  const animeSearch = !!submitted && type === 'anime';
  const clear = () => {
    setQuery('');
    setSubmitted('');
    // TV: hide the search box again.
    if (IS_TV) router.setParams({ search: '' });
  };
  // Android back while showing results: back to the rows, not out of the tab.
  useEffect(() => {
    if (!submitted) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      clear();
      return true;
    });
    return () => sub.remove();
  }, [submitted]);

  if (loaded && !addons.some((a) => a.manifest.catalogs.some((c) => [type, 'all'].includes(catalogTab(a, c))))) {
    return (
      <View style={styles.screen}>
        <EmptyState icon="apps-outline"
          title={`No ${noun} yet`}
          body={
            type === 'anime'
              ? 'Install an anime addon (Kitsu is suggested in Addons), plus one that provides streams.'
              : `Install an addon with ${noun} catalogs (Cinemeta is a good start), plus one that provides streams.`
          }>
          <Button label="Manage addons" onPress={() => router.push('/addons')} />
        </EmptyState>
      </View>
    );
  }

  // Only the catalog rows near the screen are mounted (and fetch): a long list of addon
  // catalogs no longer loads every row at once when the tab opens.
  return (
    <FlatList
      style={styles.screen}
      contentContainerStyle={{ paddingVertical: Spacing.three }}
      data={animeSearch ? [] : rows}
      keyExtractor={({ addon, catalog }) => `${addon.manifest.id}/${catalog.id}/${submitted}`}
      initialNumToRender={3}
      maxToRenderPerBatch={3}
      windowSize={7}
      keyboardShouldPersistTaps="handled"
      ListHeaderComponent={
        <View style={{ gap: Spacing.four, paddingBottom: Spacing.four }}>
          {showSearch ? (
          <View style={styles.searchRow}>
            <View style={{ flex: 1 }}>
              <Input
                key={searchAsked}
                autoFocus={IS_TV && !!searchAsked}
                placeholder={`Search ${noun}`}
                value={query}
                onChangeText={setQuery}
                returnKeyType="search"
                onSubmitEditing={() => setSubmitted(query.trim())}
              />
            </View>
            {query || submitted ? (
              <Pressable onPress={clear} hitSlop={10} accessibilityLabel="Clear search">
                <Ionicons name="close-circle" size={28} color={Colors.textSecondary} />
              </Pressable>
            ) : null}
          </View>
          ) : null}

          {!submitted ? <ContinueWatchingRow type={type} onCount={setContinueCount} /> : null}
          {!submitted && type !== 'movie' ? <CalendarRow type={type} /> : null}
          {!submitted ? <TrackerRows type={type} /> : null}
          {!submitted ? <TraktRows type={type} /> : null}

          {submitted && rows.length === 0 && !animeSearch ? (
            <EmptyState icon="search" title="Nothing to search" body={`None of your addons can search ${noun}.`} />
          ) : null}
          {submitted && type !== 'anime' ? <TraktSearchRow type={type} query={submitted} /> : null}
          {animeSearch ? (
            <AnimeSearchRow key={`anime/${submitted}`} query={submitted} addons={addons} rows={rows} />
          ) : null}
        </View>
      }
      renderItem={({ item: { addon, catalog }, index }) => (
        <CatalogRow
          addon={addon}
          catalog={catalog}
          search={submitted || undefined}
          spaced
          // TV: with nothing to continue, the remote starts on the first poster.
          preferFocus={IS_TV && index === 0 && !hasContinue && !submitted}
        />
      )}
    />
  );
}

/** Movies and episodes you started (plus Trakt's, when connected). All types when `type` is omitted. */
export function ContinueWatchingRow({ type, onCount }: { type?: string; onCount?: (n: number) => void }) {
  const { prefs } = usePrefs();
  const styles = useStyles();
  const [continuing, setContinuing] = useState<WatchProgress[]>([]);
  const [starting, setStarting] = useState<string | null>(null);
  const Colors = useColors();

  /** One tap: the same stream again from where you stopped; else the stream picker / title. */
  async function open(item: WatchProgress) {
    if (starting) return;
    if (item.stream) {
      setStarting(item.key);
      const ok = await resumeSavedStream(item).catch(() => false);
      setStarting(null);
      if (ok) router.push('/watch');
      else router.push(streamsRoute(item));
      return;
    }
    if (item.link) router.push({ pathname: '/title', params: { type: item.link.type, id: item.link.id } });
  }

  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      (async () => {
        const local = await getWatchProgress();
        let merged = local;
        if (prefs.traktContinueWatching && (await traktConfigured()) && (await isConnected())) {
          // Local entries win (they have exact positions); Trakt fills in the rest.
          const remote = await getPlayback().catch(() => []);
          merged = [...local, ...remote.filter((r) => !local.some((l) => l.key === r.key))].sort(
            (a, b) => b.updatedAt - a.updatedAt,
          );
        }
        const hidden = await getHiddenContinue();
        // Anime tab: the anime you're in the middle of (Kitsu/MAL ids, or opened from Anime).
        // Trakt's paused items have IMDb ids: anime you've linked (opened from Anime) count too.
        const linked = type === 'anime' ? await linkedAnimeImdb() : new Set<string>();
        const anime =
          type === 'anime'
            ? await Promise.all(merged.map(async (p) => (await isAnime(p.link)) || linked.has(p.link?.id ?? '')))
            : [];
        const fits = (p: WatchProgress, i: number) => !type || (type === 'anime' ? anime[i] : p.link?.type === type);
        if (!cancelled) setContinuing(merged.filter((p, i) => fits(p, i) && !hidden.has(p.key) && !isDone(p)));
      })();
      return () => {
        cancelled = true;
      };
    }, [type, prefs.traktContinueWatching]),
  );

  useEffect(() => {
    onCount?.(continuing.length);
  }, [continuing.length, onCount]);

  /** Hold an item (TV: its ✕ button): remove it here and from Trakt's paused list. */
  function remove(item: WatchProgress) {
    const go = async () => {
      setContinuing((c) => c.filter((p) => p.key !== item.key));
      await removeWatchProgress(item.key);
      if ((await traktConfigured()) && (await isConnected())) {
        const rows = await getPlaybackRows().catch(() => []);
        const match = rows.find(
          (r) =>
            (r.item.kind === 'movie' ? r.item.imdb : `${r.item.imdb}:${r.item.season}:${r.item.episode}`) ===
            item.key,
        );
        if (match) removePlayback(match.id).catch(() => {});
      }
    };
    const label = item.subtitle ? `${item.title} · ${item.subtitle}` : item.title;
    if (Platform.OS === 'web') {
      if (window.confirm(`Remove ${label} from Continue watching?`)) go();
      return;
    }
    Alert.alert('Remove from Continue watching', label, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: go },
    ]);
  }

  if (!continuing.length) return null;
  return (
    <View style={{ gap: Spacing.two }}>
      <Heading style={{ paddingHorizontal: Spacing.three }}>Continue watching</Heading>
      <Text style={[styles.tileSub, { paddingHorizontal: Spacing.three, marginTop: -4 }]}>
        {IS_TV ? 'Press ✕ under one to remove it' : 'Hold one to remove it'}
      </Text>
      <FlatList
        horizontal
        // Rows of posters: only keep the visible ones (and a little either side) mounted.
        initialNumToRender={6}
        maxToRenderPerBatch={6}
        windowSize={5}
        data={continuing}
        keyExtractor={(p) => p.key}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={[{ paddingHorizontal: Spacing.three, gap: Spacing.three }, TvRowPad]}
        renderItem={({ item, index }) => (
          <View style={{ width: CONTINUE_WIDTH, gap: 6 }}>
          <Pressable
            style={{ gap: 6 }}
            onLongPress={() => remove(item)}
            // TV: the remote starts on what you were last watching.
            hasTVPreferredFocus={IS_TV && index === 0}
            onPress={() => open(item)}>
            <View style={styles.landscape}>
              {item.poster ? (
                <Image
                  source={{ uri: item.poster }}
                  style={StyleSheet.absoluteFill}
                  contentFit="cover"
                  cachePolicy="memory-disk"
                  recyclingKey={item.key}
                />
              ) : null}
              {starting === item.key ? (
                <View style={[StyleSheet.absoluteFill, styles.starting]}>
                  <PixelSpinner size="small" color={Colors.accent} />
                </View>
              ) : null}
            </View>
            <ProgressBar value={item.duration ? item.position / item.duration : 0} />
            <Text numberOfLines={1} style={styles.tileTitle}>
              {item.title}
            </Text>
            {item.subtitle ? (
              <Text numberOfLines={1} style={styles.tileSub}>
                {item.subtitle}
              </Text>
            ) : null}
          </Pressable>
          {/* TV remotes can't hold: a small ✕ under the tile removes it. */}
          {IS_TV ? (
            <Pressable onPress={() => remove(item)} accessibilityLabel="Remove from Continue watching" style={styles.removeBtn}>
              <Ionicons name="close-circle" size={22} color={Colors.textSecondary} />
              <Text style={styles.tileSub}>Remove</Text>
            </Pressable>
          ) : null}
          </View>
        )}
      />
    </View>
  );
}

export function CatalogRow({
  addon,
  catalog,
  search,
  spaced,
  preferFocus,
}: {
  addon: InstalledAddon;
  catalog: CatalogDef;
  search?: string;
  /** In a list of rows: room below it (a row that hides itself takes none). */
  spaced?: boolean;
  /** TV: the remote starts on this row's first poster. */
  preferFocus?: boolean;
}) {
  const Colors = useColors();
  const [metas, setMetas] = useState<MetaPreview[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchMetas(addon, catalog, { search })
      // Entries with no title and no poster (just a year) are an addon's broken placeholders.
      .then((m) => !cancelled && setMetas(m.filter((x) => x.name?.trim() || x.poster)))
      .catch((e) => !cancelled && setError(String(e.message ?? e)));
    return () => {
      cancelled = true;
    };
  }, [addon, catalog, search]);

  // Browsing: a catalog that failed or came back empty is dead, so it doesn't take up a row.
  // (Searching keeps the row, saying "No matches", so the page doesn't jump around.)
  if (!search && (error || metas?.length === 0)) return null;

  return (
    <View style={{ gap: Spacing.two, paddingBottom: spaced ? Spacing.four : 0 }}>
      <View style={{ paddingHorizontal: Spacing.three }}>
        <Heading>{search ? `“${search}” · ${catalog.name}` : catalog.name}</Heading>
        <Body muted style={{ fontSize: tvFont(12) }}>
          {addon.manifest.name}
        </Body>
      </View>
      {error ? (
        <Body style={{ paddingHorizontal: Spacing.three, color: Colors.danger }}>{error}</Body>
      ) : metas && !metas.length ? (
        <Body muted style={{ paddingHorizontal: Spacing.three }}>
          No matches.
        </Body>
      ) : !metas ? (
        <PosterSkeletons />
      ) : (
        <FlatList
          horizontal
          // Rows of posters: only keep the visible ones (and a little either side) mounted.
          initialNumToRender={6}
          maxToRenderPerBatch={6}
          windowSize={5}
          data={metas}
          keyExtractor={(m) => m.id}
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={[{ paddingHorizontal: Spacing.three, gap: Spacing.three }, TvRowPad]}
          renderItem={({ item, index }) => (
            <PosterTile
              preferFocus={!!preferFocus && index === 0}
              meta={item}
              addonId={addon.manifest.id}
              anime={catalogTab(addon, catalog) === 'anime'}
            />
          )}
        />
      )}
    </View>
  );
}

const ANIME_ID = /^(kitsu|mal|anilist|anidb)[:_]/i;
const yearOf = (m: MetaPreview) => String(m.releaseInfo ?? '').slice(0, 4);
const nameKey = (m: MetaPreview) => `${m.name.toLowerCase().replace(/[^a-z0-9]+/g, '')}|${yearOf(m)}`;

type SearchPart = { metas: MetaPreview[]; anime: boolean; addonId?: string };
type SearchHit = { meta: MetaPreview; addonId?: string; anime: boolean };

/**
 * Results from several searches as one list: the same title once (same id, IMDb id, or
 * name + year; the first source's version wins), anime-looking ones first (from an anime
 * catalog, Kitsu / AniList / MAL ids, or an "Anime" genre).
 */
function mergeSearch(parts: SearchPart[]): SearchHit[] {
  const out: SearchHit[] = [];
  const at = new Map<string, number>();
  for (const part of parts) {
    for (const meta of part.metas) {
      if (!meta?.id || !meta.name) continue;
      const keys = [meta.id, meta.imdb_id, nameKey(meta)].filter((k): k is string => !!k);
      const anime = part.anime || ANIME_ID.test(meta.id) || !!meta.genres?.some((g) => /anime/i.test(g));
      const same = keys.map((k) => at.get(k)).find((n) => n !== undefined);
      if (same !== undefined) {
        out[same].anime ||= anime;
        keys.forEach((k) => at.set(k, same));
        continue;
      }
      keys.forEach((k) => at.set(k, out.length));
      out.push({ meta, addonId: part.addonId, anime });
    }
  }
  return [...out.filter((h) => h.anime), ...out.filter((h) => !h.anime)];
}

/**
 * The Anime tab's search: every addon search for shows and anime (the same ones the Shows
 * tab asks), plus Kitsu's own search and AniList's, as one row. Fills in as each answers.
 */
function AnimeSearchRow({
  query,
  addons,
  rows,
}: {
  query: string;
  addons: InstalledAddon[];
  rows: { addon: InstalledAddon; catalog: CatalogDef }[];
}) {
  const Colors = useColors();
  const [hits, setHits] = useState<SearchHit[] | null>(null);
  // Keyed by the query, so a new search starts fresh.
  const [pending, setPending] = useState(rows.length + 2);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const isKitsu = (a: InstalledAddon) => /kitsu/i.test(`${a.manifest.id} ${a.manifest.name}`);
    // Order decides which copy of a title is kept: Kitsu first (its streams know anime
    // episode numbering), then anime catalogs and AniList, then everything else.
    const sources = [
      ...rows.map(({ addon, catalog }) => ({
        rank: isKitsu(addon) ? 0 : catalogTab(addon, catalog) === 'anime' ? 1 : 3,
        anime: catalogTab(addon, catalog) === 'anime',
        addonId: addon.manifest.id,
        load: () => fetchMetas(addon, catalog, { search: query }),
      })),
      { rank: 0, anime: true, addonId: rows.find((r) => isKitsu(r.addon))?.addon.manifest.id, load: () => searchKitsu(query, addons) },
      { rank: 2, anime: true, addonId: undefined, load: () => searchAnilist(query, addons) },
    ]
      .map((src, i) => ({ ...src, i }))
      .sort((a, b) => a.rank - b.rank || a.i - b.i);
    const got: (SearchPart | undefined)[] = sources.map(() => undefined);
    let left = sources.length;
    let firstError: string | null = null;
    sources.forEach((src, n) => {
      src
        .load()
        .then((metas) => {
          got[n] = { metas, anime: src.anime, addonId: src.addonId };
        })
        .catch((e) => {
          firstError ??= String(e?.message ?? e);
        })
        .finally(() => {
          left -= 1;
          if (cancelled) return;
          const merged = mergeSearch(got.filter((p): p is SearchPart => !!p));
          setPending(left);
          if (merged.length || !left) setHits(merged);
          if (!left && !merged.length && firstError && !got.some(Boolean)) setError(firstError);
        });
    });
    return () => {
      cancelled = true;
    };
    // rows is rebuilt every render; the query (and the addons) are what matter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, addons]);

  return (
    <View style={{ gap: Spacing.two }}>
      <View style={{ paddingHorizontal: Spacing.three }}>
        <Heading>{`“${query}” · Anime`}</Heading>
        <Body muted style={{ fontSize: tvFont(12) }}>
          {pending ? 'Searching your addons, Kitsu and AniList…' : 'Your addons, Kitsu and AniList'}
        </Body>
      </View>
      {error ? (
        <Body style={{ paddingHorizontal: Spacing.three, color: Colors.danger }}>{error}</Body>
      ) : hits && !hits.length ? (
        <Body muted style={{ paddingHorizontal: Spacing.three }}>
          No matches.
        </Body>
      ) : !hits ? (
        <PosterSkeletons />
      ) : (
        <FlatList
          horizontal
          initialNumToRender={6}
          maxToRenderPerBatch={6}
          windowSize={5}
          data={hits}
          keyExtractor={(h) => h.meta.id}
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={[{ paddingHorizontal: Spacing.three, gap: Spacing.three }, TvRowPad]}
          renderItem={({ item }) => <PosterTile meta={item.meta} addonId={item.addonId} anime />}
        />
      )}
    </View>
  );
}

export function PosterTile({
  meta,
  addonId,
  anime,
  preferFocus,
}: {
  preferFocus?: boolean;
  meta: MetaPreview;
  addonId?: string;
  /** From an anime catalog: plays English audio + subtitles first. */
  anime?: boolean;
}) {
  const styles = useStyles();
  const press = usePressScale();
  return (
    <FadeIn>
    <Pressable
      style={{ width: PosterSize.width, gap: 4 }}
      hasTVPreferredFocus={preferFocus}
      onPressIn={press.onPressIn}
      onPressOut={press.onPressOut}
      onPress={() => {
        if (anime) markAnime(meta.id).catch(() => {});
        router.push({
          pathname: '/title',
          params: { type: meta.type, id: meta.id, addon: addonId ?? '' },
        });
      }}>
      <Animated.View style={[styles.poster, { transform: [{ scale: press.scale }] }]}>
        {meta.poster ? (
          <Image
            source={{ uri: meta.poster }}
            style={StyleSheet.absoluteFill}
            contentFit="cover"
            transition={150}
            // Rows scroll back and forth a lot (TV remote): keep posters ready, reuse tiles cleanly.
            cachePolicy="memory-disk"
            recyclingKey={meta.id}
          />
        ) : (
          <Text style={styles.posterFallback} numberOfLines={3}>
            {meta.name}
          </Text>
        )}
        <Notches />
      </Animated.View>
      <Text numberOfLines={1} style={styles.tileTitle}>
        {meta.name}
      </Text>
      {meta.releaseInfo ? <Text style={styles.tileSub}>{meta.releaseInfo}</Text> : null}
    </Pressable>
    </FadeIn>
  );
}

const useStyles = makeStyles((Colors) => ({
  starting: { alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.55)' },
  screen: { flex: 1, backgroundColor: Colors.background },
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, paddingHorizontal: Spacing.three },
  poster: {
    width: PosterSize.width,
    height: PosterSize.height,
    borderRadius: Radius.md,
    backgroundColor: Colors.surfaceRaised,
    // A framed pixel poster: 2px edge, hard drop shadow, notched corners.
    borderWidth: Pixel.border,
    borderColor: Colors.border,
    boxShadow: `${Pixel.shadow}px ${Pixel.shadow}px 0px #000000`,
    alignItems: 'center',
    justifyContent: 'center',
  },
  posterFallback: {
    color: Colors.textSecondary,
    textAlign: 'center',
    padding: Spacing.two,
    fontSize: 12,
  },
  landscape: {
    width: CONTINUE_WIDTH,
    height: Math.round((CONTINUE_WIDTH * 9) / 16),
    borderRadius: Radius.md,
    backgroundColor: Colors.surfaceRaised,
    overflow: 'hidden',
  },
  tileTitle: { color: Colors.text, fontSize: tvFont(13), fontWeight: '600' },
  tileSub: { color: Colors.textSecondary, fontSize: tvFont(12) },
  removeBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', paddingVertical: 4, paddingHorizontal: 6 },
}));

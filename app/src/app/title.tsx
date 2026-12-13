import { Image } from 'expo-image';
import { router, Stack, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';


import { DownloadedPlay } from '@/components/downloaded-play';
import { LinkToTrakt, TraktActions, useTraktConnected } from '@/components/trakt-actions';
import { getShowProgress, onEpisodeFinished, rememberEpisode, setEpisodeWatched, traktLink } from '@/lib/trakt-library';
import { idsFor } from '@/components/tracker-actions';
import { TrackerPlus } from '@/components/tracker-sheet';
import { CalendarButton } from '@/components/calendar';
import { PixelBlock, PixelPlay } from '@/components/pixel-art';
import { MoreLikeThis, RatingsRow, TmdbDetails, useEnrichment } from '@/components/title-extras';
import { Body, EmptyState, Title } from '@/components/ui';
import { PixelFont, Radius, Spacing, makeStyles, useColors } from '@/constants/theme';
import { fetchMeta } from '@/lib/addons';
import { kitsuMeta } from '@/lib/kitsu';
import { getActiveAddons } from '@/lib/storage';
import type { Episode, MetaDetail } from '@/lib/types';
import { getWatchProgress, setSeriesContext } from '@/lib/video';
import { getStats } from '@/lib/stats';
import { getTrackerWatchedEpisodes } from '@/lib/tracker';
import { PixelCheck } from '@/components/pixel-check';
import { Pressable } from '@/components/focusable';

const episodeNumber = (e: Episode) => e.episode ?? e.number ?? 0;

/** The episode in Trakt's numbering (Kitsu gives IMDb season/episode when they differ). */
const traktEp = (e: Episode) => `${e.imdbSeason ?? e.season}:${e.imdbEpisode ?? episodeNumber(e)}`;

/** "S1 E3" (or just "E3" for anime without seasons). */
const episodeCode = (e: Episode) => (e.season !== undefined ? `S${e.season} E${episodeNumber(e)}` : `E${episodeNumber(e)}`);

function episodeLabel(e: Episode) {
  const name = e.title ?? e.name;
  const code = e.season !== undefined ? episodeCode(e) : '';
  return [code, name].filter(Boolean).join(' · ');
}

/** Still to air: its release date is in the future. */
const notAired = (e: Episode) => !!e.released && new Date(e.released).getTime() > Date.now();

const PLAY_HEIGHT = 56;

/**
 * Details for a movie or show: a big PLAY (the movie, or a show's next episode) and a "+"
 * for Tracker lists and rating. Shows list seasons and episodes below; a movie's streams open
 * from PLAY (so the page stays quick when you only want to add it to a list).
 */
export default function TitleScreen() {
  const Colors = useColors();
  const styles = useStyles();
  const { type, id, addon } = useLocalSearchParams<{
    type: string;
    id: string;
    addon?: string;
  }>();
  // The backdrop runs from the very top (behind the status bar and a see-through header),
  // 16:9 of the screen width (at least 260, and no more than ~60% of a TV screen).
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const heroHeight = Math.round(Math.min(Math.max(260, (width * 9) / 16), Math.max(260, height * 0.6)));
  const [meta, setMeta] = useState<MetaDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [season, setSeason] = useState<number | null>(null);
  // TMDB extras (cast, trailer, age rating, More like this) when a TMDB key is set.
  const extra = useEnrichment(id, type);
  // Trakt: which episodes you've watched (hold an episode to change it).
  const trakt = useTraktConnected();
  const [watchedEps, setWatchedEps] = useState<Set<string>>(new Set());
  const [epError, setEpError] = useState<string | null>(null);
  // The IMDb id Trakt knows this by (anime from Kitsu etc. get linked); undefined while looking.
  const [imdb, setImdb] = useState<string | null | undefined>(/^tt\d+$/.test(id) ? id : undefined);
  useEffect(() => {
    if (!trakt || type === 'movie' || !imdb) return;
    getShowProgress(imdb).then((p) => setWatchedEps(new Set(p.done)), () => {});
    // Finished in the player: tick it now.
    return onEpisodeFinished((show, key) => {
      if (show === imdb) setWatchedEps((cur) => new Set(cur).add(key));
    });
  }, [trakt, type, imdb]);
  async function toggleEpisode(e: Episode) {
    if (!trakt || !imdb) return;
    const key = traktEp(e);
    const [season, ep] = key.split(':').map(Number);
    if (!Number.isFinite(season) || !Number.isFinite(ep)) return;
    const on = !watchedEps.has(key);
    setWatchedEps((cur) => {
      const next = new Set(cur);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });
    try {
      setEpError(null);
      await setEpisodeWatched(imdb, season, ep, on);
    } catch (e) {
      setEpError(e instanceof Error ? e.message : String(e));
    }
  }

  // Watched marks without Trakt: what you finished here, how far into each episode, and
  // what your 128bit Tracker says (Tracker counts episodes watched anywhere).
  const [doneHere, setDoneHere] = useState<Set<string>>(new Set());
  const [partial, setPartial] = useState<Map<string, number>>(new Map());
  const [trackerEps, setTrackerEps] = useState<Set<string>>(new Set());
  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      (async () => {
        // A movie only needs how far into it you are (RESUME).
        if (type === 'movie') {
          const part = new Map<string, number>();
          for (const p of await getWatchProgress().catch(() => [])) if (p.duration > 0) part.set(p.key, Math.min(1, p.position / p.duration));
          if (!cancelled) setPartial(part);
          return;
        }
        const stats = await getStats().catch(() => null);
        const done = new Set(Object.entries(stats?.watched ?? {}).filter(([, w]) => w.finished).map(([k]) => k));
        const part = new Map<string, number>();
        for (const p of await getWatchProgress().catch(() => [])) if (p.duration > 0) part.set(p.key, Math.min(1, p.position / p.duration));
        if (!cancelled) {
          setDoneHere(done);
          setPartial(part);
        }
        const ids: Record<string, string | number> | null = /^tt\d+$/.test(id) ? { imdb: id } : id.startsWith('kitsu:') ? { kitsu: Number(id.split(':')[1]) } : null;
        if (ids) getTrackerWatchedEpisodes(ids).then((s) => !cancelled && setTrackerEps(s), () => {});
      })();
      return () => {
        cancelled = true;
      };
    }, [id, type]),
  );
  const isWatched = (e: Episode) =>
    watchedEps.has(traktEp(e)) || doneHere.has(e.id) || trackerEps.has(`${e.season ?? 1}:${episodeNumber(e)}`);

  useEffect(() => {
    getActiveAddons()
      .then((addons) => fetchMeta(addons, type, id, addon))
      // A Kitsu search result no addon can show: Kitsu's own details (so Tracker buttons work).
      .catch((e) => (id.startsWith('kitsu:') ? kitsuMeta(id) : Promise.reject(e)))
      .then(setMeta)
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, [type, id, addon]);
  useEffect(() => {
    if (!trakt || !meta || imdb) return;
    traktLink(id, meta, type === 'movie' ? 'movie' : 'show').then(setImdb, () => setImdb(null));
  }, [trakt, meta, id, type, imdb]);

  const seasons = useMemo(() => {
    const set = new Set((meta?.videos ?? []).map((v) => v.season ?? 0));
    // Season 0 is usually "specials": list it last.
    return [...set].sort((a, b) => (a === 0 ? 1 : b === 0 ? -1 : a - b));
  }, [meta]);
  const currentSeason = season ?? seasons[0] ?? null;
  const episodes = (meta?.videos ?? [])
    .filter((v) => (v.season ?? 0) === currentSeason)
    .sort((a, b) => episodeNumber(a) - episodeNumber(b));

  if (!meta) {
    return (
      <View style={styles.center}>
        <Stack.Screen options={heroHeader} />
        {error ? (
          <EmptyState title="Couldn’t load this title" body={error} />
        ) : (
          <ActivityIndicator color={Colors.accent} />
        )}
      </View>
    );
  }

  const isSeries = (type === 'series' || type === 'anime') && (meta.videos?.length ?? 0) > 0;
  // (Not written as isSeries && …: TypeScript would then narrow `type` inside the panes.)
  const twoPane = [isSeries, width >= 700].every(Boolean);
  const trackerRef = {
    type: type === 'movie' ? 'movie' : type === 'anime' || id.startsWith('kitsu:') ? 'anime' : 'show',
    title: meta.name,
    year: Number(String(meta.releaseInfo ?? '').slice(0, 4)) || undefined,
    poster: meta.poster,
    ids: { ...idsFor(id), ...idsFor(imdb) },
  } as const;
  // Watch order for "Next episode": regular seasons in order, specials skipped.
  const watchOrder = (meta.videos ?? [])
    // Anime often has no seasons at all: then every episode counts.
    .filter((v) => (v.season ?? 0) > 0 || !meta.videos?.some((x) => x.season))
    .sort((a, b) => (a.season ?? 0) - (b.season ?? 0) || episodeNumber(a) - episodeNumber(b));

  /** Start an episode: pick its stream (the same for its row and for PLAY). */
  function playEpisode(e: Episode) {
    if (!meta) return;
    // Anime: remember its Trakt episode so finishing it ticks it on Trakt.
    if (imdb && imdb !== id) rememberEpisode(e.id, `${imdb}:${traktEp(e)}`);
    setSeriesContext({ metaId: id, episodes: watchOrder.map((v) => ({ id: v.id, label: episodeLabel(v) })) });
    router.push({
      pathname: '/streams',
      params: {
        type,
        id: e.id,
        title: meta.name,
        subtitle: episodeLabel(e),
        poster: e.thumbnail ?? meta.background ?? meta.poster ?? '',
        linkId: id,
      },
    });
  }

  // The episode PLAY starts: the one you're part-way through (most recent first), else the
  // one after the furthest you've watched (Trakt, Tracker or here), else the first.
  const watchIds = new Set(watchOrder.map((v) => v.id));
  const resumeId = [...partial.entries()].find(([k, f]) => f > 0.01 && watchIds.has(k))?.[0];
  const resumeEp = watchOrder.find((v) => v.id === resumeId && !isWatched(v));
  let lastWatched = -1;
  watchOrder.forEach((v, i) => {
    if (isWatched(v)) lastWatched = i;
  });
  const nextEp = isSeries ? (resumeEp ?? watchOrder[lastWatched + 1] ?? watchOrder[0]) : undefined;
  const movieResume = !isSeries && (partial.get(id) ?? 0) > 0.01;
  const waiting = nextEp && !resumeEp && notAired(nextEp);
  const playLabel = nextEp
    ? waiting
      ? `${episodeCode(nextEp)} · ${new Date(nextEp.released!).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`
      : `${resumeEp ? 'RESUME' : 'PLAY'} ${episodeCode(nextEp)}`
    : movieResume
      ? 'RESUME'
      : 'PLAY';
  const play = () => {
    if (nextEp) {
      // Not out yet: show its season instead.
      if (waiting) setSeason(nextEp.season ?? 0);
      else playEpisode(nextEp);
      return;
    }
    router.push({
      pathname: '/streams',
      params: { type, id, title: meta.name, subtitle: '', poster: meta.background ?? meta.poster ?? '', linkId: id },
    });
  };

  const facts = [meta.releaseInfo, meta.runtime, meta.imdbRating ? `★ ${meta.imdbRating}` : null]
    .filter(Boolean)
    .join('  ·  ');

  return (
    <ScrollView
      style={styles.screen}
      contentInsetAdjustmentBehavior="never"
      contentContainerStyle={{ paddingBottom: Spacing.five }}>
      <Stack.Screen options={heroHeader} />
      <View style={[styles.hero, { height: heroHeight + insets.top }]}>
        {meta.background || extra?.backdrop || meta.poster ? (
          <Image
            source={{ uri: meta.background ?? extra?.backdrop ?? meta.poster }}
            style={StyleSheet.absoluteFill}
            contentFit="cover"
          />
        ) : null}
        {/* Dark only at the top (so the back button shows) and the bottom (into the page). */}
        <LinearGradient
          colors={['rgba(0,0,0,0.55)', 'rgba(0,0,0,0)', 'rgba(0,0,0,0)', Colors.background]}
          locations={[0, 0.3, 0.7, 1]}
          style={StyleSheet.absoluteFill}
          pointerEvents="none"
        />
      </View>

      <View style={styles.body}>
        {twoPane ? (
          // Unfolded foldable / tablet / phone on its side: details beside the episode list.
          <View style={styles.panes}>
            <View style={styles.pane}>
        <View style={styles.header}>
          {meta.poster ? (
            <Image source={{ uri: meta.poster }} style={styles.poster} contentFit="cover" />
          ) : null}
          <View style={{ flex: 1, gap: 4, justifyContent: 'flex-end' }}>
            <Title style={{ fontSize: 24 }}>{meta.name}</Title>
            {facts ? <Body muted>{facts}</Body> : null}
            {meta.genres?.length ? (
              <Body muted style={{ fontSize: 12 }}>
                {meta.genres.slice(0, 4).join(' · ')}
              </Body>
            ) : null}
          </View>
        </View>
        <View style={styles.playRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={playLabel}
            hasTVPreferredFocus
            onPress={play}
            style={({ pressed }) => [{ flex: 1 }, pressed && { opacity: 0.7 }]}>
            <PixelBlock color={waiting ? Colors.surfaceRaised : Colors.accent} style={{ height: PLAY_HEIGHT, paddingHorizontal: Spacing.three }}>
              {waiting ? null : <PixelPlay size={18} color={Colors.accentText} />}
              <Text style={[styles.playText, waiting && { color: Colors.textSecondary }]} numberOfLines={1}>
                {playLabel}
              </Text>
            </PixelBlock>
          </Pressable>
          <TrackerPlus size={PLAY_HEIGHT} item={trackerRef} />
        </View>
        {type !== 'movie' ? <CalendarButton item={trackerRef} /> : null}
        {/* Play from a downloaded copy (movies). */}
        {isSeries ? null : <DownloadedPlay itemKey={id} />}
        <RatingsRow id={id} type={type} />
        {meta.description || extra?.overview ? (
          <Body muted numberOfLines={6}>
            {meta.description || extra?.overview}
          </Body>
        ) : null}
        {extra ? <TmdbDetails data={extra} /> : null}
        {imdb ? (
          <TraktActions type={type} imdb={imdb} />
        ) : imdb === null ? (
          <LinkToTrakt id={id} name={meta.name} kind={type === 'movie' ? 'movie' : 'show'} onLinked={setImdb} />
        ) : null}

            </View>
            <View style={[styles.pane, { flex: 1.2 }]}>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ gap: Spacing.two }}>
              {seasons.map((s) => (
                <Pressable
                  key={s}
                  onPress={() => setSeason(s)}
                  style={[styles.chip, s === currentSeason && styles.chipActive]}>
                  <Text
                    style={[styles.chipText, s === currentSeason && { color: Colors.accentText }]}>
                    {s === 0 ? 'Specials' : `Season ${s}`}
                  </Text>
                </Pressable>
              ))}
            </ScrollView>
            {trakt && imdb ? (
              <Text style={styles.epSub}>Hold an episode to mark it watched on Trakt.</Text>
            ) : null}
            {epError ? <Text style={[styles.epSub, { color: Colors.danger }]}>{epError}</Text> : null}
            {episodes.map((e) => (
              <Pressable
                key={e.id}
                style={styles.episode}
                onLongPress={() => toggleEpisode(e)}
                onPress={() => playEpisode(e)}>
                <View style={styles.thumb}>
                  {e.thumbnail ? (
                    <Image
                      source={{ uri: e.thumbnail }}
                      style={StyleSheet.absoluteFill}
                      contentFit="cover"
                    />
                  ) : null}
                  {/* Part-way through: how far, along the bottom of the picture. */}
                  {!isWatched(e) && (partial.get(e.id) ?? 0) > 0.01 ? (
                    <View style={styles.thumbBar}>
                      <View style={[styles.thumbBarFill, { width: `${Math.round((partial.get(e.id) ?? 0) * 100)}%` }]} />
                    </View>
                  ) : null}
                </View>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={styles.epTitle} numberOfLines={2}>
                    {episodeNumber(e)}. {e.title ?? e.name ?? 'Episode'}
                  </Text>
                  {e.released ? (
                    <Text style={styles.epSub}>{new Date(e.released).toLocaleDateString()}</Text>
                  ) : null}
                  {e.overview || e.description ? (
                    <Text style={styles.epSub} numberOfLines={2}>
                      {e.overview ?? e.description}
                    </Text>
                  ) : null}
                </View>
                {isWatched(e) ? <PixelCheck /> : null}
              </Pressable>
            ))}
            </View>
          </View>
        ) : (
          <>
        <View style={styles.header}>
          {meta.poster ? (
            <Image source={{ uri: meta.poster }} style={styles.poster} contentFit="cover" />
          ) : null}
          <View style={{ flex: 1, gap: 4, justifyContent: 'flex-end' }}>
            <Title style={{ fontSize: 24 }}>{meta.name}</Title>
            {facts ? <Body muted>{facts}</Body> : null}
            {meta.genres?.length ? (
              <Body muted style={{ fontSize: 12 }}>
                {meta.genres.slice(0, 4).join(' · ')}
              </Body>
            ) : null}
          </View>
        </View>
        <View style={styles.playRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={playLabel}
            hasTVPreferredFocus
            onPress={play}
            style={({ pressed }) => [{ flex: 1 }, pressed && { opacity: 0.7 }]}>
            <PixelBlock color={waiting ? Colors.surfaceRaised : Colors.accent} style={{ height: PLAY_HEIGHT, paddingHorizontal: Spacing.three }}>
              {waiting ? null : <PixelPlay size={18} color={Colors.accentText} />}
              <Text style={[styles.playText, waiting && { color: Colors.textSecondary }]} numberOfLines={1}>
                {playLabel}
              </Text>
            </PixelBlock>
          </Pressable>
          <TrackerPlus size={PLAY_HEIGHT} item={trackerRef} />
        </View>
        {type !== 'movie' ? <CalendarButton item={trackerRef} /> : null}
        {/* Play from a downloaded copy (movies). */}
        {isSeries ? null : <DownloadedPlay itemKey={id} />}
        <RatingsRow id={id} type={type} />
        {meta.description || extra?.overview ? (
          <Body muted numberOfLines={6}>
            {meta.description || extra?.overview}
          </Body>
        ) : null}
        {extra ? <TmdbDetails data={extra} /> : null}
        {imdb ? (
          <TraktActions type={type} imdb={imdb} />
        ) : imdb === null ? (
          <LinkToTrakt id={id} name={meta.name} kind={type === 'movie' ? 'movie' : 'show'} onLinked={setImdb} />
        ) : null}

        {isSeries ? (
          <>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ gap: Spacing.two }}>
              {seasons.map((s) => (
                <Pressable
                  key={s}
                  onPress={() => setSeason(s)}
                  style={[styles.chip, s === currentSeason && styles.chipActive]}>
                  <Text
                    style={[styles.chipText, s === currentSeason && { color: Colors.accentText }]}>
                    {s === 0 ? 'Specials' : `Season ${s}`}
                  </Text>
                </Pressable>
              ))}
            </ScrollView>
            {trakt && imdb ? (
              <Text style={styles.epSub}>Hold an episode to mark it watched on Trakt.</Text>
            ) : null}
            {epError ? <Text style={[styles.epSub, { color: Colors.danger }]}>{epError}</Text> : null}
            {episodes.map((e) => (
              <Pressable
                key={e.id}
                style={styles.episode}
                onLongPress={() => toggleEpisode(e)}
                onPress={() => playEpisode(e)}>
                <View style={styles.thumb}>
                  {e.thumbnail ? (
                    <Image
                      source={{ uri: e.thumbnail }}
                      style={StyleSheet.absoluteFill}
                      contentFit="cover"
                    />
                  ) : null}
                  {/* Part-way through: how far, along the bottom of the picture. */}
                  {!isWatched(e) && (partial.get(e.id) ?? 0) > 0.01 ? (
                    <View style={styles.thumbBar}>
                      <View style={[styles.thumbBarFill, { width: `${Math.round((partial.get(e.id) ?? 0) * 100)}%` }]} />
                    </View>
                  ) : null}
                </View>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={styles.epTitle} numberOfLines={2}>
                    {episodeNumber(e)}. {e.title ?? e.name ?? 'Episode'}
                  </Text>
                  {e.released ? (
                    <Text style={styles.epSub}>{new Date(e.released).toLocaleDateString()}</Text>
                  ) : null}
                  {e.overview || e.description ? (
                    <Text style={styles.epSub} numberOfLines={2}>
                      {e.overview ?? e.description}
                    </Text>
                  ) : null}
                </View>
                {isWatched(e) ? <PixelCheck /> : null}
              </Pressable>
            ))}
          </>
        ) : null}
          </>
        )}
      </View>
      {extra?.similar.length ? <MoreLikeThis items={extra.similar} /> : null}
    </ScrollView>
  );
}

/** A see-through header over the backdrop (the back button floats on the image). */
const heroHeader = {
  title: '',
  headerTransparent: true,
  headerStyle: { backgroundColor: 'transparent' },
  headerShadowVisible: false,
} as const;

const useStyles = makeStyles((Colors) => ({
  screen: { flex: 1, backgroundColor: Colors.background },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Colors.background,
  },
  hero: { backgroundColor: Colors.surface, overflow: 'hidden' },
  // The poster sits on the backdrop's bottom edge; the title and year beside it, below the image.
  body: { padding: Spacing.three, gap: Spacing.three, marginTop: -56 },
  panes: { flexDirection: 'row', gap: Spacing.four, alignItems: 'flex-start' },
  pane: { flex: 1, gap: Spacing.three },
  header: { flexDirection: 'row', gap: Spacing.three, alignItems: 'flex-end' },
  poster: {
    width: 100,
    height: 150,
    borderRadius: Radius.md,
    backgroundColor: Colors.surfaceRaised,
  },
  playRow: { flexDirection: 'row', gap: Spacing.two, alignItems: 'center' },
  playText: { color: Colors.accentText, fontFamily: PixelFont, fontSize: 20, flexShrink: 1 },
  chip: {
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
    borderRadius: Radius.lg,
    backgroundColor: Colors.surfaceRaised,
  },
  chipActive: { backgroundColor: Colors.accent },
  chipText: { color: Colors.text, fontWeight: '700' },
  episode: { flexDirection: 'row', gap: Spacing.three, alignItems: 'center' },
  thumb: {
    width: 128,
    height: 72,
    borderRadius: Radius.sm,
    backgroundColor: Colors.surfaceRaised,
    overflow: 'hidden',
  },
  thumbBar: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 4, backgroundColor: 'rgba(0,0,0,0.5)' },
  thumbBarFill: { height: 4, backgroundColor: Colors.accent },
  epTitle: { color: Colors.text, fontWeight: '600' },
  epSub: { color: Colors.textSecondary, fontSize: 12 },
}));

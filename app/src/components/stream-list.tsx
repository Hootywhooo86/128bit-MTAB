import { Alert } from '@/lib/dialog';
import Ionicons from '@/components/pixel-icons';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import {
  Linking,
  Platform,
  ScrollView,
  Text,
  View,
} from 'react-native';

import { PixelSpinner } from '@/components/fx';
import { Body, Card, Heading, ProgressBar, formatBytes } from '@/components/ui';
import { PixelFont, Radius, Spacing, TvRowPad, makeStyles, tvFont, useColors } from '@/constants/theme';
import { IS_TV } from '@/constants/tv';
import { LIVE_TYPES, fetchStreamsEach, streamAddons, type AddonStreams } from '@/lib/addons';
import { usePrefs } from '@/lib/prefs';
import { getActiveAddons, getTorboxKey } from '@/lib/storage';
import { parseStream, qualityRank, type Quality } from '@/lib/stream-info';
import { getFailed, getLiked, likedScore, rememberFailed, streamId, tooBig, type Liked } from '@/lib/stream-memory';
import { checkCached } from '@/lib/torbox';
import { isDeviceId, torrentsOnDevice } from '@/lib/torrent-device';
import type { Stream } from '@/lib/types';
import { downloadVideo } from '@/lib/video-downloads';
import {
  checkTorboxStream,
  getSeriesContext,
  resolveStream,
  isAnime,
  setNowWatching,
  type StreamResult,
} from '@/lib/video';
import { Pressable } from '@/components/focusable';

type Props = {
  type: string;
  id: string;
  title: string;
  subtitle?: string;
  poster?: string;
  /** The title page to come back to from Continue watching. */
  link: { type: string; id: string };
};

type Filter = 'all' | 'cached' | Quality;

const FILTERS: { id: Filter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'cached', label: '⚡ Cached' },
  { id: '4K', label: '4K' },
  { id: '1080p', label: '1080p' },
  { id: '720p', label: '720p' },
  { id: 'SD', label: 'SD' },
];

const POLL_MS = 5000;

/** Every stream your addons offer for one movie or episode. Tap one to play. */
export function StreamList({ type, id, title, subtitle, poster, link }: Props) {
  const { prefs } = usePrefs();
  const Colors = useColors();
  const styles = useStyles();
  const [groups, setGroups] = useState<AddonStreams[] | null>(null);
  const [cached, setCached] = useState<Set<string>>(new Set());
  const [pending, setPending] = useState<{ id: string; name: string }[]>([]);
  const [provider, setProvider] = useState<string>('all');
  const [anime, setAnime] = useState(false);
  // No TorBox: torrent streams play from this device.
  const [onDevice, setOnDevice] = useState(false);
  useEffect(() => {
    torrentsOnDevice().then(setOnDevice, () => {});
  }, []);
  useEffect(() => {
    let cancelled = false;
    isAnime({ type: link.type, id: link.id }).then((yes) => !cancelled && setAnime(yes));
    return () => {
      cancelled = true;
    };
  }, [link.type, link.id]);
  const [filter, setFilter] = useState<Filter>('all');
  // What you watched before for this show (floats up), and streams that failed (hidden).
  const [liked, setLiked] = useState<Liked | null>(null);
  const [failedIds, setFailedIds] = useState<Set<string>>(new Set());
  const [showHidden, setShowHidden] = useState(false);
  useEffect(() => {
    getLiked(id).then(setLiked, () => {});
    getFailed().then(setFailedIds, () => {});
  }, [id]);
  const [busy, setBusy] = useState<string | null>(null);
  const [waiting, setWaiting] = useState<{
    stream: Stream;
    result: Extract<StreamResult, { status: 'downloading' }>;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Each addon's streams show up as soon as that addon answers.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const addons = await getActiveAddons();
      const hasTorbox = !!(await getTorboxKey());
      if (cancelled) return;
      const asking = streamAddons(addons, type, id).map((a) => ({
        id: a.addon.manifest.id,
        name: a.addon.manifest.name,
      }));
      const order = asking.map((a) => a.id);
      setPending(asking);
      setGroups([]);
      await fetchStreamsEach(addons, type, id, (r) => {
        if (cancelled) return;
        setPending((p) => p.filter((x) => x.id !== r.addon.manifest.id));
        // Keep the addon order from Settings, whatever order they answer in.
        setGroups((g) =>
          [...(g ?? []).filter((x) => x.addon.manifest.id !== r.addon.manifest.id), r].sort(
            (a, b) => order.indexOf(a.addon.manifest.id) - order.indexOf(b.addon.manifest.id),
          ),
        );
        const hashes = r.streams.map((s) => s.infoHash).filter(Boolean) as string[];
        if (hashes.length && hasTorbox) {
          checkCached(hashes)
            .then((set) => !cancelled && setCached((c) => new Set([...c, ...set])))
            .catch(() => {});
        }
      });
      if (!cancelled) setPending([]);
    })();
    return () => {
      cancelled = true;
    };
  }, [type, id]);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  function play(uri: string, stream: Stream, addonId: string, headers?: Record<string, string>) {
    setNowWatching({
      key: id,
      title,
      subtitle,
      poster,
      uri,
      headers,
      link,
      live: LIVE_TYPES.includes(type),
      series: type === 'series' || type === 'anime' ? getSeriesContext(link.id) : undefined,
      source: { addonId, bingeGroup: stream.behaviorHints?.bingeGroup },
      stream,
    });
    router.push('/watch');
  }

  async function handle(result: StreamResult, stream: Stream, addonId: string) {
    if (result.status === 'ready') {
      setWaiting(null);
      play(result.uri, stream, addonId, result.headers);
    } else if (result.status === 'external') {
      Linking.openURL(result.url);
    } else {
      setWaiting({ stream, result });
      timer.current = setTimeout(async () => {
        try {
          await handle(await checkTorboxStream(result.itemId, stream), stream, addonId);
        } catch (e) {
          setError(e instanceof Error ? e.message : String(e));
        }
      }, POLL_MS);
    }
  }

  /** Hold a stream: save it to the phone (Settings → Downloads shows progress). */
  function save(stream: Stream) {
    const live = LIVE_TYPES.includes(type);
    if (live) {
      setError('Live channels can only be streamed.');
      return;
    }
    const label = subtitle ? `${title} · ${subtitle}` : title;
    const go = async () => {
      setError(null);
      try {
        await downloadVideo({
          key: id,
          kind: type === 'movie' ? 'movie' : 'episode',
          title,
          subtitle,
          poster,
          link,
          stream,
        });
        setSaved(label);
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    };
    if (Platform.OS === 'web') {
      go();
      return;
    }
    Alert.alert('Download to phone', `${label}\n${(stream.name ?? '').replace(/\n/g, ' ')}`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Download', onPress: go },
    ]);
  }

  async function pick(stream: Stream, addonId: string, key: string) {
    if (timer.current) clearTimeout(timer.current);
    setBusy(key);
    setError(null);
    setWaiting(null);
    try {
      const name = subtitle ? `${title} ${subtitle}` : title;
      await handle(await resolveStream(stream, name), stream, addonId);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      // Nothing playable in it: don't offer it again.
      if (/no video file|nothing playable/i.test(String(e))) rememberFailed(stream).catch(() => {});
    } finally {
      setBusy(null);
    }
  }

  if (!groups) return <PixelSpinner style={{ marginTop: Spacing.four, alignSelf: 'center' }} />;

  const isCached = (s: Stream) => !!s.infoHash && cached.has(s.infoHash.toLowerCase());
  const siteOf = (s: Stream) => parseStream(s).site;
  const matches = (s: Stream, addonName: string) => {
    if (provider !== 'all' && provider !== addonName && provider !== siteOf(s)) return false;
    if (filter === 'all') return true;
    if (filter === 'cached') return isCached(s) || !!s.url;
    return parseStream(s).quality === filter;
  };
  // Failed before, or over your size limit (Settings → Playback): hidden unless you ask.
  const hidden = (s: Stream) => failedIds.has(streamId(s)) || tooBig(s, prefs.maxStreamGB);
  // Keep each stream's original index for its key; ties keep the addon's own order.
  const ordered = (streams: Stream[], addonName: string, addonId: string) => {
    const list = streams
      .map((s, i) => ({ s, i, like: likedScore(s, addonId, liked) }))
      .filter(({ s }) => matches(s, addonName) && (showHidden || !hidden(s)));
    // On the TV (a 4K screen): 4K, then HDR, first within each of those.
    const picture = (st: Stream) => {
      if (!IS_TV) return 0;
      const info = parseStream(st);
      return qualityRank(info.quality) * 2 + (info.hdr.length ? 1 : 0);
    };
    const rank = (x: (typeof list)[number]) =>
      // Like last time, then (anime) English dubs, then TorBox-cached, then picture quality.
      x.like * 1000 + (anime && parseStream(x.s).dub ? 500 : 0) + (prefs.cachedFirst && isCached(x.s) ? 100 : 0) + picture(x.s) * 10;
    return list.sort((a, b) => rank(b) - rank(a));
  };
  const hiddenCount = showHidden
    ? 0
    : groups.reduce((n, g) => n + g.streams.filter((s) => matches(s, g.addon.manifest.name) && hidden(s)).length, 0);
  const total = groups.reduce((n, g) => n + g.streams.length, 0);
  const shown = groups.reduce((n, g) => n + ordered(g.streams, g.addon.manifest.name, g.addon.manifest.id).length, 0);
  // Providers: the addons, then the torrent sites they found things on.
  const addonNames = groups.filter((g) => g.streams.length).map((g) => g.addon.manifest.name);
  const sites = [
    ...new Set(groups.flatMap((g) => g.streams.map(siteOf).filter(Boolean) as string[])),
  ].sort();
  const providers = [...addonNames, ...sites.filter((x) => !addonNames.includes(x))];
  // TV: the remote starts on the top stream (not the filter chips).
  const firstGroup = groups.find((g) => ordered(g.streams, g.addon.manifest.name, g.addon.manifest.id).length);
  const firstKey = firstGroup
    ? `${firstGroup.addon.manifest.id}:${ordered(firstGroup.streams, firstGroup.addon.manifest.name, firstGroup.addon.manifest.id)[0].i}`
    : null;

  return (
    <View style={{ gap: Spacing.three }}>
      {waiting ? (
        <Card>
          <Heading>{isDeviceId(waiting.result.itemId) ? 'Finding people sharing this torrent…' : 'TorBox is fetching this'}</Heading>
          <Body muted>It plays automatically when it’s ready.</Body>
          <ProgressBar value={waiting.result.progress} />
          <Body muted>{Math.round(waiting.result.progress * 100)}%</Body>
        </Card>
      ) : null}
      {error ? <Body style={{ color: Colors.danger }}>{error}</Body> : null}
      {saved ? (
        <Pressable onPress={() => router.push('/settings/downloads')}>
          <Body style={{ color: Colors.success }}>
            Downloading {saved}. Tap to see Downloads.
          </Body>
        </Pressable>
      ) : null}
      {total > 0 && !LIVE_TYPES.includes(type) ? (
        <Body muted style={{ fontSize: tvFont(12) }}>
          {IS_TV ? 'Press a stream to play it · ⬇ downloads it to this TV' : 'Tap a stream to play it · hold to download it to your phone'}
        </Body>
      ) : null}

      {total > 0 ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={[{ gap: Spacing.two }, TvRowPad]}>
          {FILTERS.map((f) => (
            <Pressable
              key={f.id}
              onPress={() => setFilter(f.id)}
              style={[styles.chip, filter === f.id && styles.chipActive]}>
              <Text style={[styles.chipText, filter === f.id && { color: Colors.accentText }]}>
                {f.label}
              </Text>
            </Pressable>
          ))}
        </ScrollView>
      ) : null}
      {providers.length > 1 ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={[{ gap: Spacing.two }, TvRowPad]}>
          {['all', ...providers].map((p) => (
            <Pressable
              key={p}
              onPress={() => setProvider(p)}
              style={[styles.chip, styles.providerChip, provider === p && styles.chipActive]}>
              <Text style={[styles.chipText, provider === p && { color: Colors.accentText }]}>
                {p === 'all' ? 'All providers' : p}
              </Text>
            </Pressable>
          ))}
        </ScrollView>
      ) : null}
      {pending.length ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: Spacing.two }}>
          <PixelSpinner size="small" color={Colors.accent} />
          <Body muted style={{ fontSize: 12 }}>
            Still asking{' '}
            {pending.map((p) => p.name).join(', ')}
            …
          </Body>
        </View>
      ) : null}

      {pending.length ? null : groups.length === 0 ? (
        <Body muted>
          None of your addons provide streams for this. Install a stream addon in Settings → Addons.
        </Body>
      ) : total === 0 ? (
        <Body muted>No streams found.</Body>
      ) : shown === 0 && !hiddenCount ? (
        <Body muted>No streams match this filter.</Body>
      ) : null}
      {hiddenCount ? (
        <Pressable onPress={() => setShowHidden(true)}>
          <Body muted style={{ fontSize: 12 }}>
            {hiddenCount} hidden (failed before
            {prefs.maxStreamGB ? ` or over ${prefs.maxStreamGB} GB` : ''}) · <Text style={{ color: Colors.accent }}>Show them</Text>
          </Body>
        </Pressable>
      ) : null}

      {groups.map(({ addon, streams, error: groupError }) => {
        const list = ordered(streams, addon.manifest.name, addon.manifest.id);
        if (!list.length && !groupError) return null;
        return (
          <View key={addon.manifest.id} style={{ gap: Spacing.two }}>
            <Heading style={{ fontSize: 15 }}>{addon.manifest.name}</Heading>
            {groupError ? (
              <Body muted style={{ fontSize: 12 }}>
                {groupError}
              </Body>
            ) : null}
            {list.map(({ s, i, like }) => {
              const key = `${addon.manifest.id}:${i}`;
              const info = parseStream(s);
              const cachedHere = isCached(s);
              const canSave = !LIVE_TYPES.includes(type);
              return (
                <View key={key} style={styles.streamRow}>
                <Pressable
                  onPress={() => pick(s, addon.manifest.id, key)}
                  onLongPress={canSave ? () => save(s) : undefined}
                  delayLongPress={400}
                  disabled={busy !== null}
                  hasTVPreferredFocus={IS_TV && key === firstKey}
                  style={[styles.stream, { flex: 1 }]}>
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={styles.name}>
                      {(s.name ?? addon.manifest.name).replace(/\n/g, ' ')}
                    </Text>
                    {s.title || s.description ? (
                      <Text style={styles.detail} numberOfLines={4}>
                        {s.title ?? s.description}
                      </Text>
                    ) : null}
                    <View style={styles.badges}>
                      {like >= 4 ? <Badge label="★ Like last time" strong /> : null}
                      {failedIds.has(streamId(s)) ? <Badge label="✕ Failed before" /> : null}
                      {info.quality ? (
                        <Badge label={info.quality} strong={qualityRank(info.quality) >= 3} />
                      ) : null}
                      {info.dub ? <Badge label="EN dub" strong /> : null}
                      {info.hdr.map((h) => (
                        <Badge key={h} label={h} />
                      ))}
                      {info.sizeBytes ? <Badge label={formatBytes(info.sizeBytes)} /> : null}
                      {info.seeders !== null ? <Badge label={`👤 ${info.seeders}`} /> : null}
                      {s.url ? <Badge label="Direct" /> : null}
                      {s.infoHash ? (
                        <Badge
                          label={cachedHere ? '⚡ Cached' : onDevice ? 'Torrent → this device' : 'Torrent → TorBox'}
                          strong={cachedHere}
                        />
                      ) : null}
                      {s.externalUrl ? <Badge label="Opens outside" /> : null}
                    </View>
                  </View>
                  {busy === key ? <PixelSpinner size="small" color={Colors.accent} /> : null}
                </Pressable>
                {/* TV remotes can't hold: a button of its own saves the stream. */}
                {IS_TV && canSave ? (
                  <Pressable
                    onPress={() => save(s)}
                    disabled={busy !== null}
                    accessibilityLabel="Download"
                    style={styles.saveBtn}>
                    <Ionicons name="cloud-download" size={28} color={Colors.text} />
                  </Pressable>
                ) : null}
                </View>
              );
            })}
          </View>
        );
      })}
    </View>
  );
}

function Badge({ label, strong }: { label: string; strong?: boolean }) {
  const Colors = useColors();
  const styles = useStyles();
  return (
    <View style={[styles.badge, strong && { backgroundColor: Colors.accent }]}>
      <Text style={[styles.badgeText, strong && { color: Colors.accentText }]}>{label}</Text>
    </View>
  );
}

const useStyles = makeStyles((Colors) => ({
  stream: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
    padding: Spacing.three,
    borderRadius: Radius.md,
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  streamRow: { flexDirection: 'row', gap: Spacing.two, alignItems: 'stretch' },
  saveBtn: {
    width: 72,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  name: { color: Colors.text, fontWeight: '700', fontSize: tvFont(14) },
  detail: { color: Colors.textSecondary, fontSize: tvFont(12), lineHeight: tvFont(17) },
  badges: { flexDirection: 'row', gap: 6, marginTop: 4, flexWrap: 'wrap' },
  badge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 0,
    backgroundColor: Colors.surfaceRaised,
  },
  badgeText: { color: Colors.textSecondary, fontSize: tvFont(11), fontWeight: '600' },
  chip: {
    paddingHorizontal: Spacing.three,
    paddingVertical: 6,
    borderRadius: Radius.lg,
    backgroundColor: Colors.surfaceRaised,
  },
  chipActive: { backgroundColor: Colors.accent },
  providerChip: { paddingVertical: 6, backgroundColor: Colors.surface },
  chipText: { color: Colors.text, fontFamily: PixelFont, fontSize: 15 },
}));

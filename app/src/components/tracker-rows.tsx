import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { FlatList, Text, View } from 'react-native';

import { Body, Heading } from '@/components/ui';
import { Spacing, makeStyles, useColors, TvRowPad } from '@/constants/theme';
import { usePrefs } from '@/lib/prefs';
import {
  asRowItems,
  getAllTrackerLists,
  getTrackerListItems,
  listPlaces,
  getTrackerInProgress,
  getTrackerUpNext,
  getTrackerWatchlist,
  kindFor,
  trackerSignedIn,
  type TrackerItem,
  type TrackerRowItem,
} from '@/lib/tracker';
import type { MetaPreview } from '@/lib/types';

import { PosterTile } from './video-browse';
import { Pressable } from '@/components/focusable';

type Row = { key: string; title: string; items: TrackerRowItem[] };

/**
 * Your 128bit Tracker on the Shows / Movies / Anime tabs: Up next, Watchlist,
 * then every list you marked "Show in 128bitPlay", for whoever is signed in.
 */
export function TrackerRows({ type }: { type: 'movie' | 'series' | 'anime' }) {
  const { prefs } = usePrefs();
  const styles = useStyles();
  const Colors = useColors();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [signedIn, setSignedIn] = useState(false);
  const kind = kindFor(type);

  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      (async () => {
        if (!prefs.trackerRows || !(await trackerSignedIn())) {
          if (!cancelled) { setSignedIn(false); setRows([]); }
          return;
        }
        if (!cancelled) setSignedIn(true);
        try {
          const ofKind = (items: TrackerItem[]) => items.filter((i) => i.type === kind);
          // One show is one card: its seasons share an IMDb id (or a title without "Season 2").
          const showKey = (i: TrackerItem) => String(i.ids?.imdb ?? i.ids?.kitsu ?? i.title.toLowerCase().replace(/[:\s-]*(season|s)\s*\d+$/i, '').trim());
          const onePerShow = (items: TrackerItem[], skip = new Set<string>()) => {
            const seen = new Set(skip);
            return items.filter((i) => !seen.has(showKey(i)) && !!seen.add(showKey(i)));
          };
          const out: Row[] = [];
          const places = prefs.trackerListPlaces ?? {};
          const wantUpNext = kind !== 'movie' && prefs.trackerUpNext;
          // Everything asked of Tracker at once, not one after another.
          const [inProgress, upNext, lists, watchlist] = await Promise.all([
            getTrackerInProgress().catch(() => [] as TrackerItem[]),
            wantUpNext ? getTrackerUpNext() : Promise.resolve([] as TrackerItem[]),
            getAllTrackerLists(),
            prefs.trackerWatchlist ? getTrackerWatchlist(kind) : Promise.resolve([] as TrackerItem[]),
          ]);
          // Play's own Continue watching covers what you're partway through: no second row here,
          // but those shows stay out of Up next (newest first, so the latest season wins).
          const cont = onePerShow(ofKind(inProgress));
          // Shows already in Continue don't show again here.
          const up = wantUpNext ? onePerShow(ofKind(upNext), new Set(cont.map(showKey))) : [];
          // Your lists, on whichever tabs you put them (Settings → Tracking → Where your lists go).
          const placedLists = lists.filter((l) => listPlaces(l, places).includes(type));
          const listItems = await Promise.all(
            placedLists.map(async (list) => {
              // A list you placed on this tab, or one of this tab's kind (your "Anime" list, whatever
              // each item was saved as): all of it. An "anything" list: just this tab's kind.
              const placed = !!places[list.id];
              return (await getTrackerListItems(list.id)).filter(
                (i) => placed || list.kind !== 'mixed' || i.type === kind,
              );
            }),
          );
          const inLists = new Set<string>();
          listItems.forEach((items) => items.forEach((i) => inLists.add(i.id)));
          // Watchlist: what you plan to watch that isn't already on one of those lists.
          // Off unless you turn it on: your own lists are what shows here.
          const wl = watchlist.filter((i) => !inLists.has(i.id));
          const [upRow, wlRow, ...listRowItems] = await Promise.all([
            up.length ? asRowItems(up) : Promise.resolve([]),
            wl.length ? asRowItems(wl) : Promise.resolve([]),
            ...listItems.map((items) => (items.length ? asRowItems(items) : Promise.resolve([]))),
          ]);
          if (up.length) out.push({ key: 'upnext', title: 'Up next', items: upRow });
          if (wl.length) out.push({ key: 'watchlist', title: 'Watchlist', items: wlRow });
          placedLists.forEach((list, n) => {
            if (listItems[n].length) out.push({ key: `list:${list.id}`, title: list.name, items: listRowItems[n] });
          });
          if (!cancelled) setRows(out.filter((r) => r.items.length));
        } catch {
          if (!cancelled) setRows([]); // Tracker not set up on this account server yet
        }
      })();
      return () => {
        cancelled = true;
      };
    }, [kind, type, prefs.trackerRows, prefs.trackerListPlaces, prefs.trackerUpNext, prefs.trackerWatchlist]),
  );

  if (!prefs.trackerRows || !signedIn || rows === null) return null;
  if (!rows.length) {
    return (
      <View style={styles.hint}>
        <Body muted>Build your lists in 128bit Tracker (Library → + New list) and choose where they go in Settings → Tracking → Where your lists go.</Body>
      </View>
    );
  }
  return (
    <>
      {rows.map((r) => (
        <View key={r.key} style={{ gap: Spacing.two }}>
          <View style={styles.head}>
            <Heading style={{ flex: 1 }}>{r.title} · Tracker</Heading>
            {r.key === 'upnext' ? (
              <Pressable onPress={() => router.push('/tracker')} hitSlop={8}>
                <Text style={{ color: Colors.accent, fontWeight: '700' }}>Calendar</Text>
              </Pressable>
            ) : null}
          </View>
          <FlatList
            horizontal
            initialNumToRender={6}
            maxToRenderPerBatch={6}
            windowSize={5}
            data={r.items.slice(0, 40)}
            keyExtractor={(i) => `${i.id}:${i.subtitle ?? ''}`}
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={[{ paddingHorizontal: Spacing.three, gap: Spacing.three }, TvRowPad]}
            renderItem={({ item }) => {
              const meta: MetaPreview = {
                id: item.id,
                type: item.openType,
                name: item.kind === 'episode' && item.subtitle ? `${item.title} · ${item.subtitle}` : item.title,
                poster: item.poster,
                releaseInfo: item.year ? String(item.year) : undefined,
              };
              return <PosterTile meta={meta} anime={type === 'anime'} />;
            }}
          />
        </View>
      ))}
    </>
  );
}

const useStyles = makeStyles(() => ({
  head: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: Spacing.three },
  hint: { paddingHorizontal: Spacing.three },
}));

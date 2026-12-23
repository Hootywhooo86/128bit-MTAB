/**
 * The Sports view of the Live tab, in sections: one per league (NHL, NFL, NBA…)
 * with today's games and their live scores (bitsports' scoreboard source), and
 * under each game the streams your sports addons have for it. Streams that
 * don't match a game are listed at the end, under More live sports.
 */
import { useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { ScrollView, SectionList, StyleSheet, Text, View } from 'react-native';

import { Pressable } from '@/components/focusable';
import { PixelSpinner } from '@/components/fx';
import { PixelFont, Radius, Spacing, TvRowPad, makeStyles, useColors } from '@/constants/theme';
import { IS_TV } from '@/constants/tv';
import { gameForTitle, namesTeam, todaysGames, type GameRow, type LeagueGames } from '@/lib/sports-score';

export type SportStream = {
  id: string;
  name: string;
  group?: string;
  info?: string;
  live?: boolean;
  meta?: { type: string; id: string; addon: string };
};

const ALL = 'All';
const MORE = 'More';
/** College leagues have hundreds of games; only show the ones you can watch. */
const ONLY_WITH_STREAMS = new Set(['NCAAF', 'NCAAM']);
const REFRESH_MS = 60_000;

type Item = { game: GameRow; streams: SportStream[] } | { stream: SportStream };
type Section = { title: string; data: Item[] };

export function SportsSections<T extends SportStream>({
  streams,
  query,
  onOpen,
}: {
  streams: T[];
  query: string;
  onOpen: (s: T) => void;
}) {
  const Colors = useColors();
  const styles = useStyles();
  const [leagues, setLeagues] = useState<LeagueGames[] | null>(null);
  const [filter, setFilter] = useState(ALL);

  // Scores refresh while the tab is open.
  useFocusEffect(
    useCallback(() => {
      let alive = true;
      const load = () =>
        todaysGames()
          .then((l) => alive && setLeagues(l))
          .catch(() => alive && setLeagues((x) => x ?? []));
      load();
      const t = setInterval(load, REFRESH_MS);
      return () => {
        alive = false;
        clearInterval(t);
      };
    }, []),
  );

  const sections = useMemo<Section[]>(() => {
    const byGame = new Map<string, SportStream[]>();
    const loose: SportStream[] = [];
    for (const s of streams) {
      const g = leagues ? gameForTitle(s.name, leagues) : null;
      if (g) byGame.set(g.id, [...(byGame.get(g.id) ?? []), s]);
      else loose.push(s);
    }
    const q = query.trim().toLowerCase();
    // bitsports sends both teams ("Calgary Flames Edmonton Oilers"): match by team, or by any longer word.
    const words = q.split(/\s+/).filter((w) => w.length >= 4);
    const textMatches = (name: string) => {
      const n = name.toLowerCase();
      return n.includes(q) || words.some((w) => n.includes(w));
    };
    const gameMatches = (g: GameRow) =>
      !q ||
      g.teams.some((t) => namesTeam(query, t)) ||
      [g.away.name, g.home.name, g.away.abbr, g.home.abbr, ...g.teams.map((t) => t.displayName ?? '')]
        .some((x) => x.toLowerCase().includes(q)) ||
      (byGame.get(g.id) ?? []).some((s) => textMatches(s.name));

    const out: Section[] = (leagues ?? []).map((l) => ({
      title: l.league,
      data: l.games
        .filter((g) => !ONLY_WITH_STREAMS.has(l.league) || byGame.has(g.id))
        .filter(gameMatches)
        // Games you can watch right now first.
        .sort((a, b) => Number(byGame.has(b.id)) - Number(byGame.has(a.id)))
        .map((game) => ({ game, streams: byGame.get(game.id) ?? [] })),
    }));
    const more = loose.filter((s) => !q || textMatches(s.name));
    if (more.length) out.push({ title: MORE, data: more.map((stream) => ({ stream })) });
    return out.filter((s) => s.data.length > 0);
  }, [streams, leagues, query]);

  const chips = [ALL, ...sections.map((s) => s.title)];
  const shown = filter === ALL ? sections : sections.filter((s) => s.title === filter);

  return (
    <View style={{ flex: 1 }}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={{ flexGrow: 0 }}
        contentContainerStyle={[{ gap: Spacing.two, paddingHorizontal: Spacing.three, paddingBottom: Spacing.two }, TvRowPad]}>
        {chips.map((c) => (
          <Pressable key={c} onPress={() => setFilter(c)} style={[styles.chip, c === filter && styles.chipActive]}>
            <Text style={[styles.chipText, c === filter && { color: Colors.accentText }]}>
              {c === MORE ? 'More live sports' : c}
            </Text>
          </Pressable>
        ))}
      </ScrollView>
      {!leagues ? (
        <View style={styles.loading}>
          <PixelSpinner size="small" color={Colors.accent} />
          <Text style={styles.muted}>Loading today’s games…</Text>
        </View>
      ) : null}
      <SectionList
        sections={shown}
        keyExtractor={(it) => ('game' in it ? it.game.id : it.stream.id)}
        stickySectionHeadersEnabled={false}
        contentContainerStyle={{ paddingHorizontal: Spacing.three, paddingBottom: Spacing.five }}
        renderSectionHeader={({ section }) => (
          <Text style={styles.section}>{section.title === MORE ? 'MORE LIVE SPORTS' : section.title}</Text>
        )}
        renderItem={({ item }) =>
          'game' in item ? (
            <GameCard game={item.game} streams={item.streams} onOpen={(s) => onOpen(s as T)} />
          ) : (
            <StreamLink stream={item.stream} onOpen={(s) => onOpen(s as T)} loose />
          )
        }
        ListEmptyComponent={
          leagues ? <Text style={[styles.muted, { padding: Spacing.three }]}>No games match.</Text> : null
        }
      />
    </View>
  );
}

function GameCard({ game, streams, onOpen }: { game: GameRow; streams: SportStream[]; onOpen: (s: SportStream) => void }) {
  const styles = useStyles();
  const live = game.state === 'in';
  const showScore = game.state !== 'pre';
  return (
    <View style={styles.card}>
      <View style={styles.scoreline}>
        <TeamSide team={game.away} showScore={showScore} />
        <Text style={styles.at}>@</Text>
        <TeamSide team={game.home} showScore={showScore} />
        <View style={{ flex: 1 }} />
        {live ? <Text style={styles.live}>● LIVE</Text> : null}
        <Text style={styles.detail} numberOfLines={1}>
          {game.detail}
        </Text>
      </View>
      {streams.length ? (
        streams.map((s) => <StreamLink key={s.id} stream={s} onOpen={onOpen} />)
      ) : (
        <Text style={styles.noStream}>No stream from your addons yet</Text>
      )}
    </View>
  );
}

function TeamSide({ team, showScore }: { team: GameRow['home']; showScore: boolean }) {
  const styles = useStyles();
  return (
    <View style={styles.team}>
      <View style={[styles.swatch, { backgroundColor: team.color ?? '#888' }]} />
      <Text style={styles.abbr}>{team.abbr}</Text>
      {showScore ? <Text style={styles.score}>{team.score}</Text> : null}
    </View>
  );
}

function StreamLink({ stream, onOpen, loose }: { stream: SportStream; onOpen: (s: SportStream) => void; loose?: boolean }) {
  const styles = useStyles();
  return (
    <Pressable style={[styles.link, loose && styles.looseLink]} onPress={() => onOpen(stream)}>
      <Text style={styles.play}>▶</Text>
      <View style={{ flex: 1 }}>
        <Text style={styles.linkName} numberOfLines={1}>
          {stream.name}
        </Text>
        {stream.info || stream.group ? (
          <Text style={styles.muted} numberOfLines={1}>
            {[stream.info, stream.group].filter(Boolean).join(' · ')}
          </Text>
        ) : null}
      </View>
      {stream.live ? <Text style={styles.live}>● LIVE</Text> : null}
    </Pressable>
  );
}

const useStyles = makeStyles((Colors) => ({
  chip: {
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
    borderRadius: Radius.lg,
    backgroundColor: Colors.surfaceRaised,
  },
  chipActive: { backgroundColor: Colors.accent },
  chipText: { color: Colors.text, fontSize: 13, fontFamily: PixelFont },
  loading: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, paddingHorizontal: Spacing.three },
  section: {
    color: Colors.accent,
    fontFamily: PixelFont,
    fontSize: IS_TV ? 20 : 14,
    marginTop: Spacing.three,
    marginBottom: Spacing.two,
  },
  card: {
    backgroundColor: Colors.surfaceRaised,
    borderRadius: Radius.sm,
    padding: Spacing.two,
    marginBottom: Spacing.two,
    gap: Spacing.one,
  },
  scoreline: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  team: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  swatch: { width: 10, height: 10, borderWidth: StyleSheet.hairlineWidth, borderColor: Colors.text },
  abbr: { color: Colors.text, fontFamily: PixelFont, fontSize: IS_TV ? 18 : 12 },
  score: { color: Colors.text, fontFamily: PixelFont, fontSize: IS_TV ? 22 : 15 },
  at: { color: Colors.textSecondary, fontFamily: PixelFont, fontSize: 10 },
  detail: { color: Colors.textSecondary, fontSize: IS_TV ? 15 : 11, flexShrink: 1 },
  live: { color: Colors.danger, fontSize: 10, fontWeight: '800' },
  noStream: { color: Colors.textSecondary, fontSize: 11, paddingVertical: 2 },
  link: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    paddingVertical: Spacing.one,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
  },
  looseLink: { paddingVertical: Spacing.two, borderTopWidth: 0, borderBottomWidth: StyleSheet.hairlineWidth },
  play: { color: Colors.accent, fontFamily: PixelFont, fontSize: 12 },
  linkName: { color: Colors.text, fontWeight: '600', fontSize: IS_TV ? 20 : 14 },
  muted: { color: Colors.textSecondary, fontSize: IS_TV ? 15 : 11 },
}));

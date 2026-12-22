/**
 * The sports overlay: a small pixel scorebug over a live sports stream, from
 * bitsports' scoreboard source. Tap it to shrink it to the score; hold it to
 * open the game in bitsports. Shows how old the score is, never pretends.
 */
import { useEffect, useState } from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';

import { Pressable } from '@/components/focusable';
import { PixelFont, makeStyles } from '@/constants/theme';
import { IS_TV } from '@/constants/tv';
import { bitsportsLink, findScore, type LiveScore } from '@/lib/sports-score';

/** Live games refresh every 30 s; before and after the game, every 2 minutes. */
const LIVE_POLL_MS = 30_000;
const IDLE_POLL_MS = 120_000;

export function ScoreBug({ title }: { title: string }) {
  const styles = useStyles();
  const [score, setScore] = useState<LiveScore | null>(null);
  const [small, setSmall] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      const s = await findScore(title).catch(() => null);
      if (!alive) return;
      // Keep the last good score if one fetch fails; its age shows it's getting old.
      if (s) setScore(s);
      timer = setTimeout(tick, s?.state === 'in' ? LIVE_POLL_MS : IDLE_POLL_MS);
    };
    tick();
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
    };
  }, [title]);

  // The "12s ago" label.
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 5_000);
    return () => clearInterval(t);
  }, []);

  if (!score) return null;
  const age = Math.max(0, Math.round((now - score.fetchedAt) / 1000));
  const ageText = age < 60 ? `${age}s ago` : `${Math.round(age / 60)}m ago`;
  const live = score.state === 'in';

  return (
    <Pressable
      style={styles.bug}
      onPress={() => setSmall((v) => !v)}
      onLongPress={() => Linking.openURL(bitsportsLink(score)).catch(() => {})}
      accessibilityLabel={`${score.away.name} ${score.away.score}, ${score.home.name} ${score.home.score}, ${score.detail}. Hold to open in bitsports.`}>
      <View style={styles.row}>
        <Team team={score.away} />
        <Text style={styles.dash}>-</Text>
        <Team team={score.home} right />
      </View>
      {small ? null : (
        <View style={styles.row}>
          {live ? <Text style={styles.live}>●</Text> : null}
          <Text style={styles.detail} numberOfLines={1}>
            {score.league} · {score.detail}
          </Text>
          <Text style={styles.age}>{ageText}</Text>
        </View>
      )}
      {small ? null : <Text style={styles.brand}>bitsports · hold to open</Text>}
    </Pressable>
  );
}

function Team({ team, right }: { team: LiveScore['home']; right?: boolean }) {
  const styles = useStyles();
  const swatch = <View style={[styles.swatch, { backgroundColor: team.color ?? '#888' }]} />;
  return (
    <View style={styles.team}>
      {right ? null : swatch}
      <Text style={styles.abbr}>{team.abbr}</Text>
      <Text style={styles.score}>{team.score}</Text>
      {right ? swatch : null}
    </View>
  );
}

const useStyles = makeStyles(() => ({
  bug: {
    position: 'absolute',
    left: IS_TV ? 48 : 12,
    bottom: IS_TV ? 48 : 96,
    backgroundColor: 'rgba(0,0,0,0.78)',
    borderWidth: 2,
    borderColor: '#fff',
    paddingHorizontal: 10,
    paddingVertical: 6,
    gap: 4,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  team: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  swatch: { width: 10, height: 10, borderWidth: StyleSheet.hairlineWidth, borderColor: '#fff' },
  abbr: { color: '#fff', fontFamily: PixelFont, fontSize: IS_TV ? 18 : 12 },
  score: { color: '#fff', fontFamily: PixelFont, fontSize: IS_TV ? 24 : 16 },
  dash: { color: '#aaa', fontFamily: PixelFont, fontSize: IS_TV ? 18 : 12 },
  live: { color: '#ff4d4d', fontSize: 10 },
  detail: { color: '#ddd', fontFamily: PixelFont, fontSize: IS_TV ? 13 : 9, flexShrink: 1 },
  age: { color: '#999', fontFamily: PixelFont, fontSize: IS_TV ? 11 : 8 },
  brand: { color: '#777', fontFamily: PixelFont, fontSize: IS_TV ? 10 : 7 },
}));

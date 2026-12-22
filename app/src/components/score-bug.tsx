/**
 * The bitsports scorebug over a live sports stream, broadcast style. NHL games read the
 * official NHL feed (bitsports' own): score, shots, period and a clock that ticks between
 * updates, power plays and empty nets, and a GOAL banner with the scorer. Other leagues get
 * the same bug from ESPN's scoreboard.
 *
 * Streams run behind live, so the bug can wait to match yours (Settings → Playback →
 * Score delay): it keeps a short history and shows what was true that many seconds ago,
 * so a goal never shows before you see it.
 *
 * Tap to shrink it to the score line; hold it to open the game in bitsports.
 */
import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Linking, StyleSheet, Text, View } from 'react-native';

import { Pressable } from '@/components/focusable';
import { PixelFont, ScoreFont } from '@/constants/theme';
import { IS_TV } from '@/constants/tv';
import { clockText, nhlSnapshot, periodLabel, type NhlGoal, type NhlSnapshot } from '@/lib/nhl-live';
import { usePrefs } from '@/lib/prefs';
import { bitsportsLink, findScore, type LiveScore } from '@/lib/sports-score';

type Entry = { espn: LiveScore; nhl: NhlSnapshot | null; at: number };

const LIVE_POLL_MS = 8_000;
const IDLE_POLL_MS = 60_000;
/** Longest delay offered, plus a margin: how much history to keep. */
const HISTORY_MS = 150_000;
const GOAL_BANNER_MS = 9_000;

const S = IS_TV ? 1.6 : 1;

/** Polls the score and keeps a short history, so the bug can lag to match the stream. */
function useScoreHistory(title: string) {
  const [history, setHistory] = useState<Entry[]>([]);
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      const espn = await findScore(title).catch(() => null);
      const nhl = espn ? await nhlSnapshot(espn).catch(() => null) : null;
      if (!alive) return;
      if (espn) {
        const at = Date.now();
        setHistory((h) => [...h.filter((e) => at - e.at < HISTORY_MS), { espn, nhl, at }]);
      }
      const live = nhl ? nhl.state === 'LIVE' || nhl.state === 'CRIT' : espn?.state === 'in';
      timer = setTimeout(tick, live ? LIVE_POLL_MS : IDLE_POLL_MS);
    };
    tick();
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
    };
  }, [title]);
  return history;
}

function useNow(ms: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

/** Black or white, whichever reads on a team colour. */
function inkOn(hex?: string) {
  const m = hex?.match(/^#?([0-9a-f]{6})$/i);
  if (!m) return '#fff';
  const n = parseInt(m[1], 16);
  const l = (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
  return l > 0.6 ? '#000' : '#fff';
}

export function ScoreBug({ title, controlsShown }: { title: string; controlsShown?: boolean }) {
  const { prefs } = usePrefs();
  const delayMs = (prefs.sportsDelay ?? 0) * 1000;
  const history = useScoreHistory(title);
  const now = useNow(1000);
  const [small, setSmall] = useState(false);

  // What the stream is showing now: the newest entry at least `delay` old.
  const showAt = now - delayMs;
  const shown = [...history].reverse().find((e) => e.at <= showAt) ?? null;
  const waiting = !shown && history.length > 0;

  // A new goal in what's shown (not the ones already in when the bug first appeared).
  const [banner, setBanner] = useState<{ goal: NhlGoal; until: number } | null>(null);
  const goalsSeen = useRef<number | null>(null);
  const goalCount = shown?.nhl?.goals.length ?? null;
  useEffect(() => {
    if (goalCount === null || !shown?.nhl) return;
    if (goalsSeen.current !== null && goalCount > goalsSeen.current) {
      const goal = shown.nhl.goals[goalCount - 1];
      setBanner({ goal, until: Date.now() + GOAL_BANNER_MS });
    }
    goalsSeen.current = goalCount;
  }, [goalCount, shown]);
  const goal = banner && banner.until > now ? banner.goal : null;

  const top = (controlsShown ? 76 : 14) * (IS_TV ? 1.4 : 1);
  if (waiting) {
    const left = Math.ceil((history[0].at + delayMs - now) / 1000);
    return (
      <View style={[styles.wrap, { top }]} pointerEvents="none">
        <View style={styles.bug}>
          <Text style={styles.sync}>BITSPORTS · SYNCING TO YOUR STREAM {left > 0 ? `${left}S` : ''}</Text>
        </View>
      </View>
    );
  }
  if (!shown) return null;

  const body = shown.nhl ? (
    <NhlBug s={shown.nhl} lagMs={showAt - shown.at} small={small} />
  ) : (
    <EspnBug s={shown.espn} small={small} />
  );
  const open = () => Linking.openURL(bitsportsLink(shown.espn)).catch(() => {});
  const label = `${shown.espn.away.name} ${shown.nhl?.away.score ?? shown.espn.away.score}, ${shown.espn.home.name} ${shown.nhl?.home.score ?? shown.espn.home.score}. Hold to open in bitsports.`;

  return (
    <View style={[styles.wrap, { top }]} pointerEvents="box-none">
      {IS_TV ? (
        // On a TV the bug never takes focus from the player.
        <View accessibilityLabel={label}>{body}</View>
      ) : (
        <Pressable onPress={() => setSmall((v) => !v)} onLongPress={open} accessibilityLabel={label}>
          {body}
        </Pressable>
      )}
      {goal && shown.nhl ? <GoalBanner key={`${goal.period}-${goal.time}`} goal={goal} s={shown.nhl} /> : null}
    </View>
  );
}

// --- NHL ---------------------------------------------------------------------------------------

function NhlBug({ s, lagMs, small }: { s: NhlSnapshot; lagMs: number; small: boolean }) {
  const live = s.state === 'LIVE' || s.state === 'CRIT';
  const over = s.state === 'FINAL' || s.state === 'OFF';
  // The clock runs between updates (from the moment the shown update was true).
  const run = (sec: number | undefined, running: boolean) =>
    sec === undefined ? undefined : Math.max(0, running ? sec - lagMs / 1000 : sec);
  const clock = s.clock ? run(s.clock.seconds, s.clock.running || s.clock.intermission) : undefined;
  const ppLeft = s.pp ? run(s.pp.seconds, !!s.clock?.running) : undefined;

  let status: { top: string; big: string };
  if (over) status = { top: 'FINAL', big: s.periodType === 'REG' ? '' : s.periodType };
  else if (live && s.clock?.intermission) status = { top: `${periodLabel(s.period, s.periodType)} INT`, big: clock !== undefined ? clockText(clock) : '' };
  else if (live) status = { top: periodLabel(s.period, s.periodType), big: clock !== undefined ? clockText(clock) : '' };
  else {
    const t = s.startUtc ? new Date(s.startUtc) : null;
    status = { top: 'PUCK DROP', big: t ? t.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '' };
  }
  const ppTeam = s.pp ? (s.pp.team === s.away.abbr ? s.away : s.home) : null;

  return (
    <View style={styles.bug}>
      <View style={styles.row}>
        <TeamCell abbr={s.away.abbr} color={s.away.color} score={s.away.score} pp={s.pp?.team === s.away.abbr} />
        <View style={styles.divider} />
        <TeamCell abbr={s.home.abbr} color={s.home.color} score={s.home.score} pp={s.pp?.team === s.home.abbr} />
        <View style={styles.divider} />
        <View style={styles.status}>
          <Text style={styles.statusTop}>
            {live && !s.clock?.intermission ? <Text style={styles.dot}>● </Text> : null}
            {status.top}
          </Text>
          {status.big ? <Text style={styles.statusBig}>{status.big}</Text> : null}
        </View>
      </View>
      {small ? null : (
        <View style={styles.subRow}>
          {s.away.sog !== undefined && s.home.sog !== undefined && s.state !== 'FUT' && s.state !== 'PRE' ? (
            <Text style={styles.sub}>
              SOG {s.away.sog} · {s.home.sog}
            </Text>
          ) : (
            <Text style={styles.sub}>NHL</Text>
          )}
          {ppTeam && live ? (
            <View style={[styles.badge, { backgroundColor: ppTeam.color ?? '#ffd23f' }]}>
              <Text style={[styles.badgeText, { color: inkOn(ppTeam.color ?? '#ffd23f') }]}>
                PP {ppTeam.abbr}
                {ppLeft !== undefined ? ` ${clockText(ppLeft)}` : ''}
              </Text>
            </View>
          ) : null}
          {s.emptyNet && live ? (
            <View style={[styles.badge, { backgroundColor: '#fff' }]}>
              <Text style={[styles.badgeText, { color: '#000' }]}>EMPTY NET {s.emptyNet}</Text>
            </View>
          ) : null}
          <Text style={styles.brand}>BITSPORTS</Text>
        </View>
      )}
    </View>
  );
}

function TeamCell({ abbr, color, score, pp }: { abbr: string; color?: string; score: number | string; pp?: boolean }) {
  return (
    <View style={styles.team}>
      <View style={[styles.stripe, { backgroundColor: color ?? '#888' }]} />
      <Text style={styles.abbr}>{abbr}</Text>
      <Text style={styles.score}>{score}</Text>
      {pp ? <Text style={styles.ppMark}>PP</Text> : null}
    </View>
  );
}

/** GOAL! in the scorer's colours, sliding out under the bug, with who scored and who helped. */
function GoalBanner({ goal, s }: { goal: NhlGoal; s: NhlSnapshot }) {
  const team = goal.team === s.away.abbr ? s.away : s.home;
  const bg = team.color ?? '#ffd23f';
  const ink = inkOn(bg);
  const [slide] = useState(() => new Animated.Value(0));
  const [blink] = useState(() => new Animated.Value(1));
  useEffect(() => {
    Animated.timing(slide, { toValue: 1, duration: 220, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
    // An LED blink, in steps (the pixel way), not a fade.
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(blink, { toValue: 0.15, duration: 0, delay: 260, useNativeDriver: true }),
        Animated.timing(blink, { toValue: 1, duration: 0, delay: 260, useNativeDriver: true }),
      ]),
      { iterations: 6 },
    );
    loop.start();
    return () => loop.stop();
  }, [slide, blink]);
  const kind =
    goal.strength === 'pp' ? 'POWER PLAY GOAL' : goal.strength === 'sh' ? 'SHORTHANDED GOAL' : goal.modifier === 'empty-net' ? 'EMPTY NET GOAL' : 'GOAL';
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.banner,
        { backgroundColor: bg, opacity: slide, transform: [{ translateY: slide.interpolate({ inputRange: [0, 1], outputRange: [-12, 0] }) }] },
      ]}>
      <View style={styles.row}>
        <Animated.Text style={[styles.goalWord, { color: ink, opacity: blink }]}>{kind}!</Animated.Text>
        <Text style={[styles.goalTeam, { color: ink }]}>{team.abbr}</Text>
      </View>
      <Text style={[styles.goalScorer, { color: ink }]} numberOfLines={1}>
        {goal.scorer}
        {goal.goalsToDate ? ` (${goal.goalsToDate})` : ''}
      </Text>
      <Text style={[styles.goalMeta, { color: ink }]} numberOfLines={1}>
        {goal.assists.length ? `A: ${goal.assists.join(', ')} · ` : 'Unassisted · '}
        {periodLabel(goal.period, goal.period > 3 ? 'OT' : 'REG')} {goal.time}
      </Text>
    </Animated.View>
  );
}

// --- Other leagues (ESPN) ---------------------------------------------------------------------

function EspnBug({ s, small }: { s: LiveScore; small: boolean }) {
  const live = s.state === 'in';
  return (
    <View style={styles.bug}>
      <View style={styles.row}>
        <TeamCell abbr={s.away.abbr} color={s.away.color} score={s.state === 'pre' ? '' : s.away.score} />
        <View style={styles.divider} />
        <TeamCell abbr={s.home.abbr} color={s.home.color} score={s.state === 'pre' ? '' : s.home.score} />
        <View style={styles.divider} />
        <View style={styles.status}>
          <Text style={styles.statusTop}>
            {live ? <Text style={styles.dot}>● </Text> : null}
            {s.league}
          </Text>
          <Text style={[styles.statusBig, { fontSize: 15 * S }]} numberOfLines={1}>
            {s.detail.toUpperCase()}
          </Text>
        </View>
      </View>
      {small ? null : (
        <View style={styles.subRow}>
          <Text style={styles.brand}>BITSPORTS</Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: IS_TV ? 48 : 12, alignItems: 'flex-start' },
  bug: {
    backgroundColor: 'rgba(0,0,0,0.82)',
    borderWidth: 2,
    borderColor: '#fff',
    // A 1px drop "pixel" shadow, like bitsports' buttons.
    shadowColor: '#000',
    shadowOffset: { width: 2, height: 2 },
    shadowOpacity: 1,
    shadowRadius: 0,
    elevation: 0,
  },
  row: { flexDirection: 'row', alignItems: 'stretch' },
  team: { flexDirection: 'row', alignItems: 'center', paddingRight: 8 * S },
  stripe: { width: 5 * S, alignSelf: 'stretch', marginRight: 6 * S },
  abbr: { color: '#fff', fontFamily: ScoreFont, fontSize: 20 * S, letterSpacing: 1, marginRight: 8 * S, paddingTop: 2 },
  score: { color: '#fff', fontFamily: ScoreFont, fontSize: 30 * S, minWidth: 16 * S, textAlign: 'right' },
  ppMark: { color: '#ffd23f', fontFamily: ScoreFont, fontSize: 13 * S, marginLeft: 4, alignSelf: 'flex-start', marginTop: 4 },
  divider: { width: 2, backgroundColor: 'rgba(255,255,255,0.35)' },
  status: { paddingHorizontal: 9 * S, justifyContent: 'center', alignItems: 'center', minWidth: 62 * S },
  statusTop: { color: '#ddd', fontFamily: ScoreFont, fontSize: 13 * S, letterSpacing: 1 },
  statusBig: { color: '#fff', fontFamily: ScoreFont, fontSize: 22 * S, lineHeight: 24 * S },
  dot: { color: '#ff4d4d' },
  subRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderTopWidth: 2,
    borderColor: 'rgba(255,255,255,0.35)',
    paddingHorizontal: 6 * S,
    paddingVertical: 2,
  },
  sub: { color: '#ccc', fontFamily: ScoreFont, fontSize: 13 * S, letterSpacing: 1 },
  badge: { paddingHorizontal: 5, paddingVertical: 0 },
  badgeText: { fontFamily: ScoreFont, fontSize: 13 * S, letterSpacing: 1 },
  brand: { color: '#777', fontFamily: ScoreFont, fontSize: 11 * S, letterSpacing: 1, marginLeft: 'auto' },
  sync: { color: '#bbb', fontFamily: PixelFont, fontSize: 9 * S, padding: 6 },
  banner: {
    marginTop: 4,
    borderWidth: 2,
    borderColor: '#fff',
    paddingHorizontal: 10 * S,
    paddingVertical: 4 * S,
    minWidth: 220 * S,
    maxWidth: 360 * S,
  },
  goalWord: { fontFamily: ScoreFont, fontSize: 28 * S, letterSpacing: 2, flex: 1 },
  goalTeam: { fontFamily: ScoreFont, fontSize: 24 * S, marginLeft: 8 },
  goalScorer: { fontFamily: ScoreFont, fontSize: 20 * S },
  goalMeta: { fontFamily: ScoreFont, fontSize: 13 * S, opacity: 0.9 },
});

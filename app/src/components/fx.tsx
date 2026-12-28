/**
 * The app's 8-bit motion: boot splash, pixel spinner, press squash, fade-ins, tab wiggle,
 * starfield, streak flame, the "BOOK COMPLETE!" level-up and the CRT switch-off for the
 * sleep timer. All built on React Native's Animated (native driver), and all calm down to
 * a still frame when the phone's "Remove animations" / reduce-motion setting is on.
 */
import { Image } from 'expo-image';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Easing,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type ColorValue,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';

import { PixelFont, PosterSize, useColors } from '@/constants/theme';
import { BadgeArt } from '@/components/badges';
import { onFx, type Fx } from '@/lib/fx-events';
import { startXpWatch } from '@/lib/xp';

// --- Reduce motion ------------------------------------------------------------------------

let reduceMotion = false;
AccessibilityInfo.isReduceMotionEnabled?.()
  .then((v) => {
    reduceMotion = v;
  })
  .catch(() => {});
AccessibilityInfo.addEventListener?.('reduceMotionChanged', (v) => {
  reduceMotion = v;
});
export const motionOff = () => reduceMotion;

export const useValue = (start: number) => useState(() => new Animated.Value(start))[0];

// --- Press squash ------------------------------------------------------------------------------

/** Scale for something you press: shrinks a little while held, springs back on release. */
export function usePressScale(to = 0.94) {
  const scale = useValue(1);
  const go = (v: number) =>
    motionOff()
      ? undefined
      : Animated.spring(scale, { toValue: v, useNativeDriver: true, speed: 40, bounciness: v === 1 ? 8 : 0 }).start();
  return { scale, onPressIn: () => go(to), onPressOut: () => go(1) };
}

/** A quick squash-and-stretch (play/pause): call `bounce()` on press. */
export function useBounce() {
  const scale = useValue(1);
  const bounce = () => {
    if (motionOff()) return;
    scale.setValue(1);
    Animated.sequence([
      Animated.timing(scale, { toValue: 0.82, duration: 70, useNativeDriver: true }),
      Animated.spring(scale, { toValue: 1, useNativeDriver: true, speed: 18, bounciness: 14 }),
    ]).start();
  };
  return { scale, bounce };
}

// --- Fade-in ------------------------------------------------------------------------------------

/** Children fade and rise in when they first appear. */
export function FadeIn({ children, delay = 0, style }: { children: ReactNode; delay?: number; style?: StyleProp<ViewStyle> }) {
  const t = useValue(motionOff() ? 1 : 0);
  useEffect(() => {
    Animated.timing(t, { toValue: 1, duration: 260, delay, easing: Easing.out(Easing.quad), useNativeDriver: true }).start();
  }, [t, delay]);
  const translateY = t.interpolate({ inputRange: [0, 1], outputRange: [8, 0] });
  return <Animated.View style={[style, { opacity: t, transform: [{ translateY }] }]}>{children}</Animated.View>;
}

/** Grows in from smaller (the Now playing cover). */
export function ZoomIn({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const t = useValue(motionOff() ? 1 : 0);
  useEffect(() => {
    Animated.spring(t, { toValue: 1, useNativeDriver: true, speed: 9, bounciness: 7 }).start();
  }, [t]);
  const scale = t.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1] });
  return <Animated.View style={[style, { opacity: t, transform: [{ scale }] }]}>{children}</Animated.View>;
}

// --- Pixel spinner ------------------------------------------------------------------------------

/**
 * Loading: three blocks hopping in turn, 8-bit style. Takes ActivityIndicator's props too:
 * `size` is 'small' / 'large' or the size of one block, `color` the blocks' colour.
 */
export function PixelSpinner({
  size: sizeProp = 8,
  color,
  style,
}: {
  size?: number | 'small' | 'large';
  color?: ColorValue;
  style?: StyleProp<ViewStyle>;
}) {
  const Colors = useColors();
  const size = sizeProp === 'small' ? 5 : sizeProp === 'large' ? 9 : sizeProp;
  const t = useValue(0);
  useEffect(() => {
    const loop = Animated.loop(Animated.timing(t, { toValue: 3, duration: 900, easing: Easing.linear, useNativeDriver: true }));
    loop.start();
    return () => loop.stop();
  }, [t]);
  return (
    <View style={[{ flexDirection: 'row', gap: size / 2, height: size * 3, alignItems: 'flex-end' }, style]} accessibilityLabel="Loading">
      {[0, 1, 2].map((i) => {
        // Each block hops during its third of the loop.
        const translateY = t.interpolate({
          inputRange: [i, i + 0.5, i + 1],
          outputRange: [0, -size * 1.5, 0],
          extrapolate: 'clamp',
        });
        return (
          <Animated.View
            key={i}
            style={{ width: size, height: size, backgroundColor: color ?? Colors.accent, transform: [{ translateY: motionOff() ? 0 : translateY }] }}
          />
        );
      })}
    </View>
  );
}

// --- Tab icon wiggle ----------------------------------------------------------------------------

/** A tab icon that does a little 8-bit wiggle each time its tab is picked. */
export function Wiggle({ focused, children }: { focused: boolean; children: ReactNode }) {
  const t = useValue(0);
  useEffect(() => {
    if (!focused || motionOff()) return;
    t.setValue(0);
    Animated.timing(t, { toValue: 1, duration: 420, easing: Easing.linear, useNativeDriver: true }).start();
  }, [focused, t]);
  // Stepped, not smooth: it snaps between angles like a sprite.
  const rotate = t.interpolate({
    inputRange: [0, 0.2, 0.4, 0.6, 0.8, 1],
    outputRange: ['0deg', '-14deg', '12deg', '-8deg', '4deg', '0deg'],
  });
  const translateY = t.interpolate({ inputRange: [0, 0.3, 1], outputRange: [0, -4, 0] });
  return <Animated.View style={{ transform: [{ translateY }, { rotate }] }}>{children}</Animated.View>;
}

// --- Starfield ------------------------------------------------------------------------------------

const STARS = 22;

/** Slowly drifting, twinkling pixel stars (behind Now playing); faster and brighter while playing. */
export function Starfield({ playing }: { playing: boolean }) {
  const Colors = useColors();
  const { width, height } = useWindowDimensions();
  const t = useValue(0);
  const stars = useMemo(
    () =>
      Array.from({ length: STARS }, (_, i) => ({
        x: (i * 97) % 100,
        y: (i * 61) % 100,
        size: i % 5 === 0 ? 4 : 2,
        phase: (i % 7) / 7,
        accent: i % 4 === 0,
      })),
    [],
  );
  useEffect(() => {
    if (motionOff()) return;
    const loop = Animated.loop(
      Animated.timing(t, { toValue: 1, duration: playing ? 14000 : 30000, easing: Easing.linear, useNativeDriver: true }),
    );
    loop.start();
    return () => loop.stop();
  }, [t, playing]);
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      {stars.map((s, i) => {
        const translateY = t.interpolate({ inputRange: [0, 1], outputRange: [0, height * 0.12] });
        // Half the stars brighten while the other half dim.
        const opacity = t.interpolate({
          inputRange: [0, 0.5, 1],
          outputRange: s.phase < 0.5 ? [0.3, 0.9, 0.3] : [0.9, 0.3, 0.9],
        });
        return (
          <Animated.View
            key={i}
            style={{
              position: 'absolute',
              left: (s.x / 100) * width,
              top: (s.y / 100) * height * 0.9,
              width: s.size,
              height: s.size,
              backgroundColor: s.accent ? Colors.accent : '#ffffff',
              opacity: motionOff() ? 0.4 : playing ? opacity : 0.25,
              transform: [{ translateY: motionOff() ? 0 : translateY }],
            }}
          />
        );
      })}
    </View>
  );
}

// --- Streak flame ---------------------------------------------------------------------------------

/** A pixel flame that grows with your streak (days in a row). */
export function PixelFlame({ days }: { days: number }) {
  const t = useValue(0);
  useEffect(() => {
    if (!days || motionOff()) return;
    const loop = Animated.loop(Animated.timing(t, { toValue: 1, duration: 500, easing: Easing.linear, useNativeDriver: true }));
    loop.start();
    return () => loop.stop();
  }, [t, days]);
  if (!days) return null;
  const level = days >= 30 ? 4 : days >= 10 ? 3 : days >= 4 ? 2 : 1;
  const b = 4 + level; // block size
  // Rows of blocks from the tip down: 0 = gap, 1 = yellow, 2 = orange, 3 = red.
  const rows = [
    [0, 0, 1, 0, 0],
    [0, 1, 2, 1, 0],
    [1, 2, 2, 2, 1],
    [2, 2, 1, 2, 3],
    [3, 2, 1, 2, 3],
    [0, 3, 3, 3, 0],
  ].slice(4 - level > 0 ? 4 - level : 0);
  const colors = ['transparent', '#FFE14D', '#FF8C2A', '#E8361E'];
  const scaleY = t.interpolate({ inputRange: [0, 0.5, 1], outputRange: [1, 1.12, 1] });
  return (
    <Animated.View style={{ transform: [{ scaleY }], alignItems: 'center' }} accessibilityLabel={`${days} day streak`}>
      {rows.map((row, r) => (
        <View key={r} style={{ flexDirection: 'row' }}>
          {row.map((c, i) => (
            <View key={i} style={{ width: b, height: b, backgroundColor: colors[c] }} />
          ))}
        </View>
      ))}
    </Animated.View>
  );
}

// --- Pixel burst ----------------------------------------------------------------------------------

/** Blocks flying out from the middle once (finishing something). */
export function PixelBurst({ size = 160 }: { size?: number }) {
  const Colors = useColors();
  const t = useValue(0);
  useEffect(() => {
    if (motionOff()) return;
    Animated.timing(t, { toValue: 1, duration: 900, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, [t]);
  return (
    <View pointerEvents="none" style={{ position: 'absolute', width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      {Array.from({ length: 16 }, (_, i) => {
        const a = (i / 16) * Math.PI * 2;
        const r = size / 2;
        return (
          <Animated.View
            key={i}
            style={{
              position: 'absolute',
              width: i % 3 ? 6 : 10,
              height: i % 3 ? 6 : 10,
              backgroundColor: i % 2 ? Colors.accent : '#ffffff',
              opacity: t.interpolate({ inputRange: [0, 0.7, 1], outputRange: [1, 1, 0] }),
              transform: [
                { translateX: t.interpolate({ inputRange: [0, 1], outputRange: [0, Math.cos(a) * r] }) },
                { translateY: t.interpolate({ inputRange: [0, 1], outputRange: [0, Math.sin(a) * r] }) },
              ],
            }}
          />
        );
      })}
    </View>
  );
}

// --- Boot splash ----------------------------------------------------------------------------------

const GRID = 20;
/** Opening animation length (ms): pixels in, pop + sparkles, title, then the screen dissolves away. */
const BOOT_MS = 1600;
const BOOT_TITLE = '128BIT PLAY';
/** Where the sparkles twinkle around the logo (fractions of its size), when (0..1 of BOOT_MS) and how big. */
const SPARKS = [
  { x: 0.92, y: 0.06, at: 0.34, size: 1.4 },
  { x: -0.12, y: 0.22, at: 0.4, size: 0.8 },
  { x: 1.08, y: 0.62, at: 0.46, size: 1 },
  { x: 0.1, y: 1.04, at: 0.52, size: 0.7 },
  { x: 0.92, y: 0.06, at: 0.58, size: 1.1 },
  { x: 0.5, y: -0.12, at: 0.62, size: 0.7 },
];
/** The logo's pixels go in this many diagonal bands, each in two scattered halves. */
const LOGO_BANDS = 8;
/** The screen dissolves away in this many rings, from the middle out. */
const SCREEN_RINGS = 8;
// Same pseudo-random sprinkle each time, so it looks hand-placed rather than noisy.
export const jitter = (i: number) => ((i * 73) % 97) / 97;

type Run = { c: number; r: number; n: number };
/**
 * Cells of a grid grouped by `groupOf`, with side-by-side cells of a group in a row joined
 * into one block: each group is drawn as a few plain views and animated as one.
 */
export function groupRuns(cols: number, rows: number, groups: number, groupOf: (c: number, r: number) => number) {
  const out: Run[][] = Array.from({ length: groups }, () => []);
  for (let r = 0; r < rows; r++) {
    let start = 0;
    for (let c = 1; c <= cols; c++) {
      const g = groupOf(start, r);
      if (c < cols && groupOf(c, r) === g) continue;
      out[g].push({ c: start, r, n: c - start });
      start = c;
    }
  }
  return out;
}

/** A four-point pixel sparkle that flashes once at `at` (a fraction of the boot timeline). */
function Sparkle({ t, at, size, left, top }: { t: Animated.Value; at: number; size: number; left: number; top: number }) {
  const u = Math.max(2, Math.round(4 * size));
  const opacity = t.interpolate({ inputRange: [at, at + 0.03, at + 0.09], outputRange: [0, 1, 0], extrapolate: 'clamp' });
  const scale = t.interpolate({ inputRange: [at, at + 0.03, at + 0.09], outputRange: [0.2, 1.2, 0.4], extrapolate: 'clamp' });
  const arm = (style: ViewStyle) => <View style={[{ position: 'absolute', backgroundColor: '#FFE066' }, style]} />;
  return (
    <Animated.View style={{ position: 'absolute', left: left - u * 2.5, top: top - u * 2.5, width: u * 5, height: u * 5, opacity, transform: [{ scale }] }}>
      {arm({ left: u * 2, top: 0, width: u, height: u * 5 })}
      {arm({ left: 0, top: u * 2, width: u * 5, height: u })}
      <View style={{ position: 'absolute', left: u * 2, top: u * 2, width: u, height: u, backgroundColor: '#fff' }} />
    </Animated.View>
  );
}

/**
 * Opening the app: the logo builds itself out of pixels (a diagonal sweep), pops, sparkles
 * twinkle round it while "128BIT PLAY" types in, then logo and screen dissolve away pixel by
 * pixel into the app. Skipped with reduce motion.
 *
 * Pixels that change at the same moment are grouped, so the whole thing is ~35 animated
 * views (not one per pixel) and starts drawing straight away, even on a slow TV box.
 */
export function BootSplash() {
  const Colors = useColors();
  const { width, height } = useWindowDimensions();
  const [done, setDone] = useState(motionOff);
  const t = useValue(0);
  useEffect(() => {
    if (done) return;
    Animated.timing(t, { toValue: 1, duration: BOOT_MS, easing: Easing.linear, useNativeDriver: true }).start(() => setDone(true));
  }, [done, t]);
  const S = Math.min(184, width * 0.45);
  const cell = S / GRID;
  // Logo cover blocks: off in a diagonal sweep (0.02-0.30), back on as it leaves (0.70-0.80).
  const logo = useMemo(() => {
    const groups = groupRuns(GRID, GRID, LOGO_BANDS * 2, (c, r) => {
      const sweep = (c + r) / (2 * (GRID - 1));
      const band = Math.min(LOGO_BANDS - 1, Math.floor((sweep * 0.8 + jitter(r * GRID + c) * 0.2) * LOGO_BANDS));
      return band * 2 + (jitter(r * GRID + c + 7) < 0.5 ? 0 : 1);
    });
    return groups.map((runs, g) => ({
      runs,
      inAt: 0.02 + ((Math.floor(g / 2) + 0.5) / LOGO_BANDS) * 0.26,
      // Bands come back in a scrambled order, so the logo breaks up rather than wipes.
      outAt: 0.7 + jitter(g * 5 + 3) * 0.09,
    }));
  }, []);
  // The screen itself: big pixels that dissolve away, from the middle outwards (0.80-1).
  const block = Math.ceil(width / 15);
  const cols = Math.ceil(width / block);
  const rows = Math.ceil(height / block);
  const screen = useMemo(() => {
    const cx = (cols - 1) / 2;
    const cy = (rows - 1) / 2;
    const far = Math.hypot(cx, cy) || 1;
    const groups = groupRuns(cols, rows, SCREEN_RINGS, (c, r) =>
      Math.min(
        SCREEN_RINGS - 1,
        Math.floor(((Math.hypot(c - cx, r - cy) / far) * 0.8 + jitter(r * cols + c) * 0.2) * SCREEN_RINGS),
      ),
    );
    return groups.map((runs, g) => ({ runs, at: 0.8 + (g / SCREEN_RINGS) * 0.17 }));
  }, [cols, rows]);
  // Where each title letter starts, once laid out: one cover slides off them a letter at a time.
  const [letterX, setLetterX] = useState<number[] | null>(null);
  const measured = useRef<number[]>([]);
  if (done) return null;
  const step = (at: number, from: number, to: number) =>
    t.interpolate({ inputRange: [at, at + 0.012], outputRange: [from, to], extrapolate: 'clamp' });
  const pop = t.interpolate({ inputRange: [0.29, 0.34, 0.4], outputRange: [1, 1.08, 1], extrapolate: 'clamp' });
  const titleOut = step(0.72, 1, 0);
  // Typing: the cover jumps right past one more letter (to its right edge) every 0.018.
  const typed = letterX
    ? t.interpolate({
        inputRange: letterX.flatMap((_, i) => [0.36 + i * 0.018, 0.36 + i * 0.018 + 0.001]),
        outputRange: letterX.flatMap((x, i) => [i ? letterX[i - 1] : 0, x]),
        extrapolate: 'clamp',
      })
    : 0;
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      {screen.map(({ runs, at }, g) => (
        <Animated.View key={`s${g}`} style={[StyleSheet.absoluteFill, { opacity: step(at, 1, 0) }]}>
          {runs.map(({ c, r, n }) => (
            <View
              key={`${c}:${r}`}
              style={{
                position: 'absolute',
                left: c * block,
                top: r * block,
                width: n * block + 1,
                height: block + 1,
                backgroundColor: Colors.background,
              }}
            />
          ))}
        </Animated.View>
      ))}
      <View style={[StyleSheet.absoluteFill, styles.center]}>
        <Animated.View style={{ width: S, height: S, transform: [{ scale: pop }] }}>
          <Image source={require('../../assets/images/splash-icon.png')} style={{ width: S, height: S }} contentFit="contain" />
          {logo.map(({ runs, inAt, outAt }, g) => (
            <Animated.View
              key={`l${g}`}
              style={[
                StyleSheet.absoluteFill,
                {
                  opacity: t.interpolate({
                    inputRange: [inAt, inAt + 0.012, outAt, outAt + 0.012],
                    outputRange: [1, 0, 0, 1],
                    extrapolate: 'clamp',
                  }),
                },
              ]}>
              {runs.map(({ c, r, n }) => (
                <View
                  key={`${c}:${r}`}
                  style={{
                    position: 'absolute',
                    left: c * cell,
                    top: r * cell,
                    width: n * cell + 0.5,
                    height: cell + 0.5,
                    backgroundColor: Colors.background,
                  }}
                />
              ))}
            </Animated.View>
          ))}
          {SPARKS.map((k, i) => (
            <Sparkle key={i} t={t} at={k.at} size={(k.size * S) / 160} left={k.x * S} top={k.y * S} />
          ))}
        </Animated.View>
        <Animated.View style={{ flexDirection: 'row', marginTop: 22, opacity: titleOut, overflow: 'hidden' }}>
          {BOOT_TITLE.split('').map((ch, i) => (
            <Text
              key={i}
              onLayout={(e) => {
                measured.current[i] = e.nativeEvent.layout.x + e.nativeEvent.layout.width;
                if (measured.current.filter((x) => x !== undefined).length === BOOT_TITLE.length) {
                  setLetterX([...measured.current]);
                }
              }}
              style={[styles.boot, { marginTop: 0, color: i < 6 ? Colors.accent : '#FFE6C7' }]}>
              {ch}
            </Text>
          ))}
          <Animated.View
            style={[
              StyleSheet.absoluteFill,
              { backgroundColor: Colors.background, transform: [{ translateX: typed }] },
            ]}
          />
        </Animated.View>
      </View>
    </View>
  );
}

// --- Over everything: level-up and CRT off ----------------------------------------------------------

/**
 * Mounted once at the root: "BOOK COMPLETE!" when you finish a book, "LEVEL UP!" and
 * "BADGE UNLOCKED" (lib/xp.ts), and the CRT switch-off. Celebrations wait their turn;
 * the switch-off goes straight away.
 */
export function FxOverlay() {
  const [queue, setQueue] = useState<(Fx & { id: number })[]>([]);
  useEffect(() => {
    let n = 0;
    const off = onFx((f) => {
      const item = { ...f, id: Date.now() * 100 + (n++ % 100) };
      setQueue((q) => (f.kind === 'sleep' ? [item] : [...q, item].slice(-6)));
    });
    startXpWatch();
    return off;
  }, []);
  const close = useCallback(() => setQueue((q) => q.slice(1)), []);
  const fx = queue[0];
  if (!fx) return null;
  if (fx.kind === 'bookComplete') return <LevelUp key={fx.id} fx={fx} onDone={close} />;
  if (fx.kind === 'levelUp' || fx.kind === 'badge') return <Unlock key={fx.id} fx={fx} onDone={close} />;
  return <CrtOff key={fx.id} onDone={close} />;
}

/** "LEVEL UP!" with the new level in a big pixel box, or "BADGE UNLOCKED" with the badge. */
function Unlock({ fx, onDone }: { fx: Extract<Fx, { kind: 'levelUp' | 'badge' }>; onDone: () => void }) {
  const Colors = useColors();
  const t = useValue(0);
  useEffect(() => {
    Animated.sequence([
      Animated.spring(t, { toValue: 1, useNativeDriver: true, speed: 10, bounciness: 12 }),
      Animated.delay(2200),
      Animated.timing(t, { toValue: 0, duration: 250, useNativeDriver: true }),
    ]).start(onDone);
  }, [t, onDone]);
  const scale = t.interpolate({ inputRange: [0, 1], outputRange: [0.5, 1] });
  const level = fx.kind === 'levelUp';
  return (
    <Animated.View
      pointerEvents="none"
      accessibilityLiveRegion="polite"
      accessibilityLabel={level ? `Level up! Level ${fx.level}, ${fx.title}` : `Badge unlocked: ${fx.name}`}
      style={[StyleSheet.absoluteFill, styles.center, { backgroundColor: 'rgba(0,0,0,0.75)', opacity: t }]}>
      <Animated.View style={[styles.center, { transform: [{ scale }], gap: 14 }]}>
        <View style={[styles.center, { width: 140, height: 140 }]}>
          <PixelBurst size={240} />
          {level ? (
            <View style={[styles.center, styles.lvBox, { backgroundColor: Colors.accent }]}>
              <Text style={[styles.lvSmall, { color: Colors.accentText }]}>LV</Text>
              <Text style={[styles.lvBig, { color: Colors.accentText }]}>{fx.level}</Text>
            </View>
          ) : (
            <BadgeArt id={fx.badge} size={112} />
          )}
        </View>
        <Text style={[styles.levelTitle, { color: Colors.accent }]}>{level ? 'LEVEL UP!' : 'BADGE UNLOCKED'}</Text>
        <Text style={styles.levelBook} numberOfLines={2}>
          {level ? fx.title : fx.name}
        </Text>
        {level ? null : <Text style={styles.levelCount}>{fx.desc}</Text>}
      </Animated.View>
    </Animated.View>
  );
}

function LevelUp({ fx, onDone }: { fx: Extract<Fx, { kind: 'bookComplete' }>; onDone: () => void }) {
  const Colors = useColors();
  const t = useValue(0);
  useEffect(() => {
    Animated.sequence([
      Animated.spring(t, { toValue: 1, useNativeDriver: true, speed: 10, bounciness: 10 }),
      Animated.delay(2600),
      Animated.timing(t, { toValue: 0, duration: 250, useNativeDriver: true }),
    ]).start(onDone);
  }, [t, onDone]);
  const scale = t.interpolate({ inputRange: [0, 1], outputRange: [0.5, 1] });
  return (
    <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.center, { backgroundColor: 'rgba(0,0,0,0.75)', opacity: t }]}>
      <Animated.View style={[styles.center, { transform: [{ scale }], gap: 14 }]}>
        <View style={styles.center}>
          <PixelBurst size={240} />
          {fx.cover ? (
            <Image source={{ uri: fx.cover }} style={{ width: 120, height: 120, borderWidth: 3, borderColor: Colors.accent }} contentFit="cover" />
          ) : null}
        </View>
        <Text style={[styles.levelTitle, { color: Colors.accent }]}>BOOK COMPLETE!</Text>
        <Text style={styles.levelBook} numberOfLines={2}>
          {fx.title}
        </Text>
        <Text style={styles.levelCount}>
          {fx.count} {fx.count === 1 ? 'book' : 'books'} finished
        </Text>
      </Animated.View>
    </Animated.View>
  );
}

/** Old TV switching off: the picture squeezes to a line, then a dot, then black. */
function CrtOff({ onDone }: { onDone: () => void }) {
  const lineY = useValue(1);
  const lineX = useValue(1);
  const glow = useValue(1);
  useEffect(() => {
    if (motionOff()) {
      onDone();
      return;
    }
    Animated.sequence([
      Animated.timing(lineY, { toValue: 0.006, duration: 260, easing: Easing.in(Easing.quad), useNativeDriver: true }),
      Animated.timing(lineX, { toValue: 0.02, duration: 220, easing: Easing.in(Easing.quad), useNativeDriver: true }),
      Animated.timing(glow, { toValue: 0, duration: 380, useNativeDriver: true }),
      Animated.delay(250),
    ]).start(onDone);
  }, [lineY, lineX, glow, onDone]);
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.center, { backgroundColor: '#000' }]}>
      <Animated.View
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: '#e8f4ff',
          opacity: glow,
          transform: [{ scaleY: lineY }, { scaleX: lineX }],
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: 'center', justifyContent: 'center' },
  boot: { fontFamily: PixelFont, fontSize: 25, marginTop: 18, letterSpacing: 4 },
  levelTitle: { fontFamily: PixelFont, fontSize: 28, textAlign: 'center' },
  levelBook: { color: '#fff', fontSize: 16, fontWeight: '700', textAlign: 'center', maxWidth: 280 },
  levelCount: { color: '#bbb', fontFamily: PixelFont, fontSize: 16 },
  lvBox: { minWidth: 104, paddingHorizontal: 12, paddingVertical: 8, borderBottomWidth: 6, borderBottomColor: 'rgba(0,0,0,0.35)' },
  lvSmall: { fontFamily: PixelFont, fontSize: 16 },
  lvBig: { fontFamily: PixelFont, fontSize: 56, lineHeight: 62 },
});

// --- Typewriter --------------------------------------------------------------------------------

/** Text that types itself out, a letter at a time (empty states, big titles). */
export function TypeOn(props: { text: string; style?: StyleProp<TextStyle>; speed?: number }) {
  // A new text starts typing again from the first letter.
  return <Typing key={props.text} {...props} />;
}

function Typing({ text, style, speed = 28 }: { text: string; style?: StyleProp<TextStyle>; speed?: number }) {
  const [shown, setShown] = useState(() => (motionOff() ? text.length : 0));
  useEffect(() => {
    if (motionOff()) return;
    const timer = setInterval(() => {
      setShown((n) => {
        if (n >= text.length) {
          clearInterval(timer);
          return n;
        }
        return n + 1;
      });
    }, speed);
    return () => clearInterval(timer);
  }, [text, speed]);
  return (
    <Text style={style} accessibilityLabel={text}>
      {text.slice(0, shown)}
      {/* The rest stays laid out (invisible) so nothing jumps while it types. */}
      <Text style={{ opacity: 0 }}>{text.slice(shown)}</Text>
    </Text>
  );
}

// --- Loading placeholders -----------------------------------------------------------------------

/** Poster-shaped placeholders with a pixel shimmer sweeping across, while a row loads. */
export function PosterSkeletons({ count = 4, width = PosterSize.width, height = PosterSize.height }: { count?: number; width?: number; height?: number }) {
  const Colors = useColors();
  const t = useValue(0);
  useEffect(() => {
    if (motionOff()) return;
    const loop = Animated.loop(Animated.timing(t, { toValue: 1, duration: 1100, easing: Easing.linear, useNativeDriver: true }));
    loop.start();
    return () => loop.stop();
  }, [t]);
  return (
    <View style={{ flexDirection: 'row', gap: 16, paddingHorizontal: 16, overflow: 'hidden' }} accessibilityLabel="Loading">
      {Array.from({ length: count }, (_, i) => (
        <View key={i} style={{ width, gap: 6 }}>
          <View style={{ width, height, backgroundColor: Colors.surfaceRaised, overflow: 'hidden' }}>
            <Animated.View
              style={{
                position: 'absolute',
                top: 0,
                bottom: 0,
                width: 24,
                backgroundColor: Colors.border,
                opacity: 0.8,
                // Stepped, so the shine moves in pixel jumps.
                transform: [{ translateX: t.interpolate({ inputRange: [0, 1], outputRange: [-24 - i * 20, width + 40 - i * 20] }) }],
              }}
            />
          </View>
          <View style={{ width: width * 0.8, height: 10, backgroundColor: Colors.surfaceRaised }} />
          <View style={{ width: width * 0.4, height: 8, backgroundColor: Colors.surface }} />
        </View>
      ))}
    </View>
  );
}

// --- Heart pop ------------------------------------------------------------------------------------

/** A little pop when something is turned on (favourite heart): wrap the icon, flip `on`. */
export function Pop({ on, children }: { on: boolean; children: ReactNode }) {
  const t = useValue(1);
  // No pop for hearts that are already on when the list first shows.
  const mounted = useRef(false);
  useEffect(() => {
    if (!mounted.current) {
      mounted.current = true;
      return;
    }
    if (!on || motionOff()) return;
    t.setValue(0.6);
    Animated.spring(t, { toValue: 1, useNativeDriver: true, speed: 16, bounciness: 18 }).start();
    // Only when `on` changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on]);
  return <Animated.View style={{ transform: [{ scale: t }] }}>{children}</Animated.View>;
}

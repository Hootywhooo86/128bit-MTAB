import { useEffect, useMemo } from 'react';
import { Animated, Easing, StyleSheet, View, useWindowDimensions } from 'react-native';

import { groupRuns, motionOff, useValue } from '@/components/fx';
import { useColors } from '@/constants/theme';

/** The blocks go in this many scattered handfuls. */
const GROUPS = 7;
const MS = 280;
/** Screens with their own way in (and nothing drawn over a video). */
const OWN = new Set(['watch', 'player', 'comics/read']);

/** 0..1, the same for a cell every time but with no pattern to see. */
const scatter = (c: number, r: number) => Math.abs(Math.sin(c * 127.1 + r * 311.7) * 43758.5453) % 1;

let play = () => {};
/** The screen in front. (The first one isn't announced: it's the tabs.) */
let last = '(tabs)';

/** For the root Stack: a dissolve each time another screen comes to the front. */
export const dissolveListeners = ({ route }: { route: { name: string } }) => ({
  focus: () => {
    const from = last;
    last = route.name;
    if (!OWN.has(from) && !OWN.has(route.name)) play();
  },
});

/**
 * Between screens: the new one appears out of scattering pixel blocks. The blocks stay
 * mounted and invisible, so changing screens has nothing extra to build.
 */
export function Dissolve() {
  const Colors = useColors();
  const { width, height } = useWindowDimensions();
  const t = useValue(1);
  useEffect(() => {
    play = () => {
      if (motionOff()) return;
      t.setValue(0);
      Animated.timing(t, { toValue: 1, duration: MS, easing: Easing.linear, useNativeDriver: true }).start();
    };
    return () => {
      play = () => {};
    };
  }, [t]);
  const cell = Math.ceil(Math.max(width, height) / 18);
  const groups = useMemo(
    () =>
      groupRuns(Math.ceil(width / cell), Math.ceil(height / cell), GROUPS, (c, r) =>
        Math.floor(scatter(c, r) * GROUPS),
      ),
    [width, height, cell],
  );
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill} importantForAccessibility="no-hide-descendants" aria-hidden>
      {groups.map((runs, g) => {
        const at = (g + 1) / (GROUPS + 1);
        return (
          <Animated.View
            key={g}
            style={[
              StyleSheet.absoluteFill,
              // Blocks blink out, they don't fade.
              { opacity: t.interpolate({ inputRange: [at, at + 0.01], outputRange: [1, 0], extrapolate: 'clamp' }) },
            ]}>
            {runs.map(({ c, r, n }) => (
              <View
                key={`${r}-${c}`}
                style={{
                  position: 'absolute',
                  left: c * cell,
                  top: r * cell,
                  width: n * cell,
                  height: cell,
                  // A few lit ones among the last to go.
                  backgroundColor: g === GROUPS - 1 && scatter(r, c) < 0.25 ? Colors.accent : Colors.background,
                }}
              />
            ))}
          </Animated.View>
        );
      })}
    </View>
  );
}

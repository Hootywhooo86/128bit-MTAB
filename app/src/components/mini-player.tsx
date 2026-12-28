import Ionicons from '@/components/pixel-icons';
import { router } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';

import { Cover } from '@/components/ui';
import { Spacing, makeStyles, useColors } from '@/constants/theme';
import { usePlayer, usePlayerClock } from '@/lib/player';
import { Pressable } from '@/components/focusable';
import { PixelSpinner } from '@/components/fx';

/** Sits above the tab bar whenever an audiobook is loaded. */
export function MiniPlayer() {
  const Colors = useColors();
  const styles = useStyles();
  const { book, playing, loading, toggle } = usePlayer();
  if (!book) return null;

  return (
    <Pressable style={styles.wrap} onPress={() => router.push('/player')}>
      <Progress />
      <View style={styles.row}>
        <Cover uri={book.cover} size={48} title={book.title} author={book.author} />
        <View style={{ flex: 1 }}>
          <Text numberOfLines={1} style={styles.title}>
            {book.title}
          </Text>
          {book.author ? (
            <Text numberOfLines={1} style={styles.sub}>
              {book.author}
            </Text>
          ) : null}
        </View>
        <Pressable
          style={styles.play}
          hitSlop={8}
          onPress={toggle}
          accessibilityLabel={playing ? 'Pause' : 'Play'}>
          {loading ? (
            <PixelSpinner size="small" color={Colors.accentText} />
          ) : (
            <Ionicons
              name={playing ? 'pause' : 'play'}
              size={24}
              color={Colors.accentText}
              style={playing ? undefined : { marginLeft: 3 }}
            />
          )}
        </Pressable>
      </View>
    </Pressable>
  );
}

function Progress() {
  const styles = useStyles();
  const { position, duration } = usePlayerClock();
  const fraction = duration ? Math.min(1, position / duration) : 0;
  return (
    <View style={styles.track}>
      <View style={[styles.fill, { width: `${fraction * 100}%` }]} />
    </View>
  );
}

const useStyles = makeStyles((Colors) => ({
  wrap: {
    backgroundColor: Colors.surface,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
  },
  track: { height: 2, backgroundColor: Colors.border },
  fill: { height: 2, backgroundColor: Colors.accent },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
  },
  title: { color: Colors.text, fontWeight: '700', fontSize: 16 },
  sub: { color: Colors.textSecondary, fontSize: 13 },
  play: {
    width: 48,
    height: 48,
    borderRadius: 0,
    backgroundColor: Colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
}));

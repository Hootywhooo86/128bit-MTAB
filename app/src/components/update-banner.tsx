import AsyncStorage from '@react-native-async-storage/async-storage';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useState } from 'react';
import { AppState, Text, View } from 'react-native';

import { Pressable } from '@/components/focusable';
import { Radius, Spacing, makeStyles, useColors } from '@/constants/theme';
import { BUILD, checkForUpdate, installUpdate } from '@/lib/app-update';

const DISMISSED_KEY = '128bit.update.dismissed';

/** How often the app looks for a newer build while it's open (and at every launch). */
const CHECK_EVERY_MS = 3 * 60 * 60_000;
let lastCheck = 0;

/**
 * "Build N is ready": a slim bar above the tabs when there's a newer build. One tap downloads
 * it and opens Android's installer (installs over this app, keeps everything).
 */
export function UpdateBanner() {
  const Colors = useColors();
  const styles = useStyles();
  const [update, setUpdate] = useState<{ build: number; apkUrl?: string; pageUrl: string } | null>(null);
  const [state, setState] = useState<{ progress?: number; error?: string } | null>(null);

  useEffect(() => {
    if (!BUILD) return; // local/dev builds
    const check = () => {
      if (Date.now() - lastCheck < CHECK_EVERY_MS) return;
      lastCheck = Date.now();
      (async () => {
        const r = await checkForUpdate();
        if (r.status !== 'available') return;
        if (Number(await AsyncStorage.getItem(DISMISSED_KEY)) >= r.build) return;
        setUpdate({ build: r.build, apkUrl: r.apkUrl, pageUrl: r.pageUrl });
      })().catch(() => {});
    };
    check();
    // Coming back to the app checks again (at most every few hours).
    const sub = AppState.addEventListener('change', (s) => s === 'active' && check());
    return () => sub.remove();
  }, []);

  if (!update) return null;
  const install = () => {
    if (state && !state.error) return;
    setState({ progress: 0 });
    installUpdate(update, (progress) => setState({ progress }))
      .then(() => setState(null))
      .catch((e) => setState({ error: e instanceof Error ? e.message : String(e) }));
  };
  const label = state?.error
    ? `Update failed (${state.error}) · tap to retry`
    : state
      ? `Downloading build ${update.build}… ${Math.round((state.progress ?? 0) * 100)}%`
      : `Build ${update.build} is ready · tap to install`;
  return (
    <View style={styles.bar}>
      <Pressable style={styles.main} onPress={install}>
        <Ionicons name="arrow-down-circle" size={20} color={Colors.accent} />
        <Text style={styles.text} numberOfLines={1}>
          {label}
        </Text>
      </Pressable>
      <Pressable
        hitSlop={10}
        onPress={() => {
          AsyncStorage.setItem(DISMISSED_KEY, String(update.build)).catch(() => {});
          setUpdate(null);
        }}>
        <Ionicons name="close" size={20} color={Colors.textSecondary} />
      </Pressable>
    </View>
  );
}

const useStyles = makeStyles((Colors) => ({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    marginHorizontal: Spacing.two,
    marginBottom: Spacing.one,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
    borderRadius: Radius.md,
    backgroundColor: Colors.surfaceRaised,
  },
  main: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  text: { color: Colors.text, fontSize: 13, fontWeight: '600' },
}));

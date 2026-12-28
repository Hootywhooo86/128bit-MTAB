import {
  PixelifySans_400Regular,
  PixelifySans_600SemiBold,
  PixelifySans_700Bold,
  useFonts,
} from '@expo-google-fonts/pixelify-sans';
import { DarkTheme, Stack, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useMemo, useState } from 'react';
import { AppState, Text, View } from 'react-native';

import { Pixel, PixelFontBold, useColors } from '@/constants/theme';
import { DialogHost } from '@/components/dialog-host';
import { Dissolve, dissolveListeners } from '@/components/dissolve';
import { BootSplash, FxOverlay } from '@/components/fx';
import { FirstRunPopups } from '@/components/welcome';
import { HAS_BOOKS, IS_TV } from '@/constants/tv';
import { syncHistoryToTracker } from '@/lib/tracker-sync';
import { onAccount, startAccountSync, syncNow } from '@/lib/account';
import { flushFamilyEvents } from '@/lib/family';
import { getStarterLists, invalidateTracker } from '@/lib/tracker';
import { applyDeviceTorrentPrefs, cleanUpDeviceTorrents, wakeDeviceTorrents } from '@/lib/torrent-device';
import { installDefaultAddons } from '@/lib/addons';
import { PlayerProvider } from '@/lib/player';
import { PrefsProvider, readPrefs, usePrefs } from '@/lib/prefs';

SplashScreen.preventAutoHideAsync().catch(() => {});

/**
 * Background work that isn't needed to draw the first screen: started a few seconds after
 * launch, once the app is idle, so opening the app isn't slowed by it.
 */
function afterLaunch(fn: () => void, ms: number) {
  const t = setTimeout(() => {
    const idle = (globalThis as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => void })
      .requestIdleCallback;
    if (idle) idle(fn, { timeout: 2000 });
    else fn();
  }, ms);
  return () => clearTimeout(t);
}

/** A full push to 128bit Tracker on opening the app, at most this often. */
const OPEN_SYNC_MS = 3 * 60_000;
let lastOpenSync = 0;

/**
 * Opening the app (or coming back to it): send waiting timeline events, bring Tracker up
 * to date, pull settings from your other devices, and refetch Tracker rows.
 */
function syncOnOpen() {
  flushFamilyEvents().catch(() => {});
  invalidateTracker();
  getStarterLists().catch(() => {});
  // Wanted ⇄ Tracker Audiobooks list (loaded only when needed).
  if (HAS_BOOKS) import('@/lib/wanted').then((m) => m.syncWantedWithTracker()).catch(() => {});
  if (Date.now() - lastOpenSync >= OPEN_SYNC_MS) {
    lastOpenSync = Date.now();
    syncHistoryToTracker(true).catch(() => {});
  }
}

/** Starter lists already put on a tab once (so taking one off a tab sticks). */
const PLACED_KEY = '128bit.tracker.starterPlaced';

/** Something broke while drawing: say so (with a way out) instead of leaving a black screen. */
export function ErrorBoundary({ error, retry }: { error: Error; retry: () => Promise<void> }) {
  return (
    <View style={{ flex: 1, backgroundColor: '#000', justifyContent: 'center', padding: 24, gap: 16 }}>
      <Text style={{ color: '#fff', fontSize: 20, fontWeight: '800' }}>Something went wrong</Text>
      <Text style={{ color: '#9e9e9e' }}>{error.message}</Text>
      <Text onPress={() => retry()} style={{ color: '#FF8A2B', fontSize: 16, fontWeight: '700' }}>
        Try again
      </Text>
    </View>
  );
}

export default function RootLayout() {
  return (
    <PrefsProvider>
      <AppNavigator />
    </PrefsProvider>
  );
}

function AppNavigator() {
  const Colors = useColors();
  const { loaded: prefsLoaded } = usePrefs();
  // The 128bit pixel font (headings, player); if it fails to load, the normal font is used.
  const [fontLoaded, fontError] = useFonts({
    PixelifySans_400Regular,
    PixelifySans_600SemiBold,
    PixelifySans_700Bold,
    // bitsports' scoreboard font, for the sports scorebug in the player.
    Jersey10: require('../../assets/fonts/Jersey10-Regular.ttf'),
  });
  // Never sit on the black splash: if settings or the font take over 4 s, start anyway.
  const [timedOut, setTimedOut] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setTimedOut(true), 4000);
    return () => clearTimeout(t);
  }, []);
  const loaded = timedOut || (prefsLoaded && (fontLoaded || !!fontError));

  // Keep the splash screen up until the saved theme is known, so it doesn't flash.
  useEffect(() => {
    if (loaded) SplashScreen.hideAsync().catch(() => {});
  }, [loaded]);

  // First launch: add Cinemeta + OpenSubtitles so there's something to browse right away.
  useEffect(() => {
    installDefaultAddons().catch(() => {});
    // Account sync (Settings → Account): pull from your other devices, push changes made here.
    // Changes are watched from now on; the first pull waits until the app has opened.
    startAccountSync(2500);
    const cancels = [
      // Torrents on this device: apply Wi-Fi/VPN rules, clear streamed videos after a while.
      afterLaunch(() => {
        applyDeviceTorrentPrefs().catch(() => {});
        cleanUpDeviceTorrents().catch(() => {});
      }, 5000),
    ];
    // Audiobook sources/feeds and comics aren't part of the TV app.
    if (!IS_TV) {
      cancels.push(
        afterLaunch(() => {
          import('@/lib/sources').then((m) => m.installDefaultSources()).catch(() => {});
          import('@/lib/feeds').then((m) => m.installDefaultFeeds()).catch(() => {});
        }, 3000),
        // Load the Suwayomi server soon so comic images get their sign-in headers.
        afterLaunch(() => {
          import('@/lib/suwayomi').then((m) => m.getSuwayomi()).catch(() => {});
        }, 1500),
      );
    }
    return () => cancels.forEach((c) => c());
  }, []);

  // Device torrents: pick up again each time the app is opened.
  useEffect(() => {
    const cancel = afterLaunch(() => wakeDeviceTorrents().catch(() => {}), 4000);
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') wakeDeviceTorrents().catch(() => {});
    });
    return () => {
      cancel();
      sub.remove();
    };
  }, []);

  // Everything in step each time the app is opened or comes back to the front.
  // (Account settings sync on 'active' is startAccountSync's own listener; at launch it runs too.)
  useEffect(() => {
    const cancel = afterLaunch(syncOnOpen, 3000);
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        syncOnOpen();
        syncNow().catch(() => {});
      }
    });
    return () => {
      cancel();
      sub.remove();
    };
  }, []);

  // Your Movies / Shows / Anime lists on their tabs, unless you've placed them yourself.
  const { setPref } = usePrefs();
  const [starterTick, setStarterTick] = useState(0);
  useEffect(() => onAccount(() => setStarterTick((n) => n + 1)), []);
  useEffect(() => {
    if (!prefsLoaded) return;
    let cancelled = false;
    (async () => {
      const lists = await getStarterLists();
      if (!lists || cancelled) return;
      const placed = new Set<string>(JSON.parse((await AsyncStorage.getItem(PLACED_KEY).catch(() => null)) ?? '[]'));
      // Saved prefs, not this render's (the effect only reruns on sign-in / sync).
      const places = { ...((await readPrefs()).trackerListPlaces ?? {}) };
      let changed = false;
      for (const [id, tabs] of [
        [lists.movie, ['movie']],
        [lists.show, ['series']],
        [lists.anime, ['anime']],
      ] as const) {
        if (!id || placed.has(id)) continue;
        placed.add(id);
        if (!places[id]) {
          places[id] = [...tabs];
          changed = true;
        }
      }
      if (cancelled) return;
      if (changed) setPref('trackerListPlaces', places);
      AsyncStorage.setItem(PLACED_KEY, JSON.stringify([...placed])).catch(() => {});
    })().catch(() => {});
    return () => {
      cancelled = true;
    };
    // Only on launch, sign-in and syncs (not on every prefs change).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefsLoaded, starterTick]);

  // Wanted books marked "download when ready": check TorBox every minute while the app is open.
  useEffect(() => {
    // These modules load the first time the tick needs them, not at launch.
    const tick = () => {
      import('@/lib/video-downloads').then((m) => m.runVideoQueue()).catch(() => {});
      syncHistoryToTracker(); // what you watched, read and listened to → 128bit Tracker (every 30 min)
      if (HAS_BOOKS) {
        import('@/lib/wanted').then((m) => m.runAutoDownloads()).catch(() => {});
        import('@/lib/series-watch').then((m) => m.watchSeries()).catch(() => {}); // once a day
      }
      if (IS_TV) return; // comics: phone and Windows
      // Comics: TorBox → phone, and new issues of followed series (every 6 h).
      import('@/lib/comic-grab')
        .then((m) => {
          m.runComicQueue().catch(() => {});
          m.checkFollows().catch(() => {});
        })
        .catch(() => {});
    };
    // The first check waits until the app has settled; then every minute.
    let timer: ReturnType<typeof setInterval> | undefined;
    const cancel = afterLaunch(() => {
      tick();
      timer = setInterval(tick, 60_000);
    }, 10_000);
    return () => {
      cancel();
      if (timer) clearInterval(timer);
    };
  }, []);

  const theme = useMemo(
    () => ({
      ...DarkTheme,
      colors: {
        ...DarkTheme.colors,
        background: Colors.background,
        card: Colors.background,
        border: Colors.border,
        primary: Colors.accent,
        text: Colors.text,
      },
    }),
    [Colors],
  );

  const noRule = { backgroundColor: Colors.background };
  const headerRule = { ...noRule, borderTopWidth: Pixel.border, borderTopColor: Colors.border };

  // The player reads saved preferences (default speed), so it starts once they're loaded.
  if (!loaded) return null;

  return (
    <PlayerProvider>
      <ThemeProvider value={theme}>
        <StatusBar style="light" />
        <Stack
          screenListeners={dissolveListeners}
          screenOptions={{
            animation: 'none', // the pixel dissolve (below) does it
            // Screens underneath (e.g. the tabs while a title or the player is open) stop
            // re-rendering until they're shown again.
            freezeOnBlur: true,
            headerTintColor: Colors.text,
            headerShadowVisible: false,
            headerStyle: { backgroundColor: Colors.background },
            headerTitleStyle: { fontFamily: PixelFontBold, fontSize: 22 },
            // A pixel chevron for Back, and a 2px pixel rule where the header meets the page.
            headerBackIcon: { type: 'image', source: require('../../assets/images/pixel-back.png') },
            contentStyle: headerRule,
          }}>
          <Stack.Screen name="(tabs)" options={{ headerShown: false, contentStyle: noRule }} />
          <Stack.Screen
            name="title"
            options={{ title: '', headerTransparent: true, headerStyle: { backgroundColor: 'transparent' }, contentStyle: noRule }}
          />
          <Stack.Screen name="streams" options={{ title: '' }} />
          <Stack.Screen
            name="watch"
            options={{
              headerShown: false,
              presentation: 'fullScreenModal',
              animation: 'fade',
              orientation: 'all',
              contentStyle: noRule,
            }}
          />
          <Stack.Screen name="car" options={{ headerShown: false, orientation: 'all', contentStyle: noRule }} />
          <Stack.Screen name="comics/[id]" options={{ title: '' }} />
          <Stack.Screen
            name="comics/read"
            options={{ headerShown: false, presentation: 'fullScreenModal', animation: 'fade', orientation: 'all', contentStyle: noRule }}
          />
          <Stack.Screen name="trakt" options={{ title: 'Trakt library' }} />
          <Stack.Screen name="tracker" options={{ title: '128bit Tracker' }} />
          <Stack.Screen name="calendar" options={{ title: 'Calendar' }} />
          <Stack.Screen name="settings/comics" options={{ title: 'Comics' }} />
          <Stack.Screen name="settings/stats" options={{ title: 'Statistics' }} />
          <Stack.Screen name="settings/backup" options={{ title: 'Backup & restore' }} />
          <Stack.Screen name="settings/account" options={{ title: 'Account & sync' }} />
          <Stack.Screen name="settings/index" options={{ title: '' }} />
          <Stack.Screen name="addons" options={{ title: 'Addons' }} />
          <Stack.Screen name="settings/content" options={{ title: 'Content & Discovery' }} />
          <Stack.Screen name="settings/playlists" options={{ title: 'Live TV playlists' }} />
          <Stack.Screen name="settings/sources" options={{ title: 'Audiobook sources' }} />
          <Stack.Screen name="settings/layout" options={{ title: 'Layout' }} />
          <Stack.Screen name="settings/tracking" options={{ title: 'Tracking' }} />
          <Stack.Screen name="settings/tracker-lists" options={{ title: 'Tracker lists' }} />
          <Stack.Screen name="settings/playback" options={{ title: 'Playback' }} />
          <Stack.Screen name="settings/downloads" options={{ title: 'Downloads' }} />
          <Stack.Screen name="settings/integrations" options={{ title: 'Integrations' }} />
          <Stack.Screen name="settings/about" options={{ title: 'About' }} />
          <Stack.Screen name="audiobooks/browse" options={{ title: 'Find audiobooks' }} />
          <Stack.Screen name="audiobooks/details" options={{ title: 'Book Details' }} />
          <Stack.Screen name="audiobooks/feed" options={{ title: 'Latest uploads' }} />
          <Stack.Screen name="audiobooks/find" options={{ title: '' }} />
          <Stack.Screen name="audiobooks/cloud" options={{ title: 'TorBox cloud' }} />
          <Stack.Screen name="audiobooks/abs" options={{ title: 'Audiobookshelf' }} />
          <Stack.Screen name="audiobooks/abs-item" options={{ title: '' }} />
          <Stack.Screen name="book" options={{ title: '' }} />
          <Stack.Screen name="cloud/[kind]/[id]" options={{ title: '' }} />
          <Stack.Screen name="player" options={{ presentation: 'modal', animation: 'slide_from_bottom', title: 'Now playing' }} />
        </Stack>
        <Dissolve />
        {/* Over everything: "BOOK COMPLETE!", the sleep timer's CRT switch-off, and the boot splash. */}
        <FxOverlay />
        {/* First launch: the welcome tour; after an update: What's new. */}
        <FirstRunPopups />
        <DialogHost />
        <BootSplash />
      </ThemeProvider>
    </PlayerProvider>
  );
}

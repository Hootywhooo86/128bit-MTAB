import Ionicons from '@/components/pixel-icons';
import { router } from 'expo-router';
import { BottomTabBar, Tabs, type BottomTabBarButtonProps, type BottomTabBarProps } from 'expo-router/js-tabs';
import { useEffect, useState, type ComponentProps, type ReactNode } from 'react';
import { Image, Text, View, type ColorValue } from 'react-native';

import { Pressable } from '@/components/focusable';
import { Wiggle } from '@/components/fx';
import { HeaderButtons } from '@/components/header-buttons';
import { MiniPlayer } from '@/components/mini-player';
import { UpdateBanner } from '@/components/update-banner';
import { Pixel, PixelFont, PixelFontBold, useColors } from '@/constants/theme';
import { HAS_BOOKS, HAS_COMICS, IS_TV } from '@/constants/tv';
import { activeComicCount, getComicWanted, onComicWanted } from '@/lib/comic-grab';

type IconName = ComponentProps<typeof Ionicons>['name'];

/** The selected tab's icon sits on a little pixel plate (accent-tinted, accent border). */
function Plate({ focused, children }: { focused: boolean; children: ReactNode }) {
  const Colors = useColors();
  return (
    <View>
      {focused && !IS_TV ? (
        <View
          pointerEvents="none"
          style={{
            position: 'absolute',
            left: -8,
            right: -8,
            top: -3,
            bottom: -1,
            backgroundColor: `${Colors.accent}2E`,
            borderWidth: Pixel.border,
            borderColor: Colors.accent,
          }}
        />
      ) : null}
      {children}
    </View>
  );
}

// Each tab icon does a quick 8-bit wiggle when its tab is picked.
const icon = (name: IconName) =>
  function TabBarIcon({ color, size, focused }: { color: ColorValue; size: number; focused: boolean }) {
    return (
      <Plate focused={focused}>
        <Wiggle focused={focused}>
          <Ionicons name={name} color={color} size={size} />
        </Wiggle>
      </Plate>
    );
  };

/**
 * The Anime tab's own icon: the crystal-wing face, half white and half the accent colour
 * (the dark parts stay see-through to the black tab bar). Dimmed when not selected.
 */
function AnimeIcon({ focused, size, accent }: { focused: boolean; size: number; accent: string }) {
  const s = size + 4;
  const style = { position: 'absolute' as const, width: s, height: s };
  return (
    <View style={{ width: s, height: s, opacity: focused ? 1 : 0.55 }}>
      <Image source={require('../../../assets/images/anime-tab-left.png')} style={[style, { tintColor: '#FFFFFF' }]} />
      <Image source={require('../../../assets/images/anime-tab-right.png')} style={[style, { tintColor: accent }]} />
    </View>
  );
}

/** Comics on their way to the phone, for the badge on the Comics tab. */
function useComicsComing() {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!HAS_COMICS) return;
    getComicWanted().then((l) => setN(activeComicCount(l)), () => {});
    return onComicWanted((l) => setN(activeComicCount(l)));
  }, []);
  return n;
}

/** Tabs whose page has a search box (Search in the TV tab bar opens it). */
const SEARCHABLE = new Set(['shows', 'movies', 'anime', 'live']);
/** Each press of Search is a new param value, so the box re-opens (and focuses) every time. */
let searchPresses = 0;

/**
 * TV: no page headers (they ate a fifth of the screen); Search and Settings sit at the right
 * end of the tab bar instead, one press right of the last tab.
 */
function TvTabBar(props: BottomTabBarProps) {
  const Colors = useColors();
  const current = props.state.routes[props.state.index]?.name;
  const search = () =>
    props.navigation.navigate(SEARCHABLE.has(current) ? current : 'shows', { search: String(++searchPresses) });
  const button = (name: IconName, label: string, onPress: () => void) => (
    <Pressable
      key={label}
      onPress={onPress}
      accessibilityLabel={label}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingVertical: 12, marginVertical: 8 }}>
      <Ionicons name={name} size={26} color={Colors.textSecondary} />
      <Text style={{ fontFamily: PixelFont, fontSize: 22, color: Colors.textSecondary }}>{label}</Text>
    </Pressable>
  );
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: Colors.surface,
        borderBottomColor: Colors.border,
        borderBottomWidth: Pixel.border,
        paddingRight: 48,
      }}>
      <View style={{ flex: 1 }}>
        <BottomTabBar {...props} />
      </View>
      {button('search-outline', 'Search', search)}
      {button('settings-outline', 'Settings', () => router.push('/settings'))}
    </View>
  );
}

export default function TabLayout() {
  const Colors = useColors();
  const comicsComing = useComicsComing();
  return (
    <Tabs
      // Phones (and Windows) open on Today; the TV app on Shows.
      initialRouteName={IS_TV ? 'shows' : 'home'}
      tabBar={(props) =>
        // No audiobooks on the TV or Windows app: no audiobook mini player.
        IS_TV ? (
          <>
            <UpdateBanner />
            <TvTabBar {...props} />
          </>
        ) : !HAS_BOOKS ? (
          <>
            <UpdateBanner />
            <BottomTabBar {...props} />
          </>
        ) : (
          <>
            <UpdateBanner />
            <MiniPlayer />
            <BottomTabBar {...props} />
          </>
        )
      }
      screenOptions={{
        // Tabs you've left stop re-rendering until you come back to them.
        freezeOnBlur: true,
        // TV: no page header; Search and Settings are in the tab bar (TvTabBar).
        headerShown: !IS_TV,
        // A 2px pixel rule under the header.
        headerStyle: { backgroundColor: Colors.background, borderBottomWidth: Pixel.border, borderBottomColor: Colors.border },
        headerTintColor: Colors.text,
        headerShadowVisible: false,
        headerTitleStyle: { fontFamily: PixelFontBold, fontSize: 28 },
        // TV: the tabs sit across the top (where the remote starts), big, label beside the icon.
        tabBarPosition: IS_TV ? 'top' : 'bottom',
        ...(IS_TV ? { tabBarLabelPosition: 'beside-icon' as const } : {}),
        tabBarStyle: IS_TV
          ? {
              backgroundColor: Colors.surface,
              // TvTabBar draws the pixel rule under the whole row.
              borderBottomWidth: 0,
              borderTopWidth: 0,
              height: 76,
              paddingHorizontal: 48,
            }
          : {
              backgroundColor: Colors.background,
              borderTopColor: Colors.border,
              borderTopWidth: Pixel.border,
            },
        // Six tabs: keep the labels small enough to fit on a phone.
        // The pixel font sits taller than the system one: a little more room under the labels.
        tabBarLabelStyle: IS_TV
          ? { fontFamily: PixelFont, fontSize: 22, marginLeft: 12 }
          : { fontFamily: PixelFont, fontSize: 11, lineHeight: 13 },
        tabBarIconStyle: IS_TV ? undefined : { marginTop: -3 },
        ...(IS_TV ? { tabBarItemStyle: { marginHorizontal: 8, marginVertical: 8 } } : {}),
        // TV remote: tab buttons show the focus ring.
        ...(IS_TV
          ? {
              tabBarButton: ({ ref: _ref, ...p }: BottomTabBarButtonProps) => (
                <Pressable {...(p as ComponentProps<typeof Pressable>)} />
              ),
            }
          : {}),
        tabBarActiveTintColor: Colors.accent,
        tabBarInactiveTintColor: Colors.textSecondary,
        headerRight: () => <HeaderButtons />,
      }}>
      <Tabs.Screen
        name="home"
        options={{ title: 'Today', href: IS_TV ? null : undefined, tabBarIcon: icon('home-outline') }}
      />
      <Tabs.Screen
        name="audiobooks"
        options={{
          title: 'Audiobooks',
          tabBarLabel: 'Books',
          // Books: phone only. Comics: phone and Windows. The TV app has Shows, Movies, Anime and Sports.
          href: HAS_BOOKS ? undefined : null,
          tabBarIcon: icon('headset-outline'),
        }}
      />
      {/* "/" just sends you to Today (Shows on TV); it has no tab of its own. */}
      <Tabs.Screen name="index" options={{ href: null }} />
      <Tabs.Screen name="shows" options={{ title: 'Shows', tabBarIcon: icon('tv-outline') }} />
      <Tabs.Screen name="movies" options={{ title: 'Movies', tabBarIcon: icon('film-outline') }} />
      <Tabs.Screen
        name="anime"
        options={{
          title: 'Anime',
          tabBarIcon: ({ focused, size }) => (
            <Plate focused={focused}>
              <Wiggle focused={focused}>
                <AnimeIcon focused={focused} size={size} accent={Colors.accent} />
              </Wiggle>
            </Plate>
          ),
        }}
      />
      <Tabs.Screen name="live" options={{ title: 'Sports', tabBarIcon: icon('football-outline') }} />
      <Tabs.Screen
        name="comics"
        options={{
          title: 'Comics',
          href: HAS_COMICS ? undefined : null,
          tabBarIcon: icon('book-outline'),
          // Downloads carry on in the background; the badge shows how many are coming.
          tabBarBadge: comicsComing || undefined,
          // A square pixel badge with a hard black edge.
          tabBarBadgeStyle: {
            backgroundColor: Colors.accent,
            color: Colors.accentText,
            fontFamily: PixelFont,
            fontSize: 10,
            borderRadius: 0,
            borderWidth: 2,
            borderColor: '#000000',
            minWidth: 18,
            height: 18,
            lineHeight: 14,
          },
        }}
      />
    </Tabs>
  );
}

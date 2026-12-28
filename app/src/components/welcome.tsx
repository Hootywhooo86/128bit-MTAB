import AsyncStorage from '@react-native-async-storage/async-storage';
import Ionicons from '@/components/pixel-icons';
import { router, usePathname, type Href } from 'expo-router';
import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { Modal, ScrollView, Text, View, useWindowDimensions } from 'react-native';

import { Pressable } from '@/components/focusable';
import { FadeIn, PixelBurst, TypeOn, ZoomIn } from '@/components/fx';
import { Notches } from '@/components/ui';
import { Pixel, PixelFont, PixelFontBold, Spacing, makeStyles, useColors } from '@/constants/theme';
import { HAS_BOOKS, HAS_COMICS, IS_TV } from '@/constants/tv';
import { WHATS_NEW } from '@/constants/whats-new';
import { BUILD } from '@/lib/app-update';

type IconName = ComponentProps<typeof Ionicons>['name'];

const WELCOME_KEY = '128bit.welcomeSeen';
const LAST_BUILD_KEY = '128bit.whatsNew.lastBuild';

/** Addons the app installs by itself on first launch (they don't make you an existing user). */
const STARTER_HOSTS = ['v3-cinemeta.strem.io', 'anime-kitsu.strem.fun', 'opensubtitles-v3.strem.io', 'sports.highfly.to'];

/** Someone who used the app before the tour existed: addons of their own, or books in the library. */
async function isExistingUser() {
  const [[, addons], [, library]] = await AsyncStorage.multiGet(['128bit.addons', '128bit.library']);
  try {
    const list = JSON.parse(addons ?? '[]') as { baseUrl?: string }[];
    if (list.some((a) => !STARTER_HOSTS.some((h) => a.baseUrl?.includes(h)))) return true;
  } catch {}
  try {
    if ((JSON.parse(library ?? '[]') as unknown[]).length > 0) return true;
  } catch {}
  return false;
}

/**
 * First launch: the welcome tour. After an update: "What's new" (never both, and never
 * What's new on a fresh install). Mounted once over everything in the root layout.
 */
export function FirstRunPopups() {
  const [show, setShow] = useState<'welcome' | 'whatsNew' | null>(null);
  useEffect(() => {
    (async () => {
      const [[, seen], [, last]] = await AsyncStorage.multiGet([WELCOME_KEY, LAST_BUILD_KEY]);
      const existing = !seen && last == null ? await isExistingUser() : true;
      if (!seen && !existing) {
        // Fresh install: the tour, and this build's notes count as read.
        if (BUILD) AsyncStorage.setItem(LAST_BUILD_KEY, String(BUILD)).catch(() => {});
        setShow('welcome');
        return;
      }
      if (!seen) AsyncStorage.setItem(WELCOME_KEY, '1').catch(() => {});
      if (!BUILD) return; // local/dev builds have no build number
      if (Number(last ?? 0) < BUILD && WHATS_NEW.length) setShow('whatsNew');
      else if (last == null) AsyncStorage.setItem(LAST_BUILD_KEY, String(BUILD)).catch(() => {});
    })().catch(() => {});
  }, []);

  if (show === 'welcome') return <WelcomeTour onDone={() => setShow(null)} />;
  if (show === 'whatsNew')
    return (
      <WhatsNewPopup
        onDone={() => {
          AsyncStorage.setItem(LAST_BUILD_KEY, String(BUILD)).catch(() => {});
          setShow(null);
        }}
      />
    );
  return null;
}

// --- Shared pixel pieces ------------------------------------------------------------------------

/** A pixel window over a dimmed screen. */
export function PixelDialog({ visible, onBack, children }: { visible: boolean; onBack: () => void; children: ReactNode }) {
  const styles = useStyles();
  const { height } = useWindowDimensions();
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onBack} statusBarTranslucent>
      <View style={styles.backdrop}>
        <ZoomIn style={[styles.panel, { maxHeight: height - Spacing.five * 2 }]}>
          {children}
          <Notches color="#000000" size={Pixel.notch + 1} />
        </ZoomIn>
      </View>
    </Modal>
  );
}

/** A big arcade button: pressing pushes it into its shadow; the remote's focus rings it. */
export function BigButton({
  label,
  icon,
  onPress,
  primary,
  danger,
  focus,
}: {
  label: string;
  icon?: IconName;
  onPress: () => void;
  primary?: boolean;
  danger?: boolean;
  focus?: boolean;
}) {
  const Colors = useColors();
  const styles = useStyles();
  const color = primary ? Colors.accentText : danger ? Colors.danger : Colors.text;
  return (
    <Pressable
      accessibilityRole="button"
      hasTVPreferredFocus={IS_TV && focus}
      onPress={onPress}
      style={({ pressed }) => [styles.bigButton, primary ? styles.bigPrimary : styles.bigSecondary, danger && styles.bigDanger, pressed && styles.pressed]}>
      {icon ? <Ionicons name={icon} size={IS_TV ? 26 : 20} color={color} /> : null}
      <Text style={[styles.bigLabel, { color }]}>{label}</Text>
    </Pressable>
  );
}

/** Page dots, as pixel blocks: the current one wide and lit. */
function PageBlocks({ count, at }: { count: number; at: number }) {
  const Colors = useColors();
  return (
    <View style={{ flexDirection: 'row', gap: 6, justifyContent: 'center' }} accessibilityLabel={`Page ${at + 1} of ${count}`}>
      {Array.from({ length: count }, (_, i) => (
        <View
          key={i}
          style={{
            width: i === at ? 24 : 8,
            height: 8,
            backgroundColor: i === at ? Colors.accent : i < at ? Colors.textSecondary : Colors.border,
          }}
        />
      ))}
    </View>
  );
}

/** The page's picture: a big icon in a framed pixel box, with a burst behind it. */
function Emblem({ icon, burst }: { icon: IconName; burst?: boolean }) {
  const Colors = useColors();
  const styles = useStyles();
  const size = IS_TV ? 120 : 92;
  return (
    <View style={{ alignItems: 'center', justifyContent: 'center', height: size + 24 }}>
      {burst ? <PixelBurst size={size + 70} /> : null}
      <View style={[styles.emblem, { width: size, height: size }]}>
        <Ionicons name={icon} size={size * 0.55} color={Colors.accent} />
        <Notches />
      </View>
    </View>
  );
}

// --- Welcome tour -------------------------------------------------------------------------------

const FEATURES: { icon: IconName; label: string; on: boolean }[] = [
  { icon: 'tv-outline', label: 'Shows', on: true },
  { icon: 'film-outline', label: 'Movies', on: true },
  { icon: 'sparkles-outline', label: 'Anime', on: true },
  { icon: 'radio', label: 'Live TV', on: true },
  { icon: 'headset-outline', label: 'Audiobooks', on: HAS_BOOKS },
  { icon: 'book-outline', label: 'Comics', on: HAS_COMICS },
];

const START_TABS: { icon: IconName; label: string; href: Href; on: boolean }[] = [
  { icon: 'headset-outline', label: 'Audiobooks', href: '/audiobooks', on: HAS_BOOKS },
  { icon: 'tv-outline', label: 'Shows', href: '/shows', on: true },
  { icon: 'film-outline', label: 'Movies', href: '/movies', on: true },
  { icon: 'sparkles-outline', label: 'Anime', href: '/anime', on: true },
  { icon: 'football-outline', label: 'Sports & live', href: '/live', on: true },
  { icon: 'book-outline', label: 'Comics', href: '/comics', on: HAS_COMICS },
];

const PAGES = 4;

function WelcomeTour({ onDone }: { onDone: () => void }) {
  const Colors = useColors();
  const styles = useStyles();
  const [page, setPage] = useState(0);
  // Off to Settings (sign in, TorBox key): the tour steps aside, and comes back on the next
  // page once you've been there and left again.
  const [away, setAway] = useState<{ page: number; reached: boolean } | null>(null);
  const pathname = usePathname();
  const touchX = useRef<number | null>(null);
  if (away) {
    const inSettings = pathname.startsWith('/settings');
    if (inSettings && !away.reached) setAway({ ...away, reached: true });
    else if (!inSettings && away.reached) {
      setPage(away.page);
      setAway(null);
    }
  }

  const finish = (href?: Href) => {
    AsyncStorage.setItem(WELCOME_KEY, '1').catch(() => {});
    onDone();
    if (href) router.navigate(href);
  };
  const next = () => (page + 1 < PAGES ? setPage(page + 1) : finish());
  const back = () => (page > 0 ? setPage(page - 1) : finish());
  const visit = (href: Href) => {
    setAway({ page: Math.min(page + 1, PAGES - 1), reached: false });
    router.push(href);
  };

  const features = FEATURES.filter((f) => f.on);
  const tabs = START_TABS.filter((t) => t.on);

  let body: ReactNode;
  if (page === 0) {
    body = (
      <>
        <Emblem icon="game-controller" burst />
        <TypeOn text="WELCOME TO 128BITPLAY" style={styles.title} />
        <Text style={styles.text}>
          Everything you watch{HAS_BOOKS || HAS_COMICS ? ', read and listen to' : ''}, in one pixel-perfect place.
        </Text>
        <View style={styles.grid}>
          {features.map((f, i) => (
            <FadeIn key={f.label} delay={120 + i * 70} style={styles.chip}>
              <Ionicons name={f.icon} size={IS_TV ? 24 : 18} color={Colors.accent} />
              <Text style={styles.chipLabel}>{f.label}</Text>
            </FadeIn>
          ))}
        </View>
      </>
    );
  } else if (page === 1) {
    body = (
      <>
        <Emblem icon="sync" />
        <TypeOn text="SIGN IN TO SYNC" style={styles.title} />
        <Text style={styles.text}>
          Your lists, progress, add-ons and settings follow you to your phone, TV and PC. Optional, and free.
        </Text>
      </>
    );
  } else if (page === 2) {
    body = (
      <>
        <Emblem icon="key" />
        <TypeOn text="ADD YOUR TORBOX KEY" style={styles.title} />
        <Text style={styles.text}>
          TorBox finds and streams {HAS_BOOKS ? 'shows, movies and audiobooks' : 'shows and movies'} fast, in the
          best quality. Paste your API key once and you’re set.
        </Text>
      </>
    );
  } else {
    body = (
      <>
        <TypeOn text="WHERE TO START?" style={styles.title} />
        <Text style={styles.text}>Pick a tab. You can always switch with the bar {IS_TV ? 'at the top' : 'below'}.</Text>
        <View style={styles.grid}>
          {tabs.map((t, i) => (
            <Pressable
              key={t.label}
              accessibilityRole="button"
              hasTVPreferredFocus={IS_TV && i === 0}
              onPress={() => finish(t.href)}
              style={({ pressed }) => [styles.tile, pressed && styles.pressed]}>
              <Ionicons name={t.icon} size={IS_TV ? 40 : 30} color={Colors.accent} />
              <Text style={styles.tileLabel}>{t.label}</Text>
            </Pressable>
          ))}
        </View>
      </>
    );
  }

  let actions: ReactNode;
  if (page === 0) actions = <BigButton label="LET’S GO" icon="arrow-forward" primary focus onPress={next} />;
  else if (page === 1)
    actions = (
      <>
        <BigButton label="SIGN IN" icon="person-circle" primary focus onPress={() => visit('/settings/account')} />
        <BigButton label="LATER" onPress={next} />
      </>
    );
  else if (page === 2)
    actions = (
      <>
        <BigButton label="ADD KEY" icon="key" primary focus onPress={() => visit('/settings/integrations')} />
        <BigButton label="LATER" onPress={next} />
      </>
    );
  else actions = null;

  return (
    <PixelDialog visible={away == null} onBack={back}>
      <View
        style={styles.scroll}
        // Swipe left / right to turn the page.
        onTouchStart={(e) => (touchX.current = e.nativeEvent.pageX)}
        onTouchEnd={(e) => {
          const dx = touchX.current == null ? 0 : e.nativeEvent.pageX - touchX.current;
          touchX.current = null;
          if (dx < -60 && page + 1 < PAGES) setPage(page + 1);
          else if (dx > 60 && page > 0) setPage(page - 1);
        }}>
        <ScrollView style={styles.scroll} contentContainerStyle={styles.content} bounces={false}>
          <FadeIn key={page} style={styles.page}>
            {body}
          </FadeIn>
        </ScrollView>
        <View style={styles.footer}>
          <PageBlocks count={PAGES} at={page} />
          {actions ? <View style={styles.actions}>{actions}</View> : null}
          <View style={styles.navRow}>
            {page > 0 ? <SmallLink label="◀ BACK" onPress={back} /> : <View />}
            <SmallLink label={page + 1 < PAGES ? 'SKIP TOUR' : 'CLOSE'} onPress={() => finish()} />
          </View>
        </View>
      </View>
    </PixelDialog>
  );
}

function SmallLink({ label, onPress }: { label: string; onPress: () => void }) {
  const styles = useStyles();
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={styles.link} hitSlop={8}>
      <Text style={styles.linkLabel}>{label}</Text>
    </Pressable>
  );
}

// --- What's new ---------------------------------------------------------------------------------

function WhatsNewPopup({ onDone }: { onDone: () => void }) {
  const Colors = useColors();
  const styles = useStyles();
  const release = WHATS_NEW[0];
  const notes = release.notes.filter((n) => HAS_BOOKS || !n.books);
  return (
    <PixelDialog visible onBack={onDone}>
      <ScrollView style={styles.scroll} contentContainerStyle={styles.content} bounces={false}>
        <View style={styles.page}>
          <View style={styles.badge}>
            <Text style={styles.badgeLabel}>BUILD {BUILD}</Text>
          </View>
          <TypeOn text="WHAT’S NEW" style={styles.title} />
          <Text style={[styles.text, { color: Colors.accent, fontFamily: PixelFont }]}>{release.title}</Text>
          <View style={{ alignSelf: 'stretch', gap: Spacing.two }}>
            {notes.map((n, i) => (
              <FadeIn key={n.title} delay={100 + i * 60} style={styles.note}>
                <View style={styles.noteIcon}>
                  <Ionicons name={n.icon} size={IS_TV ? 24 : 18} color={Colors.accent} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.noteTitle}>{n.title}</Text>
                  <Text style={styles.noteText}>{n.text}</Text>
                </View>
              </FadeIn>
            ))}
          </View>
        </View>
      </ScrollView>
      <View style={styles.footer}>
        <View style={styles.actions}>
          <BigButton label="AWESOME!" icon="checkmark" primary focus onPress={onDone} />
        </View>
      </View>
    </PixelDialog>
  );
}

// --- Styles -------------------------------------------------------------------------------------

const useStyles = makeStyles((Colors) => ({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.82)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: Spacing.three,
  },
  panel: {
    width: '100%',
    maxWidth: IS_TV ? 760 : 520,
    backgroundColor: Colors.surface,
    borderWidth: Pixel.border + 1,
    borderColor: Colors.text,
    boxShadow: '8px 8px 0px #000000',
  },
  scroll: { flexGrow: 0, flexShrink: 1 },
  content: { padding: IS_TV ? Spacing.five : Spacing.four, paddingBottom: Spacing.two },
  page: { alignItems: 'center', gap: Spacing.three },
  title: {
    color: Colors.text,
    fontFamily: PixelFontBold,
    fontSize: IS_TV ? 38 : 26,
    letterSpacing: 1,
    textAlign: 'center',
    textShadowColor: '#000000',
    textShadowOffset: { width: 3, height: 3 },
    textShadowRadius: 0,
  },
  text: {
    color: Colors.textSecondary,
    fontSize: IS_TV ? 22 : 15,
    lineHeight: IS_TV ? 32 : 22,
    textAlign: 'center',
  },
  emblem: {
    backgroundColor: Colors.surfaceRaised,
    borderWidth: Pixel.border,
    borderColor: Colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    boxShadow: `${Pixel.shadow + 1}px ${Pixel.shadow + 1}px 0px #000000`,
  },
  grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: Spacing.two },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: Spacing.two + 2,
    paddingVertical: 6,
    backgroundColor: Colors.surfaceRaised,
    borderWidth: Pixel.border,
    borderColor: Colors.border,
  },
  chipLabel: { color: Colors.text, fontFamily: PixelFont, fontSize: IS_TV ? 20 : 14 },
  tile: {
    width: IS_TV ? 190 : 128,
    paddingVertical: IS_TV ? Spacing.four : Spacing.three,
    alignItems: 'center',
    gap: Spacing.two,
    backgroundColor: Colors.surfaceRaised,
    borderWidth: Pixel.border,
    borderColor: Colors.text,
    boxShadow: `${Pixel.shadow}px ${Pixel.shadow}px 0px #000000`,
  },
  tileLabel: { color: Colors.text, fontFamily: PixelFont, fontSize: IS_TV ? 22 : 15 },
  footer: {
    paddingHorizontal: IS_TV ? Spacing.five : Spacing.four,
    paddingTop: Spacing.two,
    paddingBottom: Spacing.three,
    gap: Spacing.three,
  },
  actions: { gap: Spacing.two },
  bigButton: {
    minHeight: IS_TV ? 68 : 54,
    flexDirection: 'row',
    gap: Spacing.two,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: Spacing.three,
    borderWidth: Pixel.border,
    boxShadow: `${Pixel.shadow + 1}px ${Pixel.shadow + 1}px 0px #000000`,
  },
  bigPrimary: { backgroundColor: Colors.accent, borderColor: Colors.text },
  bigSecondary: { backgroundColor: Colors.surfaceRaised, borderColor: Colors.border },
  bigDanger: { borderColor: Colors.danger },
  bigLabel: { fontFamily: PixelFontBold, fontSize: IS_TV ? 26 : 19, letterSpacing: 1 },
  pressed: { transform: [{ translateX: Pixel.shadow }, { translateY: Pixel.shadow }], boxShadow: 'none' },
  navRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  link: { paddingVertical: 6, paddingHorizontal: 4 },
  linkLabel: { color: Colors.textSecondary, fontFamily: PixelFont, fontSize: IS_TV ? 20 : 13, letterSpacing: 1 },
  badge: { backgroundColor: Colors.accent, paddingHorizontal: Spacing.two, paddingVertical: 2 },
  badgeLabel: { color: Colors.accentText, fontFamily: PixelFontBold, fontSize: IS_TV ? 18 : 12, letterSpacing: 1 },
  note: {
    flexDirection: 'row',
    gap: Spacing.three,
    alignItems: 'center',
    padding: Spacing.two,
    backgroundColor: Colors.surfaceRaised,
    borderWidth: Pixel.border,
    borderColor: Colors.border,
  },
  noteIcon: {
    width: IS_TV ? 44 : 34,
    height: IS_TV ? 44 : 34,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Colors.background,
    borderWidth: Pixel.border,
    borderColor: Colors.accent,
  },
  noteTitle: { color: Colors.text, fontFamily: PixelFont, fontSize: IS_TV ? 22 : 15 },
  noteText: { color: Colors.textSecondary, fontSize: IS_TV ? 18 : 13, lineHeight: IS_TV ? 24 : 18 },
}));

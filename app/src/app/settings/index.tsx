import type Ionicons from '@/components/pixel-icons';
import { router, type Href } from 'expo-router';
import { useState, type ComponentProps } from 'react';
import { Linking, View } from 'react-native';

import { Group, Row, SectionTitle, SettingsPage } from '@/components/settings-ui';
import { Body, Input } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { HAS_BOOKS, HAS_COMICS, IS_TV } from '@/constants/tv';

type Item = {
  section: string;
  icon: ComponentProps<typeof Ionicons>['name'];
  title: string;
  subtitle: string;
  /** Extra words the search finds it by (what's inside that page). */
  words: string;
  go: Href | (() => void);
  show?: boolean;
};

/** Settings, grouped by what you're doing; the search finds a page by anything on it. */
const ITEMS: Item[] = [
  {
    section: 'Account',
    icon: 'person-circle',
    title: 'Account & sync',
    subtitle: IS_TV ? 'Sign in with your phone to bring your add-ons and settings here.' : 'Your add-ons and settings on every phone and TV.',
    words: 'sign in login email password tv pair sync family delete',
    go: '/settings/account',
  },
  { section: 'Account', icon: 'sync', title: 'Tracking', subtitle: 'Trakt, Simkl and 128bit Tracker lists', words: 'trakt simkl scrobble watched tracker lists calendar', go: '/settings/tracking' },
  { section: 'Account', icon: 'stats-chart', title: 'Statistics', subtitle: IS_TV ? 'Watching time and streaks' : 'Listening, watching and reading time', words: 'stats time hours streak', go: '/settings/stats' },
  { section: 'Account', icon: 'save', title: 'Backup & restore', subtitle: 'Save everything to a file, or bring it back', words: 'backup restore export import file new phone transfer', go: '/settings/backup', show: !IS_TV },

  { section: 'Watch & listen', icon: 'play', title: 'Playback', subtitle: 'Subtitles, skip times, speed, player look and stream order', words: 'subtitles captions cc english audio language skip intro speed resume stream quality size 4k hdr player look cassette sleep battery notification keep next episodes', go: '/settings/playback' },
  {
    section: 'Watch & listen',
    icon: 'cloud-download',
    title: 'Downloads',
    subtitle: IS_TV ? 'Movies and shows saved on this TV.' : 'Movies, TV, audiobooks and comics saved on this phone.',
    words: 'offline storage space delete saved wifi',
    go: '/settings/downloads',
  },

  { section: 'Sources', icon: 'extension-puzzle', title: 'Addons & Live TV', subtitle: 'Your addons, catalogs and Live TV playlists', words: 'addons stremio catalogs content discovery live tv m3u playlists channels', go: '/settings/content' },
  { section: 'Sources', icon: 'library', title: 'Audiobook sources', subtitle: 'Where audiobooks are found, and Check connections', words: 'audiobook sources itunes audible pirate audiobookbay json check connections test', go: '/settings/sources', show: HAS_BOOKS },
  { section: 'Sources', icon: 'book', title: 'Comics', subtitle: 'Suwayomi, extension repos, extensions and the reader', words: 'comics manga suwayomi keiyoushi extensions reader webtoon', go: '/settings/comics', show: HAS_COMICS },
  { section: 'Sources', icon: 'link', title: 'Integrations', subtitle: 'TorBox, TMDB, MDBList and Audiobookshelf', words: 'torbox debrid key api tmdb mdblist audiobookshelf abs server', go: '/settings/integrations' },

  { section: 'Look', icon: 'color-palette', title: 'Layout', subtitle: 'Accent colour, AMOLED black, sounds', words: 'theme colour color accent amoled black dark sound effects sfx haptics vibration vibrate', go: '/settings/layout' },

  { section: 'About', icon: 'information-circle', title: 'About 128bit', subtitle: 'Version, updates, data sources', words: 'version build update install new', go: '/settings/about' },
  { section: 'About', icon: 'cafe', title: 'Buy me a Ko-fi', subtitle: 'Enjoying 128bitPlay? Support it at ko-fi.com/128bit', words: 'support donate', go: () => Linking.openURL('https://ko-fi.com/128bit'), show: !IS_TV },
];

const open = (go: Item['go']) => (typeof go === 'function' ? go() : router.push(go));

export default function SettingsScreen() {
  const [query, setQuery] = useState('');
  const items = ITEMS.filter((i) => i.show !== false);
  const q = query.trim().toLowerCase();
  const found = q ? items.filter((i) => `${i.title} ${i.subtitle} ${i.words}`.toLowerCase().includes(q)) : null;
  const sections = [...new Set(items.map((i) => i.section))];
  const row = (i: Item) => <Row key={i.title} icon={i.icon} title={i.title} subtitle={i.subtitle} onPress={() => open(i.go)} />;

  return (
    <SettingsPage title="Settings">
      <View style={{ paddingHorizontal: Spacing.one }}>
        <Input value={query} onChangeText={setQuery} placeholder="Search settings (subtitles, TorBox, backup…)" returnKeyType="search" />
      </View>
      {found ? (
        found.length ? (
          <Group>{found.map(row)}</Group>
        ) : (
          <Body muted style={{ paddingHorizontal: Spacing.two }}>
            Nothing matches “{query.trim()}”.
          </Body>
        )
      ) : (
        sections.map((s) => (
          <View key={s}>
            <SectionTitle>{s}</SectionTitle>
            <Group>{items.filter((i) => i.section === s).map(row)}</Group>
          </View>
        ))
      )}
    </SettingsPage>
  );
}

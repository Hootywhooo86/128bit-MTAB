import Constants from 'expo-constants';
import { Image } from 'expo-image';
import { Linking, Text, View } from 'react-native';

import { Group, Row, SectionTitle, SettingsPage } from '@/components/settings-ui';
import { UpdateCard } from '@/components/update-card';
import { BUILD } from '@/lib/app-update';
import { Pixel, PixelFont, PixelFontBold, Spacing, makeStyles, useColors } from '@/constants/theme';
import { Notches } from '@/components/ui';

const SOURCES = [
  {
    title: 'Cinemeta & Metahub',
    subtitle: 'Movie and show details, posters (Stremio)',
    url: 'https://www.stremio.com',
  },
  {
    title: 'Trakt',
    subtitle: 'Watch history and scrobbling',
    url: 'https://trakt.tv',
  },
  {
    title: 'TorBox',
    subtitle: 'Cloud downloads and streaming',
    url: 'https://torbox.app',
  },
  {
    title: 'LibriVox',
    subtitle: 'Public-domain audiobooks (example addon)',
    url: 'https://librivox.org',
  },
  {
    title: 'MangaDex',
    subtitle: 'Comics and manga',
    url: 'https://mangadex.org',
  },
  {
    title: 'Suwayomi',
    subtitle: 'Runs Mihon extensions (Keiyoushi) for the Comics tab',
    url: 'https://github.com/Suwayomi/Suwayomi-Server',
  },
  {
    title: 'Expo & React Native',
    subtitle: 'App framework (MIT)',
    url: 'https://expo.dev',
  },
];

export default function AboutSettings() {
  const styles = useStyles();
  const Colors = useColors();
  return (
    <SettingsPage>
      <View style={{ alignItems: 'center', gap: Spacing.three, paddingVertical: Spacing.three }}>
        {/* The pixel "P" logo on a framed cartridge plate. */}
        <View style={styles.logoPlate}>
          <Image
            source={require('../../../assets/images/splash-icon.png')}
            style={{ width: 112, height: 112 }}
            contentFit="contain"
          />
          <Notches />
        </View>
        <Text style={{ color: Colors.accent, fontFamily: PixelFontBold, fontSize: 26, letterSpacing: 2 }}>128BITPLAY</Text>
        <Text style={{ color: Colors.textSecondary, fontFamily: PixelFont, fontSize: 13, letterSpacing: 1 }}>
          PRESS START
        </Text>
      </View>
      <SectionTitle>App</SectionTitle>
      <Group>
        <Row
          icon="information-circle"
          title="128bitPlay"
          value={`v${Constants.expoConfig?.version ?? '1.0.0'}${BUILD ? ` · build ${BUILD}` : ''}`}
        />
      </Group>

      <SectionTitle>Updates</SectionTitle>
      <UpdateCard />

      <SectionTitle>Data sources & attribution</SectionTitle>
      <Group>
        {SOURCES.map((s) => (
          <Row
            key={s.title}
            icon="open-outline"
            title={s.title}
            subtitle={s.subtitle}
            onPress={() => Linking.openURL(s.url)}
          />
        ))}
      </Group>

      <SectionTitle>Content</SectionTitle>
      <Text style={styles.body}>
        128bit is a player. It doesn’t host or provide any content, and ships without any addons
        that link to copyrighted material. What you can find depends on the addons you install, and
        you’re responsible for having the rights to what you watch, listen to or download.
      </Text>
    </SettingsPage>
  );
}

const useStyles = makeStyles((Colors) => ({
  body: { color: Colors.textSecondary, fontSize: 15, lineHeight: 22 },
  logoPlate: {
    padding: Spacing.three,
    backgroundColor: Colors.surface,
    borderWidth: Pixel.border,
    borderColor: Colors.border,
    boxShadow: `${Pixel.shadow}px ${Pixel.shadow}px 0px #000000`,
  },
}));

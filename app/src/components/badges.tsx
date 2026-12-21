/**
 * The XP / level / badge pieces (rules in lib/xp.ts): pixel-art badges drawn as little
 * views on an 8×8 grid, a segmented pixel XP bar, the level card and the badge grid.
 */
import { memo } from 'react';
import { Text, View } from 'react-native';

import { Pixel, PixelFont, Spacing, makeStyles, useColors } from '@/constants/theme';
import type { BadgeId, Progress } from '@/lib/xp';

// --- Sprites ----------------------------------------------------------------------------------

/** Pixel colours: '.' is see-through, 'A' is the badge's own colour. */
const PAL: Record<string, string> = {
  K: '#1B1B2B',
  W: '#F4F4FA',
  L: '#B8B8CC',
  Y: '#FFD23F',
  O: '#FF8C2A',
  R: '#E8361E',
  G: '#3EC46D',
  B: '#3987E5',
  C: '#4FD6E0',
  P: '#B45CF0',
  N: '#8A5A33',
};

const SPRITES: Record<BadgeId, { color: string; rows: string[] }> = {
  'first-book': {
    color: '#3987E5',
    rows: ['.AAAAAA.', 'AWWWWWWA', 'AWKKKKWA', 'AWWWWWWA', 'AWKKKWWA', 'AWWWWWWA', 'AAAAAAAA', '.LLLLLL.'],
  },
  bookworm: {
    color: '#E8361E',
    rows: ['........', '.AAAAAA.', '.AWWWWA.', 'GGGGGG..', 'GWWWWG..', '.BBBBBB.', '.BWWWWB.', '.BBBBBB.'],
  },
  librarian: {
    color: '#8A5A33',
    rows: ['AAAAAAAA', 'ARGBYRBA', 'ARGBYRBA', 'AAAAAAAA', 'AYBRGBYA', 'AYBRGBYA', 'AAAAAAAA', 'A......A'],
  },
  'first-movie': {
    color: '#E8361E',
    rows: ['.W.WW.W.', 'WWYWWWYW', '.WWWYWW.', 'AWAWAWAW', 'AWAWAWAW', '.AWAWAW.', '.AWAWAW.', '..AWAW..'],
  },
  cinephile: {
    color: '#F4F4FA',
    rows: ['AKAKAKAK', 'KAKAKAKA', 'AAAAAAAA', 'KKKKKKKK', 'KWWWWWWK', 'KWKKKKWK', 'KWWWWWWK', 'KKKKKKKK'],
  },
  binge: {
    color: '#B45CF0',
    rows: ['..L..L..', '...LL...', 'AAAAAAAA', 'ACCCCCAA', 'ACWCCCAY', 'ACCCCCAA', 'AAAAAAAA', '.A....A.'],
  },
  'season-pass': {
    color: '#FFD23F',
    rows: ['...AA...', '...AA...', 'AAAAAAAA', '.AAWAAA.', '..AAAA..', '.AAAAAA.', '.AA..AA.', 'A......A'],
  },
  'first-chapter': {
    color: '#F4F4FA',
    rows: ['AAAAAAA.', 'AKKKKKA.', 'AKWWWKA.', 'AAAAAAA.', 'AKKWKKA.', 'AAAAAAA.', '.AA.....', '.A......'],
  },
  'manga-marathon': {
    color: '#FFD23F',
    rows: ['....AAA.', '...AAA..', '..AAA...', '.AAAAAA.', '...AAA..', '..AAA...', '.AAO....', 'AO......'],
  },
  collector: {
    color: '#4FD6E0',
    rows: ['........', '.AAAAAA.', 'AWAAAABA', 'AAAAAABB', '.AAAABB.', '..AABB..', '...AB...', '........'],
  },
  'streak-7': {
    color: '#FF8C2A',
    rows: ['...Y....', '..YY....', '..YAY...', '.YAAY.Y.', '.YARRYA.', 'YARRRRAY', 'YARRRRAY', '.YARRAY.'],
  },
  'streak-30': {
    color: '#E8361E',
    rows: ['.K....K.', 'AAAAAAAA', 'WWWWWWWW', 'WWWWWWGW', 'WWWWWGWW', 'WGWWGWWW', 'WWGGWWWW', 'WWWWWWWW'],
  },
  'hours-10': {
    color: '#8A5A33',
    rows: ['AAAAAAAA', '.WYYYYW.', '..WYYW..', '...YY...', '...WW...', '..WYYW..', '.WYYYYW.', 'AAAAAAAA'],
  },
  'hours-100': {
    color: '#F4F4FA',
    rows: ['..AAAA..', '.AAAKAA.', 'AAAAKAAA', 'AAAAKAAA', 'AAAAKKKA', 'AAAAAAAA', '.AAAAAA.', '..AAAA..'],
  },
  'night-owl': {
    color: '#FFD23F',
    rows: ['..AAA...', '.AAA....', 'AAA...W.', 'AAA.....', 'AAA..W..', 'AAAA....', '.AAAAAA.', '..AAAA..'],
  },
  'early-bird': {
    color: '#FF8C2A',
    rows: ['...Y....', '.Y.Y.Y..', '..YYY...', 'YYYAYYY.', '..YYY...', '.Y.Y.Y..', '...Y....', 'LLLLLLLL'],
  },
  'all-rounder': {
    color: '#3EC46D',
    rows: ['..AAAA..', '.A....A.', 'A......A', 'A......A', 'RR....RR', 'RR....RR', 'RR....RR', '........'],
  },
  'level-10': {
    color: '#FFD23F',
    rows: ['AAAAAAAA', 'AWAAAAOA', '.AAAAAO.', '..AAAO..', '...AO...', '...AO...', '..OOOO..', '.KKKKKK.'],
  },
};

/** Light pixels stay lighter grey when locked, so the shape still reads. */
function greyOf(hex: string) {
  const n = parseInt(hex.slice(1), 16);
  const lum = 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255);
  return lum > 150 ? '#5A5A6E' : lum > 70 ? '#43435A' : '#2C2C3C';
}

/** One badge as pixel art; greyed when `locked`. Each row's same-colour runs are one view. */
export const BadgeArt = memo(function BadgeArt({ id, size = 40, locked }: { id: string; size?: number; locked?: boolean }) {
  const sprite = SPRITES[id as BadgeId];
  if (!sprite) return null;
  const px = size / 8;
  const views = [];
  for (let r = 0; r < 8; r++) {
    const row = sprite.rows[r];
    let start = 0;
    for (let c = 1; c <= 8; c++) {
      if (c < 8 && row[c] === row[start]) continue;
      const ch = row[start];
      if (ch !== '.') {
        const color = ch === 'A' ? sprite.color : (PAL[ch] ?? sprite.color);
        views.push(
          <View
            key={`${r}:${start}`}
            style={{
              position: 'absolute',
              left: start * px,
              top: r * px,
              width: (c - start) * px + 0.5,
              height: px + 0.5,
              backgroundColor: locked ? greyOf(color) : color,
            }}
          />,
        );
      }
      start = c;
    }
  }
  return (
    <View style={{ width: size, height: size }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {views}
    </View>
  );
});

// --- XP bar -------------------------------------------------------------------------------------

/** A segmented pixel bar: `segments` blocks, lit up to `progress` (0..1). */
export function XpBar({ progress, segments = 20, height = 14 }: { progress: number; segments?: number; height?: number }) {
  const Colors = useColors();
  const lit = Math.round(Math.max(0, Math.min(1, progress)) * segments);
  return (
    <View
      style={{
        flexDirection: 'row',
        gap: 2,
        padding: 2,
        borderWidth: Pixel.border,
        borderColor: Colors.border,
        backgroundColor: Colors.background,
      }}
      accessibilityRole="progressbar"
      accessibilityValue={{ min: 0, max: 100, now: Math.round(progress * 100) }}>
      {Array.from({ length: segments }, (_, i) => (
        <View
          key={i}
          style={{
            flex: 1,
            height,
            backgroundColor: i < lit ? Colors.accent : Colors.surfaceRaised,
            // A light top edge on lit blocks, like a sprite highlight.
            borderTopWidth: i < lit ? 3 : 0,
            borderTopColor: 'rgba(255,255,255,0.35)',
          }}
        />
      ))}
    </View>
  );
}

// --- Level card -----------------------------------------------------------------------------------

/** "LV 7 · Enthusiast", the XP bar and how far to the next level. */
export function LevelCard({ p }: { p: Progress }) {
  const styles = useStyles();
  return (
    <View style={styles.card} accessibilityLabel={`Level ${p.level}, ${p.title}. ${p.into} of ${p.need} XP to the next level.`}>
      <View style={styles.top}>
        <View style={styles.lvBox}>
          <Text style={styles.lvSmall}>LV</Text>
          <Text style={styles.lvNum}>{p.level}</Text>
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={styles.title}>{p.title.toUpperCase()}</Text>
          <Text style={styles.total}>{p.xp.toLocaleString()} XP total</Text>
        </View>
      </View>
      <XpBar progress={p.progress} />
      <View style={styles.under}>
        <Text style={styles.small}>
          {p.into.toLocaleString()} / {p.need.toLocaleString()} XP
        </Text>
        <Text style={styles.small}>{p.need - p.into} to LV {p.level + 1}</Text>
      </View>
    </View>
  );
}

// --- Badge grid -----------------------------------------------------------------------------------

/** All badges, earned ones in colour and the rest greyed with how to get them. */
export function BadgeGrid({ p }: { p: Progress }) {
  const styles = useStyles();
  return (
    <View style={styles.grid}>
      {p.badges.map((b) => (
        <View
          key={b.id}
          style={[styles.badge, !b.unlocked && styles.badgeLocked]}
          accessibilityLabel={`${b.name}: ${b.desc}. ${b.unlocked ? 'Unlocked' : 'Locked'}`}>
          <BadgeArt id={b.id} locked={!b.unlocked} />
          <Text style={[styles.badgeName, !b.unlocked && styles.dim]} numberOfLines={1} adjustsFontSizeToFit>
            {b.name}
          </Text>
          <Text style={styles.badgeDesc} numberOfLines={2}>
            {b.desc}
          </Text>
        </View>
      ))}
    </View>
  );
}

const useStyles = makeStyles((Colors) => ({
  card: {
    backgroundColor: Colors.surface,
    borderWidth: Pixel.border,
    borderColor: Colors.border,
    padding: Spacing.three,
    gap: Spacing.two,
    marginTop: Spacing.two,
    shadowColor: '#000',
    shadowOffset: { width: Pixel.shadow, height: Pixel.shadow },
    shadowOpacity: 1,
    shadowRadius: 0,
    elevation: 0,
  },
  top: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three },
  lvBox: {
    minWidth: 64,
    paddingHorizontal: 6,
    paddingVertical: 4,
    backgroundColor: Colors.accent,
    alignItems: 'center',
    borderBottomWidth: 4,
    borderBottomColor: 'rgba(0,0,0,0.35)',
  },
  lvSmall: { fontFamily: PixelFont, fontSize: 11, color: Colors.accentText },
  lvNum: { fontFamily: PixelFont, fontSize: 30, lineHeight: 34, color: Colors.accentText },
  title: { fontFamily: PixelFont, fontSize: 18, color: Colors.text },
  total: { color: Colors.textSecondary, fontSize: 12 },
  under: { flexDirection: 'row', justifyContent: 'space-between' },
  small: { fontFamily: PixelFont, color: Colors.textSecondary, fontSize: 12 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  badge: {
    flexBasis: '30%',
    flexGrow: 1,
    maxWidth: 160,
    alignItems: 'center',
    gap: 4,
    paddingVertical: Spacing.two,
    paddingHorizontal: 4,
    backgroundColor: Colors.surface,
    borderWidth: Pixel.border,
    borderColor: Colors.accent,
  },
  badgeLocked: { borderColor: Colors.border, opacity: 0.75 },
  badgeName: { fontFamily: PixelFont, fontSize: 12, color: Colors.text, textAlign: 'center' },
  dim: { color: Colors.textSecondary },
  badgeDesc: { color: Colors.textSecondary, fontSize: 10, textAlign: 'center' },
}));

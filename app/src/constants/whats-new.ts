import type Ionicons from '@/components/pixel-icons';
import type { ComponentProps } from 'react';

type IconName = ComponentProps<typeof Ionicons>['name'];

/** `books`: only on apps with audiobooks (not the TV or Windows app). */
export type WhatsNewNote = { icon: IconName; title: string; text: string; books?: true };

/**
 * "What's new", shown once after updating to a newer build. The newest release goes first;
 * the popup shows the notes of `WHATS_NEW[0]`. Keep each note short (one line on a phone).
 */
export const WHATS_NEW: { title: string; notes: WhatsNewNote[] }[] = [
  {
    title: 'Sharper pixels',
    notes: [
      { icon: 'star', title: 'New icons', text: 'All 92 redrawn with twice the pixels, light and shade.' },
      { icon: 'color-palette', title: 'Poster colours', text: 'Each movie and show page takes its colour from the poster.' },
      { icon: 'apps-outline', title: 'Pixel dissolve', text: 'Screens change in a scatter of blocks.' },
      { icon: 'information-circle', title: 'Pixel pop-ups', text: 'No more plain Android boxes.' },
      { icon: 'play-forward', title: 'Smoother playing', text: 'Far less redrawing while something plays.' },
    ],
  },
  {
    title: 'Say hi to GoalPix',
    notes: [
      { icon: 'football-outline', title: 'bitsports is now GoalPix', text: 'Our hockey app has a new name and a goal light logo.' },
      { icon: 'tv-outline', title: 'GoalPix scorebug', text: 'The same live score over your game. Hold it to open the game in GoalPix.' },
    ],
  },
  {
    title: 'Game night',
    notes: [
      { icon: 'football-outline', title: 'Sports by league', text: 'Today’s games and scores, with your streams under each game.' },
      { icon: 'tv-outline', title: 'bitsports scorebug', text: 'NHL games get live score, shots, clock, power plays and GOAL banners.' },
      { icon: 'play', title: 'No spoilers', text: 'The score waits to match your stream (Settings → Playback → Score delay).' },
    ],
  },
  {
    title: 'The pixel update',
    notes: [
      { icon: 'color-palette', title: 'New pixel look', text: 'Fresh 128-bit art, icons and animations everywhere.' },
      { icon: 'home-outline', title: 'Today tab', text: 'What to watch, read and listen to next, in one place.' },
      { icon: 'star', title: 'XP & badges', text: 'Level up as you watch and listen, and collect badges.' },
      { icon: 'play-forward', title: 'Faster', text: 'Quicker startup and snappier tabs.' },
      {
        icon: 'headset-outline',
        title: 'Smoother audiobooks',
        text: 'Pauses while loading, better remote focus, broken links recover by themselves.',
        books: true,
      },
      { icon: 'play-skip-forward', title: 'Next episode', text: 'Fixes for moving on to the next episode.' },
      { icon: 'cloud-download-outline', title: 'In-app updates', text: 'New builds download and install from inside the app.' },
      { icon: 'save', title: 'Backup & restore', text: 'Save your settings and library to a file, bring them back anytime.' },
      { icon: 'search', title: 'Settings search', text: 'Find any setting by typing what you’re after.' },
    ],
  },
];

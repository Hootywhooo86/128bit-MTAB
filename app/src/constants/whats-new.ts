import type Ionicons from '@expo/vector-icons/Ionicons';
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
    title: 'The pixel update',
    notes: [
      { icon: 'color-palette-outline', title: 'New pixel look', text: 'Fresh 128-bit art, icons and animations everywhere.' },
      { icon: 'today-outline', title: 'Today tab', text: 'What to watch, read and listen to next, in one place.' },
      { icon: 'trophy-outline', title: 'XP & badges', text: 'Level up as you watch and listen, and collect badges.' },
      { icon: 'flash-outline', title: 'Faster', text: 'Quicker startup and snappier tabs.' },
      {
        icon: 'headset-outline',
        title: 'Smoother audiobooks',
        text: 'Pauses while loading, better remote focus, broken links recover by themselves.',
        books: true,
      },
      { icon: 'play-skip-forward-outline', title: 'Next episode', text: 'Fixes for moving on to the next episode.' },
      { icon: 'cloud-download-outline', title: 'In-app updates', text: 'New builds download and install from inside the app.' },
      { icon: 'save-outline', title: 'Backup & restore', text: 'Save your settings and library to a file, bring them back anytime.' },
      { icon: 'search-outline', title: 'Settings search', text: 'Find any setting by typing what you’re after.' },
    ],
  },
];

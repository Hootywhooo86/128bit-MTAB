/**
 * Optional 8-bit interface sounds (assets/sfx, made by scripts/make-sfx.py) and haptics.
 *
 * Both follow Settings → Layout (prefs `sounds`, off by default, and `haptics`); the
 * PrefsProvider keeps this module told (configureSfx). Sounds never get in the way of
 * a book or a video: while either is going nothing plays, and the audio mode the
 * player set up is left alone. Each sound's player is made the first time it's needed
 * and reused after that.
 */
import { createAudioPlayer, type AudioPlayer } from 'expo-audio';
import * as Haptics from 'expo-haptics';
import { Platform } from 'react-native';
import { useMemo } from 'react';

import { IS_TV } from '../constants/tv';
import { onFx } from './fx-events';
import { mediaActive } from './sessions';

const SOURCES = {
  tap: require('../../assets/sfx/tap.wav'),
  back: require('../../assets/sfx/back.wav'),
  toggleOn: require('../../assets/sfx/toggle-on.wav'),
  toggleOff: require('../../assets/sfx/toggle-off.wav'),
  success: require('../../assets/sfx/success.wav'),
  levelUp: require('../../assets/sfx/level-up.wav'),
  error: require('../../assets/sfx/error.wav'),
  notification: require('../../assets/sfx/notification.wav'),
} as const;

export type SfxName = keyof typeof SOURCES;
export type HapticKind = 'tap' | 'select' | 'success' | 'warning' | 'error';

/** Loud enough to hear, quiet enough to sit under everything else. */
const VOLUME = 0.5;
/** The same sound again within this long is skipped (a double tap, a fast scroll). */
const MIN_GAP_MS = 40;

const settings = { sounds: false, haptics: false };
const players = new Map<SfxName, AudioPlayer>();
const lastPlayed = new Map<SfxName, number>();

/** Haptics are a phone thing. */
const CAN_VIBRATE = !IS_TV && (Platform.OS === 'android' || Platform.OS === 'ios');

/** Called by the PrefsProvider whenever the two settings change. */
export function configureSfx(next: { sounds: boolean; haptics: boolean }) {
  settings.haptics = next.haptics;
  if (settings.sounds === next.sounds) return;
  settings.sounds = next.sounds;
  if (!next.sounds) releaseSfx();
}

/** Let go of every loaded sound (sounds turned off). */
export function releaseSfx() {
  players.forEach((p) => {
    try {
      p.remove();
    } catch {}
  });
  players.clear();
}

function playerFor(name: SfxName): AudioPlayer | null {
  let p = players.get(name);
  if (p) return p;
  try {
    p = createAudioPlayer(SOURCES[name]);
    p.volume = VOLUME;
    players.set(name, p);
    return p;
  } catch {
    return null;
  }
}

/** Play one sound, if sounds are on and no book or video is going. */
export function play(name: SfxName) {
  if (!settings.sounds) return;
  const now = Date.now();
  if (now - (lastPlayed.get(name) ?? 0) < MIN_GAP_MS) return;
  try {
    if (mediaActive()) return;
  } catch {
    return;
  }
  lastPlayed.set(name, now);
  const p = playerFor(name);
  if (!p) return;
  try {
    // Reused player: back to the start, then go (a fresh one starts at 0 anyway).
    if (p.currentTime > 0) p.seekTo(0).catch(() => {});
    p.play();
  } catch {}
}

/** A small buzz, if haptics are on (phones only). */
export function haptic(kind: HapticKind = 'tap') {
  if (!settings.haptics || !CAN_VIBRATE) return;
  const H = Haptics;
  const done = () => {};
  switch (kind) {
    case 'tap':
      H.impactAsync(H.ImpactFeedbackStyle.Light).catch(done);
      break;
    case 'select':
      H.selectionAsync().catch(done);
      break;
    case 'success':
      H.notificationAsync(H.NotificationFeedbackType.Success).catch(done);
      break;
    case 'warning':
      H.notificationAsync(H.NotificationFeedbackType.Warning).catch(done);
      break;
    case 'error':
      H.notificationAsync(H.NotificationFeedbackType.Error).catch(done);
      break;
  }
}

/** A sound and its matching buzz together. */
export function feedback(name: SfxName, kind?: HapticKind) {
  play(name);
  haptic(kind ?? HAPTIC_FOR[name]);
}

const HAPTIC_FOR: Record<SfxName, HapticKind> = {
  tap: 'tap',
  back: 'tap',
  toggleOn: 'select',
  toggleOff: 'select',
  success: 'success',
  levelUp: 'success',
  error: 'error',
  notification: 'warning',
};

/**
 * For components: stable functions to call from press handlers. The settings are read
 * when they're called, so these never need to change.
 */
export function useSfx() {
  return useMemo(
    () => ({
      play,
      haptic,
      feedback,
      tap: () => feedback('tap'),
      back: () => feedback('back'),
      toggle: (on: boolean) => feedback(on ? 'toggleOn' : 'toggleOff'),
    }),
    [],
  );
}

// One-off screen effects get their sound too.
onFx((fx) => {
  if (fx.kind === 'bookComplete') feedback('success');
});

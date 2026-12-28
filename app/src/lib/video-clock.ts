/**
 * The video's clock, outside React: the watch screen feeds it, and only what shows the time
 * (the subtitle line) or flips at a moment (Skip intro, Next) redraws, not the whole screen.
 */
import { useSyncExternalStore } from 'react';

/** t = where the video is, d = its length (0 = not known yet), in seconds. */
export type ClockValue = { t: number; d: number };
export type Clock = ReturnType<typeof createClock>;

export function createClock() {
  let value: ClockValue = { t: 0, d: 0 };
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set(next: ClockValue) {
      value = next;
      listeners.forEach((l) => l());
    },
    subscribe(l: () => void) {
      listeners.add(l);
      return () => {
        listeners.delete(l);
      };
    },
  };
}

/** Something worked out from the time; redraws only when the answer changes. */
export function useClock<T extends string | number | boolean | null>(clock: Clock, pick: (v: ClockValue) => T): T {
  const read = () => pick(clock.get());
  return useSyncExternalStore(clock.subscribe, read, read);
}

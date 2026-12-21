/** One-off screen effects the app shows over everything (components/fx.tsx → FxOverlay). */
export type Fx =
  | { kind: 'bookComplete'; title: string; cover?: string; count: number }
  | { kind: 'sleep' }
  /** XP and badges (lib/xp.ts). */
  | { kind: 'levelUp'; level: number; title: string }
  | { kind: 'badge'; badge: string; name: string; desc: string };

const listeners = new Set<(fx: Fx) => void>();

export function emitFx(fx: Fx) {
  listeners.forEach((l) => l(fx));
}

export function onFx(fn: (fx: Fx) => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

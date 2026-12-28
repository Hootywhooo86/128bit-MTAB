import { Image } from 'expo-image';
import { useEffect, useState } from 'react';
import { Platform } from 'react-native';

type Rgb = [number, number, number];

const B83 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz#$%*+,-.:;=?@[]^_{|}~';
const num = (s: string) => [...s].reduce((n, c) => n * 83 + B83.indexOf(c), 0);
const toLinear = (v: number) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
const toSrgb = (v: number) => {
  const x = Math.min(1, Math.max(0, v));
  return 255 * (x <= 0.0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - 0.055);
};

/** A blurhash as 8×12 colours (blurha.sh's decoder, cut down to what's needed here). */
export function blurhashColours(hash: string): Rgb[] {
  const size = num(hash[0]);
  const nx = (size % 9) + 1;
  const ny = Math.floor(size / 9) + 1;
  const max = (num(hash[1]) + 1) / 166;
  const parts: Rgb[] = [];
  const dc = num(hash.slice(2, 6));
  parts.push([toLinear(dc >> 16), toLinear((dc >> 8) & 255), toLinear(dc & 255)]);
  for (let i = 1; i < nx * ny; i++) {
    const v = num(hash.slice(4 + i * 2, 6 + i * 2));
    const ac = (n: number) => Math.sign(n - 9) * ((n - 9) / 9) ** 2 * max;
    parts.push([ac(Math.floor(v / 361)), ac(Math.floor(v / 19) % 19), ac(v % 19)]);
  }
  const out: Rgb[] = [];
  for (let y = 0; y < 12; y++)
    for (let x = 0; x < 8; x++) {
      const c = [0, 1, 2].map((k) =>
        toSrgb(
          parts.reduce(
            (sum, p, i) =>
              sum + p[k] * Math.cos((Math.PI * (x + 0.5) * (i % nx)) / 8) * Math.cos((Math.PI * (y + 0.5) * Math.floor(i / nx)) / 12),
            0,
          ),
        ),
      );
      out.push(c as Rgb);
    }
  return out;
}

const HUES = 24;

/**
 * The colour a picture is mostly remembered by: its strongest hue, as one of 24 bright accents
 * (so it always reads on the dark page). Null for a grey picture.
 */
export function vividAccent(colours: Rgb[]): string | null {
  const weight = new Array<number>(HUES).fill(0);
  for (const [r, g, b] of colours) {
    const top = Math.max(r, g, b);
    const chroma = top - Math.min(r, g, b);
    if (chroma < 28) continue;
    const h = top === r ? ((g - b) / chroma + 6) % 6 : top === g ? (b - r) / chroma + 2 : (r - g) / chroma + 4;
    weight[Math.round((h / 6) * HUES) % HUES] += (chroma / 255) ** 2;
  }
  const best = Math.max(...weight);
  if (best < 0.05) return null;
  const h = (weight.indexOf(best) * 360) / HUES;
  // Blues and purples look darker than they are, yellows to cyans brighter: even them out.
  const l = h > 210 && h < 300 ? 0.7 : h >= 45 && h < 200 ? 0.5 : 0.6;
  const part = (n: number) => {
    const k = (n + h / 30) % 12;
    return Math.round(255 * (l - 0.8 * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return '#' + [0, 8, 4].map((n) => part(n).toString(16).padStart(2, '0')).join('');
}

/** Windows/web: no blurhash there, so the picture is drawn tiny and read back. */
async function webColours(uri: string): Promise<Rgb[]> {
  const img = document.createElement('img');
  img.crossOrigin = 'anonymous';
  img.src = uri;
  await img.decode();
  const ctx = Object.assign(document.createElement('canvas'), { width: 8, height: 12 }).getContext('2d')!;
  ctx.drawImage(img, 0, 0, 8, 12);
  const d = ctx.getImageData(0, 0, 8, 12).data;
  return Array.from({ length: 96 }, (_, i) => [d[i * 4], d[i * 4 + 1], d[i * 4 + 2]]);
}

const known = new Map<string, string | null>();

/** An accent colour taken from `uri`; null until it's known, or when the picture has none. */
export function usePosterAccent(uri?: string): string | null {
  const [found, setFound] = useState<{ uri: string; accent: string | null }>();
  useEffect(() => {
    if (!uri || known.has(uri)) return;
    let live = true;
    (Platform.OS === 'web' ? webColours(uri) : Image.generateBlurhashAsync(uri, [4, 4]).then((h) => (h ? blurhashColours(h) : [])))
      .then(vividAccent)
      .catch(() => null)
      .then((accent) => {
        known.set(uri, accent);
        if (live) setFound({ uri, accent });
      });
    return () => {
      live = false;
    };
  }, [uri]);
  if (!uri) return null;
  return found?.uri === uri ? found.accent : (known.get(uri) ?? null);
}

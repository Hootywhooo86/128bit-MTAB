import AsyncStorage from '@react-native-async-storage/async-storage';
import { Directory, File, Paths } from 'expo-file-system';
import { Platform } from 'react-native';

import { getAddons, saveAddons } from './storage';
import type {
  BookDetail,
  BookPreview,
  AddonPlace,
  CatalogDef,
  InstalledAddon,
  Manifest,
  MetaDetail,
  MetaPreview,
  Stream,
} from './types';

/** Safe metadata/subtitle addons (no streams), suggested in Addons. Not installed by themselves. */
export const DEFAULT_ADDONS = [
  {
    id: 'com.linvo.cinemeta',
    name: 'Cinemeta',
    description: 'Catalogs and details for movies and shows (the same one Stremio uses).',
    url: 'https://v3-cinemeta.strem.io/manifest.json',
  },
  {
    id: 'com.strem.kitsu',
    name: 'Kitsu',
    description: 'Anime catalogs, details and episodes (fills the Anime tab).',
    url: 'https://anime-kitsu.strem.fun/manifest.json',
  },
  {
    id: 'org.stremio.opensubtitlesv3',
    name: 'OpenSubtitles',
    description: 'Subtitles in many languages for movies and shows.',
    url: 'https://opensubtitles-v3.strem.io/manifest.json',
  },
];

const SEEDED_KEY = '128bit.starterAddons';
/** What a new install starts with (once): catalogs, anime, subtitles and live sports (no setup). */
const STARTER_ADDONS = [
  'https://v3-cinemeta.strem.io/manifest.json',
  'https://anime-kitsu.strem.fun/manifest.json',
  'https://opensubtitles-v3.strem.io/manifest.json',
  'https://sports.highfly.to/eyJpbmNsdWRlU3BvcnRzIjpbImhvY2tleSIsImZpZ2h0IiwiYmFza2V0YmFsbCIsImZvb3RiYWxsIiwiYW1lcmljYW4tZm9vdGJhbGwiXX0/manifest.json',
];

/** First launch: install the starter addons (retried next launch if the phone was offline). */
export async function installDefaultAddons() {
  if (await AsyncStorage.getItem(SEEDED_KEY)) return;
  let ok = false;
  // One at a time: each install rewrites the saved list.
  for (const url of STARTER_ADDONS) ok = (await installAddon(url).then(() => true, () => false)) || ok;
  if (ok) await AsyncStorage.setItem(SEEDED_KEY, '1');
}

/** Types shown in the Sports tab (channels too). "tv"/"channel" are channels; the rest are sports and events. */
export const CHANNEL_TYPES = ['tv', 'channel'];
export const SPORT_TYPES = ['sport', 'sports', 'events', 'event', 'live'];
export const LIVE_TYPES = [...CHANNEL_TYPES, ...SPORT_TYPES];

export const SUPPORTED_TYPES = ['audiobook', 'movie', 'series', 'anime', ...LIVE_TYPES];

/** Shows and anime are the same kind of thing: an addon offering one usually serves the other. */
const EPISODIC = ['series', 'anime'];

/** Accepts `https://x/manifest.json`, `https://x/`, `stremio://x/manifest.json` or `128bit://…`. */
export function normalizeManifestUrl(input: string): string {
  let url = input.trim().replace(/^(128bit|stremio):\/\//i, 'https://');
  if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
  url = url.replace(/\/+$/, '');
  if (!url.endsWith('/manifest.json')) url += '/manifest.json';
  return url;
}

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText} — ${url}`);
  return (await res.json()) as T;
}

// --- Catalog cache --------------------------------------------------------------
// Catalog rows and title details are kept on the phone (the app's cache folder), so tabs and
// title pages open instantly: a saved copy shows at once and a fresh one is fetched quietly
// for next time. Offline, the saved copy is used. Searches are never cached.

const FRESH_MS = 30 * 60_000;
const KEEP_MS = 7 * 24 * 60 * 60_000;
const memory = new Map<string, { at: number; data: unknown }>();
/** Answers kept in memory: the most recently used ones (the saved copies keep the rest). */
const MEMORY_MAX = 200;

function remember(url: string, entry: { at: number; data: unknown }) {
  memory.delete(url); // re-added at the end: the newest
  memory.set(url, entry);
  while (memory.size > MEMORY_MAX) memory.delete(memory.keys().next().value!);
}

/**
 * An empty answer (no metas, a meta request without the meta, `{}`) is often an addon
 * having a bad moment: it isn't kept, so the next look asks again instead of showing
 * nothing for a week.
 */
function worthKeeping(url: string, data: unknown) {
  if (!data || typeof data !== 'object') return false;
  const d = data as Record<string, unknown>;
  if (/\/meta\//.test(url)) return !!d.meta;
  for (const list of ['metas', 'books'] as const) if (list in d) return Array.isArray(d[list]) && d[list].length > 0;
  return Object.keys(d).length > 0;
}
const refreshing = new Set<string>();

/** Requests already on their way: rows asking for the same URL share one. */
const inFlight = new Map<string, Promise<unknown>>();

function urlHash(url: string) {
  let h = 5381;
  for (let i = 0; i < url.length; i++) h = ((h << 5) + h + url.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

function cacheFile(url: string) {
  const dir = new Directory(Paths.cache, 'catalogs');
  if (!dir.exists) dir.create();
  return new File(dir, `${urlHash(url)}.json`);
}

/** Web and Windows: saved copies live in the browser's storage (no files there). */
const WEB_PREFIX = '128bit.cache.';
const webStore = () => (Platform.OS === 'web' && typeof localStorage !== 'undefined' ? localStorage : null);

function readCache(url: string): { at: number; data: unknown } | null {
  const hit = memory.get(url);
  if (hit) {
    remember(url, hit);
    return hit;
  }
  try {
    let text: string | null;
    if (Platform.OS === 'web') {
      text = webStore()?.getItem(WEB_PREFIX + urlHash(url)) ?? null;
    } else {
      const f = cacheFile(url);
      text = f.exists ? f.textSync() : null;
    }
    if (!text) return null;
    const saved = JSON.parse(text) as { url: string; at: number; data: unknown };
    if (saved.url !== url) return null;
    remember(url, saved);
    return saved;
  } catch {
    return null;
  }
}

function writeCache(url: string, data: unknown) {
  if (!worthKeeping(url, data)) return;
  const entry = { at: Date.now(), data };
  remember(url, entry);
  try {
    const text = JSON.stringify({ url, ...entry });
    if (Platform.OS === 'web') writeWeb(WEB_PREFIX + urlHash(url), text);
    else cacheFile(url).write(text);
  } catch {
    // A full disk just means no saved copy.
  }
}

/**
 * Browser storage is small and also holds your settings: saved catalogs get at most
 * WEB_BUDGET characters of it (big answers aren't saved), and are cleared to make room.
 */
const WEB_BUDGET = 1_500_000;
function writeWeb(key: string, text: string) {
  const store = webStore();
  if (!store || text.length > 300_000) return;
  const ours: string[] = [];
  let used = 0;
  for (let i = 0; i < store.length; i++) {
    const k = store.key(i);
    if (k?.startsWith(WEB_PREFIX) && k !== key) {
      ours.push(k);
      used += store.getItem(k)?.length ?? 0;
    }
  }
  if (used + text.length > WEB_BUDGET) ours.forEach((k) => store.removeItem(k));
  store.setItem(key, text);
}

function fetchAndKeep<T>(url: string): Promise<T> {
  let p = inFlight.get(url) as Promise<T> | undefined;
  if (!p) {
    p = getJson<T>(url)
      .then((data) => {
        writeCache(url, data);
        return data;
      })
      .finally(() => inFlight.delete(url));
    inFlight.set(url, p);
  }
  return p;
}

/** getJson with the cache: fresh copy → as is; older copy → at once, refreshed behind; none → fetch. */
async function cachedJson<T>(url: string): Promise<T> {
  const hit = readCache(url);
  const age = hit ? Date.now() - hit.at : Infinity;
  if (hit && age < FRESH_MS) return hit.data as T;
  if (hit && age < KEEP_MS) {
    if (!refreshing.has(url)) {
      refreshing.add(url);
      fetchAndKeep(url)
        .catch(() => {})
        .finally(() => refreshing.delete(url));
    }
    return hit.data as T;
  }
  try {
    return await fetchAndKeep<T>(url);
  } catch (e) {
    // Offline or the addon is down: an old copy beats nothing.
    if (hit) return hit.data as T;
    throw e;
  }
}

function validateManifest(m: Partial<Manifest>): Manifest {
  if (!m || typeof m !== 'object' || !m.id || !m.name || !m.version) throw new Error('Manifest is missing id, name or version');
  // A broken manifest (resources or catalogs that aren't lists) would crash every screen later.
  const resources = (Array.isArray(m.resources) ? m.resources : []).filter((r) => typeof r === 'string' || (r && typeof r === 'object'));
  // Some addons (StremThru…) list their types only per resource and leave `types` empty.
  const types = [
    ...new Set([
      ...(Array.isArray(m.types) ? m.types : []),
      ...resources.flatMap((r) => (r && typeof r === 'object' && Array.isArray(r.types) ? r.types : [])),
    ]),
  ];
  // Unknown types are kept: the user picks where the addon goes (needsPlace / setAddonPlace).
  return {
    ...m,
    types,
    resources: Array.isArray(m.resources) ? resources : types.includes('audiobook') ? ['catalog', 'book'] : [],
    catalogs: Array.isArray(m.catalogs) ? m.catalogs.filter((c) => c && typeof c === 'object') : [],
  } as Manifest;
}

export async function installAddon(input: string): Promise<InstalledAddon> {
  const manifestUrl = normalizeManifestUrl(input);
  const manifest = validateManifest(await getJson<Partial<Manifest>>(manifestUrl));
  const addon: InstalledAddon = {
    manifest,
    baseUrl: manifestUrl.replace(/\/manifest\.json$/, ''),
  };
  const addons = [...(await getAddons())];
  const existing = addons.findIndex((a) => a.manifest.id === manifest.id);
  if (existing >= 0) {
    // Reinstalling keeps its order, on/off state and chosen tab.
    addons[existing] = { ...addon, enabled: addons[existing].enabled, place: addons[existing].place };
    await saveAddons(addons);
  } else {
    await saveAddons([...addons, addon]);
  }
  return addon;
}

/** Re-downloads the manifest (picks up new catalogs or settings). */
export async function refreshAddon(id: string) {
  const addon = (await getAddons()).find((a) => a.manifest.id === id);
  if (addon) await installAddon(`${addon.baseUrl}/manifest.json`);
}

/** 128bit can't tell which tab this addon's content belongs in (and it hasn't been picked). */
export const needsPlace = (a: InstalledAddon) =>
  !a.place && !a.manifest.types.some((t) => SUPPORTED_TYPES.includes(t));

export async function setAddonPlace(id: string, place: AddonPlace) {
  const addons = await getAddons();
  await saveAddons(addons.map((a) => (a.manifest.id === id ? { ...a, place } : a)));
}

export async function setAddonEnabled(id: string, enabled: boolean) {
  const addons = await getAddons();
  await saveAddons(addons.map((a) => (a.manifest.id === id ? { ...a, enabled } : a)));
}

/** Moves an addon up (-1) or down (+1). Order decides which streams and catalogs come first. */
export async function moveAddon(id: string, delta: -1 | 1) {
  const addons = [...(await getAddons())];
  const i = addons.findIndex((a) => a.manifest.id === id);
  const j = i + delta;
  if (i < 0 || j < 0 || j >= addons.length) return;
  [addons[i], addons[j]] = [addons[j], addons[i]];
  await saveAddons(addons);
}

export function resourceNames(addon: InstalledAddon) {
  return addon.manifest.resources.map((r) => (typeof r === 'string' ? r : r.name));
}

export async function uninstallAddon(id: string) {
  const addons = await getAddons();
  await saveAddons(addons.filter((a) => a.manifest.id !== id));
}

/** Does this addon offer `resource` for `type` (and, when given, for this item id)? */
export function supports(addon: InstalledAddon, resource: string, type: string, id?: string) {
  const { manifest } = addon;
  return manifest.resources.some((r) => {
    const name = typeof r === 'string' ? r : r.name;
    if (name !== resource) return false;
    // Placed by the user: it serves its tab (anime items are shows or movies).
    if (addon.place) return addon.place === 'all' || addon.place === 'anime' || addon.place === type;
    const types = (typeof r === 'object' && r.types) || manifest.types;
    if (!types.includes(type)) return false;
    const prefixes = (typeof r === 'object' && r.idPrefixes) || manifest.idPrefixes;
    return !id || !prefixes?.length || prefixes.some((p) => id.startsWith(p));
  });
}

/** Anything anime: the word itself, anime services and anime databases. */
const ANIME =
  /anime|crunchy\s*roll|hidive|funimation|aniplex|animax|toonami|wakanim|animelab|ani-one|muse\s*asia|bilibili|vrv|kitsu|myanimelist|\bmal\b|anilist|anidb|aniwave|animeflv|gogoanime|9anime|zoro|hianime|simkl anime|anime-planet/i;

/**
 * Which tab a catalog belongs in. Addons often label anime as plain "series" or
 * "movie" (Kitsu rows, "Top Seeded Anime", Crunchyroll…), so names count too.
 */
export function catalogTab(addon: InstalledAddon, catalog: CatalogDef): string {
  if (addon.place) return addon.place; // 'all' = every video tab
  if (catalog.type === 'anime') return 'anime';
  if (catalog.type !== 'series' && catalog.type !== 'movie') return catalog.type;
  // An anime addon (e.g. "Anime Kitsu"): all its show/movie catalogs are anime.
  const animeAddon = ANIME.test(`${addon.manifest.id} ${addon.manifest.name}`);
  if (ANIME.test(`${catalog.id} ${catalog.name ?? ''}`) || animeAddon) return 'anime';
  return catalog.type;
}

export function supportsSearch(catalog: CatalogDef) {
  return !!catalog.extra?.some((e) => e.name === 'search');
}

/** Catalogs shown by default: no required extras (except search-only catalogs, which are skipped). */
export function isBrowsable(catalog: CatalogDef) {
  return !catalog.extra?.some((e) => e.isRequired);
}

function extraPath(extra: Record<string, string | undefined>) {
  const parts = Object.entries(extra)
    .filter(([, v]) => v)
    .map(([k, v]) => `${k}=${encodeURIComponent(v!)}`);
  return parts.length ? `/${parts.join('&')}` : '';
}

// --- Audiobooks (128bit protocol) -------------------------------------------

export async function fetchCatalog(
  addon: InstalledAddon,
  catalog: CatalogDef,
  search?: string,
): Promise<BookPreview[]> {
  const url = `${addon.baseUrl}/catalog/audiobook/${encodeURIComponent(catalog.id)}${extraPath({ search })}.json`;
  const data = search ? await getJson<{ books?: BookPreview[] }>(url) : await cachedJson<{ books?: BookPreview[] }>(url);
  return data.books ?? [];
}

export async function fetchBook(addon: InstalledAddon, id: string): Promise<BookDetail> {
  const data = await getJson<{ book?: BookDetail }>(
    `${addon.baseUrl}/book/audiobook/${encodeURIComponent(id)}.json`,
  );
  if (!data.book) throw new Error('Addon returned no book');
  return { ...data.book, sources: data.book.sources ?? [] };
}

// --- Video (Stremio protocol) -----------------------------------------------

export async function fetchMetas(
  addon: InstalledAddon,
  catalog: CatalogDef,
  extra: { search?: string; genre?: string; skip?: string } = {},
): Promise<MetaPreview[]> {
  const url = `${addon.baseUrl}/catalog/${catalog.type}/${encodeURIComponent(catalog.id)}${extraPath(extra)}.json`;
  const data = extra.search ? await getJson<{ metas?: MetaPreview[] }>(url) : await cachedJson<{ metas?: MetaPreview[] }>(url);
  return data.metas ?? [];
}

/** Asks each addon that can describe this item, preferring `preferred`, until one answers. */
export async function fetchMeta(
  addons: InstalledAddon[],
  type: string,
  id: string,
  preferred?: string,
): Promise<MetaDetail> {
  const candidates = addons
    .filter((a) => supports(a, 'meta', type, id))
    .sort((a, b) => Number(b.manifest.id === preferred) - Number(a.manifest.id === preferred));
  let lastError: unknown = new Error('None of your addons can show details for this title');
  for (const addon of candidates) {
    try {
      const data = await cachedJson<{ meta?: MetaDetail }>(`${addon.baseUrl}/meta/${type}/${encodeURIComponent(id)}.json`);
      if (data.meta) return data.meta;
    } catch (e) {
      lastError = e;
    }
  }
  throw lastError;
}

export type AddonStreams = {
  addon: InstalledAddon;
  streams: Stream[];
  error?: string;
};

/** Streams from every addon that offers them for this item, fetched in parallel. */
const STREAM_TIMEOUT_MS = 15_000;
const STREAM_CACHE_MS = 10 * 60_000;
const streamCache = new Map<string, { at: number; groups: AddonStreams[] }>();

/** Addons that can give streams for this item, each with the type to ask it for. */
export function streamAddons(addons: InstalledAddon[], type: string, id: string) {
  // For anime and shows, ask each addon with whichever of the two types it supports.
  const typeFor = (a: InstalledAddon) =>
    supports(a, 'stream', type, id)
      ? type
      : EPISODIC.includes(type)
        ? EPISODIC.find((t) => supports(a, 'stream', t, id))
        : undefined;
  return addons.flatMap((addon) => {
    const t = typeFor(addon);
    return t ? [{ addon, type: t }] : [];
  });
}

async function fetchOne(addon: InstalledAddon, type: string, id: string): Promise<AddonStreams> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), STREAM_TIMEOUT_MS);
  try {
    const res = await fetch(`${addon.baseUrl}/stream/${type}/${encodeURIComponent(id)}.json`, {
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
    const data = (await res.json()) as { streams?: Stream[] };
    return { addon, streams: Array.isArray(data?.streams) ? data.streams : [] };
  } catch (e) {
    return {
      addon,
      streams: [],
      error: controller.signal.aborted ? 'Took too long to answer (skipped)' : e instanceof Error ? e.message : String(e),
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Streams from every addon, delivered one addon at a time as each answers (a slow
 * addon no longer holds up the others; it gives up after 15 s). Results are kept
 * for 10 minutes, so going back to the same episode is instant.
 */
export function fetchStreamsEach(
  addons: InstalledAddon[],
  type: string,
  id: string,
  onAddon: (result: AddonStreams) => void,
  fresh = false,
): Promise<AddonStreams[]> {
  const key = `${type}:${id}:${addons.map((a) => a.manifest.id).join(',')}`;
  const hit = streamCache.get(key);
  if (hit && !fresh && Date.now() - hit.at < STREAM_CACHE_MS) {
    hit.groups.forEach(onAddon);
    return Promise.resolve(hit.groups);
  }
  return Promise.all(
    streamAddons(addons, type, id).map(({ addon, type: t }) =>
      fetchOne(addon, t, id).then((r) => {
        onAddon(r);
        return r;
      }),
    ),
  ).then((groups) => {
    if (groups.some((g) => g.streams.length)) streamCache.set(key, { at: Date.now(), groups });
    return groups;
  });
}

export async function fetchStreams(
  addons: InstalledAddon[],
  type: string,
  id: string,
): Promise<AddonStreams[]> {
  return fetchStreamsEach(addons, type, id, () => {});
}

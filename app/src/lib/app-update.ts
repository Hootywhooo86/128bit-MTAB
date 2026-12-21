/**
 * "Check for updates": compares this build with the newest GitHub release of the
 * app (every push builds one). A private repo needs a read-only GitHub token.
 */
import { Directory, DownloadTask, File, Paths } from 'expo-file-system';
import * as IntentLauncher from 'expo-intent-launcher';
import { Linking, Platform } from 'react-native';

import { IS_TV } from '@/constants/tv';

import { secureGet, secureSet } from './storage';

export const BUILD = Number(process.env.EXPO_PUBLIC_BUILD_NUMBER ?? 0);
const REPO = process.env.EXPO_PUBLIC_RELEASES_REPO ?? 'Hootywhooo86/128bit-MTAB';
const TOKEN_KEY = '128bit.githubToken';

export const getGithubToken = () => secureGet(TOKEN_KEY);
export const setGithubToken = (t: string | null) => secureSet(TOKEN_KEY, t?.trim() || null);

export type UpdateCheck =
  | { status: 'latest'; build: number }
  | { status: 'available'; build: number; name: string; pageUrl: string; apkUrl?: string; notes?: string }
  | { status: 'needs-token' };

type Release = {
  tag_name: string;
  name: string;
  html_url: string;
  draft: boolean;
  body?: string;
  assets: { name: string; browser_download_url: string }[];
};

/** "v1.0.0-build14" → 14. */
const buildOf = (tag: string) => Number(tag.match(/build(\d+)/)?.[1] ?? 0);

export async function checkForUpdate(): Promise<UpdateCheck> {
  const token = await getGithubToken();
  const res = await fetch(`https://api.github.com/repos/${REPO}/releases?per_page=5`, {
    headers: {
      Accept: 'application/vnd.github+json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });
  // Private repos answer 404 without a token (and 401 with a bad one).
  if (res.status === 404 || res.status === 401) return { status: 'needs-token' };
  if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
  const releases = ((await res.json()) as Release[]).filter((r) => !r.draft);
  const newest = releases.sort((a, b) => buildOf(b.tag_name) - buildOf(a.tag_name))[0];
  if (!newest) return { status: 'latest', build: BUILD };
  const build = buildOf(newest.tag_name);
  if (build <= BUILD) return { status: 'latest', build: BUILD };
  return {
    status: 'available',
    build,
    name: newest.name,
    pageUrl: newest.html_url,
    // Each release has the phone APK, the TV APK ("…-tv-…") and the Windows installer; pick this app's.
    apkUrl: newest.assets.find((a) =>
      Platform.OS === 'web' ? a.name.endsWith('.exe') : a.name.endsWith('.apk') && /-tv-/.test(a.name) === IS_TV,
    )?.browser_download_url,
  };
}

/** The one download running now: the banner and About → Updates share it. */
let installing: Promise<void> | null = null;
const progressListeners = new Set<(fraction: number) => void>();

/**
 * Downloads the update and opens Android's installer on it (it installs over this app and
 * keeps everything). Windows and the web get the download link instead, and a release
 * without an APK for this device opens its GitHub page.
 */
export function installUpdate(update: { apkUrl?: string; pageUrl: string }, onProgress?: (fraction: number) => void): Promise<void> {
  if (Platform.OS !== 'android' || !update.apkUrl) return Linking.openURL(update.apkUrl ?? update.pageUrl);
  if (onProgress) progressListeners.add(onProgress);
  installing ??= downloadAndInstall(update.apkUrl).finally(() => {
    installing = null;
    progressListeners.clear();
  });
  return installing;
}

async function downloadAndInstall(url: string) {
  const dir = new Directory(Paths.cache, 'updates');
  if (dir.exists) dir.delete();
  dir.create();
  const file = new File(dir, decodeURIComponent(url.split('/').pop() || 'update.apk'));
  const task = new DownloadTask(url, file, {
    onProgress: ({ bytesWritten, totalBytes }) => {
      if (totalBytes > 0) progressListeners.forEach((l) => l(bytesWritten / totalBytes));
    },
  });
  const apk = await task.downloadAsync();
  if (!apk) throw new Error('Download stopped');
  await IntentLauncher.startActivityAsync('android.intent.action.VIEW', {
    data: apk.contentUri,
    type: 'application/vnd.android.package-archive',
    flags: 1, // FLAG_GRANT_READ_URI_PERMISSION: the installer may read our file
  });
}

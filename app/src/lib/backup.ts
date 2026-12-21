/**
 * Backup & restore: everything the app keeps (add-ons, settings, sources, your library,
 * progress, bookmarks, stats, downloads list, and keys such as TorBox) in one JSON file you
 * save wherever you like, and bring back on this or a new phone. Not your account sign-in.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Directory, File } from 'expo-file-system';
import { DevSettings, Platform } from 'react-native';

import { markAllChanged, SYNCED_SECRETS } from './account';
import { notifyAddonsChanged, secureGet, secureSet } from './storage';

type Backup = { app: '128bitPlay'; v: 1; at: string; data: Record<string, string>; secrets: Record<string, string> };

/**
 * Downloaded files themselves stay out (too big): only what the app remembers. Account keys
 * (sign-in, sync times) belong to this device, so a backup neither carries nor restores them.
 */
const SKIP = [/^128bit\.cache\./, /^128bit\.update\./, /^128bit\.account\./];

async function collect(): Promise<Backup> {
  const keys = (await AsyncStorage.getAllKeys()).filter((k) => k.startsWith('128bit.') && !SKIP.some((r) => r.test(k)));
  const data: Record<string, string> = {};
  for (const [k, v] of await AsyncStorage.multiGet(keys)) if (v !== null) data[k] = v;
  const secrets: Record<string, string> = {};
  for (const k of SYNCED_SECRETS) {
    const v = await secureGet(k);
    if (v) secrets[k] = v;
  }
  return { app: '128bitPlay', v: 1, at: new Date().toISOString(), data, secrets };
}

/** Saves the backup: Android asks which folder (e.g. Downloads); Windows downloads the file. */
export async function saveBackup(): Promise<string | null> {
  const json = JSON.stringify(await collect());
  const name = `128bitPlay-backup-${new Date().toISOString().slice(0, 10)}.json`;
  if (Platform.OS === 'web') {
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
    return name;
  }
  const dir = await Directory.pickDirectoryAsync().catch(() => null);
  if (!dir) return null; // cancelled
  const file = dir.createFile(name, 'application/json');
  file.write(json);
  return name;
}

/** Picks a backup file and brings it all back. Returns how many things it restored. */
export async function restoreBackup(): Promise<number | null> {
  let text: string;
  if (Platform.OS === 'web') {
    const picked = await new Promise<string | null>((resolve) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = 'application/json,.json';
      let done = false;
      const finish = (v: string | null) => {
        if (done) return;
        done = true;
        window.removeEventListener('focus', onFocus);
        resolve(v);
      };
      // Closing the picker without a file: newer browsers fire 'cancel'; older ones only give
      // the window its focus back (a moment before 'change' when a file was picked).
      const onFocus = () => setTimeout(() => !input.files?.length && finish(null), 1000);
      input.addEventListener('cancel', () => finish(null));
      window.addEventListener('focus', onFocus);
      input.onchange = () => {
        const file = input.files?.[0];
        if (!file) return finish(null);
        file.text().then(finish, () => finish(null));
      };
      input.click();
    });
    if (picked === null) return null;
    text = picked;
  } else {
    const picked = await File.pickFileAsync({ mimeTypes: ['application/json', 'text/plain', '*/*'] });
    if (picked.canceled) return null;
    text = await picked.result.text();
  }
  let backup: Backup;
  try {
    backup = JSON.parse(text);
  } catch {
    throw new Error("That file isn't a 128bitPlay backup.");
  }
  if (backup?.app !== '128bitPlay' || !backup.data) throw new Error("That file isn't a 128bitPlay backup.");
  const entries = Object.entries(backup.data).filter(
    (e): e is [string, string] => typeof e[1] === 'string' && e[0].startsWith('128bit.') && !SKIP.some((r) => r.test(e[0])),
  );
  const secrets = Object.entries(backup.secrets ?? {}).filter((e): e is [string, string] => typeof e[1] === 'string');
  await AsyncStorage.multiSet(entries);
  for (const [k, v] of secrets) await secureSet(k, v);
  // The restored copy is now the newest: sync sends it up rather than pulling the account's
  // older copy back over it.
  await markAllChanged();
  notifyAddonsChanged();
  return entries.length + secrets.length;
}

/**
 * Starts the app again so every screen reads the restored data (and nothing still in memory
 * writes the old data back). False where that isn't possible (release builds on a phone or
 * TV): the user closes and reopens the app.
 */
export function reloadApp(): boolean {
  if (Platform.OS === 'web') {
    window.location.reload();
    return true;
  }
  if (__DEV__) {
    DevSettings.reload();
    return true;
  }
  return false;
}

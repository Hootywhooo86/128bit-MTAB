/**
 * Backup & restore: everything the app keeps (add-ons, settings, sources, your library,
 * progress, bookmarks, stats, downloads list, and keys such as TorBox) in one JSON file you
 * save wherever you like, and bring back on this or a new phone. Not your account sign-in.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Directory, File } from 'expo-file-system';
import { Platform } from 'react-native';

import { SYNCED_SECRETS } from './account';
import { notifyAddonsChanged, secureGet, secureSet } from './storage';

type Backup = { app: '128bitPlay'; v: 1; at: string; data: Record<string, string>; secrets: Record<string, string> };

/** Downloaded files themselves stay out (too big): only what the app remembers. */
const SKIP = [/^128bit\.cache\./, /^128bit\.update\./];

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
      input.onchange = () => (input.files?.[0] ? input.files[0].text().then(resolve, () => resolve(null)) : resolve(null));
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
  await AsyncStorage.multiSet(Object.entries(backup.data));
  for (const [k, v] of Object.entries(backup.secrets ?? {})) await secureSet(k, v);
  notifyAddonsChanged();
  return Object.keys(backup.data).length + Object.keys(backup.secrets ?? {}).length;
}

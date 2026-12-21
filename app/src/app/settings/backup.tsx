import { useState } from 'react';
import { Text, View } from 'react-native';

import { Group, SectionTitle, SettingsPage } from '@/components/settings-ui';
import { Body, Button } from '@/components/ui';
import { Spacing, useColors } from '@/constants/theme';
import { reloadApp, restoreBackup, saveBackup } from '@/lib/backup';

/** Settings → Backup & restore. */
export default function BackupScreen() {
  const Colors = useColors();
  const [busy, setBusy] = useState<'save' | 'restore' | null>(null);
  const [note, setNote] = useState<{ text: string; ok: boolean } | null>(null);

  async function run(kind: 'save' | 'restore') {
    setBusy(kind);
    setNote(null);
    try {
      if (kind === 'save') {
        const name = await saveBackup();
        if (name) setNote({ text: `Saved ${name}. Keep it somewhere safe: it has your TorBox and other keys.`, ok: true });
      } else {
        const n = await restoreBackup();
        if (n !== null) {
          setNote({ text: `Restored ${n} things. Close and reopen the app to finish.`, ok: true });
          setTimeout(reloadApp, 1500); // shows the note first; release phone builds can't restart themselves
        }
      }
    } catch (e) {
      setNote({ text: e instanceof Error ? e.message : String(e), ok: false });
    } finally {
      setBusy(null);
    }
  }

  return (
    <SettingsPage>
      <SectionTitle>Everything in one file</SectionTitle>
      <Group>
        <View style={{ padding: Spacing.three, gap: Spacing.three }}>
          <Body muted>
            Add-ons, settings, audiobook and comic sources, your library and progress, bookmarks,
            stats, and keys like TorBox. Your downloaded files and your account sign-in aren’t in it.
          </Body>
          <Button label="Save a backup" loading={busy === 'save'} disabled={!!busy} onPress={() => run('save')} />
          <Button label="Restore from a backup" variant="secondary" loading={busy === 'restore'} disabled={!!busy} onPress={() => run('restore')} />
          {note ? <Text style={{ color: note.ok ? Colors.success : Colors.danger }}>{note.text}</Text> : null}
        </View>
      </Group>
    </SettingsPage>
  );
}

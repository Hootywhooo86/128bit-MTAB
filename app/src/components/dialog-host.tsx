import { useSyncExternalStore } from 'react';
import { ScrollView, Text, View } from 'react-native';

import { BigButton, PixelDialog } from '@/components/welcome';
import { PixelFontBold, Spacing, makeStyles, tvFont } from '@/constants/theme';
import { answerDialog, currentDialog, onDialog, type Dialog } from '@/lib/dialog';

/** Shows the questions asked with `Alert` from lib/dialog. Mounted once, in the root layout. */
export function DialogHost() {
  const dialog = useSyncExternalStore(onDialog, currentDialog, currentDialog);
  return dialog ? <Question dialog={dialog} /> : null;
}

function Question({ dialog: { title, message, buttons } }: { dialog: Dialog }) {
  const styles = useStyles();
  const cancel = buttons.find((b) => b.style === 'cancel');
  // Cancel goes last, like the bottom row of a game menu.
  const rows = [...buttons.filter((b) => b !== cancel), ...(cancel ? [cancel] : [])];
  return (
    <PixelDialog visible onBack={() => answerDialog(cancel)}>
      <ScrollView style={styles.scroll} contentContainerStyle={styles.text}>
        <Text style={styles.title}>{title}</Text>
        {message ? <Text style={styles.message}>{message}</Text> : null}
      </ScrollView>
      <View style={styles.buttons}>
        {rows.map((b, i) => (
          <BigButton
            key={b.text}
            label={b.text}
            danger={b.style === 'destructive'}
            primary={b.style !== 'destructive' && b !== cancel}
            // The remote starts on the safe answer.
            focus={cancel ? b === cancel : i === 0}
            onPress={() => answerDialog(b)}
          />
        ))}
      </View>
    </PixelDialog>
  );
}

const useStyles = makeStyles((Colors) => ({
  scroll: { flexGrow: 0, flexShrink: 1 },
  text: { padding: Spacing.four, paddingBottom: Spacing.three, gap: Spacing.two },
  title: { color: Colors.text, fontFamily: PixelFontBold, fontSize: tvFont(22) },
  message: { color: Colors.textSecondary, fontSize: tvFont(15), lineHeight: tvFont(22) },
  buttons: { padding: Spacing.four, paddingTop: 0, gap: Spacing.three },
}));

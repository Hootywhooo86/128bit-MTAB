import { Image } from 'expo-image';
import { useEffect, useState, type ReactNode, type Ref } from 'react';
import {
  StyleSheet,
  Text,
  TextInput,
  View,
  type PressableProps,
  type StyleProp,
  type TextInputProps,
  type TextProps,
  type ViewStyle,
} from 'react-native';

import { Pixel, PixelFont, PixelFontBold, Radius, Spacing, makeStyles, useColors } from '@/constants/theme';
import { useCover } from '@/lib/covers';
import { Pressable } from '@/components/focusable';
import { PixelSpinner, TypeOn, motionOff } from '@/components/fx';
import PixelIcon, { type PixelIconName } from '@/components/pixel-icons';
import { feedback } from '@/lib/sfx';

export function Title({ style, ...rest }: TextProps) {
  const styles = useStyles();
  return <Text style={[styles.title, style]} {...rest} />;
}

export function Heading({ style, ...rest }: TextProps) {
  const styles = useStyles();
  return <Text style={[styles.heading, style]} {...rest} />;
}

/** Small pixel-font label: chips, captions, counts, sheet sub-headings. Muted by default. */
export function Label({ style, strong, ...rest }: TextProps & { strong?: boolean }) {
  const styles = useStyles();
  return <Text style={[styles.label, strong && styles.labelStrong, style]} {...rest} />;
}

/** A big pixel-font number (stats tiles, counters). */
export function Stat({ style, ...rest }: TextProps) {
  const styles = useStyles();
  return <Text style={[styles.stat, style]} {...rest} />;
}

export function Body({ style, muted, ...rest }: TextProps & { muted?: boolean }) {
  const styles = useStyles();
  return <Text style={[styles.body, muted && styles.muted, style]} {...rest} />;
}

type ButtonProps = PressableProps & {
  label: string;
  variant?: 'primary' | 'secondary' | 'danger';
  loading?: boolean;
  style?: StyleProp<ViewStyle>;
};

export function Button({
  label,
  variant = 'primary',
  loading,
  disabled,
  style,
  onPress,
  ...rest
}: ButtonProps) {
  const Colors = useColors();
  const styles = useStyles();
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled || loading}
      // Optional 8-bit tap sound and buzz (Settings → Layout; both off/quiet by default).
      onPress={
        onPress &&
        ((e) => {
          feedback('tap');
          onPress(e);
        })
      }
      style={({ pressed }) => [
        styles.button,
        variant === 'primary' && styles.buttonPrimary,
        variant === 'secondary' && styles.buttonSecondary,
        variant === 'danger' && styles.buttonDanger,
        // Arcade button: pressing pushes it down into its shadow.
        pressed && styles.buttonPressed,
        disabled && { opacity: 0.5 },
        style,
      ]}
      {...rest}>
      {loading ? (
        <PixelSpinner size="small" color={variant === 'primary' ? Colors.accentText : Colors.text} />
      ) : (
        <Text
          style={[
            styles.buttonLabel,
            variant === 'primary' && { color: Colors.accentText },
            variant === 'danger' && { color: Colors.danger },
          ]}>
          {label}
        </Text>
      )}
    </Pressable>
  );
}

export function Input(props: TextInputProps & { ref?: Ref<TextInput> }) {
  const Colors = useColors();
  const styles = useStyles();
  const [focused, setFocused] = useState(false);
  return (
    <TextInput
      placeholderTextColor={Colors.textSecondary}
      autoCapitalize="none"
      autoCorrect={false}
      {...props}
      onFocus={(e) => {
        setFocused(true);
        props.onFocus?.(e);
      }}
      onBlur={(e) => {
        setFocused(false);
        props.onBlur?.(e);
      }}
      style={[styles.input, focused && styles.inputFocused, props.style]}
    />
  );
}

/** An 8-bit on/off switch: a square knob that snaps across a bevelled track. */
export function PixelToggle({
  value,
  onValueChange,
  disabled,
  accessibilityLabel,
  focusable,
}: {
  value: boolean;
  onValueChange: (v: boolean) => void;
  disabled?: boolean;
  accessibilityLabel?: string;
  /** False when it sits inside a row that is itself pressable (the row toggles it on TV). */
  focusable?: boolean;
}) {
  const Colors = useColors();
  const styles = useStyles();
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityState={{ checked: value, disabled }}
      accessibilityLabel={accessibilityLabel}
      disabled={disabled}
      focusable={focusable}
      hitSlop={8}
      onPress={() => onValueChange(!value)}
      style={[styles.toggle, value && { backgroundColor: Colors.accent, borderColor: Colors.text }, disabled && { opacity: 0.5 }]}>
      <View style={[styles.toggleKnob, value ? styles.toggleKnobOn : styles.toggleKnobOff]}>
        <View style={styles.toggleKnobShine} />
      </View>
      <Text style={[styles.toggleText, value ? { left: 6, color: Colors.accentText } : { right: 5 }]}>
        {value ? 'ON' : 'OFF'}
      </Text>
    </Pressable>
  );
}

export function Card({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const styles = useStyles();
  return (
    <View style={[styles.card, style]}>
      {children}
      <Notches />
    </View>
  );
}

/**
 * Pixel-art corners: one background-coloured block on each corner of a square box, so its
 * border steps around the corner instead of meeting in a sharp point. Put it last inside.
 */
export function Notches({ size = Pixel.notch, color }: { size?: number; color?: string }) {
  const Colors = useColors();
  const c = color ?? Colors.background;
  const at = -Pixel.border;
  const box = { position: 'absolute' as const, width: size, height: size, backgroundColor: c };
  return (
    <>
      <View pointerEvents="none" style={[box, { top: at, left: at }]} />
      <View pointerEvents="none" style={[box, { top: at, right: at }]} />
      <View pointerEvents="none" style={[box, { bottom: at, left: at }]} />
      <View pointerEvents="none" style={[box, { bottom: at, right: at }]} />
    </>
  );
}

/** Square cover. Give `title` (and `author`) to look one up when `uri` is missing. */
export function Cover({
  uri,
  size = 120,
  title,
  author,
}: {
  uri?: string;
  size?: number;
  title?: string;
  author?: string;
}) {
  const styles = useStyles();
  uri = useCover(uri, title, author);
  return (
    <View style={[styles.cover, { width: size, height: size }]}>
      {uri ? (
        <Image
          source={{ uri }}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          transition={150}
          // Covers come back often (lists, rows, the mini player): keep them, reuse tiles cleanly.
          cachePolicy="memory-disk"
          recyclingKey={uri}
        />
      ) : (
        <Text style={styles.coverFallback}>128</Text>
      )}
      <Notches />
    </View>
  );
}

/** A big pixel icon in a notched, hard-shadowed frame: the picture on an empty screen. */
export function EmptyArt({ icon }: { icon: PixelIconName }) {
  const Colors = useColors();
  const styles = useStyles();
  return (
    <View style={styles.emptyArt}>
      <PixelIcon name={icon} size={48} color={Colors.accent} />
      <Notches />
    </View>
  );
}

export function EmptyState({
  title,
  body,
  icon,
  art,
  children,
}: {
  title: string;
  body?: string;
  /** A pixel icon to show above the title (framed). */
  icon?: PixelIconName;
  /** Or any pixel illustration of your own. */
  art?: ReactNode;
  children?: ReactNode;
}) {
  const styles = useStyles();
  return (
    <View style={styles.empty}>
      {art ?? (icon ? <EmptyArt icon={icon} /> : null)}
      <TypeOn text={title} style={[styles.heading, { textAlign: 'center' }]} />
      {body ? (
        <Body muted style={{ textAlign: 'center' }}>
          {body}
        </Body>
      ) : null}
      {children}
    </View>
  );
}

/**
 * A full-screen (or full-panel) load: hopping blocks, "LOADING…" typed out in the pixel
 * font and a block meter that marches along while you wait.
 */
export function PixelLoading({ label = 'LOADING…', style }: { label?: string; style?: StyleProp<ViewStyle> }) {
  const styles = useStyles();
  const [step, setStep] = useState(0);
  useEffect(() => {
    if (motionOff()) return;
    const timer = setInterval(() => setStep((n) => (n + 1) % 12), 140);
    return () => clearInterval(timer);
  }, []);
  return (
    <View style={[styles.loading, style]} accessibilityLabel={label} accessibilityRole="progressbar">
      <PixelSpinner />
      <TypeOn text={label} style={styles.loadingText} />
      <View style={styles.loadingMeter}>
        {Array.from({ length: 12 }, (_, i) => (
          <View key={i} style={[styles.progressBlock, styles.loadingBlock, (i - step + 12) % 12 < 3 && styles.progressBlockOn]} />
        ))}
      </View>
    </View>
  );
}

/** A pixel progress bar: fills in whole blocks, like an old loading meter. */
export function ProgressBar({ value, blocks = 20 }: { value: number; blocks?: number }) {
  const styles = useStyles();
  const filled = Math.round(Math.min(1, Math.max(0, value)) * blocks);
  return (
    <View style={styles.progressTrack}>
      {Array.from({ length: blocks }, (_, i) => (
        <View key={i} style={[styles.progressBlock, i < filled && styles.progressBlockOn]} />
      ))}
    </View>
  );
}

export function formatTime(seconds: number) {
  if (!Number.isFinite(seconds) || seconds < 0) seconds = 0;
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  const mm = h ? String(m).padStart(2, '0') : String(m);
  return `${h ? `${h}:` : ''}${mm}:${String(s).padStart(2, '0')}`;
}

export function formatBytes(bytes?: number) {
  if (!bytes) return '';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (bytes >= 1024 && i < units.length - 1) {
    bytes /= 1024;
    i++;
  }
  return `${bytes.toFixed(i ? 1 : 0)} ${units[i]}`;
}

const useStyles = makeStyles((Colors) => ({
  title: {
    color: Colors.text,
    fontFamily: PixelFontBold,
    fontSize: 30,
    letterSpacing: 0.5,
  },
  heading: { color: Colors.text, fontFamily: PixelFont, fontSize: 20, letterSpacing: 0.3 },
  body: { color: Colors.text, fontSize: 15, lineHeight: 22 },
  muted: { color: Colors.textSecondary },
  label: { color: Colors.textSecondary, fontFamily: PixelFont, fontSize: 13, letterSpacing: 0.5 },
  labelStrong: { color: Colors.text },
  stat: { color: Colors.text, fontFamily: PixelFontBold, fontSize: 24, letterSpacing: 0.5 },
  button: {
    minHeight: 46,
    paddingHorizontal: Spacing.three,
    borderRadius: Radius.md,
    borderWidth: Pixel.border,
    borderColor: Colors.text,
    alignItems: 'center',
    justifyContent: 'center',
    boxShadow: `${Pixel.shadow}px ${Pixel.shadow}px 0px #000000`,
  },
  buttonPressed: { transform: [{ translateX: Pixel.shadow }, { translateY: Pixel.shadow }], boxShadow: 'none' },
  buttonPrimary: { backgroundColor: Colors.accent },
  buttonSecondary: {
    backgroundColor: Colors.surfaceRaised,
    borderColor: Colors.border,
  },
  buttonDanger: {
    backgroundColor: 'transparent',
    borderColor: Colors.danger,
  },
  buttonLabel: { color: Colors.text, fontFamily: PixelFont, fontSize: 17, letterSpacing: 0.5 },
  input: {
    backgroundColor: Colors.surface,
    borderColor: Colors.border,
    borderWidth: Pixel.border,
    borderRadius: Radius.md,
    color: Colors.text,
    paddingHorizontal: Spacing.three,
    minHeight: 46,
    fontSize: 15,
  },
  inputFocused: { borderColor: Colors.accent },
  toggle: {
    width: 60,
    height: 30,
    borderWidth: Pixel.border,
    borderColor: Colors.border,
    backgroundColor: Colors.surfaceRaised,
    justifyContent: 'center',
    boxShadow: `2px 2px 0px #000000`,
  },
  toggleKnob: {
    position: 'absolute',
    top: 2,
    width: 22,
    height: 22,
    backgroundColor: Colors.text,
    borderWidth: Pixel.border,
    borderColor: '#000000',
  },
  toggleKnobOn: { right: 2 },
  toggleKnobOff: { left: 2, backgroundColor: Colors.textSecondary },
  toggleKnobShine: { position: 'absolute', left: 2, top: 2, width: 6, height: 4, backgroundColor: 'rgba(255,255,255,0.6)' },
  toggleText: { position: 'absolute', fontFamily: PixelFont, fontSize: 10, color: Colors.textSecondary, letterSpacing: 0.5 },
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: Spacing.three, padding: Spacing.five },
  loadingText: { color: Colors.text, fontFamily: PixelFont, fontSize: 18, letterSpacing: 2 },
  loadingMeter: { flexDirection: 'row', gap: 3, height: 8, width: 132 },
  loadingBlock: { height: 8 },
  emptyArt: {
    width: 88,
    height: 88,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Colors.surface,
    borderWidth: Pixel.border,
    borderColor: Colors.border,
    boxShadow: `${Pixel.shadow}px ${Pixel.shadow}px 0px #000000`,
    marginBottom: Spacing.two,
  },
  card: {
    backgroundColor: Colors.surface,
    borderRadius: Radius.lg,
    borderWidth: Pixel.border,
    borderColor: Colors.border,
    padding: Spacing.three,
    gap: Spacing.two,
  },
  cover: {
    borderRadius: Radius.md,
    backgroundColor: Colors.surfaceRaised,
    // A framed pixel cover: 2px edge, hard drop shadow, notched corners.
    borderWidth: Pixel.border,
    borderColor: Colors.border,
    boxShadow: `${Pixel.shadow}px ${Pixel.shadow}px 0px #000000`,
    alignItems: 'center',
    justifyContent: 'center',
  },
  coverFallback: {
    color: Colors.accent,
    fontFamily: PixelFontBold,
    fontSize: 22,
    letterSpacing: 1,
  },
  empty: { alignItems: 'center', gap: Spacing.two, padding: Spacing.five },
  progressTrack: { flexDirection: 'row', gap: 2, height: 6 },
  progressBlock: { flex: 1, backgroundColor: Colors.surfaceRaised },
  progressBlockOn: { backgroundColor: Colors.accent },
}));

/**
 * The app's icons: 24×24 pixel art with light and shade, one ready-made image each (drawn by
 * scripts/make-icons.py) tinted to the colour asked for. Takes the props Ionicons did.
 */
import { memo } from 'react';
import { Image, type ColorValue, type ImageStyle, type StyleProp, type ViewStyle } from 'react-native';

import { BIG_ICONS, ICONS } from '@/components/pixel-icon-art';

export type PixelIconName = keyof typeof ICONS;

export type PixelIconProps = {
  name: PixelIconName;
  size?: number;
  color?: ColorValue;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
};

function PixelIcon({ name, size = 12, color = '#F4F4FA', style, accessibilityLabel }: PixelIconProps) {
  return (
    <Image
      source={(size > 40 && BIG_ICONS[name]) || ICONS[name]}
      fadeDuration={0}
      accessible={!!accessibilityLabel}
      accessibilityLabel={accessibilityLabel}
      style={[{ width: size, height: size, tintColor: color }, style as StyleProp<ImageStyle>]}
    />
  );
}

const Ionicons = memo(PixelIcon);
export default Ionicons;

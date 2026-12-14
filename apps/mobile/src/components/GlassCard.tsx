import { LinearGradient } from 'expo-linear-gradient';
import { StyleSheet, View } from 'react-native';
import type { StyleProp, ViewStyle } from 'react-native';
import type { ReactNode } from 'react';
import { radius, smooth, stroke, surface } from '../theme/tokens';

export function GlassCard({
  children,
  style,
  strongBorder = false,
}: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  /** The `0.15` border variant — used where a card is the focus of the screen. */
  strongBorder?: boolean;
}) {
  return (
    <View
      style={[
        styles.card,
        { borderColor: strongBorder ? surface.glassBorderStrong : surface.glassBorder },
        { borderTopColor: 'rgba(255,255,255,0.17)' },
        style,
      ]}
    >
      <LinearGradient
        pointerEvents="none"
        style={StyleSheet.absoluteFill}
        colors={['#ffffff0b', '#ffffff00', '#ffffff03']}
        locations={[0, 0.56, 1]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
      />
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: radius.card,
    ...smooth,
    borderWidth: stroke,
    overflow: 'hidden',
    backgroundColor: surface.glass,
  },
});

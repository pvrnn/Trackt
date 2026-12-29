import Svg, { Path } from 'react-native-svg';
import { MEDIA_KINDS, type MediaKind } from '@trackt/shared';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { useLabels } from '../lib/labels';
import { color, radius, smooth, space, stroke, surface } from '../theme/tokens';
import { font } from '../theme/typography';
import { KIND_COLORS, KindIcon } from './KindIcon';

/**
 * The glass filter slab Discover and News share (`Mobile App.dc.html`): one
 * panel whose rows are split by hairlines, so no dropdown floats loose.
 */
export function FilterSlab({
  children,
  style,
}: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  return <View style={[styles.slab, style]}>{children}</View>;
}

/** A slab row under the one above it. `row` lays its children side by side. */
export function SlabRow({ children, row = false }: { children: ReactNode; row?: boolean }) {
  return <View style={[styles.rule, row && styles.row]}>{children}</View>;
}

/**
 * The kind dock (`Mobile App.dc.html`): all seven choices at once,
 * named, one tap each and no sideways scroll; there is no hover on a phone, so
 * the names and counts stay visible. Picking the
 * picked kind again goes back to all.
 */
export function KindDock({
  kind,
  onKind,
  counts,
  first = false,
  personalized = false,
}: {
  kind: MediaKind | undefined;
  onKind: (kind: MediaKind | undefined) => void;
  /** Hits per kind for the other filters; a kind with none dims. Absent while browsing. */
  counts?: Partial<Record<MediaKind, number>> | undefined;
  /** The slab's opening row, with no rule above it. */
  first?: boolean;
  personalized?: boolean;
}) {
  const { t } = useTranslation();
  const labels = useLabels();
  const options: (MediaKind | undefined)[] = [undefined, ...MEDIA_KINDS];
  return (
    <View
      accessibilityRole="radiogroup"
      accessibilityLabel={t('discover.filterAria')}
      style={[!first && styles.rule, styles.dock]}
    >
      {options.map((option) => {
        const on = !personalized && option === kind;
        const name = option ? labels.kindSingular(option).toUpperCase() : t('common.all');
        const count = counts
          ? option
            ? (counts[option] ?? 0)
            : MEDIA_KINDS.reduce((sum, value) => sum + (counts[value] ?? 0), 0)
          : undefined;
        const tint = option ? KIND_COLORS[option] : color.fg;
        return (
          <Pressable
            key={option ?? 'all'}
            accessibilityRole="radio"
            accessibilityState={{ checked: on }}
            accessibilityLabel={count === undefined ? name : `${name} · ${count}`}
            onPress={() => onKind(on || !option ? undefined : option)}
            style={({ pressed }) => [
              styles.dockItem,
              pressed && styles.dockPressed,
              on && { backgroundColor: tint + '20', borderWidth: 1, borderColor: tint + '66' },
              { opacity: option && count === 0 && !on ? 0.35 : 1 },
            ]}
          >
            {option ? (
              <KindIcon kind={option} size={18} />
            ) : (
              <Svg width={18} height={18} viewBox="0 0 16 16">
                <Path fill={tint} d="M1 1h6v6H1zM9 1h6v6H9zM1 9h6v6H1zM9 9h6v6H9z" />
              </Svg>
            )}
            <View style={styles.dockText}>
              <Text
                numberOfLines={1}
                style={[styles.dockLabel, { color: on ? color.fg : color.dim }]}
              >
                {name}
              </Text>
              {count !== undefined ? (
                <Text numberOfLines={1} style={[styles.dockLabel, styles.dockCount]}>
                  {count}
                </Text>
              ) : null}
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  slab: {
    borderRadius: radius.card,
    ...smooth,
    borderWidth: stroke,
    borderColor: surface.glassBorder,
    backgroundColor: surface.glass,
    overflow: 'hidden',
  },
  rule: {
    borderTopWidth: stroke,
    borderTopColor: surface.divider,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'stretch',
  },
  dock: {
    flexDirection: 'row',
    padding: space.xs,
  },
  dockItem: {
    flex: 1,
    minWidth: 0,
    minHeight: 60,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    // Concentric with the slab where the dock is its first row.
    borderRadius: radius.card - stroke - space.xs,
    ...smooth,
  },
  dockPressed: {
    backgroundColor: 'rgba(255,255,255,0.06)',
  },
  dockText: {
    alignItems: 'center',
    gap: 1,
  },
  dockLabel: {
    fontFamily: font.label,
    fontSize: 9,
    letterSpacing: 0.36,
  },
  dockCount: {
    color: color.dim,
  },
});

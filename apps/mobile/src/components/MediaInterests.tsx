import { toggleMediaKind } from '@trackt/client';
import { MEDIA_KINDS, type MediaKind } from '@trackt/shared';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useLabels } from '../lib/labels';
import { color, layout, radius, space, stroke, surface, text } from '../theme/tokens';
import { type } from '../theme/typography';
import { Icon } from './Icon';
import { KindIcon } from './KindIcon';

export function MediaInterests({
  selected,
  onChange,
  disabled,
}: {
  selected: readonly MediaKind[];
  onChange: (selected: MediaKind[]) => void;
  disabled: boolean;
}) {
  const { t } = useTranslation();
  const labels = useLabels();
  const all = selected.length === MEDIA_KINDS.length;
  return (
    <View style={styles.group}>
      <View style={styles.heading}>
        <Text style={[type.cardTitle, text.fg]}>{t('profile.edit.mediaTypes')}</Text>
        <Pressable
          accessibilityRole="button"
          disabled={disabled}
          hitSlop={8}
          onPress={() => onChange(all ? [] : [...MEDIA_KINDS])}
        >
          <Text style={[type.bodySm, text.pinkInk]}>
            {t(all ? 'profile.edit.clearKinds' : 'profile.edit.allKinds')}
          </Text>
        </Pressable>
      </View>
      <View style={styles.grid}>
        {MEDIA_KINDS.map((kind) => {
          const checked = selected.includes(kind);
          return (
            <Pressable
              key={kind}
              accessibilityRole="checkbox"
              accessibilityState={{ checked, disabled }}
              disabled={disabled}
              onPress={() => onChange(toggleMediaKind(selected, kind))}
              style={({ pressed }) => [
                styles.option,
                checked && styles.selected,
                pressed && { opacity: 0.7 },
              ]}
            >
              <KindIcon kind={kind} size={19} />
              <Text style={[type.cardTitle, text.fg, styles.name]}>{labels.kind(kind)}</Text>
              {checked && <Icon name="check" size={16} color={color.pinkInk} />}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  group: { gap: space.md },
  heading: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
  },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    minWidth: 140,
    flexGrow: 1,
    flexBasis: '46%',
    minHeight: layout.touchTarget,
    paddingVertical: space.md,
    paddingHorizontal: space.sm,
    borderRadius: radius.cardSm,
    borderWidth: stroke,
    borderColor: surface.glassBorder,
    backgroundColor: surface.glass,
  },
  name: { flex: 1, fontSize: 13 },
  selected: { borderColor: color.pink, backgroundColor: 'rgba(217,107,176,0.10)' },
});

import { TIER_MATERIAL, trophyPercent } from '@trackt/client';
import type { TrophyEntry } from '@trackt/shared';
import { StyleSheet, Text, View } from 'react-native';
import { Badge } from './Badge';
import { Touchable } from '../Touchable';

import { color, space } from '../../theme/tokens';
import { font } from '../../theme/typography';
import { useTrophyCopy } from './copy';
export function Shelf({
  trophies,
  columns,

  showSub = true,
  interactive = true,
}: {
  trophies: TrophyEntry[];
  columns: number;

  showSub?: boolean;
  /** Off where the whole shelf is one link (the profile card). */
  interactive?: boolean;
}) {
  const copy = useTrophyCopy();
  return (
    <View style={styles.grid}>
      {trophies.map((trophy) => {
        const tint = TIER_MATERIAL[trophy.tier].fg;
        const content = (
          <View style={styles.label}>
            <View style={{ opacity: trophy.unlockedAt ? 1 : 0.55 }}>
              <Badge id={trophy.id} size={54} />
            </View>
            <Text style={styles.name} numberOfLines={2}>
              {copy.name(trophy)}
            </Text>
            <Text style={[styles.meta, { color: tint }]}>{copy.tierPoints(trophy)}</Text>
            {showSub && !trophy.unlockedAt ? (
              <View style={styles.track}>
                <View
                  style={{ width: `${trophyPercent(trophy)}%`, height: 4, backgroundColor: tint }}
                />
              </View>
            ) : null}
            {showSub ? <Text style={[styles.meta, styles.sub]}>{copy.sub(trophy)}</Text> : null}
          </View>
        );
        return (
          <View key={trophy.id} style={{ width: `${100 / columns}%` }}>
            {interactive ? (
              <Touchable href={{ pathname: '/trophies/[id]', params: { id: trophy.id } }}>
                {content}
              </Touchable>
            ) : (
              content
            )}
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: space.lg },
  track: { width: '82%', backgroundColor: '#ffffff20', borderRadius: 2, overflow: 'hidden' },
  label: { alignItems: 'center', gap: 4, paddingHorizontal: 2 },
  name: {
    fontFamily: font.bodySemibold,
    fontSize: 13,
    lineHeight: 16,
    color: color.fg,
    textAlign: 'center',
  },
  meta: { fontFamily: font.label, fontSize: 10, letterSpacing: 0.72, textAlign: 'center' },
  sub: { color: color.dim },
});

import { badgeArtwork, type BadgeId } from '@trackt/client';
import Svg, { Path } from 'react-native-svg';

export function Badge({ id, size }: { id: BadgeId; size: number }) {
  const { viewBox, layers } = badgeArtwork[id];
  return (
    <Svg width={size} height={size} viewBox={viewBox}>
      {layers.map(({ d, fill }) => (
        <Path key={fill} d={d} fill={fill} />
      ))}
    </Svg>
  );
}

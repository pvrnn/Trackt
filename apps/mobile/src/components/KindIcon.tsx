import { kindPaths } from '@trackt/client';
import type { MediaKind } from '@trackt/shared';
import Svg, { Path } from 'react-native-svg';
import { color } from '../theme/tokens';

/** Per-kind dot colours, straight from the design tokens. */
export const KIND_COLORS: Record<MediaKind, string> = {
  movie: color.kindMovie,
  game: color.kindGame,
  series: color.kindSeries,
  anime: color.kindAnime,
  manga: color.kindManga,
  webtoon: color.kindWebtoon,
};

export function KindIcon({ kind, size = 14 }: { kind: MediaKind; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 16 16" accessible={false}>
      <Path d={kindPaths[kind]} fill={KIND_COLORS[kind]} fillRule="evenodd" />
    </Svg>
  );
}

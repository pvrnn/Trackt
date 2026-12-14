import { LinearGradient } from 'expo-linear-gradient';
import { StyleSheet, useWindowDimensions } from 'react-native';
import Svg, { Path } from 'react-native-svg';

export function AuraBackground({ intensity = 1 }: { intensity?: number }) {
  const { width, height } = useWindowDimensions();
  // Fit a full field across a phone so both colours survive narrow screens.
  const columns = Math.max(1, Math.round(width / 420));
  const tileWidth = width / columns;
  const tileHeight = tileWidth * 2;
  return (
    <LinearGradient
      pointerEvents="none"
      style={StyleSheet.absoluteFill}
      colors={['#1d1b1e', '#100f12', '#181619']}
      locations={[0, 0.64, 1]}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
    >
      {Array.from({ length: Math.ceil(height / tileHeight) }, (_, row) =>
        Array.from({ length: columns }, (_, column) => (
          <Svg
            key={row + '-' + column}
            width={tileWidth}
            viewBox="0 0 400 800"
            height={tileHeight}
            style={{
              position: 'absolute',
              top: tileHeight * row,
              left: tileWidth * column,
              opacity: Math.min(1, 0.78 * intensity),
            }}
          >
            <Path
              fill="#f3d9b4"
              d="M142 49h2v4h4v2h-4v4h-2v-4h-4v-2h4z M353 124h2v3h3v2h-3v3h-2v-3h-3v-2h3z M9 323h2v3h3v2h-3v3H9v-3H6v-2h3z M246 478h2v4h4v2h-4v4h-2v-4h-4v-2h4z M95 687h2v3h3v2h-3v3h-2v-3h-3v-2h3z"
            />
            <Path
              fill="#ffa1cb"
              d="M226 97h2v5h5v2h-5v5h-2v-5h-5v-2h5z M389 229h2v4h4v2h-4v4h-2v-4h-4v-2h4z M152 440h2v3h3v2h-3v3h-2v-3h-3v-2h3z M43 577h2v4h4v2h-4v4h-2v-4h-4v-2h4z M333 735h2v4h4v2h-4v4h-2v-4h-4v-2h4z"
            />
            <Path
              fill="#fff"
              opacity=".62"
              d="M62 24h2v2h-2z M194 37h2v2h-2z M277 119h2v2h-2z M174 131h2v2h-2z M10 180h2v2h-2z M305 218h2v2h-2z M107 275h2v2h-2z M382 350h2v2h-2z M184 396h2v2h-2z M70 457h2v2h-2z M339 454h2v2h-2z M207 521h2v2h-2z M287 624h2v2h-2z M112 653h2v2h-2z M231 713h2v2h-2z M20 772h2v2h-2z"
            />
            <Path
              fill="#ffe5ee"
              opacity=".45"
              d="M25 92h1v1h-1z M122 118h1v1h-1z M232 61h1v1h-1z M325 84h1v1h-1z M364 45h1v1h-1z M79 157h1v1h-1z M269 189h1v1h-1z M48 234h1v1h-1z M323 259h1v1h-1z M189 305h1v1h-1z M242 373h1v1h-1z M86 408h1v1h-1z M301 423h1v1h-1z M192 486h1v1h-1z M23 507h1v1h-1z M368 536h1v1h-1z M146 567h1v1h-1z M226 606h1v1h-1z M319 677h1v1h-1z M78 731h1v1h-1z M167 759h1v1h-1z M375 787h1v1h-1z"
            />
          </Svg>
        )),
      )}
    </LinearGradient>
  );
}

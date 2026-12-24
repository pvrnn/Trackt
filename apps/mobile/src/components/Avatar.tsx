import { defaultPortrait } from '@trackt/client';
import { useState } from 'react';
import { Image } from 'expo-image';
import { StyleSheet, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { resolveInstanceUrl } from '../lib/instance';

export function Avatar({
  name,
  image,
  size = 48,
}: {
  name: string;
  image?: string | null | undefined;
  size?: number;
}) {
  const source = resolveInstanceUrl(image);
  const [failed, setFailed] = useState<string>();
  const portrait = defaultPortrait(name);
  return (
    <View
      accessible
      accessibilityLabel={name}
      style={{ overflow: 'hidden', width: size, height: size, borderRadius: size / 2 }}
    >
      {!source || failed === source ? (
        <Svg width={size} height={size} viewBox={`0 0 ${portrait.width} ${portrait.height}`}>
          {portrait.layers.map(({ fill, d }) => (
            <Path key={fill} fill={fill} d={d} />
          ))}
        </Svg>
      ) : (
        <Image
          source={{ uri: source }}
          onError={() => setFailed(source)}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          transition={180}
        />
      )}
    </View>
  );
}

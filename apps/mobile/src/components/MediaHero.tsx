import { coverGradientStops } from '@trackt/client';
import { useLabels } from '../lib/labels';
import { useTranslation } from 'react-i18next';
import type { MediaDetail } from '@trackt/shared';
import { useState } from 'react';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import Animated, { interpolate, useAnimatedStyle } from 'react-native-reanimated';
import type { SharedValue } from 'react-native-reanimated';
import { color, layout, space, text } from '../theme/tokens';
import { type } from '../theme/typography';
import { KindIcon } from './KindIcon';

import { MaskedView } from './MaskedView';
import { resolveInstanceUrl } from '../lib/instance';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

/**
 * The full-bleed header (`Mobile App.dc.html` §MEDIA DETAIL): whatever artwork
 * the source gives us — banner, else cover, else the title's own gradient —
 * under one scrim that guarantees the title. Identity only; everything you can
 * do sits below it.
 */
export function MediaHero({
  media,
  scrollY,
}: {
  media: MediaDetail;
  scrollY: SharedValue<number>;
}) {
  const { t } = useTranslation();
  const labels = useLabels();
  const [from, to] = coverGradientStops(media.kind, media.title);
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const banner = resolveInstanceUrl(media.bannerUrl);
  const cover = resolveInstanceUrl(media.coverUrl);
  const art = banner ?? cover;
  const height = banner ? Math.min((width * 9) / 16, 360) : cover ? 252 : 128;
  const top = banner ? 0 : insets.top;
  const [ratio, setRatio] = useState(16 / 9);
  // Panoramic banners keep their full height, with feathered edges over the blurred backdrop.
  const panoramic = Boolean(banner) && ratio > 2.4;
  const artHeight = panoramic ? Math.min(height, (width * 1.34) / ratio) : height;
  const unit =
    media.kind === 'manga' || media.kind === 'webtoon'
      ? t('media.part.chapters').toUpperCase()
      : t('media.part.episodes').toUpperCase();

  const panelStyle = useAnimatedStyle(() => ({
    transform: [
      { translateY: interpolate(scrollY.value, [0, 300], [0, 100], 'clamp') },
      { scale: scrollY.value < 0 ? 1 + Math.min(-scrollY.value, 160) / 600 : 1 },
    ],
  }));

  const meta = [
    labels.kindSingular(media.kind).toUpperCase(),
    media.year ? String(media.year) : null,
    media.genres.length > 0 ? media.genres.slice(0, 2).join(', ').toUpperCase() : null,
  ]
    .filter(Boolean)
    .join(' · ');

  const facts = [
    media.status?.toUpperCase() ?? null,
    media.seasonNumber ? t('media.season', { number: media.seasonNumber }) : null,
    media.partCount ? `${media.partCount} ${unit}` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <View style={styles.hero}>
      <MaskedView
        style={[styles.art, { height: height + top }]}
        maskElement={
          <LinearGradient
            style={StyleSheet.absoluteFill}
            colors={['#000', '#000', '#0000']}
            locations={[0, 0.65, 1]}
          />
        }
      >
        <Animated.View style={[StyleSheet.absoluteFill, panelStyle]}>
          <LinearGradient colors={[from, to]} style={StyleSheet.absoluteFill} />
          {art ? (
            <Image
              source={{ uri: art }}
              style={StyleSheet.absoluteFill}
              contentFit="cover"
              blurRadius={30}
            />
          ) : null}
          {art ? (
            <MaskedView
              style={{ height: artHeight, marginTop: top + (height - artHeight) / 2 }}
              maskElement={
                <LinearGradient
                  style={StyleSheet.absoluteFill}
                  colors={
                    panoramic
                      ? ['#0000', '#000', '#000', '#0000']
                      : ['#000', '#000', '#000', '#000']
                  }
                  locations={[0, 0.22, 0.76, 1]}
                />
              }
            >
              <Image
                source={{ uri: art }}
                onLoad={({ source }) => {
                  if (source.height > 0) setRatio(source.width / source.height);
                }}
                contentFit={panoramic ? 'cover' : 'contain'}
                transition={180}
                style={StyleSheet.absoluteFill}
              />
            </MaskedView>
          ) : null}
        </Animated.View>
        <LinearGradient
          colors={['#0e0c10a0', '#0e0c1000', '#0e0c1010', color.ink]}
          locations={[0, 0.24, 0.58, 1]}
          style={StyleSheet.absoluteFill}
        />
      </MaskedView>

      <View style={[styles.bottom, { paddingTop: height + top - 48 }]}>
        <View style={styles.metaRow}>
          <KindIcon kind={media.kind} />
          <Text style={[styles.meta, text.muted]} numberOfLines={1}>
            {meta}
          </Text>
        </View>
        <Text style={styles.title}>{media.title.toUpperCase()}</Text>
        {facts ? <Text style={[styles.facts, text.muted]}>{facts}</Text> : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  hero: {
    overflow: 'hidden',
  },
  art: { position: 'absolute', top: 0, left: 0, right: 0 },
  bottom: {
    paddingHorizontal: layout.gutter,
    paddingBottom: space.sm,
    gap: space.sm,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },

  meta: {
    fontFamily: type.eyebrow.fontFamily,
    fontSize: 10,
    letterSpacing: 1,
    includeFontPadding: false,
    flexShrink: 1,
  },
  title: {
    fontFamily: type.title.fontFamily,
    fontSize: 38,
    lineHeight: 45,
    color: color.fg,
  },
  facts: {
    fontFamily: type.eyebrow.fontFamily,
    fontSize: 11,
    letterSpacing: 0.88,
  },
});

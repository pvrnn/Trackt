import { formatNewsDate } from '@trackt/client';
import { useLabels } from '../lib/labels';
import { useTranslation } from 'react-i18next';
import { intlLocale } from '../i18n';
import type { NewsArticleSummary } from '@trackt/shared';
import { StyleSheet, Text, View } from 'react-native';
import { Image } from 'expo-image';
import { resolveInstanceUrl } from '../lib/instance';
import { KindIcon } from './KindIcon';
import { Touchable } from './Touchable';
import { layout, radius, space, stroke, surface, text } from '../theme/tokens';
import { type } from '../theme/typography';

/** One story in the feed: cover, topic, headline, standfirst. */
export function NewsRow({ article }: { article: NewsArticleSummary }) {
  const { i18n } = useTranslation();
  const labels = useLabels();
  const source = resolveInstanceUrl(article.coverUrl);
  return (
    <Touchable href={`/news/${article.slug}`} style={styles.card}>
      {source ? <Image source={{ uri: source }} contentFit="cover" style={styles.banner} /> : null}
      <View style={styles.cardBody}>
        <View style={styles.metaRow}>
          <Text style={[type.tabLabel, text.pinkInk, styles.tag]}>
            {labels.topic(article.topic)}
          </Text>
          {article.kinds.map((kind) => (
            <View key={kind} style={styles.kind}>
              <KindIcon kind={kind} />
              <Text style={[type.tabLabel, text.muted]}>
                {labels.kindSingular(kind).toUpperCase()}
              </Text>
            </View>
          ))}
          <Text style={[type.eyebrow, text.dim]}>
            {formatNewsDate(article.publishedAt, intlLocale(i18n.language))}
          </Text>
        </View>
        <Text style={[type.cardTitle, styles.headline, text.fg]} numberOfLines={3}>
          {article.title}
        </Text>
        {article.dek ? (
          <Text style={[type.bodySm, text.muted]} numberOfLines={3}>
            {article.dek}
          </Text>
        ) : null}
      </View>
    </Touchable>
  );
}

const styles = StyleSheet.create({
  card: {
    overflow: 'hidden',
    marginHorizontal: layout.gutter,
    marginBottom: space.md,

    borderRadius: radius.cardSm,
    borderWidth: stroke,
    borderColor: surface.glassBorder,
    backgroundColor: surface.glass,
  },
  cardBody: {
    padding: space.lg,
    gap: space.sm,
  },
  headline: {
    fontSize: 18,
    lineHeight: 22,
  },
  banner: { width: '100%', aspectRatio: 2.2 },
  tag: {
    backgroundColor: surface.pinkSelected,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: radius.pill,
    overflow: 'hidden',
  },
  kind: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  metaRow: { flexWrap: 'wrap', flexDirection: 'row', alignItems: 'center', gap: space.sm },
});

import { gameSearchContext, volumeCount } from '@trackt/client';
import type { SearchResult } from '@trackt/shared';
import { useTranslation } from 'react-i18next';
import { StyleSheet, Text, View } from 'react-native';
import { useLabels } from '../lib/labels';
import { color, stroke, surface, smooth, text } from '../theme/tokens';
import { font, type } from '../theme/typography';
import { Touchable } from './Touchable';
import { Cover } from './Cover';
import { KindIcon } from './KindIcon';

export function ResultTile({ result, width }: { result: SearchResult; width: number }) {
  const { t } = useTranslation();
  const labels = useLabels();
  const gameContext = gameSearchContext(result.kind, result.metadata ?? {});
  const context = [
    gameContext?.editionTitle
      ? t('discover.gameEdition', { name: gameContext.editionTitle })
      : gameContext?.role
        ? t(`discover.gameRole.${gameContext.role}`)
        : null,
    gameContext?.parentTitle ? t('discover.gameFor', { title: gameContext.parentTitle }) : null,
  ]
    .filter(Boolean)
    .join(' · ');
  // A series row is one season (ADR-0003): the chip names it, and the year beside
  // the kind is what tells four same-titled seasons apart.
  const volumes = volumeCount(result.metadata ?? {});
  const span = result.seasonNumber
    ? t('discover.seasonChip', { number: result.seasonNumber })
    : volumes
      ? t('discover.volumeChip', { count: volumes })
      : null;
  const compact = width < 106 && span !== null;
  return (
    <Touchable href={`/media/${result.slug}`} style={[styles.tile, { width }]}>
      <Cover
        kind={result.kind}
        title={result.title}
        coverUrl={result.coverUrl}
        width={width}
        showTitle={false}
      />
      <Text style={[type.bodySm, styles.tileTitle]} numberOfLines={2}>
        {result.title}
      </Text>
      <View
        accessible
        accessibilityLabel={[labels.kindSingular(result.kind), result.year, span]
          .filter(Boolean)
          .join(', ')}
        style={styles.metaRow}
      >
        <KindIcon kind={result.kind} size={13} />
        <Text
          style={[styles.meta, text.muted]}
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.85}
        >
          {compact && result.year ? null : labels.kindSingular(result.kind).toUpperCase()}
          {result.year ? (
            <Text style={text.dim}>{compact ? String(result.year) : ` ${result.year}`}</Text>
          ) : null}
        </Text>
        {span ? <Text style={styles.chip}>{span.toUpperCase()}</Text> : null}
      </View>
      {context ? (
        <Text style={[type.bodySm, text.muted, styles.gameContext]} numberOfLines={2}>
          {context}
        </Text>
      ) : null}
    </Touchable>
  );
}

const styles = StyleSheet.create({
  tile: {
    gap: 7,
  },
  tileTitle: {
    color: color.fg,
    fontFamily: font.bodySemibold,
    fontSize: 14,
    lineHeight: 18,
  },
  gameContext: {
    marginTop: 2,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  meta: {
    flexShrink: 1,
    fontFamily: font.label,
    fontSize: 10,
    letterSpacing: 0.25,
  },
  chip: {
    fontFamily: font.label,
    fontSize: 10,
    letterSpacing: 0.25,
    color: color.fg,
    backgroundColor: surface.divider,
    borderWidth: stroke,
    borderColor: surface.glassBorderStrong,
    borderRadius: 4,
    ...smooth,
    paddingHorizontal: 3,
    paddingVertical: 1,
    overflow: 'hidden',
  },
});

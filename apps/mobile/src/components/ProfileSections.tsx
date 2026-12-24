import {
  MEDIA_KINDS,
  PART_KIND_BY_MEDIA,
  type FavoriteEntry,
  type InProgressEntry,
  type MediaKind,
  type ProfileTaste,
} from '@trackt/shared';
import { LinearGradient } from 'expo-linear-gradient';
import { useState } from 'react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useLabels } from '../lib/labels';
import { PRISM, color, layout, radius, space, stroke, surface, text } from '../theme/tokens';
import { font, type, displayLine } from '../theme/typography';
import { Avatar } from './Avatar';
import { Cover } from './Cover';
import { GlassCard } from './GlassCard';
import { KIND_COLORS, KindIcon } from './KindIcon';
import { Icon } from './Icon';
import { MiniTimeline, useTimelineHistory } from './MiniTimeline';
import { SectionTitle } from './Page';
import Svg, { Path } from 'react-native-svg';
import { ShelfItem } from './Shelf';
import { Touchable } from './Touchable';

/**
 * The profile's blocks (`Mobile App.dc.html`, PROFILE), shared by the own tab
 * and `users/[username]` so the two cannot drift apart.
 */

export function ProfileIdentity({
  name,
  username,
  image,
  friendCount,
  dayStreak,
  action,
}: {
  name: string;
  username: string;
  image: string | null | undefined;
  friendCount: number | undefined;
  dayStreak: number | undefined;
  action?: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <View style={styles.identity}>
      <Avatar name={username} image={image} size={68} />
      <View style={styles.identityText}>
        <Text style={styles.name} numberOfLines={2}>
          {name.toUpperCase()}
        </Text>
        <Text style={[type.eyebrow, text.dim]}>
          @{username.toUpperCase()}
          {friendCount !== undefined
            ? ` · ${friendCount} ${t('social.friendLabel', { count: friendCount })}`
            : ''}
          {dayStreak ? (
            <Text style={text.pink}>
              {' · • '}
              {t('profile.header.streak', { count: dayStreak })}
            </Text>
          ) : null}
        </Text>
      </View>
      {action}
    </View>
  );
}

const statArt = {
  episodesThisYear: {
    tint: '#a399ff',
    path: 'M2 2h12v1h1v10h-1v1H2v-1H1V3h1zM3 4v8h10V4zM6 5v6h1v-1h2V9h2V7H9V6H7V5z',
  },
  chaptersThisYear: {
    tint: '#ffba70',
    path: 'M0 2h6v1h1v1h2V3h1V2h6v11h-5v1H9v1H7v-1H5v-1H0zm2 2v7h4v1h1V5H5V4zm9 0v1H9v7h1v-1h4V4z',
  },
  completed: {
    tint: '#61deb5',
    path: 'M12 2h3v3h-2v2h-2v2H9v2H7v2H4v-2H2V9H0V6h3v2h2v2h1V8h2V6h2V4h2z',
  },
  titlesTracked: {
    tint: '#ff94bc',
    path: 'M1 2h3v12H1zM6 1h3v13H6zM10 3h3v3h1v3h1v3h1v2h-3v-3h-1V8h-1V5h-1z',
  },
};

export function StatStrip({ stats }: { stats: Record<keyof typeof statArt, number> }) {
  const { t, i18n } = useTranslation();
  return (
    <View style={styles.strip}>
      {(['episodesThisYear', 'chaptersThisYear', 'completed', 'titlesTracked'] as const).map(
        (key) => {
          const { tint, path } = statArt[key];
          return (
            <LinearGradient
              key={key}
              accessible
              colors={[tint + '20', '#ffffff08']}
              start={{ x: 1, y: 0 }}
              end={{ x: 0, y: 1 }}
              style={[styles.stripCell, { borderColor: tint + '36' }]}
            >
              <View style={styles.valueRow}>
                <Text numberOfLines={1} adjustsFontSizeToFit style={styles.stripValue}>
                  {stats[key].toLocaleString(i18n.language)}
                </Text>
                <Svg width={24} height={24} viewBox="0 0 16 16">
                  <Path d={path} fillRule="evenodd" fill={tint} />
                </Svg>
              </View>
              <Text style={styles.stripLabel}>
                {t(`profile.stats.${key === 'titlesTracked' ? 'titles' : key}`)}
              </Text>
            </LinearGradient>
          );
        },
      )}
    </View>
  );
}

const TOP = 'top';
type FavouriteTab = MediaKind | typeof TOP;

/**
 * One swipeable row. TOP PICKS is every kind's #1; a kind tab is that kind's
 * whole ranking — the row scrolls, so there is no "see all" to expand.
 */
export function Favourites({
  favorites,
  emptyMessage,
}: {
  favorites: FavoriteEntry[];
  emptyMessage: string;
}) {
  const { t } = useTranslation();
  const labels = useLabels();
  const [tab, setTab] = useState<FavouriteTab>(TOP);

  const blocks = MEDIA_KINDS.map((kind) => ({
    kind,
    items: favorites.filter((entry) => entry.kind === kind),
  })).filter((block) => block.items.length > 0);
  const block = tab === TOP ? undefined : blocks.find((candidate) => candidate.kind === tab);

  const title = (
    <SectionTitle
      title={t('profile.favourites.title')}
      action={
        favorites.length > 0 ? (
          <Text style={[type.eyebrow, text.dim]}>
            {t('profile.favourites.total', { count: favorites.length })}
          </Text>
        ) : undefined
      }
    />
  );

  if (blocks.length === 0) {
    return (
      <View style={styles.section}>
        {title}
        <Text style={[type.bodySm, text.muted]}>{emptyMessage}</Text>
      </View>
    );
  }

  const row = block
    ? block.items.map((entry) => ({
        entry,
        eyebrow: t('profile.favourites.rank', { rank: entry.rank }),
      }))
    : blocks.map(({ kind, items }) => ({
        entry: items[0] as FavoriteEntry,
        eyebrow: t('profile.favourites.topOf', { kind: labels.kindSingular(kind) }),
      }));

  const tabs: { key: FavouriteTab; label: string; count: number | null }[] = [
    { key: TOP, label: t('profile.favourites.topPicks'), count: null },
    ...blocks.map(({ kind, items }) => ({
      key: kind,
      label: labels.kind(kind),
      count: items.length,
    })),
  ];

  return (
    <View>
      {title}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.bleed}
        contentContainerStyle={styles.tabs}
      >
        {tabs.map((item) => {
          const on = item.key === tab;
          return (
            <Pressable
              key={item.key}
              accessibilityRole="tab"
              accessibilityState={{ selected: on }}
              onPress={() => setTab(item.key)}
              style={styles.tab}
            >
              {item.key !== TOP ? <KindIcon kind={item.key} /> : null}
              <Text style={[type.eyebrow, on ? text.fg : text.muted]}>
                {item.label.toUpperCase()}
              </Text>
              {item.count !== null ? (
                <Text style={[type.eyebrow, text.dim]}>{item.count}</Text>
              ) : null}
              {on ? (
                <LinearGradient
                  colors={[...PRISM]}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 0 }}
                  style={styles.tabLine}
                />
              ) : null}
            </Pressable>
          );
        })}
      </ScrollView>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.bleed}
        contentContainerStyle={styles.favRow}
      >
        {row.map(({ entry, eyebrow }) => (
          <ShelfItem
            key={entry.id}
            href={`/media/${entry.slug}`}
            kind={entry.kind}
            title={entry.title}
            coverUrl={entry.coverUrl}
            captionLines={2}
            accessibilityLabel={`${entry.title}, ${eyebrow}`}
          >
            <View style={styles.favEyebrow}>
              <KindIcon kind={entry.kind} />
              <Text style={[type.eyebrow, text.muted]} numberOfLines={1}>
                {eyebrow.toUpperCase()}
              </Text>
            </View>
          </ShelfItem>
        ))}
      </ScrollView>
    </View>
  );
}

/** What is open right now, capped server-side, with the uncapped count beside it. */
export function RightNow({ entries, total }: { entries: InProgressEntry[]; total: number }) {
  const { t } = useTranslation();
  const labels = useLabels();
  if (entries.length === 0) return null;
  return (
    <View style={styles.section}>
      <SectionTitle
        title={t('profile.rightNow.title')}
        action={
          <Text style={[type.eyebrow, text.dim]}>
            {t('profile.rightNow.count', { shown: entries.length, count: total })}
          </Text>
        }
      />
      <View style={styles.nowList}>
        {entries.map((entry) => {
          const partKind = PART_KIND_BY_MEDIA[entry.kind];
          const pct = entry.total ? Math.min(entry.watched / entry.total, 1) : null;
          const where = !partKind
            ? labels.status('in_progress')
            : entry.total
              ? t(`profile.rightNow.${partKind}OfTotal`, {
                  count: entry.watched,
                  total: entry.total,
                })
              : t(`profile.rightNow.${partKind}`, { count: entry.watched });
          return (
            <Touchable key={entry.id} href={`/media/${entry.slug}`} style={styles.nowRow}>
              <Cover
                kind={entry.kind}
                title={entry.title}
                coverUrl={entry.coverUrl}
                width={40}
                showTitle={false}
                style={styles.nowCover}
              />
              <View style={styles.nowText}>
                <Text style={[type.cardTitle, text.fg]} numberOfLines={1}>
                  {entry.title}
                </Text>
                <View style={styles.nowMeta}>
                  <KindIcon kind={entry.kind} />
                  <Text style={[type.eyebrow, text.muted, styles.shrink]} numberOfLines={1}>
                    {`${labels.kindSingular(entry.kind)} · ${where}`.toUpperCase()}
                  </Text>
                </View>
                {pct !== null ? (
                  <View style={styles.track}>
                    <LinearGradient
                      colors={[...PRISM]}
                      start={{ x: 0, y: 0 }}
                      end={{ x: 1, y: 0 }}
                      style={[styles.fill, { width: `${Math.round(pct * 100)}%` }]}
                    />
                  </View>
                ) : null}
              </View>
            </Touchable>
          );
        })}
      </View>
    </View>
  );
}

/**
 * History's arrow, small. `username` reads someone else's; the HISTORY link is
 * own-profile only, because the History screen has no handle to read.
 */
export function ProfileTimeline({ username }: { username?: string }) {
  const { t } = useTranslation();
  const history = useTimelineHistory({ username });
  if (!history.ready || history.isError || history.entries.length === 0) return null;
  return (
    <View style={styles.section}>
      <SectionTitle
        title={t('profile.timeline.title')}
        action={
          username === undefined ? (
            <Touchable href="/history" style={styles.sectionLink}>
              <Text style={[type.eyebrow, text.pink]}>{t('profile.timeline.open')}</Text>
              <Icon name="chevron-right" color={color.pink} size={14} />
            </Touchable>
          ) : undefined
        }
      />
      <MiniTimeline entries={history.entries} />
    </View>
  );
}

/** Counts of tracked titles, not time: the server has no watch-time to divide. */
export function Taste({ taste }: { taste: ProfileTaste }) {
  const { t } = useTranslation();
  const labels = useLabels();
  const tracked = taste.kinds.reduce((sum, entry) => sum + entry.count, 0);
  if (tracked === 0) return null;
  const topGenre = taste.genres[0]?.count ?? 0;
  return (
    <GlassCard style={styles.taste}>
      <Text style={styles.cardTitle}>{t('profile.taste.title').toUpperCase()}</Text>
      <View style={styles.tasteBlock}>
        <Text style={[type.eyebrow, text.dim]}>{t('profile.taste.kinds')}</Text>
        <View style={styles.mixBar}>
          {taste.kinds.map((entry) => (
            <View
              key={entry.kind}
              style={[
                styles.mixSegment,
                { flexGrow: entry.count, backgroundColor: KIND_COLORS[entry.kind] },
              ]}
            />
          ))}
        </View>
        <View style={styles.legend}>
          {taste.kinds.map((entry) => (
            <View key={entry.kind} style={styles.legendItem}>
              <KindIcon kind={entry.kind} />
              <Text style={[type.eyebrow, text.muted, styles.shrink]} numberOfLines={1}>
                {labels.kind(entry.kind).toUpperCase()}{' '}
                <Text style={text.fg}>{Math.round((entry.count / tracked) * 100)}%</Text>
              </Text>
            </View>
          ))}
        </View>
      </View>
      {taste.genres.length > 0 ? (
        <View style={styles.genres}>
          <Text style={[type.eyebrow, text.dim]}>{t('profile.taste.genres')}</Text>
          {taste.genres.map((genre) => (
            <View key={genre.name} style={styles.genreRow}>
              <Text style={[styles.genreName, text.fg]} numberOfLines={1}>
                {genre.name}
              </Text>
              <View style={styles.genreTrack}>
                <View
                  style={[
                    styles.genreFill,
                    { width: `${Math.round((genre.count / topGenre) * 100)}%` },
                  ]}
                />
              </View>
              <Text style={[type.eyebrow, text.muted, styles.genreCount]}>{genre.count}</Text>
            </View>
          ))}
        </View>
      ) : null}
    </GlassCard>
  );
}

const styles = StyleSheet.create({
  identity: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md + 2,
  },
  identityText: {
    flex: 1,
    gap: space.xs,
  },
  name: {
    fontFamily: font.display,
    fontSize: 28,
    lineHeight: displayLine(28),
    color: color.fg,
  },
  strip: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  stripCell: {
    flexBasis: '46%',
    flexGrow: 1,
    borderRadius: radius.cardSm,
    borderWidth: stroke,
    padding: space.lg,
    gap: 6,
  },
  valueRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.sm,
  },
  stripValue: { ...type.title, flexShrink: 1, color: color.fg },
  stripLabel: { ...type.bodySm, fontFamily: font.bodyMedium, color: color.muted },
  section: {
    gap: space.md,
  },
  sectionLink: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    minHeight: layout.touchTarget,
  },
  bleed: {
    marginHorizontal: -layout.gutter,
    flexGrow: 0,
  },
  tabs: {
    paddingHorizontal: space.md,
    marginBottom: space.md,
    borderBottomWidth: stroke,
    borderBottomColor: surface.divider,
    flexGrow: 1,
  },
  tab: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs + 2,
    minHeight: 46,
    paddingHorizontal: space.sm + 2,
  },
  tabLine: {
    position: 'absolute',
    left: space.sm + 1,
    right: space.sm + 1,
    bottom: 0,
    height: 2,
    borderRadius: 2,
  },
  favRow: {
    gap: space.md,
    paddingHorizontal: layout.gutter,
  },
  favEyebrow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs + 1,
    width: 96,
    marginTop: space.sm,
  },
  nowList: {
    gap: space.sm + 2,
  },
  nowRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingVertical: space.sm + 1,
    paddingLeft: space.sm + 1,
    paddingRight: space.md + 2,
    borderRadius: radius.cardSm - 2,
    borderWidth: stroke,
    borderColor: surface.glassBorder,
    backgroundColor: surface.glass,
  },
  nowCover: {
    borderRadius: radius.thumb,
  },
  nowText: {
    flex: 1,
    minWidth: 0,
    gap: space.xs,
  },
  nowMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs + 2,
  },
  shrink: {
    flexShrink: 1,
  },
  track: {
    height: 3,
    marginTop: 2,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(255,255,255,0.10)',
    overflow: 'hidden',
  },
  fill: {
    height: '100%',
    borderRadius: radius.pill,
  },
  taste: {
    paddingVertical: space.lg,
    paddingHorizontal: space.lg + 2,
    gap: space.lg,
  },
  cardTitle: {
    fontFamily: font.display,
    fontSize: 20,
    lineHeight: displayLine(20),
    color: color.fg,
  },
  tasteBlock: {
    gap: space.sm + 2,
  },
  mixBar: {
    flexDirection: 'row',
    gap: 2,
    height: 10,
  },
  mixSegment: {
    flexBasis: 0,
    minWidth: 4,
    borderRadius: 3,
  },
  legend: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    rowGap: space.xs + 2,
  },
  legendItem: {
    width: '33.33%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs + 1,
    paddingRight: space.sm,
  },
  genres: {
    gap: space.sm + 1,
  },
  genreRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm + 2,
  },
  genreName: {
    width: 112,
    fontFamily: font.bodySemibold,
    fontSize: 14,
    lineHeight: 18,
  },
  genreTrack: {
    flex: 1,
    height: 4,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(255,255,255,0.08)',
    overflow: 'hidden',
  },
  genreFill: {
    height: '100%',
    borderRadius: radius.pill,
    backgroundColor: color.pink,
  },
  genreCount: {
    width: 24,
    textAlign: 'right',
  },
});

import { nextUpTrophies, recentTrophies, useTrophyCabinet } from '@trackt/client';
import { useTranslation } from 'react-i18next';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { PageScroll, PageTitle, QueryState } from '../../../src/components/Page';
import { Touchable } from '../../../src/components/Touchable';
import { Shelf } from '../../../src/components/trophies/Shelf';
import { TrophySummary } from '../../../src/components/trophies/Summary';
import { color, space, surface, radius } from '../../../src/theme/tokens';
import { font, type } from '../../../src/theme/typography';
import { Icon } from '../../../src/components/Icon';

const filters = ['all', 'earned', 'remaining'] as const;

/** The cabinet (`Mobile Trophies.dc.html` — TROPHIES · CABINET), pushed from Profile. */
export default function TrophiesScreen() {
  const [filter, setFilter] = useState<(typeof filters)[number]>('all');
  const { t } = useTranslation();
  const { data, dataUpdatedAt, isPending, isError } = useTrophyCabinet();

  return (
    <PageScroll title={t('trophies.title')}>
      <View style={styles.titleRow}>
        <PageTitle
          title={t('trophies.title')}
          count={
            data
              ? t('trophies.unlockedOfShort', { unlocked: data.unlocked, total: data.total })
              : undefined
          }
        />
        <Touchable href="/trophies/leaderboard" style={styles.link}>
          <View style={styles.linkRow}>
            <Text style={styles.linkText}>{t('trophies.leaderboard.open')}</Text>
            <Icon name="arrow-right" color={color.pinkInk} size={13} />
          </View>
        </Touchable>
      </View>
      <QueryState
        query={{ data, isPending, isError, dataUpdatedAt }}
        error={{ title: t('trophies.title'), body: t('trophies.loadError') }}
      >
        {(cabinet) => {
          const earned = recentTrophies(cabinet, cabinet.total);
          const remaining = nextUpTrophies(cabinet, cabinet.total);
          const groups = { all: [...earned, ...remaining], earned, remaining };
          const near = (
            earned.length
              ? remaining.filter((item) => item.progress > 0)
              : remaining.filter((item) => item.target === 1)
          ).slice(0, 3);
          return (
            <View style={styles.body}>
              <TrophySummary cabinet={cabinet} />
              {near.length ? (
                <>
                  <Text style={[type.section, styles.h2]}>
                    {t(earned.length ? 'trophies.near' : 'trophies.next.title').toUpperCase()}
                  </Text>
                  <Shelf trophies={near} columns={3} />
                </>
              ) : null}
              <Text style={[type.section, styles.h2]}>
                {t('trophies.collection').toUpperCase()}
              </Text>
              <View style={styles.section}>
                {filters.map((key) => (
                  <Pressable
                    key={key}
                    accessibilityRole="button"
                    accessibilityState={{ selected: filter === key }}
                    style={[styles.filter, filter === key && styles.selected]}
                    onPress={() => setFilter(key)}
                  >
                    <Text style={[type.button, { color: key === filter ? color.fg : color.muted }]}>
                      {t(`trophies.${key}`)} · {groups[key].length}
                    </Text>
                  </Pressable>
                ))}
              </View>
              {groups[filter].length ? (
                <Shelf trophies={groups[filter]} columns={3} />
              ) : (
                <Text style={[type.bodySm, { color: color.muted }]}>
                  {t(filter === 'earned' ? 'trophies.recent.empty' : 'trophies.next.empty')}
                </Text>
              )}
            </View>
          );
        }}
      </QueryState>
    </PageScroll>
  );
}

const styles = StyleSheet.create({
  titleRow: { gap: space.xs },
  link: { alignSelf: 'flex-end', minHeight: 44, justifyContent: 'center' },
  linkRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  linkText: { fontFamily: font.label, fontSize: 11, letterSpacing: 0.88, color: color.pinkInk },
  body: { gap: space.lg },
  section: { flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
  filter: {
    minHeight: 44,
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
    borderRadius: radius.cover,
  },
  selected: { backgroundColor: surface.glassBorder },
  h2: { color: color.fg },
});

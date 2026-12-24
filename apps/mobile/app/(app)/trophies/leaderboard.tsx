import { useLeaderboard } from '@trackt/client';
import type { LeaderboardPeriod } from '@trackt/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { FilterBar } from '../../../src/components/FilterBar';
import { FilterSlab, SlabRow } from '../../../src/components/FilterSlab';
import { EmptyState, Loading, PageScroll, PageTitle } from '../../../src/components/Page';
import { BoardRows, Chase, Podium } from '../../../src/components/trophies/Leaderboard';
import { space } from '../../../src/theme/tokens';

const PERIODS: LeaderboardPeriod[] = ['week', 'month', 'all'];

export default function LeaderboardScreen() {
  const { t } = useTranslation();
  const [period, setPeriod] = useState<LeaderboardPeriod>('month');
  const { data, isError } = useLeaderboard(period);
  const board = data?.period === period ? data : undefined;
  const lonely = board?.population === 1;

  return (
    <PageScroll title={t('trophies.leaderboard.title')}>
      <PageTitle title={t('trophies.leaderboard.title')} />
      <FilterSlab>
        <SlabRow>
          <FilterBar
            variant="slab"
            filters={[
              {
                key: 'period',
                icon: 'clock',
                caption: t('trophies.leaderboard.period'),
                label: t(`trophies.leaderboard.${period}`),
                rows: PERIODS.map((p) => ({
                  key: p,
                  label: t(`trophies.leaderboard.${p}`),
                  selected: p === period,
                })),
                onSelect: (key) => setPeriod(key as LeaderboardPeriod),
              },
            ]}
          />
        </SlabRow>
      </FilterSlab>

      <View style={styles.body}>
        {!board ? (
          isError ? (
            <EmptyState title={t('trophies.leaderboard.title')} body={t('trophies.loadError')} />
          ) : (
            <Loading />
          )
        ) : lonely ? (
          <EmptyState
            title={t('trophies.leaderboard.title')}
            body={t('trophies.leaderboard.noFriends')}
          />
        ) : (
          <>
            <Podium board={board} />
            <Chase board={board} />
            <BoardRows board={board} />
          </>
        )}
      </View>
    </PageScroll>
  );
}

const styles = StyleSheet.create({
  body: { gap: space.lg, marginTop: space.lg },
});

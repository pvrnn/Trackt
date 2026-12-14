import { FlashList } from '@shopify/flash-list';
import DateTimePicker from '@react-native-community/datetimepicker';
import { dateToIso, isoToDate } from '../../../src/lib/dates';
import { useOptionalSession } from '../../../src/lib/session';
import { todayIso, useLibraryNews, useNewsFeed } from '@trackt/client';
import type { MediaKind } from '@trackt/shared';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FilterBar } from '../../../src/components/FilterBar';
import { FilterSlab, KindDock } from '../../../src/components/FilterSlab';
import { NewsRow } from '../../../src/components/NewsRow';
import {
  EmptyState,
  Loading,
  OfflineFallback,
  PageFrame,
  PageTitle,
  StaleNotice,
  pullToRefresh,
  useTabContentInset,
} from '../../../src/components/Page';
import {
  WINDOWS,
  useWindowCounts,
  storyCount,
  windowStart,
  type WindowKey,
} from '../../../src/lib/news-filters';
import { color, gutter, layout, space, text, surface, radius } from '../../../src/theme/tokens';
import { type } from '../../../src/theme/typography';

/**
 * The news feed (`GET /news`, ADR-0005) — one column, not the four-column
 * masonry of `News.dc.html`: two columns of 171pt cards leave no room for a
 * headline. Keyset pages append as you reach the end, so there is no page count
 * to render and no way back.
 */
export default function NewsTab() {
  /** Undefined is every kind: the dock's ring, as on Discover. */
  const [kind, setKind] = useState<MediaKind | undefined>(undefined);
  const kinds = useMemo(() => (kind ? [kind] : []), [kind]);
  const [window, setWindow] = useState<WindowKey | 'custom'>('all');
  const [range, setRange] = useState<{ from?: string; to?: string }>({});
  const [picking, setPicking] = useState<'from' | 'to' | null>(null);
  const [show, setShow] = useState<'all' | 'library'>('all');
  const { user } = useOptionalSession();
  const libraryOnly = Boolean(user) && show === 'library';
  const { t } = useTranslation();
  const bottomInset = useTabContentInset();
  const insets = useSafeAreaInsets();

  const days = WINDOWS.find((entry) => entry.key === window)?.days;
  const from = window === 'custom' ? range.from : days == null ? undefined : windowStart(days);
  const to = window === 'custom' ? range.to : undefined;
  const feed = useNewsFeed({ kinds, from, to });
  const library = useLibraryNews(kind, from, to);
  const stories = user ? library.articles : [];
  const ids = new Set(stories.map((article) => article.id));
  const articles = libraryOnly
    ? stories
    : [...stories, ...feed.articles.filter((article) => !ids.has(article.id))];
  const hasMore = !libraryOnly && feed.hasMore;
  const isLoading = libraryOnly ? library.isLoading : feed.isLoading;
  const isError = libraryOnly ? library.isError : feed.isError;
  const windowCounts = useWindowCounts(kinds);
  const selectWindow = (key: string) => {
    setWindow(key as WindowKey | 'custom');
    setPicking(null);
    setRange({});
  };
  return (
    <PageFrame fadeOnFocus>
      <FlashList
        data={articles}
        keyExtractor={(article) => article.id}
        contentContainerStyle={{ paddingBottom: bottomInset }}
        refreshControl={pullToRefresh(feed.isRefreshing, () => {
          feed.refresh();
          if (user) library.refresh();
        })}
        onEndReachedThreshold={0.6}
        onEndReached={() => {
          if (hasMore) feed.loadMore();
        }}
        ListHeaderComponent={
          <View style={{ paddingTop: insets.top + space.lg }}>
            <View style={gutter}>
              <PageTitle
                title={t('news.title')}
                count={isLoading ? undefined : storyCount(articles.length, hasMore)}
              />
              <StaleNotice updatedAt={feed.updatedAt} />
            </View>
            <FilterSlab style={styles.slab}>
              <KindDock
                kind={kind}
                onKind={setKind}
                counts={libraryOnly ? undefined : feed.facets?.kinds}
                first
              />
            </FilterSlab>
            <FilterBar
              variant="columns"
              filters={[
                ...(user
                  ? [
                      {
                        key: 'show',
                        icon: 'list' as const,
                        caption: t('news.show.label'),
                        label: t(`news.show.${show}`),
                        rows: (['all', 'library'] as const).map((key) => ({
                          key,
                          label: t(`news.show.${key}`),
                          selected: show === key,
                        })),
                        onSelect: (key: string) => setShow(key === 'library' ? 'library' : 'all'),
                      },
                    ]
                  : []),
                {
                  key: 'when',
                  icon: 'calendar',
                  caption: t('news.when.label'),
                  label: t(`news.when.${window}`),
                  rows: [
                    ...WINDOWS.map((entry) => ({
                      key: entry.key,
                      label: t(entry.labelKey),
                      ...(!libraryOnly ? { count: windowCounts[entry.key] } : {}),
                      selected: entry.key === window,
                    })),
                    { key: 'custom', label: t('news.when.custom'), selected: window === 'custom' },
                  ],
                  onSelect: selectWindow,
                },
              ]}
            />
            {window === 'custom' ? (
              <View style={styles.dates}>
                {(['from', 'to'] as const).map((field) => (
                  <Pressable
                    key={field}
                    accessibilityRole="button"
                    onPress={() => setPicking(picking === field ? null : field)}
                    style={styles.date}
                  >
                    <Text style={[type.tabLabel, text.dim]}>{t(`news.${field}`)}</Text>
                    <Text style={[type.bodySm, text.fg]}>{range[field] ?? '—'}</Text>
                  </Pressable>
                ))}
                <Pressable
                  style={styles.clear}
                  accessibilityRole="button"
                  onPress={() => selectWindow('all')}
                >
                  <Text style={[type.tabLabel, text.pinkInk]}>{t('news.clear')}</Text>
                </Pressable>
              </View>
            ) : null}
            {picking ? (
              <DateTimePicker
                key={picking}
                mode="date"
                display={Platform.OS === 'ios' ? 'spinner' : 'default'}
                themeVariant="dark"
                value={isoToDate(range[picking] ?? range.to ?? todayIso())}
                minimumDate={picking === 'to' && range.from ? isoToDate(range.from) : undefined}
                maximumDate={isoToDate(picking === 'from' && range.to ? range.to : todayIso())}
                onChange={(event, date) => {
                  if (Platform.OS !== 'ios' || event.type === 'dismissed') setPicking(null);
                  if (date && event.type === 'set')
                    setRange({ ...range, [picking]: dateToIso(date) });
                }}
              />
            ) : null}
            <View style={styles.gap} />
          </View>
        }
        ListEmptyComponent={
          <View style={gutter}>
            {isLoading ? (
              <OfflineFallback>
                <Loading />
              </OfflineFallback>
            ) : isError ? (
              <EmptyState title={t('news.offlineTitle')} body={t('news.offlineBody')} />
            ) : (
              <EmptyState
                title={t('news.empty.title')}
                body={
                  libraryOnly
                    ? t('news.empty.library')
                    : kinds.length > 0 || window !== 'all'
                      ? t('news.empty.filtered')
                      : t('news.empty.unfiltered')
                }
              />
            )}
          </View>
        }
        ListFooterComponent={
          !libraryOnly && feed.isLoadingMore ? (
            <ActivityIndicator color={color.pink} style={styles.footer} />
          ) : articles.length > 0 && !hasMore ? (
            <Text style={[type.eyebrow, text.dim, styles.end]}>{t('news.endOfFeed')}</Text>
          ) : null
        }
        renderItem={({ item, index }) => (
          <View>
            {stories.length && (index === 0 || index === stories.length) ? (
              <Text style={[type.section, text.fg, styles.heading]}>
                {t(index === 0 ? 'news.library.title' : 'news.latest').toUpperCase()}
              </Text>
            ) : null}
            <NewsRow article={item} />
          </View>
        )}
      />
    </PageFrame>
  );
}

const styles = StyleSheet.create({
  slab: {
    marginTop: space.md,
    marginBottom: space.sm,
    marginHorizontal: layout.gutter,
  },
  gap: { height: space.lg },
  heading: { marginHorizontal: layout.gutter, marginBottom: space.md },
  dates: {
    flexDirection: 'row',
    marginHorizontal: layout.gutter,
    gap: space.sm,
    marginTop: space.sm,
  },
  date: { flex: 1, backgroundColor: surface.glass, borderRadius: radius.cover, padding: space.sm },
  clear: { justifyContent: 'center', minWidth: layout.touchTarget, alignItems: 'center' },
  footer: {
    paddingVertical: space.xl,
  },
  end: {
    textAlign: 'center',
    paddingVertical: space.xl,
  },
});

import { ArrowRight } from 'lucide-react';
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { MEDIA_KINDS, type MediaKind, type NewsArticleSummary } from '@trackt/shared';
import { AppNav } from '../components/layout/AppNav';
import { AuraBackground } from '../components/layout/AuraBackground';
import { MarketingNav } from '../components/layout/MarketingNav';
import { NewsCard, NewsCardSkeleton } from '../components/news/NewsCard';
import { DatePicker } from '../components/ui/DatePicker';
import { FilterBar, FilterCell, KindStrip } from '../components/ui/FilterBar';
import { Masonry } from '../components/ui/Masonry';
import { SkeletonRegion } from '../components/ui/Skeleton';
import { useOptionalSession } from '../lib/auth-client';
import { useLibraryNews, useNewsFeed } from '@trackt/client';
import { useLoadMoreSentinel } from '../lib/use-load-more-sentinel';
import { InlineIcon } from '../components/ui/InlineIcon';

export interface NewsSearchParams {
  kind?: MediaKind;
  from?: string;
  to?: string;
  /** `library` narrows the page to stories about titles the viewer tracks. */
  show?: 'library';
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function asDate(value: unknown): string | undefined {
  return typeof value === 'string' && ISO_DATE.test(value) ? value : undefined;
}

export const Route = createFileRoute('/news')({
  head: ({ match }) => ({ meta: [{ title: match.context.i18n.t('meta.news') }] }),
  validateSearch: (search: Record<string, unknown>): NewsSearchParams => ({
    kind: MEDIA_KINDS.includes(search.kind as MediaKind) ? (search.kind as MediaKind) : undefined,
    from: asDate(search.from),
    to: asDate(search.to),
    show: search.show === 'library' ? 'library' : undefined,
  }),
  component: NewsPage,
});

/** WHEN's relative ranges, resolved against today. */
const RANGES = [
  { value: 'today', days: 0 },
  { value: 'week', days: 7 },
  { value: 'month', days: 30 },
] as const;

const PAGE_SIZE = 12;
const SKELETON_CARDS = Array.from({ length: 8 }, (_, index) => String(index));

/** Pre-measurement height: the cover, the meta row and padding, then wrapped text. */
function estimateCardHeight(article: NewsArticleSummary): number {
  const title = Math.ceil(article.title.length / 32) * 20;
  const dek = article.dek ? 8 + Math.ceil(article.dek.length / 42) * 20 : 0;
  return 180 + 88 + title + dek;
}

function isoDaysAgo(days: number): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString().slice(0, 10);
}

function NewsPage() {
  const navigate = useNavigate({ from: Route.fullPath });
  const { t } = useTranslation();
  const { kind, from, to, show } = Route.useSearch();
  const { isPending, navUser } = useOptionalSession();
  const feed = useNewsFeed({ kinds: kind ? [kind] : undefined, from, to, limit: PAGE_SIZE });
  const tracked = useLibraryNews(kind, from, to);
  const library = navUser ? tracked.articles : [];
  const libraryOnly = Boolean(navUser) && show === 'library';
  const libraryIdSet = new Set(library.map((article) => article.id));

  const latest = feed.articles.filter((article) => !libraryIdSet.has(article.id));
  const sentinel = useRef<HTMLDivElement>(null);
  useLoadMoreSentinel(
    sentinel,
    !isPending && !libraryOnly && feed.hasMore && !feed.isError && !feed.isRefreshing,
    `${feed.articles.length}:${feed.isLoadingMore}`,
    feed.loadMore,
  );

  const setSearch = (patch: Partial<NewsSearchParams>) => {
    navigate({ search: (previous) => ({ ...previous, ...patch }) });
  };

  const preset = RANGES.find((range) => from === isoDaysAgo(range.days) && !to);
  // CUSTOM is a choice before it is a pair of dates, so it needs to survive
  // being picked with neither date set yet.
  const [customPicked, setCustomPicked] = useState(false);
  const when = preset ? preset.value : from || to || customPicked ? 'custom' : 'all';
  const whenItems = [
    { value: 'all', label: t('news.when.all') },
    ...RANGES.map((range) => ({ value: range.value, label: t(`news.when.${range.value}`) })),
    { value: 'custom', label: t('news.when.custom') },
  ];
  const onWhen = (value: string) => {
    const range = RANGES.find((r) => r.value === value);
    setCustomPicked(value === 'custom');
    if (value === 'custom') return;
    setSearch({ from: range ? isoDaysAgo(range.days) : undefined, to: undefined });
  };
  const filtered = Boolean(kind || from || to);

  // The session only decides which nav renders: news is public, so the page
  // never waits on it beyond the first paint.
  if (isPending) return <div className="min-h-screen bg-ink" />;

  return (
    <div className="min-h-screen bg-ink text-fg">
      <AuraBackground variant="app" />
      <div className="relative">
        {navUser ? <AppNav user={navUser} /> : <MarketingNav />}
        <main className="mx-auto flex max-w-[1360px] flex-col gap-7 px-4 pt-12 pb-20 sm:px-10">
          <h1 className="font-heading text-[64px] leading-none uppercase">{t('news.title')}</h1>

          <div className="flex flex-col gap-2.5">
            <FilterBar>
              <KindStrip
                value={kind}
                counts={libraryOnly ? undefined : feed.facets?.kinds}
                total={feed.facets?.anyKind}
                onChange={(next) => setSearch({ kind: next })}
              />
              {navUser && (
                <FilterCell
                  label={t('news.show.label')}
                  items={[
                    { value: 'all', label: t('news.show.all') },
                    { value: 'library', label: t('news.show.library') },
                  ]}
                  value={libraryOnly ? 'library' : 'all'}
                  onChange={(value) =>
                    setSearch({ show: value === 'library' ? 'library' : undefined })
                  }
                />
              )}
              <FilterCell
                label={t('news.when.label')}
                items={whenItems}
                value={when}
                onChange={onWhen}
              />
            </FilterBar>
            {when === 'custom' && (
              <FilterBar>
                <div className="fcell">
                  <DatePicker
                    variant="cell"
                    label={t('news.from')}
                    value={from ?? ''}
                    onChange={(value) => setSearch({ from: value || undefined })}
                  />
                </div>
                <div className="fcell">
                  <DatePicker
                    variant="cell"
                    label={t('news.to')}
                    value={to ?? ''}
                    onChange={(value) => setSearch({ to: value || undefined })}
                  />
                </div>
                <div className="fcell justify-center">
                  <button
                    type="button"
                    onClick={() => {
                      setCustomPicked(false);
                      setSearch({ from: undefined, to: undefined });
                    }}
                    className="cursor-pointer font-label text-[11px] font-bold tracking-label text-pink hover:brightness-115"
                  >
                    {t('news.clearRange')}
                  </button>
                </div>
              </FilterBar>
            )}
          </div>

          {/* What the viewer already tracks leads; its position says so, not a
              louder card. */}
          {library.length > 0 && (
            <section aria-labelledby="news-library" className="flex flex-col gap-4">
              <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
                <h2 id="news-library" className="font-heading text-[32px] uppercase">
                  {t('news.library.title')}
                </h2>
                <span className="font-label text-xs font-semibold tracking-label text-dim">
                  {t('news.storyCount', { count: library.length })}
                </span>
              </div>
              <div className="grid grid-cols-1 items-start gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {library.map((article) => (
                  <NewsCard key={article.id} article={article} />
                ))}
              </div>
            </section>
          )}

          {libraryOnly ? (
            tracked.isLoading ? (
              <SkeletonRegion className="grid grid-cols-1 items-start gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {Array.from({ length: 3 }, (_, index) => (
                  <NewsCardSkeleton key={index} />
                ))}
              </SkeletonRegion>
            ) : (
              library.length === 0 && <EmptyFeed filtered={filtered} library />
            )
          ) : (
            <section className="flex flex-col gap-4">
              <h2 className="font-heading text-[32px] uppercase">{t('news.latest')}</h2>
              {feed.isLoading ? (
                <SkeletonRegion label={t('news.loadingFeed')}>
                  <Masonry items={SKELETON_CARDS} itemKey={(id) => id} estimate={() => 330}>
                    {() => <NewsCardSkeleton />}
                  </Masonry>
                </SkeletonRegion>
              ) : latest.length ? (
                <Masonry
                  items={latest}
                  itemKey={(article) => article.id}
                  estimate={estimateCardHeight}
                >
                  {(article) => <NewsCard article={article} />}
                </Masonry>
              ) : !feed.isError && !feed.hasMore && !library.length ? (
                <EmptyFeed filtered={filtered} />
              ) : null}
              {feed.isError ? (
                <p role="alert" className="text-sm text-red-400">
                  {t('news.feedError')}{' '}
                  <button
                    type="button"
                    className="cursor-pointer underline"
                    onClick={feed.hasMore ? feed.loadMore : feed.refresh}
                  >
                    {t('news.retry')}
                  </button>
                </p>
              ) : (
                <>
                  <div ref={sentinel} aria-hidden="true" className="h-px" />
                  <p
                    role="status"
                    className="min-h-5 text-center font-label text-xs tracking-label text-dim"
                  >
                    {feed.isLoadingMore ? t('news.loadingMore') : ''}
                  </p>
                </>
              )}
            </section>
          )}
        </main>
      </div>
    </div>
  );
}

/**
 * The empty state carries real information: an unfiltered empty feed usually
 * means this instance has no catalog configured or the catalog has published
 * nothing yet, which is a very different thing from an over-narrow filter.
 */
function EmptyFeed({ filtered, library = false }: { filtered: boolean; library?: boolean }) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col items-center gap-2 rounded-card border border-dashed border-white/20 bg-glass px-8 py-10 text-center">
      <p className="font-heading text-[32px] text-faint uppercase">{t('news.empty.title')}</p>
      <p className="max-w-[420px] text-sm text-muted">
        {library
          ? t('news.empty.library')
          : filtered
            ? t('news.empty.filtered')
            : t('news.empty.unfiltered')}
      </p>
      <Link
        to="/search"
        className="tap-area mt-2 inline-flex items-center gap-1.5 font-label text-xs font-semibold tracking-label text-pink hover:brightness-115"
      >
        {t('news.empty.browse')}
        <InlineIcon icon={ArrowRight} />
      </Link>
    </div>
  );
}

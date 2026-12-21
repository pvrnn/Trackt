import { createFileRoute, Link } from '@tanstack/react-router';
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Star } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  HISTORY_PAGE_LIMIT,
  LibraryQuerySchema,
  LOG_STATUSES,
  LIBRARY_SORTS,
  type LibraryQuery,
  type LibraryPage as LibraryData,
} from '@trackt/shared';
import { useLibrary, coverGradient } from '@trackt/client';
import { LibraryColumns, useLibraryPreferences } from '../components/history/LibraryColumns';
import { AppNav } from '../components/layout/AppNav';
import { AuraBackground } from '../components/layout/AuraBackground';
import { KindStrip, FilterCell } from '../components/ui/FilterBar';
import { KindDot } from '../components/ui/KindDot';
import { Bone } from '../components/ui/Skeleton';
import { useAuthedPage } from '../lib/auth-client';
import { useLabels } from '../lib/labels';
import { useFormat } from '../lib/format';

export const Route = createFileRoute('/library')({
  head: ({ match }) => ({
    meta: [{ title: match.context.i18n.t('history.library.title') + ' · Trackt' }],
  }),
  validateSearch: (raw: Record<string, unknown>): Partial<LibraryQuery> => {
    const parsed = LibraryQuerySchema.safeParse(raw);
    if (!parsed.success) return {};
    const { sort, direction, ...rest } = parsed.data;
    return raw.sort === undefined ? rest : { ...rest, sort, direction };
  },
  component: LibraryPage,
});

const control =
  'inline-flex min-h-10 cursor-pointer items-center justify-center gap-2 rounded-cover squircle border border-glass-border px-3 text-sm font-semibold transition-colors hover:bg-white/10 disabled:cursor-default disabled:opacity-40';
const widths = {
  name: 'minmax(15rem,1fr)',
  kind: '8rem',
  status: '9rem',
  added: '9rem',
  started: '8rem',
  finished: '8rem',
  score: '7rem',
};

function LibraryPage() {
  const { session, navUser, isPending } = useAuthedPage();
  if (isPending || !navUser || !session) return <div className="min-h-screen bg-ink" />;
  return <LibraryContent key={session.user.id} userId={session.user.id} navUser={navUser} />;
}
function LibraryContent({
  userId,
  navUser,
}: {
  userId: string;
  navUser: NonNullable<ReturnType<typeof useAuthedPage>['navUser']>;
}) {
  const { t } = useTranslation();
  const { prefs, save, failed } = useLibraryPreferences(userId);
  const { columns } = prefs;
  const layout = { gridTemplateColumns: columns.map((c) => widths[c]).join(' ') };
  const labels = useLabels();
  const format = useFormat();
  const navigate = Route.useNavigate();
  const search = Route.useSearch();
  const filters = LibraryQuerySchema.parse({
    ...search,
    sort: search.sort ?? prefs.sort,
    direction: search.direction ?? prefs.direction,
  });
  const { kind, status, sort, direction, dates, page } = filters;
  const { data, isError, refetch } = useLibrary(filters, userId);
  const pages = Math.max(1, Math.ceil((data?.total ?? 0) / HISTORY_PAGE_LIMIT));
  function change(patch: Partial<LibraryQuery>) {
    if (patch.direction || patch.sort)
      save({ sort: patch.sort ?? sort, direction: patch.direction ?? direction });
    void navigate({ search: { ...filters, page: 1, ...patch } });
  }
  function sortBy(column: LibraryQuery['sort']) {
    change({
      sort: column,
      direction:
        column === sort
          ? direction === 'asc'
            ? 'desc'
            : 'asc'
          : ['name', 'kind', 'status'].includes(column)
            ? 'asc'
            : 'desc',
    });
  }
  const asc = direction === 'asc';
  const orderLabel =
    sort === 'added'
      ? t(asc ? 'history.library.oldest' : 'history.library.newest')
      : sort === 'score'
        ? t(asc ? 'history.library.lowest' : 'history.library.highest')
        : t('history.library.reverse');
  const dateFormat = new Intl.DateTimeFormat(format.locale, { dateStyle: 'medium' });
  const logDate = new Intl.DateTimeFormat(format.locale, { dateStyle: 'medium', timeZone: 'UTC' });
  function cell(entry: LibraryData['entries'][number], column: LibraryQuery['sort']) {
    switch (column) {
      case 'kind':
        return <KindDot kind={entry.kind} showLabel />;
      case 'status':
        return labels.status(entry.status);
      case 'added':
        return dateFormat.format(new Date(entry.addedAt));
      case 'started':
        return entry.startedAt ? logDate.format(new Date(entry.startedAt)) : '—';
      case 'finished':
        return entry.finishedAt ? logDate.format(new Date(entry.finishedAt)) : '—';
      case 'score':
        return entry.score === null ? (
          '—'
        ) : (
          <span className="inline-flex items-center gap-1 font-bold text-fg">
            <Star aria-hidden size={14} className="fill-gold text-gold" />
            {format.score(entry.score)}
          </span>
        );
      case 'name':
        return (
          <div className="flex min-w-0 items-center gap-3">
            <span
              className="h-14 w-10 shrink-0 overflow-hidden rounded-thumb squircle"
              style={{ background: coverGradient(entry.kind, entry.title) }}
            >
              {entry.coverUrl && (
                <img
                  alt=""
                  width={40}
                  height={56}
                  loading="lazy"
                  className="size-full object-cover"
                  src={entry.coverUrl}
                />
              )}
            </span>
            <div className="flex min-w-0 flex-col gap-1">
              <span className="line-clamp-2 font-semibold text-fg group-hover:text-pink-ink sm:text-base">
                {entry.title}
              </span>
              <div className="flex flex-wrap items-center gap-2">
                {!columns.includes('kind') && <KindDot kind={entry.kind} showLabel />}
                {!entry.startedAt && !entry.finishedAt && (
                  <span className="text-xs text-muted">{t('history.library.missing')}</span>
                )}
              </div>
            </div>
          </div>
        );
    }
  }
  return (
    <div className="min-h-screen bg-ink text-fg">
      <AuraBackground variant="app" />
      <div className="relative">
        <AppNav user={navUser} />
        <main className="mx-auto flex max-w-[1360px] flex-col gap-6 px-4 pt-10 pb-20 sm:px-10">
          <div className="flex flex-wrap items-end gap-4">
            <h1 className="font-heading text-5xl leading-none uppercase sm:text-[64px]">
              {t('history.library.title')}
            </h1>
            {data && (
              <span className="mb-1.5 text-prism font-label text-sm font-bold tracking-label">
                {t('history.titles', { count: data.total })}
              </span>
            )}
            <Link
              className="mb-1 ml-auto hidden text-sm font-semibold text-muted hover:text-pink sm:block"
              to="/users/$username"
              params={{ username: navUser.username }}
            >
              @{navUser.username}
            </Link>
            <LibraryColumns columns={columns} onChange={(columns) => save({ columns })} />
          </div>
          {failed && <p role="alert">{t('history.library.storageError')}</p>}
          <div className="fbar flex-col flex-nowrap">
            <KindStrip value={kind} onChange={(kind) => change({ kind })} />
            <div className="grid grid-cols-2 md:grid-cols-[1fr_1fr_1fr_auto] max-lg:[&_.fcell-chev]:right-2 max-lg:[&_.fcell-select]:flex-col max-lg:[&_.fcell-select]:items-start max-lg:[&_.fcell-select]:gap-1 max-lg:[&_.fcell-select]:py-2 max-lg:[&_.fcell-select]:pr-6 max-lg:[&_.fcell-select]:pl-3 max-lg:[&_.fcell-select>*]:max-w-full">
              <FilterCell
                label={t('history.filters.status')}
                value={status ?? ''}
                items={[
                  { value: '', label: t('history.filters.allStatuses') },
                  ...LOG_STATUSES.map((value) => ({ value, label: labels.status(value) })),
                ]}
                onChange={(value) => change({ status: LOG_STATUSES.find((s) => s === value) })}
              />
              <FilterCell
                label={t('history.library.dates')}
                value={dates ?? 'all'}
                items={[
                  { value: 'all', label: t('history.library.all') },
                  { value: 'missing', label: t('history.library.missing') },
                ]}
                onChange={(v) => change({ dates: v === 'missing' ? 'missing' : undefined })}
              />
              <FilterCell
                label={t('history.library.sort')}
                value={sort}
                items={LIBRARY_SORTS.map((value) => ({
                  value,
                  label: t(`history.library.${value}`),
                }))}
                onChange={(v) => sortBy(v as LibraryQuery['sort'])}
              />
              <button
                className="flex cursor-pointer items-center justify-center gap-2 px-4 text-xs font-semibold text-muted hover:bg-white/5 hover:text-pink sm:min-w-40"
                aria-label={t('history.library.reverse')}
                onClick={() => change({ direction: asc ? 'desc' : 'asc' })}
              >
                {asc ? <ArrowUp size={16} /> : <ArrowDown size={16} />}
                {orderLabel}
              </button>
            </div>
          </div>
          {isError ? (
            <div role="alert">
              {t('history.library.error')}{' '}
              <button className={control} onClick={() => void refetch()}>
                {t('history.library.retry')}
              </button>
            </div>
          ) : !data ? (
            <Bone className="h-72 rounded-card squircle" />
          ) : !data.entries.length ? (
            <div className="flex flex-col items-center gap-4 py-12">
              <h2 className="font-heading text-3xl">
                {t(
                  kind || status || dates || page > 1
                    ? 'history.empty.filteredTitle'
                    : 'history.empty.nothingTitle',
                )}
              </h2>
              {kind || status || dates || page > 1 ? (
                <button className={control} onClick={() => void navigate({ search: {} })}>
                  {t('history.library.clear')}
                </button>
              ) : (
                <Link to="/search" className={control}>
                  {t('history.empty.browse')}
                </Link>
              )}
            </div>
          ) : (
            <>
              <div className="overflow-x-auto rounded-card border border-glass-border bg-white/3 squircle">
                <div className="sm:min-w-min">
                  <div className="hidden items-center gap-3 bg-white/4 px-5 sm:grid" style={layout}>
                    {columns.map((column) => (
                      <button
                        key={column}
                        onClick={() => sortBy(column)}
                        className={
                          'flex min-h-11 cursor-pointer items-center gap-1 font-label text-[11px] font-bold tracking-label uppercase hover:text-pink-ink ' +
                          (sort === column ? 'text-pink-ink' : 'text-muted')
                        }
                      >
                        {t(`history.library.${column}`)}
                        {sort === column && (asc ? <ArrowUp size={14} /> : <ArrowDown size={14} />)}
                      </button>
                    ))}
                  </div>
                  <ul className="divide-y divide-white/8">
                    {data.entries.map((entry) => (
                      <li key={entry.id}>
                        <Link
                          to="/media/$slug"
                          params={{ slug: entry.slug }}
                          style={layout}
                          className="group flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5 text-sm text-muted tabular-nums hover:bg-white/5 focus-visible:ring-2 focus-visible:ring-pink focus-visible:ring-inset sm:grid sm:px-5"
                        >
                          {columns.map((column) => (
                            <div
                              key={column}
                              className={
                                column === 'name' ? 'min-w-0 basis-full' : 'max-sm:text-xs'
                              }
                            >
                              {column !== 'name' && (
                                <span className="mr-1 text-dim sm:hidden">
                                  {t(`history.library.${column}`)}
                                </span>
                              )}
                              {cell(entry, column)}
                            </div>
                          ))}
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
              {pages > 1 && (
                <div className="flex flex-wrap items-center justify-center gap-3 text-sm">
                  <button
                    className={control}
                    disabled={page === 1}
                    onClick={() => change({ page: page - 1 })}
                  >
                    <ChevronLeft size={16} />
                    {t('history.library.previous')}
                  </button>
                  <span>{t('history.library.page', { page, pages })}</span>
                  <button
                    className={control}
                    disabled={page >= pages}
                    onClick={() => change({ page: page + 1 })}
                  >
                    {t('history.library.next')}
                    <ChevronRight size={16} />
                  </button>
                </div>
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}

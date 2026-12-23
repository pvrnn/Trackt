import { ArrowRight } from 'lucide-react';
import { Link } from '@tanstack/react-router';
import clsx from 'clsx';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  PART_KIND_BY_MEDIA,
  type ActivityEntry,
  type InProgressEntry,
  type ProfileStats,
  type ProfileTaste,
} from '@trackt/shared';
import { coverGradient, relativeTime, useHistory } from '@trackt/client';
import { useViewerUsername } from '../../lib/auth-client';
import { useFormat } from '../../lib/format';
import type { HistorySearchParams } from '../../lib/history-search';
import { useLabels } from '../../lib/labels';
import { TimelineSkeleton } from '../history/HistorySkeleton';
import { HistoryTimeline } from '../history/HistoryTimeline';
import { kindDotClass } from '../ui/KindDot';
import { KindIcon } from '../ui/KindIcon';
import { InlineIcon } from '../ui/InlineIcon';

/**
 * The profile's body sections, shared by the own and the public profile.
 * `username` is the subject's handle on someone else's profile and absent on
 * your own, where reads go to `/me/*`.
 */

const linkClass = 'tap-area font-label text-xs font-bold tracking-[0.08em] text-pink hover:text-fg';

function HistoryLink({
  username,
  search,
  children,
}: {
  username: string | undefined;
  search: HistorySearchParams;
  children: ReactNode;
}) {
  const viewer = useViewerUsername();
  const subject = username ?? viewer;
  if (!subject) return null;
  return (
    <Link
      to="/users/$username/history"
      params={{ username: subject }}
      search={search}
      className={clsx(linkClass, 'inline-flex items-center gap-1.5')}
    >
      {children}
      <InlineIcon icon={ArrowRight} />
    </Link>
  );
}

export function SectionHeading({
  embedded,
  id,
  title,
  aside,
}: {
  embedded: boolean;
  id: string;
  title: string;
  aside?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <h2 id={id} className={embedded ? 'bento-title' : 'sr-only'}>
        {title}
      </h2>
      {aside}
    </div>
  );
}

export function RightNow({
  embedded,
  entries,
  total,
  username,
}: {
  embedded: boolean;
  entries: InProgressEntry[];
  total: number;
  username?: string;
}) {
  const { t } = useTranslation();
  const labels = useLabels();
  if (entries.length === 0) return null;
  return (
    <section aria-labelledby="right-now-heading" className="flex min-h-full flex-col gap-4">
      <SectionHeading
        embedded={embedded}
        id="right-now-heading"
        title={t('profile.rightNow.title')}
        aside={
          <>
            <span className="font-label text-xs font-semibold tracking-[0.08em] text-dim">
              {t('profile.rightNow.count', { shown: entries.length, count: total })}
            </span>
            <span className="flex-1" />
            <HistoryLink username={username} search={{ status: 'in_progress', year: 'all' }}>
              {t('profile.rightNow.all')}
            </HistoryLink>
          </>
        }
      />
      <ul className="grid grow grid-cols-[repeat(auto-fit,minmax(min(100%,220px),1fr))] gap-3">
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
            <li key={entry.id} className="min-w-0">
              <Link
                to="/media/$slug"
                params={{ slug: entry.slug }}
                className="flex h-full items-center gap-3.5 rounded-[calc(7px+1px+--spacing(2.5))] border border-glass-border bg-glass py-2.5 pr-4 pl-2.5 transition-colors squircle hover:border-pink/55"
              >
                <span
                  aria-hidden
                  className="h-[75px] w-[50px] shrink-0 rounded-[7px] bg-cover bg-center squircle"
                  style={
                    entry.coverUrl
                      ? { backgroundImage: `url(${entry.coverUrl})` }
                      : { background: coverGradient(entry.kind, entry.title) }
                  }
                />
                <span className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="flex items-center gap-1.5 font-label text-[10px] font-bold tracking-label text-dim uppercase">
                    <KindIcon kind={entry.kind} className="size-3 shrink-0" />
                    {labels.kindSingular(entry.kind)}
                  </span>
                  <span className="truncate text-[15px] font-bold">{entry.title}</span>
                  <span className="truncate text-[13px] text-muted">{where}</span>
                  {pct !== null ? (
                    <span
                      aria-hidden
                      className="mt-0.75 h-0.75 overflow-hidden rounded-full bg-white/10"
                    >
                      <span
                        className="block h-full rounded-full bg-prism"
                        style={{ width: `${Math.round(pct * 100)}%` }}
                      />
                    </span>
                  ) : (
                    <span aria-hidden className="mt-0.75 h-0.75" />
                  )}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** History's timeline, small: the most recent page, scrolled to today. */
export function ProfileTimeline({ username, fill }: { username?: string; fill?: boolean }) {
  const { t } = useTranslation();
  // One page of the largest size, not the whole history: the embed is a
  // glance, and OPEN IN HISTORY is the way further back.
  const history = useHistory({ username, limit: 200 });
  if (history.isLoading) return <TimelineSkeleton mini />;
  if (history.isError || history.entries.length === 0) return <p>{t('profile.bento.empty')}</p>;
  return (
    <section
      aria-labelledby="timeline-heading"
      className={clsx('flex min-w-0 flex-col gap-3', fill && 'relative h-full')}
    >
      <div
        className={clsx(
          'flex items-center justify-between gap-2',
          fill &&
            'pointer-events-none absolute inset-x-0 top-0 z-10 bg-linear-to-b from-[#1a1a2b]/80 to-transparent px-[min(5cqw,20px)] py-4 [&_a]:pointer-events-auto',
        )}
      >
        <h2 id="timeline-heading" className={fill ? 'bento-title' : 'sr-only'}>
          {t('profile.timeline.title')}
        </h2>
        <HistoryLink username={username} search={{}}>
          {t('profile.timeline.open')}
        </HistoryLink>
      </div>
      <HistoryTimeline entries={history.entries} mini fill={fill} />
    </section>
  );
}

export function RecentActivity({
  embedded,
  activity,
  emptyMessage,
  username,
}: {
  embedded: boolean;
  activity: ActivityEntry[];
  emptyMessage: string;
  username?: string;
}) {
  const { t } = useTranslation();
  const labels = useLabels();
  const verb = (entry: ActivityEntry) =>
    entry.verb === 'checked_in'
      ? labels.trackingVerb(entry.kind, 'past')
      : t(entry.verb === 'rated' ? 'profile.recent.rated' : 'profile.recent.marked');

  return (
    <section aria-labelledby="recent-heading" className="flex min-h-full flex-col gap-2">
      <SectionHeading
        embedded={embedded}
        id="recent-heading"
        title={t('profile.recent.title')}
        aside={
          <>
            <span className="flex-1" />
            <HistoryLink username={username} search={{}}>
              {t('profile.recent.fullHistory')}
            </HistoryLink>
          </>
        }
      />
      {activity.length > 0 ? (
        <ul className="flex flex-1 flex-col">
          {activity.map((entry, index) => (
            <li
              key={`${entry.verb}-${entry.slug}-${index}`}
              className="flex grow items-center gap-2.5 border-b border-white/10 py-1.5 last:border-0"
            >
              <KindIcon kind={entry.kind} className="size-4 shrink-0" />
              <p className="min-w-0 flex-1 text-[clamp(13px,3.8cqw,15px)] leading-snug text-muted">
                {verb(entry)}{' '}
                <Link
                  to="/media/$slug"
                  params={{ slug: entry.slug }}
                  className="font-semibold text-fg hover:text-pink"
                >
                  {entry.title}
                </Link>{' '}
                <span className="font-bold text-pink">{entry.detail}</span>
              </p>
              <span className="shrink-0 font-label text-[11px] font-semibold tracking-[0.08em] text-dim uppercase">
                {relativeTime(entry.at)}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted">{emptyMessage}</p>
      )}
    </section>
  );
}

const cardTitleClass = 'font-heading text-2xl uppercase';
const eyebrowClass = 'font-label text-[11px] font-bold tracking-[0.12em] text-dim';

export function TasteCard({
  embedded,
  taste,
  meanRating,
  emptyMessage,
}: {
  embedded: boolean;
  taste: ProfileTaste;
  meanRating: ProfileStats['meanRating'];
  emptyMessage: string;
}) {
  const { t } = useTranslation();
  const labels = useLabels();
  const format = useFormat();
  const tracked = taste.kinds.reduce((sum, entry) => sum + entry.count, 0);
  const topGenre = taste.genres[0]?.count ?? 0;
  const mix = taste.kinds.map((entry) => ({
    ...entry,
    pct: Math.round((entry.count / tracked) * 100),
  }));

  return (
    <section
      aria-labelledby="taste-heading"
      className="flex min-h-full flex-col gap-[clamp(6px,2.6cqh,14px)] [&_li]:leading-tight"
    >
      <h2 id="taste-heading" className={embedded ? 'bento-title' : 'sr-only'}>
        {t('profile.taste.title')}
      </h2>
      {tracked === 0 ? (
        <p className="text-sm text-muted">{emptyMessage}</p>
      ) : (
        <>
          <div className="flex flex-col gap-2">
            <h3 className={eyebrowClass}>{t('profile.taste.kinds')}</h3>
            <div aria-hidden className="flex h-2.5 gap-0.5">
              {mix.map((entry) => (
                <span
                  key={entry.kind}
                  className={clsx('min-w-1 rounded-[3px]', kindDotClass[entry.kind])}
                  style={{ flex: `${entry.count} 1 0` }}
                />
              ))}
            </div>
            <ul className="flex flex-wrap gap-x-3 gap-y-1">
              {mix.map((entry) => (
                <li
                  key={entry.kind}
                  className="flex items-center gap-1.5 font-label text-[11px] font-semibold tracking-btn text-muted uppercase"
                >
                  <KindIcon kind={entry.kind} className="size-3.5 shrink-0" />
                  <span className="truncate">{labels.kind(entry.kind)}</span>
                  <span className="text-fg">{entry.pct}%</span>
                </li>
              ))}
            </ul>
          </div>

          {taste.genres.length > 0 && (
            <div className="flex grow flex-col gap-1">
              <h3 className={eyebrowClass}>{t('profile.taste.genres')}</h3>
              <ul className="flex grow flex-col justify-around gap-0.5">
                {taste.genres.map((genre) => (
                  <li
                    key={genre.name}
                    className="grid grid-cols-[min(34%,124px)_1fr_24px] items-center gap-2"
                  >
                    <span className="truncate text-sm font-semibold capitalize">{genre.name}</span>
                    <span aria-hidden className="h-1.5 rounded-full bg-white/8">
                      <span
                        className="block h-full rounded-full bg-linear-to-r from-violet-400 to-pink"
                        style={{ width: `${Math.round((genre.count / topGenre) * 100)}%` }}
                      />
                    </span>
                    <span className="text-right font-label text-xs font-semibold text-muted">
                      {genre.count}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="flex items-baseline gap-3 pt-2 shadow-[inset_0_1px_0_var(--color-divider)]">
            <span className="font-display text-[30px] leading-none">
              {meanRating !== null ? format.score(meanRating) : 'N/A'}
            </span>
            <span className="font-label text-[11px] font-semibold tracking-[0.08em] text-dim uppercase">
              {[
                t('profile.taste.average'),
                t('profile.taste.rated', { count: taste.ratedCount }),
                ...(taste.perfectTens > 0
                  ? [t('profile.taste.perfectTens', { count: taste.perfectTens })]
                  : []),
              ].join(' · ')}
            </span>
          </div>
        </>
      )}
    </section>
  );
}

export const profileCardTitleClass = cardTitleClass;

import { ArrowRight, UserPlus, Shuffle } from 'lucide-react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { useState } from 'react';
import {
  IN_PROGRESS_LIMIT,
  LOG_STATUSES,
  type ActivityEntry,
  type HomeSummary,
  type UpNextEntry,
} from '@trackt/shared';
import { AppNav } from '../components/layout/AppNav';
import { AuraBackground } from '../components/layout/AuraBackground';
import { ImportNudge } from '../components/imports/ImportNudge';
import { UpNextCard, UpNextCardSkeleton } from '../components/media/UpNextCard';
import { NewsWidget } from '../components/news/NewsWidget';
import { OnboardingDialog } from '../components/onboarding/OnboardingDialog';
import { Pip } from '../components/pip/Pip';
import { Avatar } from '../components/ui/Avatar';
import { AddFriendDialog } from '../components/social/AddFriendDialog';
import { DiscoverPoster } from '../components/search/DiscoverPoster';
import { GlassCard } from '../components/ui/GlassCard';
import { Bone, SkeletonRegion } from '../components/ui/Skeleton';
import { useAuthedPage } from '../lib/auth-client';
import { useLabels } from '../lib/labels';
import {
  relativeTime,
  useDiscoverShelf,
  usePicks,
  previewPicks,
  useFriends,
  coverGradient,
  upNextPartKey,
  useHomeSummary,
  invalidateTracking,
  trackingApi,
} from '@trackt/client';
import { InlineIcon } from '../components/ui/InlineIcon';

export const Route = createFileRoute('/home')({
  head: ({ match }) => ({ meta: [{ title: match.context.i18n.t('meta.home') }] }),
  /** Set by the register form: the first-run setup opens over this page. */
  validateSearch: (search: Record<string, unknown>): { onboarding?: true } =>
    search.onboarding === true || search.onboarding === 'true' ? { onboarding: true } : {},
  component: HomePage,
});

function HomePage() {
  const { t } = useTranslation();

  const { isPending, navUser } = useAuthedPage();
  const queryClient = useQueryClient();
  const { data: summary, isError } = useHomeSummary();
  const [checkedIn, setCheckedIn] = useState<Set<string>>(new Set());
  const { onboarding } = Route.useSearch();
  const navigate = useNavigate();

  const progressLine = (entry: UpNextEntry): string => {
    const chapter = entry.partKind === 'chapter';
    return entry.total !== null
      ? t(chapter ? 'home.progress.chapterOf' : 'home.progress.episodeOf', {
          next: entry.next,
          total: entry.total,
        })
      : t(chapter ? 'home.progress.chapter' : 'home.progress.episode', { next: entry.next });
  };

  /** The shelf row carries the exact count; `next - 1` is the floor when it is absent. */
  const progressOf = (entry: UpNextEntry): number | undefined => {
    if (entry.total === null || entry.total <= 0) return undefined;
    const shelf = summary?.inProgress.find((row) => row.id === entry.id);
    return (shelf?.watched ?? entry.next - 1) / entry.total;
  };

  const checkInMutation = useMutation({
    mutationFn: (entry: UpNextEntry) => trackingApi.checkIn(entry.id, entry.next),
    // Optimistically mark the card; roll back on failure, re-sync on settle.
    onMutate: (entry) => setCheckedIn((current) => new Set(current).add(upNextPartKey(entry))),
    onError: (_error, entry) =>
      setCheckedIn((current) => {
        const set = new Set(current);
        set.delete(upNextPartKey(entry));
        return set;
      }),
    // Same sweep as the media page: a check-in here also changes that title's
    // detail and the profile activity feed.
    onSettled: () => invalidateTracking(queryClient),
  });

  if (isPending || !navUser) return <div className="min-h-screen bg-ink" />;

  const userName = navUser.username;

  const checkIn = (entry: UpNextEntry) => {
    if (!checkedIn.has(upNextPartKey(entry))) checkInMutation.mutate(entry);
  };

  const open = summary?.upNext.filter((entry) => !checkedIn.has(upNextPartKey(entry))) ?? [];
  const openEpisodes = open.filter((entry) => entry.partKind === 'episode').length;
  const openChapters = open.length - openEpisodes;
  const queueLabel = [
    openEpisodes > 0 ? t('home.pending.episodes', { count: openEpisodes }) : null,
    openChapters > 0 ? t('home.pending.chapters', { count: openChapters }) : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <div className="min-h-screen bg-ink text-fg">
      <AuraBackground variant="app" />
      <div className="relative">
        <AppNav user={navUser} />
        {onboarding && (
          <OnboardingDialog
            username={userName}
            onClose={() => void navigate({ to: '/home', search: {}, replace: true })}
          />
        )}
        <main className="mx-auto flex max-w-[1360px] flex-col gap-11 px-4 pt-9 pb-20 sm:px-10">
          {checkInMutation.isError && (
            <p role="alert" className="text-[15px] text-red-400">
              {t('home.errors.save')}
            </p>
          )}
          {isError ? (
            <p role="alert" className="text-[15px] text-red-400">
              {t('home.errors.load')}
            </p>
          ) : !summary ? (
            <HomeSkeleton />
          ) : (
            <>
              {summary.upNext.length > 0 || summary.inProgress.length > 0 ? (
                <section aria-labelledby="home-up-next" className="flex flex-col gap-3.5">
                  <div className="flex flex-wrap items-baseline gap-x-3.5 gap-y-1">
                    <h1
                      id="home-up-next"
                      className="font-heading text-[32px] leading-none uppercase"
                    >
                      {t('home.title')}
                    </h1>
                    {summary.upNext.length > 0 && (
                      <span className="text-prism font-label text-[13px] font-bold tracking-btn">
                        {queueLabel || t('home.upNext.allCaughtUp')}
                      </span>
                    )}
                    <span className="flex-1" />
                    {summary.inProgress.length > 0 && (
                      <Link
                        to="/users/$username/history"
                        params={{ username: navUser.username }}
                        search={{ year: 'all', status: 'in_progress' }}
                        className="tap-area inline-flex items-center gap-1.5 font-label text-xs font-bold tracking-label text-pink hover:brightness-115"
                      >
                        {summary.inProgress.length >= IN_PROGRESS_LIMIT
                          ? t('home.upNext.allInProgressMore')
                          : t('home.upNext.allInProgress', { count: summary.inProgress.length })}
                        <InlineIcon icon={ArrowRight} />
                      </Link>
                    )}
                  </div>
                  {summary.upNext.length > 0 ? (
                    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,280px),1fr))] gap-3">
                      {summary.upNext.map((entry) => (
                        <UpNextCard
                          key={entry.id}
                          slug={entry.slug}
                          kind={entry.kind}
                          title={entry.title}
                          coverUrl={entry.coverUrl}
                          progressLine={progressLine(entry)}
                          progress={progressOf(entry)}
                          checkedIn={checkedIn.has(upNextPartKey(entry))}
                          onCheckIn={() => checkIn(entry)}
                        />
                      ))}
                    </div>
                  ) : (
                    <GlassCard className="rounded-card-sm px-6 py-5 text-[15px] text-muted">
                      {t('home.caughtUp')}
                    </GlassCard>
                  )}
                </section>
              ) : (
                <div className="flex flex-col gap-2">
                  <h1 className="font-heading text-4xl uppercase">{t('home.empty.title')}</h1>
                  <p className="text-muted">{t('home.empty.body')}</p>
                </div>
              )}
              <ImportNudge />
              <div className="grid items-start gap-9 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] lg:gap-12">
                <div className="flex min-w-0 flex-col gap-9">
                  <PicksShelf />
                  <DiscoverShelf summary={summary} />
                  <NewsWidget mediaIds={summary.inProgress.map((entry) => entry.id)} />
                </div>
                <div className="flex min-w-0 flex-col gap-9">
                  <FriendsPanel summary={summary} />
                  <Recap summary={summary} username={navUser.username} />
                </div>
              </div>
            </>
          )}
        </main>
      </div>
    </div>
  );
}

const heading = 'font-heading text-[30px] leading-none uppercase';
const action =
  'inline-flex min-h-10 items-center gap-1.5 font-label text-xs font-bold tracking-btn text-pink-ink hover:text-white';

function PicksShelf() {
  const { t } = useTranslation();
  const { data, isPending, isError } = usePicks();
  const items = data ? previewPicks(data) : [];
  return (
    <section>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className={heading + ' flex items-center gap-1'}>
          {t('home.picks.title')}
          <Pip className="size-11 sm:size-12" />
        </h2>
        <Link to="/recommendations" className={action}>
          {t('home.picks.more')}
          <InlineIcon icon={ArrowRight} />
        </Link>
      </div>
      {!items.length && !isPending ? (
        <p className="text-sm text-muted">{t(isError ? 'home.picks.error' : 'home.picks.empty')}</p>
      ) : (
        <div className="grid auto-cols-[38%] grid-flow-col gap-3 overflow-x-auto pt-1 pb-3 sm:grid-flow-row sm:grid-cols-4 sm:overflow-visible">
          {isPending
            ? Array.from({ length: 4 }, (_, i) => <Bone key={i} className="aspect-2/3" />)
            : items.map((item) => <DiscoverPoster key={item.id} item={item} />)}
        </div>
      )}
    </section>
  );
}

function DiscoverShelf({ summary }: { summary: HomeSummary }) {
  const { t } = useTranslation();
  const { data, isPending } = useDiscoverShelf();
  const [start, setStart] = useState(0);
  const known = new Set([...summary.inProgress, ...summary.activity].map((entry) => entry.slug));
  const titles = data.filter((item) => item.coverUrl && !known.has(item.slug));
  if (!isPending && !titles.length) return null;
  const visible = Array.from(
    { length: Math.min(titles.length, 8) },
    (_, i) => titles[(start + i) % titles.length]!,
  );
  return (
    <section>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <h2 className={heading}>{t('home.discover')}</h2>
        <div className="ml-auto flex items-center gap-4">
          {titles.length > 8 && (
            <button
              type="button"
              className={action + ' cursor-pointer'}
              onClick={() => setStart(start + 8)}
              aria-label={t('home.more')}
              title={t('home.more')}
            >
              <Shuffle size={17} aria-hidden />
            </button>
          )}
          <Link to="/search" className={action}>
            {t('home.browse')}
            <InlineIcon icon={ArrowRight} />
          </Link>
        </div>
      </div>
      <div className="grid auto-cols-[38%] grid-flow-col gap-3 overflow-x-auto pt-1 pb-3 sm:grid-flow-row sm:grid-cols-4 sm:overflow-visible">
        {isPending
          ? Array.from({ length: 4 }, (_, i) => <Bone key={i} className="aspect-2/3" />)
          : visible.map((item) => <DiscoverPoster key={item.id} item={item} />)}
      </div>
    </section>
  );
}

function useActivityLabel() {
  const labels = useLabels();
  const { t } = useTranslation();
  return (entry: ActivityEntry) => {
    if (entry.verb === 'checked_in') return labels.trackingVerb(entry.kind) + ' · ' + entry.detail;
    if (entry.verb === 'rated') return t('home.rated') + ' ' + entry.detail;
    const status = LOG_STATUSES.find((value) => value.replace('_', ' ') === entry.detail);
    return status ? labels.status(status) : entry.detail;
  };
}

function FriendsPanel({ summary }: { summary: HomeSummary }) {
  const { t } = useTranslation();
  const describe = useActivityLabel();
  const [adding, setAdding] = useState(false);
  const { data, isPending, isError } = useFriends();
  const friends = data?.friends ?? [];
  const feed = summary.friendActivity ?? [];
  const others = friends.filter((friend) => !feed.some((entry) => entry.friend.id === friend.id));
  return (
    <section>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className={heading}>{t('home.friends')}</h2>
        <button
          className={action + ' cursor-pointer'}
          type="button"
          onClick={() => setAdding(true)}
        >
          <UserPlus size={16} aria-hidden />
          {t('home.add')}
        </button>
      </div>
      {adding && <AddFriendDialog onClose={() => setAdding(false)} />}
      {feed.length > 0 && others.length > 0 && (
        <div className="mb-4 flex flex-wrap gap-2">
          {others.slice(0, 6).map((friend) => (
            <Link
              key={friend.id}
              to="/users/$username"
              params={{ username: friend.username }}
              className="flex min-w-0 items-center gap-2 rounded-full bg-glass py-1 pr-3 pl-1 text-sm hover:bg-white/10"
            >
              <Avatar name={friend.username} src={friend.image} />
              <span className="truncate">{friend.username}</span>
            </Link>
          ))}
        </div>
      )}
      {feed.length > 0 ? (
        <ul className="divide-y divide-white/8">
          {feed.map((entry) => (
            <li
              key={entry.friend.id + entry.slug}
              className="flex items-center gap-3 py-3 first:pt-0"
            >
              <Link
                to="/media/$slug"
                params={{ slug: entry.slug }}
                tabIndex={-1}
                aria-hidden
                className="h-[75px] w-[50px] shrink-0 rounded-lg bg-cover bg-center"
                style={
                  entry.coverUrl
                    ? { backgroundImage: `url(${entry.coverUrl})` }
                    : { background: coverGradient(entry.kind, entry.title) }
                }
              />
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <div className="flex items-center gap-2">
                  <Link
                    to="/users/$username"
                    params={{ username: entry.friend.username }}
                    className="flex min-w-0 items-center gap-2 text-sm font-semibold hover:text-pink"
                  >
                    <Avatar name={entry.friend.username} src={entry.friend.image} />
                    <span className="truncate">{entry.friend.username}</span>
                  </Link>
                  <time dateTime={entry.at} className="ml-auto shrink-0 text-xs text-dim">
                    {relativeTime(entry.at)}
                  </time>
                </div>
                <Link
                  to="/media/$slug"
                  params={{ slug: entry.slug }}
                  className="truncate font-semibold hover:text-pink"
                >
                  {entry.title}
                </Link>
                <span className="text-sm text-muted">{describe(entry)}</span>
              </div>
            </li>
          ))}
        </ul>
      ) : isPending ? (
        <Bone className="h-20" />
      ) : (
        <GlassCard className="flex flex-col gap-3 p-5">
          {friends.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {friends.slice(0, 8).map((friend) => (
                <Link
                  key={friend.id}
                  to="/users/$username"
                  params={{ username: friend.username }}
                  aria-label={friend.username}
                >
                  <Avatar name={friend.username} src={friend.image} />
                </Link>
              ))}
            </div>
          )}
          <p className="text-sm text-muted">
            {t(isError ? 'home.friendError' : friends.length ? 'home.quiet' : 'home.invite')}
          </p>
        </GlassCard>
      )}
    </section>
  );
}

function Recap({ summary, username }: { summary: HomeSummary; username: string }) {
  const { t } = useTranslation();
  const describe = useActivityLabel();
  const stats = summary.stats;
  if (!summary.activity.length && !Object.values(stats).some(Boolean)) return null;
  return (
    <section>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className={heading}>{t('home.year')}</h2>
        <Link to="/users/$username/history" params={{ username }} className={action}>
          {t('home.activity.all')}
          <InlineIcon icon={ArrowRight} />
        </Link>
      </div>
      <GlassCard className="grid grid-cols-3 gap-1 p-4 text-center">
        {(['episodesThisYear', 'chaptersThisYear', 'completedThisYear'] as const).map((key) => (
          <div key={key}>
            <div className="text-prism font-display text-3xl">{stats[key]}</div>
            <div className="mt-1 text-xs text-muted">{t(`home.${key}`)}</div>
          </div>
        ))}
      </GlassCard>
      {summary.activity.length > 0 && (
        <>
          <h3 className="mt-5 mb-2 font-label text-xs font-bold tracking-label text-dim uppercase">
            {t('home.activity.title')}
          </h3>
          <ul>
            {summary.activity.slice(0, 3).map((entry, i) => (
              <li key={i}>
                <Link
                  to="/media/$slug"
                  params={{ slug: entry.slug }}
                  className="flex items-center gap-3 py-2 text-sm hover:text-pink"
                >
                  <span className="min-w-0 flex-1 truncate font-semibold">{entry.title}</span>
                  <span className="text-xs text-muted">{describe(entry)}</span>
                  <span className="text-xs text-dim">{relativeTime(entry.at)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

function HomeSkeleton() {
  return (
    <SkeletonRegion className="grid gap-4">
      <Bone className="h-8 w-44" />
      <div className="grid gap-3 sm:grid-cols-3">
        {[1, 2, 3].map((i) => (
          <UpNextCardSkeleton key={i} />
        ))}
      </div>
      <div className="mt-6 grid grid-cols-2 gap-4 sm:grid-cols-4 lg:w-3/5">
        {[1, 2, 3, 4].map((i) => (
          <Bone key={i} className="aspect-2/3" />
        ))}
      </div>
    </SkeletonRegion>
  );
}

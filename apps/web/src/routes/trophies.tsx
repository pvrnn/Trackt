import clsx from 'clsx';
import * as Dialog from '@radix-ui/react-dialog';
import { Link, createFileRoute } from '@tanstack/react-router';
import { ArrowUpRight, Check, LockKeyhole, Share2, Users, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  formatRarity,
  nextUpTrophies,
  recentTrophies,
  TIER_MATERIAL,
  TIERS_RAREST_FIRST,
  trophyCupLevel,
  trophyPercent,
  useTrophyCabinet,
} from '@trackt/client';
import type { TrophyCabinet, TrophyEntry } from '@trackt/shared';
import { KindIcon } from '../components/ui/KindIcon';
import { AppNav } from '../components/layout/AppNav';
import { AuraBackground } from '../components/layout/AuraBackground';
import { TrophyCup } from '../components/trophies/TrophyCup';
import { Leaderboard } from '../components/trophies/Leaderboard';
import { Badge } from '../components/trophies/Badge';
import { tierChip, useTrophyCopy } from '../components/trophies/copy';
import { Bone, SkeletonRegion } from '../components/ui/Skeleton';
import { useAuthedPage } from '../lib/auth-client';

export const Route = createFileRoute('/trophies')({
  head: ({ match }) => ({ meta: [{ title: match.context.i18n.t('meta.trophies') }] }),
  component: TrophiesPage,
});

function Summary({ cabinet }: { cabinet: TrophyCabinet }) {
  const { t } = useTranslation();
  const copy = useTrophyCopy();
  const level = trophyCupLevel(cabinet);
  return (
    <header className="relative isolate overflow-hidden rounded-[20px] border border-white/12 bg-[#201b28]">
      <div
        aria-hidden
        className="absolute inset-y-0 left-[78%] -z-10 aspect-[3] h-full -translate-x-[69%] [mask-image:linear-gradient(90deg,transparent,black_30%)] sm:left-[80%]"
      >
        <img src="/trophy-valley.svg" alt="" className="size-full" />
        <TrophyCup level={level} />
      </div>
      <div className="bg-[linear-gradient(90deg,#201b28_0%,#201b28ef_30%,transparent_76%)] px-5 py-6 sm:px-8 sm:py-7">
        <h1 className="font-display text-[38px] leading-none uppercase sm:text-5xl">
          {t('trophies.title')}
        </h1>
        <div className="mt-4 flex flex-wrap items-baseline gap-x-2 font-label text-xs font-bold tracking-label">
          <span className="text-prism font-display text-3xl leading-none">
            {copy.number(cabinet.points)}
          </span>
          {t('trophies.ptsUnit')}
          <span className="ml-1 border-l border-white/20 pl-3 text-[11px] text-muted">
            {t('trophies.cupLevel', { level })}
          </span>
        </div>
        <div className="mt-4 w-[54%] max-w-[360px] font-label text-[11px] font-bold tracking-label">
          {t('trophies.unlockedOf', { unlocked: cabinet.unlocked, total: cabinet.total })}
          <div className="mt-2 h-2 overflow-hidden rounded-sm bg-white/15">
            <div
              className="h-full bg-linear-to-r from-[#ffbc5a] via-pink to-[#b188ff]"
              style={{ width: (cabinet.unlocked / cabinet.total) * 100 + '%' }}
            />
          </div>
        </div>
        <div className="mt-5 flex flex-wrap gap-x-3 gap-y-1 font-label text-[10px] font-bold sm:gap-x-6">
          {TIERS_RAREST_FIRST.map((tier) => (
            <span
              key={tier}
              className="flex items-center gap-1 sm:gap-1.5"
              style={{ color: TIER_MATERIAL[tier].fg }}
            >
              <span
                aria-hidden
                className="size-2 rotate-45"
                style={{ background: tierChip(tier) }}
              />
              {copy.tier(tier)} <b className="text-xs text-white">{cabinet.tiers[tier]}</b>
            </span>
          ))}
        </div>
      </div>
    </header>
  );
}

function ShareButton({ trophy, username }: { trophy: TrophyEntry; username: string }) {
  const { t } = useTranslation();
  const copy = useTrophyCopy();
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  useEffect(() => {
    if (state === 'idle') return;
    const timer = setTimeout(() => setState('idle'), 2000);
    return () => clearTimeout(timer);
  }, [state]);

  const share = async () => {
    const url = `${window.location.origin}/users/${encodeURIComponent(username)}`;
    const text = t('trophies.shareText', { name: copy.name(trophy) });
    try {
      await navigator.clipboard.writeText(`${text} ${url}`);
      setState('copied');
    } catch {
      setState('failed');
    }
  };

  return (
    <button
      type="button"
      onClick={() => void share()}
      aria-live="polite"
      className={clsx(
        'inline-flex cursor-pointer items-center gap-2 rounded-lg bg-white/8 px-3 py-2.5 font-label text-[11px] font-bold tracking-label transition-colors hover:bg-white/14',
        state === 'copied' ? 'text-pink' : state === 'failed' ? 'text-red-400' : 'text-fg',
      )}
    >
      <Share2 size={14} aria-hidden />
      {state === 'copied'
        ? t('trophies.shareCopied')
        : state === 'failed'
          ? t('trophies.shareFailed')
          : t('trophies.share')}
    </button>
  );
}

function Progress({ item }: { item: TrophyEntry }) {
  return (
    <span className="block h-1 w-full overflow-hidden rounded-sm bg-white/10">
      <span className="block h-full bg-pink-ink" style={{ width: trophyPercent(item) + '%' }} />
    </span>
  );
}

function Details({ item, username }: { item: TrophyEntry; username: string }) {
  const { t } = useTranslation();
  const copy = useTrophyCopy();
  const color = TIER_MATERIAL[item.tier].fg;
  return (
    <Dialog.Portal>
      <Dialog.Overlay className="fixed inset-0 z-[90] bg-black/75 backdrop-blur-sm" />
      <Dialog.Content className="fixed top-1/2 left-1/2 z-[91] grid max-h-[92dvh] w-[min(92vw,680px)] -translate-1/2 overflow-auto rounded-[22px] border border-white/15 bg-[#1c191f] text-fg shadow-2xl sm:grid-cols-[38%_minmax(0,1fr)]">
        <Dialog.Close
          aria-label={t('trophies.close')}
          className="absolute top-3 right-3 z-10 grid size-9 cursor-pointer place-items-center rounded-full bg-black/20 text-muted transition-colors hover:bg-white/10 hover:text-fg"
        >
          <X size={18} />
        </Dialog.Close>
        <div
          className="relative isolate flex min-h-44 flex-col items-center justify-center overflow-hidden bg-[#16131b] sm:min-h-80"
          style={{
            backgroundImage: `radial-gradient(ellipse at center, ${color}42, transparent 73%),url(/stardust.svg)`,
            backgroundSize: 'auto, 420px',
          }}
        >
          <div
            aria-hidden
            className="absolute -z-10 size-[520px] rounded-full [mask-image:radial-gradient(black,transparent_64%)] opacity-45"
            style={{
              background: `repeating-conic-gradient(${color}38 0deg 7deg,transparent 7deg 18deg)`,
            }}
          />
          <svg
            aria-hidden
            className="absolute size-40 sm:size-60"
            viewBox="0 0 200 200"
            fill={color}
          >
            <circle
              cx="100"
              cy="100"
              r="79"
              fill="none"
              stroke={color}
              opacity=".35"
              strokeDasharray="1 5"
            />
            <path d="M37 34l2 8 8 2-8 2-2 8-2-8-8-2 8-2zM164 125l3 11 11 3-11 3-3 11-3-11-11-3 11-3zM145 27l2 6 6 2-6 2-2 6-2-6-6-2 6-2zM45 144l2 6 6 2-6 2-2 6-2-6-6-2 6-2z" />
          </svg>
          <Badge
            id={item.id}
            className="relative block size-24 drop-shadow-[0_8px_10px_#0006] sm:size-36"
          />
          {item.serial && (
            <p
              className="absolute bottom-5 hidden font-label text-[11px] font-bold tracking-label sm:block"
              style={{ color }}
            >
              {t('trophies.serial', { serial: item.serial, holders: item.holders })}
            </p>
          )}
        </div>
        <div className="flex min-w-0 flex-col justify-center p-5 sm:p-7">
          <div
            className="flex items-center gap-2 pr-7 font-label text-[11px] font-bold tracking-label"
            style={{ color }}
          >
            <span className="size-2 rotate-45" style={{ background: tierChip(item.tier) }} />
            {copy.tierPoints(item)} {t('trophies.ptsUnit')}
          </div>
          <Dialog.Title className="mt-2 mb-2 font-display text-[34px] leading-[1.1] uppercase">
            {copy.name(item)}
          </Dialog.Title>
          <Dialog.Description className="text-sm leading-relaxed text-muted">
            {copy.description(item)}
          </Dialog.Description>
          <div className="mt-5 space-y-2.5 font-label text-[11px] font-bold">
            <div className="flex flex-wrap items-center justify-between gap-2">
              {item.unlockedAt ? (
                <span className="flex items-center gap-1 text-kind-game">
                  <Check size={15} />
                  {t('trophies.unlockedOn', { date: copy.date(item.unlockedAt) })}
                </span>
              ) : (
                <span className="flex items-center gap-1.5">
                  <LockKeyhole size={13} />
                  {copy.progress(item)}
                </span>
              )}
              <span className="text-muted">
                {t('trophies.haveIt', { pct: formatRarity(item.rarity) })}
              </span>
            </div>
            {!item.unlockedAt && <Progress item={item} />}
            {item.serial && (
              <p className="sm:hidden" style={{ color }}>
                {t('trophies.serial', { serial: item.serial, holders: item.holders })}
              </p>
            )}
          </div>
          {item.evidence.length > 0 && (
            <div className="mt-5 border-t border-white/10 pt-4">
              <h3 className="mb-1.5 text-sm font-bold">
                {t(item.unlockedAt ? 'trophies.howYouGotIt' : 'trophies.progress')}
              </h3>
              {item.evidence.map((e) => (
                <Link
                  className="group -mx-2 flex items-center gap-2.5 rounded-lg px-2 py-2 text-sm text-muted transition-colors hover:bg-white/6 hover:text-fg"
                  key={e.mediaId}
                  to="/media/$slug"
                  params={{ slug: e.slug }}
                >
                  <KindIcon kind={e.kind} className="size-3.5 shrink-0" />
                  <span className="truncate">{e.title}</span>
                  <ArrowUpRight
                    aria-hidden
                    size={14}
                    className="ml-auto shrink-0 text-dim group-hover:text-pink-ink"
                  />
                </Link>
              ))}
            </div>
          )}
          <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-4">
            <p className="flex min-w-28 flex-1 items-center gap-2 text-xs leading-relaxed text-muted">
              <Users size={15} className="shrink-0" />
              {copy.friendsLine(item)}
            </p>
            {item.unlockedAt && <ShareButton trophy={item} username={username} />}
          </div>
        </div>
      </Dialog.Content>
    </Dialog.Portal>
  );
}

function Collection({ cabinet }: { cabinet: TrophyCabinet }) {
  const { t } = useTranslation();
  const copy = useTrophyCopy();
  const [filter, setFilter] = useState<'all' | 'earned' | 'remaining'>('all');
  const earned = recentTrophies(cabinet, cabinet.total);
  const locked = nextUpTrophies(cabinet, cabinet.total);
  const groups = { all: [...earned, ...locked], earned, remaining: locked };
  const near = cabinet.unlocked
    ? locked.filter((item) => item.progress > 0).slice(0, 3)
    : cabinet.trophies.filter((item) => item.target === 1).slice(0, 3);
  return (
    <>
      <Summary cabinet={cabinet} />
      <a href="#leaderboard" className="-my-2 text-sm font-bold text-pink-ink lg:hidden">
        {t('trophies.leaderboard.title')} ↓
      </a>
      {near.length > 0 && (
        <section>
          <h2 className="mb-3 font-display text-2xl uppercase">
            {t(cabinet.unlocked ? 'trophies.near' : 'trophies.next.title')}
          </h2>
          <div className="grid gap-3 sm:grid-cols-3">
            {near.map((item) => (
              <Dialog.Root key={item.id}>
                <Dialog.Trigger className="group flex min-w-0 cursor-pointer items-center gap-3 rounded-xl border border-white/10 bg-white/5 p-3 text-left transition-colors hover:border-pink/60 hover:bg-white/8">
                  <Badge
                    id={item.id}
                    className="block size-11 shrink-0 motion-safe:transition-transform motion-safe:group-hover:-translate-y-1"
                  />
                  <span className="min-w-0 flex-1 space-y-1.5">
                    <span className="block text-sm leading-tight font-bold">{copy.name(item)}</span>
                    <Progress item={item} />
                    <span className="block font-label text-[10px] font-bold text-muted">
                      {copy.progress(item)}
                    </span>
                  </span>
                </Dialog.Trigger>
                <Details item={item} username={cabinet.owner.username} />
              </Dialog.Root>
            ))}
          </div>
        </section>
      )}
      <section>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-2xl uppercase">{t('trophies.collection')}</h2>
          <div className="flex gap-1">
            {(['all', 'earned', 'remaining'] as const).map((f) => (
              <button
                type="button"
                key={f}
                onClick={() => setFilter(f)}
                aria-pressed={filter === f}
                className={clsx(
                  'cursor-pointer rounded-lg px-2.5 py-2 text-xs font-semibold transition-colors',
                  filter === f ? 'bg-white/12 text-fg' : 'text-muted hover:bg-white/6',
                )}
              >
                {t(`trophies.${f}`)} <span className="ml-1 text-muted">{groups[f].length}</span>
              </button>
            ))}
          </div>
        </div>
        {!groups[filter].length && (
          <p className="text-sm text-muted">
            {t(filter === 'earned' ? 'trophies.recent.empty' : 'trophies.next.empty')}
          </p>
        )}
        <div className="grid grid-cols-2 gap-3 min-[480px]:grid-cols-3 md:grid-cols-4 lg:grid-cols-3 xl:grid-cols-5">
          {groups[filter].map((item) => (
            <Dialog.Root key={item.id}>
              <Dialog.Trigger
                className="group relative flex cursor-pointer flex-col items-center justify-start gap-1.5 rounded-xl border border-white/10 bg-white/3 px-2 py-4 transition-colors hover:border-pink/60 hover:bg-white/7"
                style={
                  item.unlockedAt
                    ? {
                        backgroundImage: `radial-gradient(ellipse at 50% 30%, ${TIER_MATERIAL[item.tier].fg}26, transparent 75%)`,
                      }
                    : undefined
                }
              >
                {item.unlockedAt ? (
                  <Check
                    className="absolute top-3 right-3 size-3.5 text-kind-game"
                    aria-label={t('trophies.earned')}
                  />
                ) : (
                  <LockKeyhole
                    className="absolute top-3 right-3 size-3 text-dim"
                    aria-label={t('trophies.locked')}
                  />
                )}
                <Badge
                  id={item.id}
                  className={clsx(
                    'my-2 block size-16 motion-safe:transition-transform motion-safe:group-hover:-translate-y-1',
                    !item.unlockedAt &&
                      'opacity-65 saturate-50 group-hover:opacity-100 group-hover:saturate-100',
                  )}
                />
                <span className="text-sm leading-tight font-bold">{copy.name(item)}</span>
                <span
                  className="font-label text-[10px] font-bold tracking-label"
                  style={{ color: TIER_MATERIAL[item.tier].fg }}
                >
                  {copy.tierPoints(item)} {t('trophies.ptsUnit')}
                </span>
                <span className="mt-auto font-label text-[10px] font-semibold text-muted">
                  {copy.sub(item)}
                </span>
              </Dialog.Trigger>
              <Details item={item} username={cabinet.owner.username} />
            </Dialog.Root>
          ))}
        </div>
      </section>
    </>
  );
}

function TrophiesPage() {
  const { t } = useTranslation();
  const { isPending, navUser } = useAuthedPage();
  const { data: cabinet, isError } = useTrophyCabinet();
  if (isPending || !navUser) return <div className="min-h-screen bg-ink" />;
  return (
    <div className="min-h-screen bg-ink text-fg">
      <AuraBackground variant="app" />
      <div className="relative">
        <AppNav user={navUser} />
        <main className="mx-auto grid max-w-[1360px] items-start gap-6 px-4 pt-6 pb-20 sm:px-10 lg:grid-cols-[minmax(0,1fr)_340px] xl:grid-cols-[minmax(0,1fr)_372px]">
          <div className="flex min-w-0 flex-col gap-7">
            {isError && <p>{t('trophies.loadError')}</p>}
            {!cabinet && !isError && (
              <SkeletonRegion>
                <Bone className="h-60 rounded-2xl" />
              </SkeletonRegion>
            )}
            {cabinet && <Collection cabinet={cabinet} />}
          </div>
          <Leaderboard cabinet={cabinet} />
        </main>
      </div>
    </div>
  );
}

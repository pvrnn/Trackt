import { ArrowUp, Triangle } from 'lucide-react';
import { Link } from '@tanstack/react-router';
import clsx from 'clsx';
import { useEffect, useRef, useState } from 'react';
import { animate, m, useMotionValue, useReducedMotion } from 'motion/react';
import { ROLL } from '../ui/RollingLabel';
import { useTranslation } from 'react-i18next';
import { DELTA_COLOR, PODIUM_ORDER, formatDelta, topPercent, useLeaderboard } from '@trackt/client';
import {
  TROPHY_TIER_POINTS,
  trophyDefinition,
  type Leaderboard as Board,
  type LeaderboardPeriod,
  type LeaderboardRow,
  type LeaderboardScope,
  type TrophyTier,
  type TrophyCabinet,
} from '@trackt/shared';
import { Avatar } from '../ui/Avatar';
import { Badge } from './Badge';
import { GlassCard } from '../ui/GlassCard';
import { Bone, SkeletonRegion } from '../ui/Skeleton';
import { tierChip, useTrophyCopy } from './copy';
import { InlineIcon } from '../ui/InlineIcon';

const ROW_TIERS: TrophyTier[] = ['prism', 'gold', 'silver', 'bronze'];

function TierCounts({ row }: { row: LeaderboardRow }) {
  const copy = useTrophyCopy();
  return (
    <span className="flex items-center gap-1.5 font-label text-[10px] font-semibold text-muted sm:gap-2.5">
      {ROW_TIERS.map((tier) => (
        <span key={tier} title={copy.tier(tier)} className="inline-flex items-center gap-1">
          <span className="sr-only">{copy.tier(tier)}</span>
          <span aria-hidden className="hx h-2 w-[9px]" style={{ background: tierChip(tier) }} />
          {row.tiers[tier]}
        </span>
      ))}
    </span>
  );
}

function Row({ row, rankLabel }: { row: LeaderboardRow; rankLabel: string }) {
  const { t } = useTranslation();
  const copy = useTrophyCopy();
  const delta = formatDelta(row.delta);
  return (
    <Link
      to="/users/$username"
      params={{ username: row.username }}
      className={clsx(
        'flex min-h-[56px] items-center gap-2.5 rounded-xl px-2.5 transition-colors hover:bg-white/6',
        row.isViewer
          ? 'bg-pink-row shadow-[inset_0_0_0_1px_rgb(217_107_176/0.55)]'
          : 'bg-transparent',
      )}
    >
      <span
        className={clsx(
          'w-7 shrink-0 font-label text-xs font-bold tracking-[0.02em]',
          row.isViewer ? 'text-pink-ink' : 'text-muted',
        )}
      >
        {rankLabel}
      </span>
      <Avatar name={row.username} src={row.image} size={36} />
      <div className="flex min-w-0 flex-1 flex-col gap-[5px]">
        <span className="truncate text-sm font-semibold">
          {row.isViewer ? t('trophies.leaderboard.you', { username: row.username }) : row.name}
        </span>
        <TierCounts row={row} />
      </div>
      <div className="flex flex-col items-end gap-1">
        <span className="font-label text-[13px] font-bold tracking-[0.02em]">
          {copy.number(row.points)}{' '}
          <span className="text-[9px] text-muted">{t('trophies.ptsUnit')}</span>
        </span>
        {delta && (
          <span
            className="inline-flex items-center gap-0.5 font-label text-[10px] font-bold tracking-[0.04em]"
            style={{ color: DELTA_COLOR[delta.tone] }}
          >
            {delta.tone !== 'flat' && (
              <InlineIcon
                icon={Triangle}
                className={clsx('size-[0.8em] fill-current', delta.tone === 'down' && 'rotate-180')}
                strokeWidth={0}
              />
            )}
            {delta.text}
          </span>
        )}
      </div>
    </Link>
  );
}

function Laurel({ mirrored = false }: { mirrored?: boolean }) {
  return (
    <svg
      className={mirrored ? '-scale-x-100' : undefined}
      aria-hidden
      width="12"
      height="22"
      viewBox="0 0 12 22"
      fill="currentColor"
    >
      <path d="M11 21Q0 16 3 6Q5 16 11 21M3 9Q0 3 6 0Q7 6 3 9M4 13Q0 12 0 7Q5 9 4 13M5 15Q4 10 9 8Q9 13 5 15M8 19Q2 19 1 14Q6 14 8 19M9 19Q6 16 11 13Q12 17 9 19" />
    </svg>
  );
}

const metals = ['#ffcf70', '#c7d9ff', '#ffad8a'] as const;

function Podium({ rows }: { rows: LeaderboardRow[] }) {
  const copy = useTrophyCopy();
  const { t } = useTranslation();
  return (
    <div className="flex items-end justify-center gap-1.5 bg-[radial-gradient(ellipse_at_50%_72%,#ffb34116,transparent_70%)] pt-7">
      {PODIUM_ORDER.map((index) => {
        const row = rows[index];
        if (!row) return null;
        const color = metals[index];
        const first = index === 0;
        const name = row.isViewer
          ? t('trophies.leaderboard.you', { username: row.username })
          : row.name;
        return (
          <Link
            key={row.username}
            to="/users/$username"
            params={{ username: row.username }}
            title={name}
            className="group flex min-w-0 flex-1 flex-col items-center rounded-lg"
          >
            <span
              className="relative mb-2.5 flex rounded-full p-0.5 motion-safe:transition-transform motion-safe:group-hover:-translate-y-1"
              style={{ boxShadow: `0 0 0 1.5px ${color},0 0 22px ${color}36` }}
            >
              {first && (
                <Badge
                  id="crown"
                  className="absolute -top-7 left-1/2 z-10 block size-8 -translate-x-1/2"
                />
              )}
              <Avatar name={row.username} src={row.image} size={first ? 48 : 40} />
            </span>
            <span
              className={clsx(
                'w-full truncate text-center text-xs font-bold group-hover:underline',
                row.isViewer && 'text-pink-ink',
              )}
            >
              {name}
            </span>
            <span className="mt-1 mb-3 font-label text-[11px] font-bold" style={{ color }}>
              {copy.number(row.points)} {t('trophies.ptsUnit')}
            </span>
            <span
              className="relative grid w-full place-items-center rounded-t-md border-t-2 font-display text-2xl"
              style={{
                height: [70, 50, 37][index],
                color,
                background: `linear-gradient(180deg,${color}50,${color}09),linear-gradient(115deg,transparent 32%,#ffffff0d 32% 40%,transparent 40%)`,
                boxShadow: `inset 0 3px ${color}40`,
              }}
            >
              <span className="flex items-center gap-1.5">
                <Laurel />
                {row.rank}
                <Laurel mirrored />
              </span>
            </span>
          </Link>
        );
      })}
    </div>
  );
}

function Chase({ board }: { board: Board }) {
  const { t } = useTranslation();
  const copy = useTrophyCopy();
  const chase = board.chase;
  if (!chase) return null;
  const target = chase.trophy ? trophyDefinition(chase.trophy) : null;
  const body =
    target && TROPHY_TIER_POINTS[target.tier] >= chase.points
      ? t('trophies.leaderboard.chaseBody', {
          trophy: copy.name(target),
          tier: copy.tier(target.tier).toLowerCase(),
          pts: TROPHY_TIER_POINTS[target.tier],
          rank: chase.rank,
        })
      : null;
  return (
    <div className="flex items-center gap-3 rounded-[14px] bg-pink/10 px-4 py-3.5 shadow-[inset_0_0_0_1px_rgb(217_107_176/0.4)]">
      <ArrowUp aria-hidden className="size-6 shrink-0 text-pink-ink" strokeWidth={2.6} />
      <div className="flex min-w-0 flex-col gap-[3px]">
        <span className="font-label text-[11px] font-bold tracking-[0.08em] uppercase">
          {t('trophies.leaderboard.chaseHead', {
            points: copy.number(chase.points),
            name: chase.rival,
          })}
        </span>
        {body && <span className="text-[13px] leading-[1.4] text-muted">{body}</span>}
      </div>
    </div>
  );
}

export function Leaderboard({ cabinet }: { cabinet: TrophyCabinet | undefined }) {
  const { t } = useTranslation();
  const copy = useTrophyCopy();
  const [scope, setScope] = useState<LeaderboardScope>('global');
  const [period, setPeriod] = useState<LeaderboardPeriod>('all');
  const { data: shown, isError, isPlaceholderData } = useLeaderboard(scope, period);
  const reduce = useReducedMotion();
  const results = useRef<HTMLDivElement>(null);
  const height = useMotionValue<number | 'auto'>('auto');
  useEffect(() => {
    const node = results.current;
    if (!node) return;
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const next = entry.contentRect.height;
      if (reduce || height.get() === 'auto') height.set(next);
      else animate(height, next, ROLL);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [height, reduce]);
  const leaders = shown?.rows.slice(0, 3).filter((row) => row.points > 0) ?? [];
  const lonely = shown?.scope === 'friends' && shown.population === 1;
  const nobody = shown?.scope === 'global' && shown.rows.length === 0;
  return (
    <GlassCard
      as="aside"
      id="leaderboard"
      className="flex min-w-0 scroll-mt-24 flex-col gap-3 rounded-[20px] p-4 xl:p-5"
    >
      <h2 className="font-display text-[26px] uppercase">{t('trophies.leaderboard.title')}</h2>
      <div
        role="group"
        aria-label={t('trophies.leaderboard.board')}
        className="relative grid grid-cols-2 rounded-xl bg-black/25 p-1"
      >
        <span
          aria-hidden
          className={clsx(
            'absolute inset-y-1 left-1 w-[calc(50%-0.25rem)] rounded-lg bg-white/13 shadow-sm motion-safe:transition-transform motion-safe:duration-300 motion-safe:ease-out',
            scope === 'friends' && 'translate-x-full',
          )}
        />
        {(['global', 'friends'] as const).map((s) => (
          <button
            type="button"
            key={s}
            aria-pressed={s === scope}
            className={clsx(
              'relative cursor-pointer rounded-lg py-2 font-label text-xs font-bold tracking-label transition-colors',
              s === scope ? 'text-fg' : 'text-muted hover:text-fg',
            )}
            onClick={() => setScope(s)}
          >
            {t(`trophies.leaderboard.${s}`)}
          </button>
        ))}
      </div>
      <div
        role="group"
        aria-label={t('trophies.leaderboard.period')}
        className="grid grid-cols-3 border-b border-white/10"
      >
        {(['week', 'month', 'all'] as const).map((p) => (
          <button
            type="button"
            key={p}
            aria-pressed={p === period}
            className={clsx(
              'cursor-pointer border-b-2 pt-1 pb-2.5 text-xs font-semibold transition-colors',
              period === p
                ? 'border-pink text-pink-ink'
                : 'border-transparent text-muted hover:text-fg',
            )}
            onClick={() => setPeriod(p)}
          >
            {t(`trophies.leaderboard.${p}`)}
          </button>
        ))}
      </div>
      <m.div
        style={{ height }}
        className="overflow-clip"
        aria-busy={isPlaceholderData || (!shown && !isError)}
      >
        <div ref={results}>
          <m.div
            key={shown ? shown.scope + shown.period : 'loading'}
            className="flex flex-col gap-3"
            initial={reduce ? false : { opacity: 0, y: 6 }}
            animate={{ opacity: isPlaceholderData ? 0.45 : 1, y: 0 }}
            transition={{ duration: reduce ? 0 : 0.22, ease: 'easeOut' }}
            inert={isPlaceholderData}
          >
            {isError && <p className="text-sm text-muted">{t('trophies.loadError')}</p>}
            {!shown && !isError && <LeaderboardSkeleton />}

            {lonely && (
              <p className="py-6 text-center text-sm text-muted">
                {t('trophies.leaderboard.noFriends')}
              </p>
            )}
            {nobody && (
              <p className="py-6 text-center text-sm text-muted">
                {t('trophies.leaderboard.empty')}
              </p>
            )}
            {!lonely && leaders.length > 0 && <Podium rows={leaders} />}
            {shown && !lonely && <Chase board={shown} />}

            {shown && !lonely && (
              <div className="flex flex-col gap-1">
                {shown.rows.slice(leaders.length).map((row) => (
                  <Row
                    key={row.username + row.rank}
                    row={row}
                    rankLabel={`#${copy.number(row.rank)}`}
                  />
                ))}
                {shown.viewer && (
                  <>
                    <div className="flex items-center justify-center gap-2.5 py-1.5">
                      <span className="h-px flex-1 bg-white/10" />
                      <span className="font-label text-[10px] font-bold tracking-label text-dim">
                        {t('trophies.leaderboard.top', {
                          pct: topPercent(shown.viewer.rank, shown.population),
                          population: copy.number(shown.population),
                        })}
                      </span>
                      <span className="h-px flex-1 bg-white/10" />
                    </div>
                    <Row row={shown.viewer} rankLabel={`#${copy.number(shown.viewer.rank)}`} />
                  </>
                )}
              </div>
            )}
          </m.div>
        </div>
      </m.div>
      {cabinet && (
        <div className="flex justify-around border-t border-white/10 pt-4 text-center font-label text-[10px] font-bold tracking-label text-muted">
          <span>
            <b className="block text-base text-fg">#{copy.number(cabinet.friendsRank)}</b>
            {t('trophies.rankAmongFriends')}
          </span>
          <span>
            <b className="block text-base text-fg">
              {cabinet.globalMonthRank ? '#' + copy.number(cabinet.globalMonthRank) : '—'}
            </b>
            {t('trophies.rankGlobalMonth')}
          </span>
        </div>
      )}
    </GlassCard>
  );
}

/** Initial load, before any rankings are available. */
function LeaderboardSkeleton() {
  return (
    <SkeletonRegion className="flex flex-col gap-1">
      {Array.from({ length: 5 }, (_, index) => (
        <div
          key={index}
          className="flex min-h-[60px] items-center gap-3 rounded-[14px] bg-white/3 px-3.5"
        >
          <Bone className="h-3 w-6 shrink-0" />
          <span className="w-4 shrink-0" />
          <Bone className="size-9 shrink-0 rounded-full" />
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <Bone className="h-3.5 w-1/2" />
            <Bone className="h-2.5 w-1/3" />
          </div>
          <Bone className="h-3 w-10" />
        </div>
      ))}
    </SkeletonRegion>
  );
}

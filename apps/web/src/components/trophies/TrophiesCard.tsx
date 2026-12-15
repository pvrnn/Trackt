import { ArrowRight } from 'lucide-react';
import clsx from 'clsx';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { nextUpTrophies, recentTrophies, TIER_MATERIAL, useTrophyCabinet } from '@trackt/client';
import { GlassCard } from '../ui/GlassCard';
import { Bone, SkeletonRegion } from '../ui/Skeleton';
import { useTrophyCopy } from './copy';
import { Badge } from './Badge';
import { InlineIcon } from '../ui/InlineIcon';

export function TrophiesCard() {
  const { t } = useTranslation();
  const copy = useTrophyCopy();
  const { data: cabinet, isLoading } = useTrophyCabinet();
  if (isLoading) return <TrophiesCardSkeleton />;
  if (!cabinet) return null;

  const recent = recentTrophies(cabinet, 3);
  const shelf = [...recent, ...nextUpTrophies(cabinet, 3 - recent.length)];

  return (
    <GlassCard
      as="section"
      aria-labelledby="trophies-heading"
      className="flex flex-col gap-2.5 p-[22px]"
    >
      <div className="flex items-baseline justify-between">
        <h2 id="trophies-heading" className="m-0 font-heading text-2xl font-normal uppercase">
          {t('trophies.title')}
        </h2>
        <Link
          to="/trophies"
          className="inline-flex items-center gap-1.5 font-label text-[11px] font-bold tracking-[0.08em] text-pink-ink hover:text-pink"
        >
          {t('trophies.card.all', { count: cabinet.total })}
          <InlineIcon icon={ArrowRight} />
        </Link>
      </div>
      {cabinet.unlocked === 0 && <p className="text-sm text-muted">{t('trophies.card.empty')}</p>}
      <Link to="/trophies" aria-label={t('trophies.card.open')} className="block">
        <div className="grid grid-cols-3 gap-2">
          {shelf.map((trophy) => (
            <div
              key={trophy.id}
              className="flex min-w-0 flex-col items-center gap-1.5 py-2 text-center"
            >
              <Badge
                id={trophy.id}
                className={clsx('block size-14', !trophy.unlockedAt && 'opacity-65 saturate-50')}
              />
              <span className="text-[13px] leading-tight font-semibold">{copy.name(trophy)}</span>
              <span
                className="font-label text-[9px] font-bold tracking-[0.08em]"
                style={{ color: TIER_MATERIAL[trophy.tier].fg }}
              >
                {copy.tierPoints(trophy)}
              </span>
            </div>
          ))}
        </div>
      </Link>
      <div className="mt-1 flex items-center justify-between pt-3 font-label text-xs font-bold tracking-[0.06em] shadow-[inset_0_1px_0_rgb(255_255_255/0.09)]">
        <span>
          <span className="text-prism">{copy.number(cabinet.points)}</span>{' '}
          <span className="font-semibold text-dim">{t('trophies.ptsUnit')}</span>
        </span>
        <span>
          #{cabinet.friendsRank}{' '}
          <span className="font-semibold text-dim">{t('trophies.rankAmongFriends')}</span>
        </span>
      </div>
    </GlassCard>
  );
}

function TrophiesCardSkeleton() {
  return (
    <GlassCard className="flex flex-col gap-2.5 p-[22px]">
      <SkeletonRegion className="flex flex-col gap-4">
        <div className="flex items-baseline justify-between">
          <Bone className="h-6 w-28" />
          <Bone className="h-3 w-14" />
        </div>
        <div className="grid h-[84px] grid-cols-3 items-end gap-4">
          {Array.from({ length: 3 }, (_, index) => (
            <Bone key={index} className="mx-auto h-16 w-11 rounded-lg" />
          ))}
        </div>
        <div className="flex justify-between pt-3 shadow-[inset_0_1px_0_rgb(255_255_255/0.09)]">
          <Bone className="h-3 w-16" />
          <Bone className="h-3 w-24" />
        </div>
      </SkeletonRegion>
    </GlassCard>
  );
}

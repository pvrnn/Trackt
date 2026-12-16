import clsx from 'clsx';
import { useTranslation } from 'react-i18next';
import { TIER_MATERIAL, nextUpTrophies, recentTrophies, useTrophyCabinet } from '@trackt/client';
import {
  PROFILE_BADGE_LIMIT,
  TROPHIES,
  TROPHY_TIER_POINTS,
  trophyDefinition,
  type TrophyId,
  type TrophyEntry,
  type PublicProfile,
} from '@trackt/shared';
import { Badge } from '../trophies/Badge';
import { useTrophyCopy } from '../trophies/copy';

type Size = { width: number; rows: number };

export function MyTrophyWidget(size: Size) {
  const { data } = useTrophyCabinet();
  if (!data) return null;
  const earned = recentTrophies(data, PROFILE_BADGE_LIMIT);
  const entries = [...earned, ...nextUpTrophies(data, PROFILE_BADGE_LIMIT - earned.length)];
  return (
    <TrophyWidget
      {...size}
      badges={entries.map((entry) => entry.id)}
      entries={entries}
      summary={data}
      rank={data.friendsRank}
    />
  );
}

export function TrophyWidget({
  width,
  rows,
  summary,
  rank,
  badges,
  entries,
}: Size & {
  summary?: PublicProfile['trophySummary'];
  rank?: number;
  badges: TrophyId[];
  entries?: TrophyEntry[];
}) {
  const { t } = useTranslation();
  const copy = useTrophyCopy();
  const tiny = width === 1 && rows === 1;
  const detailed = rows > 1 && width > 1;
  const wide = width === 3;
  const strip = wide && rows === 1;
  const first = badges[0];
  const points = summary && (
    <span className="shrink-0 text-pink-ink">
      {copy.number(summary.points)} {t('trophies.ptsUnit')}
    </span>
  );
  return (
    <span className="flex size-full flex-col justify-between gap-[2cqmin] bg-[radial-gradient(ellipse_at_bottom,#76335366,transparent_80%),radial-gradient(ellipse_at_top_right,#ffc67119,transparent_70%)] px-[min(7cqmin,20px)] py-[min(6cqmin,18px)]">
      <span className="flex items-center justify-between gap-1 font-label text-[clamp(9px,6cqmin,12px)] font-bold tracking-[0.07em] uppercase">
        <span className="truncate bento-title">{t('trophies.title')}</span>
        {summary && !tiny && (
          <span className="shrink-0 text-muted">
            {t(width === 1 ? 'trophies.unlockedOfShort' : 'trophies.unlockedOf', {
              unlocked: summary.unlocked,
              total: TROPHIES.length,
            })}
          </span>
        )}
      </span>
      {!first ? (
        <span className="text-xs text-muted">{t('profile.bento.empty')}</span>
      ) : tiny ? (
        <span className="flex flex-1 flex-col items-center justify-center gap-[5cqmin]">
          <Badge
            id={first}
            className={clsx(
              'block size-[42cqmin]',
              entries && !entries[0]?.unlockedAt && 'opacity-50 grayscale',
            )}
          />
          <span className="text-[8cqmin] font-semibold">{copy.name({ id: first })}</span>
        </span>
      ) : (
        <span
          className={clsx(
            'flex min-h-0 flex-1 justify-evenly gap-[2cqmin]',
            rows > 1 ? 'flex-col' : 'items-center',
          )}
        >
          {badges.slice(0, strip ? PROFILE_BADGE_LIMIT : 3).map((id, i) => {
            const def = trophyDefinition(id);
            const entry = entries?.[i];
            const locked = entry && !entry.unlockedAt;
            const tier = t('trophies.tierPoints', {
              tier: copy.tier(def.tier),
              points: TROPHY_TIER_POINTS[def.tier],
            });
            return (
              <span
                key={id}
                className={clsx(
                  'flex min-h-0 min-w-0 flex-1 items-center',
                  strip && 'max-w-30',
                  i === 3 && 'hidden @[400px]:flex',
                  i === 4 && 'hidden @[500px]:flex',
                  detailed && 'rounded-2xl border border-white/6 bg-white/4 px-[3cqmin]',
                  rows > 1 ? 'gap-[3cqmin] text-left' : 'flex-col gap-[1cqmin]',
                )}
              >
                <Badge
                  id={id}
                  className={clsx(
                    'block shrink-0 drop-shadow-lg',
                    rows > 1 ? 'size-[min(19cqh,26cqw,68px)]' : 'size-[min(31cqmin,23cqw)]',
                    locked && 'opacity-45 grayscale',
                  )}
                />
                <span
                  className={clsx(
                    'flex max-w-full min-w-0 flex-col gap-[min(1cqmin,3px)] leading-tight',
                    detailed &&
                      'flex-1 @[330px]:grid @[330px]:grid-cols-[1fr_auto] @[330px]:items-center @[330px]:gap-x-2 [@container(height<335px)]:gap-0 [@container(height<335px)]:leading-none',
                  )}
                >
                  <span className="truncate text-[clamp(9px,7cqmin,15px)] font-bold">
                    {copy.name(def)}
                  </span>
                  <span
                    style={{ color: TIER_MATERIAL[def.tier].fg }}
                    className={clsx(
                      'truncate font-label text-[clamp(8px,5.6cqmin,11px)] font-bold uppercase',
                      detailed &&
                        '@[330px]:rounded-full @[330px]:bg-black/20 @[330px]:px-2 @[330px]:py-1',
                    )}
                  >
                    {locked ? t('trophies.locked') : tier + ' ' + t('trophies.ptsUnit')}
                  </span>
                  {detailed && (
                    <span className="col-span-full line-clamp-1 text-[clamp(10px,4cqh,13px)] text-muted [@container(height>=370px)]:line-clamp-2">
                      {copy.description(def)}
                    </span>
                  )}
                  {detailed && entry && (
                    <span className="col-span-full truncate text-[clamp(9px,3.8cqh,11px)] text-dim">
                      {entry.unlockedAt ? copy.date(entry.unlockedAt) : copy.progress(entry)}
                      {wide && entry.unlockedAt && ' · ' + copy.sub(entry)}
                    </span>
                  )}
                </span>
              </span>
            );
          })}
        </span>
      )}
      {summary && (
        <span
          className={clsx(
            'flex items-center gap-2 border-t border-white/10 pt-[min(3cqmin,10px)] font-label text-[clamp(9px,6cqmin,12px)] leading-tight font-bold uppercase',
            tiny ? 'justify-center' : 'justify-between',
          )}
        >
          {points}
          {(wide || detailed) && (
            <span className="h-1.5 min-w-6 flex-1 overflow-hidden rounded-full bg-white/10">
              <span
                className="block h-full bg-prism"
                style={{ width: (summary.unlocked / TROPHIES.length) * 100 + '%' }}
              />
            </span>
          )}
          {rank !== undefined && !tiny && (
            <span className="truncate">
              #{rank}{' '}
              <span className="text-muted">
                {t(width === 1 ? 'trophies.rankFriends' : 'trophies.rankAmongFriends')}
              </span>
            </span>
          )}
        </span>
      )}
    </span>
  );
}

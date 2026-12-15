import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { BookOpen, CheckCheck, Clapperboard, Film, Star, Orbit, Users } from 'lucide-react';
import {
  coverGradient,
  recentTrophies,
  TIER_MATERIAL,
  nextUpTrophies,
  useFlag,
  useHistory,
  useProfileGraph,
  useTrophyCabinet,
} from '@trackt/client';
import { trophyDefinition, TROPHY_TIER_POINTS } from '@trackt/shared';
import type {
  ProfileSummary,
  PublicProfile,
  Friend,
  PROFILE_METRICS,
  TrophyId,
} from '@trackt/shared';
import { useFormat } from '../../lib/format';
import { KindIcon } from '../ui/KindIcon';
import { Avatar } from '../ui/Avatar';
import { Badge } from '../trophies/Badge';

type Profile = ProfileSummary | PublicProfile;
type Metric = (typeof PROFILE_METRICS)[number];

export function TileTitle({ children }: { children: ReactNode }) {
  return (
    <span className="absolute top-[clamp(9px,9cqmin,20px)] left-[clamp(9px,9cqmin,20px)] z-10 max-w-[80%] truncate font-label text-[clamp(9px,6.4cqmin,13px)] leading-tight font-bold tracking-[0.1em] text-white/85 uppercase">
      {children}
    </span>
  );
}
function Empty() {
  const { t } = useTranslation();
  return (
    <span className="absolute inset-0 grid place-items-center px-2 text-center text-xs text-muted">
      {t('profile.bento.empty')}
    </span>
  );
}

const metrics = {
  episodesThisYear: [Film, '#ba9cff', '#6d50ff'],
  chaptersThisYear: [BookOpen, '#ffb683', '#ff7555'],
  completed: [CheckCheck, '#8efad0', '#1cb79c'],
  titles: [Clapperboard, '#8ee2ff', '#4688fc'],
  meanRating: [Star, '#ffe9a8', '#ffa332'],
} as const;

export function NumberArt({
  profile,
  kind,
  label,
}: {
  profile: Profile;
  kind: Metric;
  label: string;
}) {
  const { t } = useTranslation();
  const format = useFormat();
  const [Icon, light, dark] = metrics[kind];
  const value = profile.stats[kind === 'titles' ? 'titlesTracked' : kind];
  return (
    <span
      className="flex size-full flex-col items-center justify-center gap-[4cqmin]"
      style={{
        background: 'radial-gradient(ellipse at 50% 120%, ' + dark + '47, transparent 80%)',
      }}
    >
      <Icon
        style={{ color: light }}
        className="size-[14cqmin]"
        fill={kind === 'meanRating' ? 'currentColor' : 'none'}
      />
      <span
        className="bg-clip-text font-display text-[min(35cqmin,22cqw)] leading-[1.14] text-transparent"
        style={{ backgroundImage: 'linear-gradient(145deg,' + light + ',' + dark + ')' }}
      >
        {value === null
          ? '—'
          : kind === 'meanRating'
            ? format.score(value)
            : value.toLocaleString(format.locale)}
      </span>
      <span className="max-w-[90%] text-center font-label text-[clamp(9px,6.2cqmin,14px)] leading-tight font-bold tracking-[0.06em] text-white/75 uppercase">
        {label}
        {kind === 'meanRating' && (
          <span className="mt-1 block text-[5.5cqmin] text-muted">
            {t('profile.taste.rated', { count: profile.taste.ratedCount })}
          </span>
        )}
      </span>
    </span>
  );
}

function Poster({ item }: { item: Profile['favorites'][number] | Profile['inProgress'][number] }) {
  return item.coverUrl ? (
    <img
      alt={item.title}
      src={item.coverUrl}
      className="size-full object-cover"
      draggable={false}
    />
  ) : (
    <span
      style={{ background: coverGradient(item.kind, item.title) }}
      className="grid size-full place-items-center p-2 text-center text-xs font-bold"
    >
      {item.title}
    </span>
  );
}

export function FavoriteArt({ profile }: { profile: Profile }) {
  const { t } = useTranslation();
  const ranked = [...profile.favorites].sort((a, b) => a.rank - b.rank).slice(0, 3);
  return (
    <span className="absolute inset-0 overflow-hidden bg-linear-to-br from-[#4d2944] via-[#291a38] to-[#141319]">
      {ranked[0]?.coverUrl && (
        <img
          src={ranked[0].coverUrl}
          alt=""
          className="absolute inset-0 size-full scale-125 object-cover opacity-50 blur-3xl"
        />
      )}
      <TileTitle>
        {t('profile.favourites.title')} · {profile.favorites.length}
      </TileTitle>
      {!ranked.length ? (
        <Empty />
      ) : (
        ranked.map((entry, i) => {
          const shift =
            ranked.length === 1 ? 0 : ranked.length === 2 ? (i === 0 ? -31 : 31) : [0, -59, 59][i]!;
          return (
            <span
              key={entry.id}
              className="absolute top-1/2 left-1/2 aspect-2/3 h-[min(63cqh,60cqw)] overflow-hidden rounded-[4cqmin] shadow-[0_12px_30px_#0009] outline outline-white/15 transition-transform duration-300 motion-safe:group-hover:scale-105"
              style={{
                translate: 'calc(-50% + ' + shift + '%) -50%',
                rotate: shift / 5 + 'deg',
                zIndex: 3 - i,
              }}
            >
              <Poster item={entry} />
            </span>
          );
        })
      )}
      {!!ranked.length && (
        <span className="absolute inset-x-3 bottom-[6%] truncate text-center text-[clamp(10px,4cqmin,20px)] font-bold">
          {ranked.map((item) => item.title).join('  ·  ')}
        </span>
      )}
    </span>
  );
}
export function NowArt({ profile }: { profile: Profile }) {
  const { t } = useTranslation();
  const item = profile.inProgress[0];
  return (
    <span className="absolute inset-0 overflow-hidden bg-[#12151d]">
      {item?.coverUrl && (
        <img
          alt=""
          src={item.coverUrl}
          className="absolute inset-0 size-full scale-125 object-cover opacity-45 blur-2xl"
        />
      )}
      <TileTitle>
        {t('profile.rightNow.title')} · {profile.inProgressCount}
      </TileTitle>
      {item ? (
        <>
          <span className="absolute right-[5%] bottom-[-9%] aspect-2/3 h-[min(105cqh,59cqw)] rotate-8 overflow-hidden rounded-[6cqmin] shadow-2xl transition-transform group-hover:rotate-4">
            <Poster item={item} />
          </span>
          <span className="absolute top-[30%] left-[5%] flex w-[49%] flex-col gap-[4cqmin] text-left">
            <span className="line-clamp-2 text-[min(12cqmin,6.7cqw)] leading-tight font-bold text-balance">
              {item.title}
            </span>
            <span className="flex items-center gap-1.5 font-label text-[clamp(9px,7cqmin,16px)] font-semibold">
              <KindIcon kind={item.kind} className="size-[8cqmin]" />
              {item.total &&
              (item.kind === 'series' ||
                item.kind === 'anime' ||
                item.kind === 'manga' ||
                item.kind === 'webtoon')
                ? t(
                    item.kind === 'anime' || item.kind === 'series'
                      ? 'profile.rightNow.episodeOfTotal'
                      : 'profile.rightNow.chapterOfTotal',
                    { count: item.watched, total: item.total },
                  )
                : item.watched}
            </span>
            {item.total !== null && item.total > 0 && (
              <span className="h-[2cqmin] overflow-hidden rounded-full bg-white/20">
                <span
                  className="block h-full bg-prism"
                  style={{ width: Math.min(100, (item.watched / item.total) * 100) + '%' }}
                />
              </span>
            )}
          </span>
        </>
      ) : (
        <Empty />
      )}
    </span>
  );
}

export function TasteArt({ profile }: { profile: Profile }) {
  const { t } = useTranslation();
  const kinds = profile.taste.kinds;
  const total = kinds.reduce((s, k) => s + k.count, 0);
  let start = 0;
  const stops = kinds.map(({ kind, count }) => {
    const end = start + (100 * count) / total;
    const stop = 'var(--color-kind-' + kind + ') ' + start + '% ' + end + '%';
    start = end;
    return stop;
  });
  return (
    <>
      <TileTitle>{t('profile.taste.title')}</TileTitle>
      {!total ? (
        <Empty />
      ) : (
        <span className="flex size-full flex-col items-center justify-evenly gap-[5cqmin] bg-linear-to-t from-indigo-400/10 to-transparent pt-[17cqmin] pb-[6cqmin]">
          <span className="relative grid size-[min(69cqmin,58cqh)] shrink-0 place-items-center">
            <span
              className="absolute inset-0 rounded-full"
              style={{
                background: 'conic-gradient(' + stops.join(',') + ')',
                maskImage: 'radial-gradient(closest-side,transparent 71%,black 73%)',
              }}
            />
            <span className="max-w-[65%] truncate font-display text-[min(17cqmin,14cqh)]">
              {total}
            </span>
          </span>
          <span className="flex min-h-0 w-[80%] flex-col gap-[4cqmin] overflow-hidden">
            {kinds.map(({ kind, count }) => (
              <span
                key={kind}
                className="flex shrink-0 items-center gap-2 text-[clamp(9px,6cqmin,15px)] font-semibold"
              >
                <KindIcon kind={kind} className="size-[8cqmin]" />
                <span className="truncate">{t(`kind.plural.${kind}`)}</span>
                <span className="ml-auto text-muted">{Math.round((100 * count) / total)}%</span>
              </span>
            ))}
          </span>
        </span>
      )}
    </>
  );
}

export function FriendsArt({ profile, people }: { profile: Profile; people?: Friend[] }) {
  const { t } = useTranslation();
  const count = 'friendCount' in profile ? profile.friendCount : profile.stats.friendCount;
  return (
    <span className="flex size-full flex-col items-center justify-center gap-[7cqmin] bg-linear-to-br from-teal-300/10 to-emerald-500/5">
      <span className="flex -space-x-[6cqmin]">
        {people?.length ? (
          people
            .slice(0, 3)
            .map((friend) => (
              <Avatar
                key={friend.id}
                name={friend.username}
                src={friend.image}
                size={48}
                className="size-[28cqmin]! border-2 border-ink"
              />
            ))
        ) : (
          <Users className="size-[24cqmin] text-emerald-300" />
        )}
      </span>
      <span className="font-display text-[min(15cqmin,12cqw)] uppercase">
        {count} {t('social.friendLabel', { count })}
      </span>
      {people && people.length > 0 && (
        <span className="max-w-[85%] truncate text-[6.5cqmin] font-semibold text-muted">
          {people
            .slice(0, 3)
            .map((person) => person.name)
            .join(' · ')}
        </span>
      )}
    </span>
  );
}

export function TrophyArt({
  badges,
  points,
  rank,
  unlocked,
  total,
  locked = [],
}: {
  badges: TrophyId[];
  points?: number;
  rank?: number;
  unlocked?: number;
  total?: number;
  locked?: TrophyId[];
}) {
  const { t } = useTranslation();
  return (
    <span className="flex size-full flex-col justify-between gap-[2cqmin] bg-[radial-gradient(ellipse_at_bottom,#76335366,transparent_80%)] px-[7cqmin] py-[6cqmin]">
      <span className="flex items-center justify-between gap-2 font-label text-[clamp(9px,6cqmin,14px)] font-bold tracking-[0.07em] uppercase">
        <span className="truncate">{t('trophies.title')}</span>
        {unlocked !== undefined && (
          <span className="shrink-0 text-muted">
            {t('trophies.unlockedOfShort', { unlocked, total })}
          </span>
        )}
      </span>
      {badges.length ? (
        <span className="flex min-h-0 flex-1 items-center justify-evenly">
          {badges.map((id) => {
            const { tier } = trophyDefinition(id);
            const pending = locked.includes(id);
            return (
              <span key={id} className="flex w-[32%] flex-col items-center gap-[1cqmin]">
                <Badge
                  id={id}
                  className={
                    'mb-[1cqmin] block size-[min(31cqmin,23cqw)] drop-shadow-lg ' +
                    (pending ? 'opacity-45 grayscale' : '')
                  }
                />
                <span className="max-w-full truncate text-[clamp(9px,7cqmin,16px)] leading-tight font-bold">
                  {t(`trophies.names.${id}`)}
                </span>
                <span
                  style={{ color: TIER_MATERIAL[tier].fg }}
                  className="max-w-full truncate font-label text-[clamp(8px,5.6cqmin,12px)] font-bold uppercase"
                >
                  {pending
                    ? t('trophies.locked')
                    : t('trophies.tierPoints', {
                        tier: t(`trophies.tier.${tier}`),
                        points: TROPHY_TIER_POINTS[tier],
                      }) +
                      ' ' +
                      t('trophies.ptsUnit')}
                </span>
              </span>
            );
          })}
        </span>
      ) : (
        <Empty />
      )}
      {points !== undefined && (
        <span className="flex items-center justify-between gap-2 border-t border-white/10 pt-[3cqmin] font-label text-[clamp(9px,6cqmin,14px)] leading-tight font-bold uppercase">
          <span className="shrink-0 text-pink-ink">
            {points} {t('trophies.ptsUnit')}
          </span>
          {rank !== undefined && (
            <span className="truncate">
              #{rank} <span className="text-muted">{t('trophies.rankAmongFriends')}</span>
            </span>
          )}
        </span>
      )}
    </span>
  );
}
export function MyTrophyArt() {
  const { data } = useTrophyCabinet();
  if (!data) return null;
  const earned = recentTrophies(data, 3).map((item) => item.id);
  const locked = nextUpTrophies(data, 3 - earned.length).map((item) => item.id);
  return (
    <TrophyArt
      badges={[...earned, ...locked]}
      locked={locked}
      points={data.points}
      rank={data.friendsRank}
      unlocked={data.unlocked}
      total={data.total}
    />
  );
}

export function TimelineArt({ username }: { username?: string }) {
  const { t } = useTranslation();
  const { locale } = useFormat();
  const { entries } = useHistory({ username, limit: 200 });
  const now = new Date();
  const months = Array.from({ length: 12 }, (_, i) => {
    const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 11 + i, 1));
    const prefix = date.toISOString().slice(0, 7);
    return {
      label: date.toLocaleDateString(locale, { month: 'short', timeZone: 'UTC' }),
      count: entries.filter((item) => item.loggedOn.startsWith(prefix)).length,
    };
  });
  const max = Math.max(1, ...months.map((m) => m.count));
  return (
    <>
      <TileTitle>{t('profile.timeline.title')}</TileTitle>
      <span className="absolute inset-x-[5%] top-[29%] bottom-[10%] flex justify-between gap-[2%]">
        {months.map(({ label, count }) => (
          <span
            key={label}
            title={label + ' · ' + count}
            className="flex min-w-0 flex-1 flex-col items-center justify-end gap-[4cqmin]"
          >
            <span
              className="w-full max-w-9 rounded-[1.8cqmin] bg-linear-to-t from-violet-500 via-pink to-orange-300"
              style={{ height: count ? (count / max) * 75 + '%' : 3, opacity: count ? 1 : 0.18 }}
            />
            <span className="text-[min(6cqmin,2.7cqw)] font-semibold text-muted uppercase">
              {label}
            </span>
          </span>
        ))}
      </span>
    </>
  );
}

export function NebulaArt({ username }: { username: string }) {
  const { t } = useTranslation();
  const enabled = useFlag('profile.graph');
  const { data } = useProfileGraph(username, { enabled });
  const nodes = (data?.titles ?? []).slice(0, 72).map((title, i, list) => {
    const r = Math.sqrt((i + 1) / list.length);
    return { ...title, x: 160 + 134 * r * Math.cos(i * 2.4), y: 87 + 63 * r * Math.sin(i * 2.4) };
  });
  return (
    <span className="absolute inset-0 bg-[radial-gradient(ellipse_at_55%_55%,#442579,#17132c_60%,#0b0b12)]">
      <TileTitle>
        {t('profile.nebula.title')}
        {data && ' · ' + t('profile.bento.count', { count: data.total })}
      </TileTitle>
      {!nodes.length ? (
        <Orbit className="absolute top-1/3 left-1/3 size-1/3 text-violet-300" />
      ) : (
        <svg
          className="absolute inset-x-0 top-[10%] h-[87%] w-full"
          viewBox="0 0 320 160"
          aria-hidden
        >
          {nodes.map((node, i) =>
            nodes
              .slice(0, i)
              .filter((other) => other.genres.some((g) => node.genres.includes(g)))
              .slice(-3)
              .map((other) => (
                <line
                  key={node.id + other.id}
                  x1={node.x}
                  x2={other.x}
                  y1={node.y}
                  y2={other.y}
                  stroke="#b09afe"
                  opacity=".36"
                  strokeWidth=".7"
                />
              )),
          )}
          {nodes.map((node) => (
            <circle
              key={node.id}
              cx={node.x}
              cy={node.y}
              r={2 + Math.min(3, node.genres.length / 2)}
              fill={`var(--color-kind-${node.kind})`}
              style={{ filter: 'drop-shadow(0 0 4px #b8a2ff)' }}
            />
          ))}
        </svg>
      )}
    </span>
  );
}

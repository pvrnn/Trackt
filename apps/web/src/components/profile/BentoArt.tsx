import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { BookOpen, CheckCheck, Clapperboard, Film, Star, Users } from 'lucide-react';
import { coverGradient, useHistory } from '@trackt/client';
import type { ProfileSummary, PublicProfile, Friend, PROFILE_METRICS } from '@trackt/shared';
import { useFormat } from '../../lib/format';
import { KindIcon } from '../ui/KindIcon';
import { Avatar } from '../ui/Avatar';

type Profile = ProfileSummary | PublicProfile;
type Metric = (typeof PROFILE_METRICS)[number];

export function TileTitle({ children }: { children: ReactNode }) {
  return (
    <span className="absolute top-[clamp(9px,9cqmin,20px)] left-[clamp(9px,9cqmin,20px)] z-10 max-w-[80%] truncate bento-title">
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

export function FavoriteArt({
  profile,
  width,
  rows,
}: {
  profile: Profile;
  width: number;
  rows: number;
}) {
  const { t } = useTranslation();
  const ordered = [...profile.favorites].sort((a, b) => a.rank - b.rank);
  if (width > rows && ordered.length) {
    const picks = ordered.slice(0, width * rows);
    const columns = picks.length <= rows * 2 ? picks.length : 2;
    return (
      <span className="flex size-full flex-col gap-[min(5cqmin,14px)] bg-linear-to-br from-[#4d2944] via-[#291a38] to-[#141319] p-[min(7cqmin,18px)] text-left">
        <span className="bento-title">
          {t('profile.favourites.title')} · {ordered.length}
        </span>
        <span
          className="grid min-h-0 flex-1 auto-rows-fr gap-[min(3cqmin,10px)] [@container(width<480px)]:[--max-cols:2]"
          style={{ gridTemplateColumns: `repeat(min(${columns},var(--max-cols,4)),minmax(0,1fr))` }}
        >
          {picks.map((entry) => (
            <span
              key={entry.id}
              className="[container-type:size] relative isolate overflow-hidden rounded-[min(4cqmin,16px)] bg-black/20 ring-1 ring-white/10"
            >
              {entry.coverUrl && (
                <img
                  alt=""
                  src={entry.coverUrl}
                  className="absolute inset-0 -z-10 size-full scale-125 object-cover opacity-45 blur-xl"
                />
              )}
              <span className="flex size-full items-center gap-[min(4cqw,14px)] bg-linear-to-t from-black/60 to-transparent p-[min(5cqmin,16px)] [@container(aspect-ratio<1.45)]:flex-col [@container(aspect-ratio<1.45)]:gap-[3cqh] [@container(aspect-ratio<1.45)]:text-center">
                <span className="flex h-full shrink-0 items-center justify-center [@container(aspect-ratio<1.45)]:min-h-0 [@container(aspect-ratio<1.45)]:w-full [@container(aspect-ratio<1.45)]:flex-1">
                  <span className="aspect-2/3 h-full max-h-[128cqw] overflow-hidden rounded-[min(5cqmin,10px)] shadow-[0_6px_18px_#0007] outline outline-white/15">
                    <Poster item={entry} />
                  </span>
                </span>
                <span className="flex max-w-full min-w-0 flex-col gap-[min(2cqmin,6px)] leading-tight">
                  <span className="flex items-center gap-1 font-label text-[clamp(9px,12cqmin,11px)] font-bold tracking-label text-white/85 uppercase [@container(aspect-ratio<1.45)]:justify-center">
                    <KindIcon kind={entry.kind} className="size-3.5 shrink-0" />
                    <span className="truncate">
                      {t(`kind.singular.${entry.kind}`)} #{entry.rank}
                      {entry.year && ' · ' + entry.year}
                    </span>
                  </span>
                  <span className="line-clamp-1 text-[clamp(12px,min(7cqw,20cqh),21px)] font-bold [@container(height>110px)]:line-clamp-2">
                    {entry.title}
                  </span>
                  {!!entry.genres?.length && (
                    <span className="truncate text-[clamp(10px,4cqw,13px)] text-white/75 capitalize [@container(height<62px)]:hidden">
                      {entry.genres.join(' · ')}
                    </span>
                  )}
                </span>
              </span>
            </span>
          ))}
        </span>
      </span>
    );
  }
  const ranked = ordered.slice(0, width === 1 ? rows : 3);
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
              className="absolute top-1/2 left-1/2 aspect-2/3 h-[min(63cqh,78cqw)] overflow-hidden rounded-[4cqmin] shadow-[0_12px_30px_#0009] outline outline-white/15 transition-transform duration-300 motion-safe:group-hover:scale-105"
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
export function NowArt({
  profile,
  width,
  rows,
}: {
  profile: Profile;
  width: number;
  rows: number;
}) {
  const { t } = useTranslation();
  const item = profile.inProgress[0];
  if (item && width === 1) {
    return (
      <span className="absolute inset-0">
        <Poster item={item} />
        <span className="absolute inset-0 bg-linear-to-t from-black via-transparent to-black/65" />
        <TileTitle>{t('profile.rightNow.title')}</TileTitle>
        <span className="absolute inset-x-3 bottom-3 flex flex-col gap-1 text-left text-sm font-bold">
          <span className="line-clamp-2">{item.title}</span>
          {rows > 1 && (
            <span className="flex items-center gap-1 text-xs">
              <KindIcon kind={item.kind} />
              {item.watched}
              {item.total ? ' / ' + item.total : ''}
            </span>
          )}
        </span>
      </span>
    );
  }
  if (width >= 3 && profile.inProgress.length > 1) {
    return (
      <>
        <TileTitle>
          {t('profile.rightNow.title')} · {profile.inProgressCount}
        </TileTitle>
        <span className="absolute inset-x-[4%] top-[25%] bottom-[8%] flex gap-[4%]">
          {profile.inProgress.map((entry) => (
            <span key={entry.id} className="flex min-w-0 flex-1 flex-col items-center gap-[3cqmin]">
              <span className="aspect-2/3 h-[56%] overflow-hidden rounded-lg">
                <Poster item={entry} />
              </span>
              <span className="block max-w-full truncate text-[min(7cqmin,3cqw)] font-bold">
                {entry.title}
              </span>
              <span className="flex items-center gap-1 text-[min(6cqmin,2.7cqw)] text-muted">
                <KindIcon kind={entry.kind} className="size-[6cqmin]" />
                {entry.watched}
                {entry.total ? ' / ' + entry.total : ''}
              </span>
            </span>
          ))}
        </span>
      </>
    );
  }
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

export function TasteArt({
  profile,
  width,
  rows,
}: {
  profile: Profile;
  width: number;
  rows: number;
}) {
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
        <span
          className={
            'flex size-full items-center justify-evenly gap-[5cqmin] bg-linear-to-t from-indigo-400/10 to-transparent pt-[17cqmin] pb-[6cqmin] ' +
            (width >= 2 ? 'px-[7cqmin]' : 'flex-col')
          }
        >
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
          {(rows > 1 || width > 1) && (
            <span className="flex min-h-0 w-[80%] flex-col gap-[3cqmin] overflow-hidden">
              {kinds.slice(0, rows === 1 ? 4 : 6).map(({ kind, count }) => (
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
          )}
        </span>
      )}
    </>
  );
}

export function FriendsArt({
  profile,
  people,
  width,
  rows,
}: {
  profile: Profile;
  people?: Friend[];
  width: number;
  rows: number;
}) {
  const { t } = useTranslation();
  const count = 'friendCount' in profile ? profile.friendCount : profile.stats.friendCount;
  if (people?.length && (width > 1 || rows > 1))
    return (
      <span className="flex size-full flex-col justify-evenly gap-2 bg-[radial-gradient(ellipse_at_top_right,#23968c66,transparent_80%),radial-gradient(ellipse_at_bottom_left,#7765ff25,transparent_70%)] p-[8cqmin]">
        <span className="text-left font-label text-[clamp(10px,6cqmin,14px)] font-semibold uppercase">
          {count} {t('social.friendLabel', { count })}
        </span>
        <span className={rows > 1 ? 'flex flex-col gap-[8cqmin]' : 'flex justify-evenly gap-2'}>
          {people.slice(0, rows > 1 ? 4 : width + 1).map((person) => (
            <span
              key={person.id}
              className={
                'flex min-w-0 items-center gap-2 ' + (rows === 1 ? 'flex-col' : 'text-left')
              }
            >
              <Avatar
                name={person.username}
                src={person.image}
                size={36}
                className="size-[clamp(30px,26cqmin,52px)]! ring-2 ring-white/15"
              />
              <span className="max-w-full min-w-0">
                <span className="block truncate text-xs font-bold">{person.name}</span>
                <span className="block truncate text-[11px] text-muted">@{person.username}</span>
              </span>
            </span>
          ))}
        </span>
      </span>
    );
  return (
    <span className="flex size-full flex-col items-center justify-center gap-[7cqmin] bg-[radial-gradient(ellipse_at_top_right,#23968c66,transparent_80%),radial-gradient(ellipse_at_bottom_left,#7765ff25,transparent_70%)]">
      <span className="flex -space-x-[6cqmin] drop-shadow-lg [&>:nth-child(2)]:-translate-y-[4cqmin]">
        {people?.length ? (
          people
            .slice(0, 3)
            .map((friend) => (
              <Avatar
                key={friend.id}
                name={friend.username}
                src={friend.image}
                size={48}
                className="size-[30cqmin]! border-2 border-[#243339] ring-1 ring-white/20"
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

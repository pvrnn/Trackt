import type { ReactNode, CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { Pip } from '../pip/Pip';
import { SocialCard } from './SocialCard';
import { ProfileHeader } from './ProfileHeader';
import { X, Maximize2 } from 'lucide-react';
import { useState } from 'react';
import { Link } from '@tanstack/react-router';
import * as Dialog from '@radix-ui/react-dialog';
import {
  FavoriteArt,
  LibraryArt,
  FriendsArt,
  NumberArt,
  TasteArt,
  TimelineArt,
  NowArt,
  TileTitle,
} from './BentoArt';
import clsx from 'clsx';
import { useFlag, fitSocialTile, ownProfileGrid, profileGrid, type GridTile } from '@trackt/client';
import {
  profileColumns,
  PROFILE_METRICS,
  type Friend,
  type PublicProfile,
  type ProfileSummary,
  type ProfileUser,
} from '@trackt/shared';
import { BentoBuilder, type Editor } from './BentoBuilder';

import { Favourites } from './Favourites';
import { MyTrophyWidget, TrophyWidget } from './TrophyWidget';
import { ProfileNebula } from './ProfileNebula';

import { ProfileTimeline, RightNow, TasteCard, RecentActivity } from './ProfileSections';

export function ProfileBento({
  profile,
  friends,
  friendList,
  trophies,
  editor,
}: {
  profile: ProfileSummary | PublicProfile;
  friends?: ReactNode;
  friendList?: Friend[];
  trophies?: ReactNode;
  editor?: Editor;
}) {
  const { t } = useTranslation();
  const graph = useFlag('profile.graph');
  const own = !('userId' in profile);
  const baseLayout = editor?.draft ?? (own ? ownProfileGrid : profileGrid)(profile.layout, graph);
  const layout = fitSocialTile(
    baseLayout,
    profile.user.socialLinks,
    profile.user.discord,
    profile.user.steam,
  );
  const tiles = layout.tiles.filter(
    (tile) => (own || tile.kind !== 'library') && (graph || tile.kind !== 'nebula'),
  );
  const [open, setOpen] = useState<GridTile | null>(null);
  const username = own ? undefined : profile.user.username;
  const labels = {
    pip: 'Pip',
    social: t('profile.edit.socialLinks'),
    library: t('history.library.title'),
    favorites: t('profile.favourites.title'),
    metrics: t('profile.bento.metrics'),
    episodesThisYear: t('profile.stats.episodesThisYear'),
    chaptersThisYear: t('profile.stats.chaptersThisYear'),
    meanRating: t('profile.stats.meanRating'),
    completed: t('profile.stats.completed'),
    titles: t('profile.stats.titles'),
    now: t('profile.rightNow.title'),
    taste: t('profile.taste.title'),
    timeline: t('profile.timeline.title'),
    nebula: t('profile.nebula.title'),
    friends: t('profile.bento.friends'),
    trophies: t('trophies.title'),
    recent: t('profile.recent.title'),
    image: t('profile.bento.image'),
  };
  function content(tile: GridTile, embedded = false) {
    switch (tile.kind) {
      case 'taste':
        return (
          <TasteCard
            taste={profile.taste}
            meanRating={profile.stats.meanRating}
            emptyMessage={
              own
                ? t('profile.taste.emptyOwn')
                : t('profile.taste.emptyOther', { name: profile.user.name })
            }
          />
        );
      case 'nebula':
        return <ProfileNebula username={profile.user.username} />;
      case 'friends':
        return friends;
      case 'trophies':
        return trophies;
      case 'favorites':
        return (
          <Favourites
            embedded={embedded}
            favorites={profile.favorites}
            own={own}
            emptyMessage={
              own
                ? t('profile.favourites.emptyOwn')
                : t('profile.favourites.emptyOther', { name: profile.user.name })
            }
          />
        );
      case 'now':
        if (!profile.inProgress.length) return <p>{t('profile.bento.empty')}</p>;
        return (
          <RightNow
            entries={profile.inProgress}
            total={profile.inProgressCount}
            username={username}
          />
        );
      case 'timeline':
        return <ProfileTimeline username={username} fill={embedded} />;
      case 'recent':
        return (
          <RecentActivity
            activity={profile.activity}
            username={username}
            emptyMessage={own ? t('profile.recent.emptyOwn') : t('profile.recent.emptyPublic')}
          />
        );
    }
  }

  function detailed(tile: GridTile) {
    if (tile.kind === 'favorites') return profileColumns(tile) >= 2 && profile.favorites.length > 0;
    return (
      tile.position.rows >= 2 &&
      profileColumns(tile) >= 2 &&
      (['timeline', 'recent', 'taste', 'now'].includes(tile.kind) ||
        (tile.kind === 'friends' && own))
    );
  }
  function art(tile: GridTile, user: ProfileUser = profile.user) {
    const size = { width: profileColumns(tile), rows: tile.position.rows };
    switch (tile.kind) {
      case 'pip':
        return (
          <span className="absolute inset-0 flex flex-col items-center justify-center bg-[url('/stardust.svg'),radial-gradient(ellipse_at_55%_30%,#7152a4,#362453_54%,#19172e)] bg-cover">
            <Pip className="w-[78cqmin] drop-shadow-[0_6px_12px_#160d3380]" still={!!editor} />
            <span className="flex items-center gap-[4cqmin] font-label text-[clamp(11px,8cqmin,20px)] font-bold tracking-btn uppercase">
              {own ? t('home.picks.widget') : 'Pip'}
            </span>
          </span>
        );
      case 'library':
        return <LibraryArt profile={profile} compact={size.width === 1} />;
      case 'social':
        return <SocialCard steam={user.steam} discord={user.discord} links={user.socialLinks} />;
      case 'image':
        return (
          <img
            src={tile.src}
            alt={tile.alt}
            className={clsx(
              'size-full',
              size.width >= 3 && size.rows === 1
                ? 'object-contain lg:object-cover'
                : 'object-cover',
            )}
          />
        );
      case 'favorites':
        return <FavoriteArt profile={profile} {...size} />;
      case 'taste':
        return <TasteArt profile={profile} {...size} />;
      case 'now':
        return <NowArt profile={profile} {...size} />;
      case 'nebula':
        return <ProfileNebula username={profile.user.username} compact />;
      case 'timeline':
        return <TimelineArt username={username} />;
      case 'friends':
        return <FriendsArt profile={profile} people={friendList} {...size} />;
      case 'trophies':
        return own ? (
          <MyTrophyWidget {...size} />
        ) : (
          <TrophyWidget {...size} badges={profile.badges ?? []} summary={profile.trophySummary} />
        );
      case 'recent':
        return (
          <>
            <TileTitle>{labels.recent}</TileTitle>
            <span className="absolute inset-x-[6%] top-[27%] flex flex-col gap-[6cqmin]">
              {profile.activity.slice(0, Math.min(8, 3 * size.rows)).map((item, i) => (
                <span
                  key={i}
                  className="flex items-center justify-between gap-2 text-[min(8cqmin,5cqw)] font-semibold"
                >
                  <span className="truncate">{item.title}</span>
                  <span className="text-pink-ink">{item.detail}</span>
                </span>
              ))}
            </span>
          </>
        );
      case 'metrics':
        return null;
      default:
        return <NumberArt profile={profile} kind={tile.kind} label={labels[tile.kind]} />;
    }
  }
  function panel(tile: GridTile, preview = false) {
    return (
      <div
        className={clsx(
          'h-full bg-[radial-gradient(ellipse_at_100%_0%,var(--glow),transparent_78%),radial-gradient(ellipse_at_bottom_left,#7765ff1c,transparent_65%)] [&_h2]:bento-title',
          preview ? '[zoom:0.65] overflow-hidden' : 'scrollbar-thin overflow-y-auto',
          tile.kind === 'favorites' && '[--glow:#d7498e50]',
          tile.kind === 'friends' && '[--glow:#23968c55]',
          tile.kind === 'taste' && '[--glow:#a353bc52]',
          tile.kind === 'recent' && '[--glow:#b84b7845]',
          tile.kind === 'timeline' && 'p-0! [--glow:#486dd253]',
          tile.kind === 'now' && '[--glow:#ec904442]',
          tile.kind === 'friends' || tile.kind === 'taste'
            ? '[&>section]:min-h-full [&>section]:rounded-none [&>section]:border-0 [&>section]:bg-transparent [&>section]:p-[clamp(12px,4cqmin,22px)]'
            : 'p-[clamp(12px,4cqmin,22px)]',
        )}
      >
        {content(tile, true)}
      </div>
    );
  }
  function previewCard(tile: GridTile, user: ProfileUser) {
    return detailed(tile) ? panel(tile, true) : art(tile, user);
  }
  function display(tile: GridTile, user: ProfileUser) {
    const name = labels[tile.kind];
    const surface =
      'group relative block size-full overflow-hidden [--tile-radius:clamp(16px,2vw,28px)] rounded-(--tile-radius) squircle bg-[#201f26] text-fg shadow-[inset_0_1px_0_#ffffff17] [container-type:size]';
    const active =
      surface +
      ' cursor-pointer transition hover:brightness-115 focus-visible:ring-2 focus-visible:ring-pink';
    const body = art(tile, user);
    if (detailed(tile)) return <div className={surface}>{panel(tile)}</div>;
    if (tile.kind === 'pip') {
      return own ? (
        <Link to="/recommendations" search={{ pip: true }} className={active}>
          {body}
        </Link>
      ) : (
        <div className={surface}>{body}</div>
      );
    }
    if (tile.kind === 'library')
      return (
        <Link to="/library" className={active}>
          {body}
        </Link>
      );
    if (tile.kind === 'nebula')
      return (
        <div className={surface}>
          {open?.kind !== 'nebula' && body}
          <button
            aria-label={t('profile.nebula.expand')}
            className="absolute right-2 bottom-2 grid size-8 cursor-pointer place-items-center rounded-full border border-white/20 bg-ink/70 hover:text-pink"
            onClick={() => setOpen(tile)}
          >
            <Maximize2 size={15} />
          </button>
        </div>
      );
    if (
      tile.kind === 'social' ||
      tile.kind === 'image' ||
      (!own && (tile.kind === 'friends' || tile.kind === 'trophies'))
    )
      return <div className={surface}>{body}</div>;
    if (PROFILE_METRICS.some((metric) => metric === tile.kind))
      return (
        <Link
          className={active}
          to="/users/$username/history"
          params={{ username: profile.user.username }}
          search={
            tile.kind === 'episodesThisYear' || tile.kind === 'chaptersThisYear'
              ? { year: new Date().getUTCFullYear() }
              : {}
          }
        >
          {body}
        </Link>
      );
    return (
      <button title={name} onClick={() => setOpen(tile)} className={active}>
        {body}
      </button>
    );
  }
  function renderBoard(user: ProfileUser, boardTiles: GridTile[] = tiles) {
    return (
      <div className="@container">
        <div className="grid grid-flow-dense auto-rows-[calc((100cqw_-_12px)/2)] grid-cols-2 gap-3 sm:auto-rows-[calc((100cqw_-_24px)/3)] sm:grid-cols-3 lg:auto-rows-[calc((100cqw_-_60px)/6)] lg:grid-cols-6">
          {[...boardTiles]
            .sort((a, b) => a.position.y - b.position.y || a.position.x - b.position.x)
            .map((tile, i) => {
              const { x, y, rows } = tile.position;
              const width = profileColumns(tile);
              return (
                <div
                  key={tile.kind === 'image' ? i : tile.kind}
                  style={
                    {
                      '--col': x + 1 + ' / span ' + width,
                      '--row': y + 1 + ' / span ' + rows,
                    } as CSSProperties
                  }
                  className={clsx(
                    'min-h-0 min-w-0 lg:col-(--col)! lg:row-(--row)!',
                    width > 1 && 'col-span-2',
                    width >= 3 && 'sm:col-span-3',
                    rows > 1 && 'row-span-2',
                  )}
                >
                  {display(tile, user)}
                </div>
              );
            })}
        </div>
      </div>
    );
  }
  return (
    <>
      {editor ? (
        <BentoBuilder
          graph={graph}
          editor={editor}
          labels={labels}
          render={previewCard}
          renderPreview={(user, draft) => (
            <>
              <ProfileHeader
                user={user}
                stats={profile.stats}
                showLinks={!layout.tiles.some((tile) => tile.kind === 'social')}
                friendsMeta={null}
                action={null}
              />
              {renderBoard(
                user,
                draft.tiles.filter((tile) => graph || tile.kind !== 'nebula'),
              )}
            </>
          )}
        />
      ) : (
        renderBoard(profile.user)
      )}
      {open && (
        <Dialog.Root
          open
          onOpenChange={(next) => {
            if (!next) setOpen(null);
          }}
        >
          <Dialog.Portal>
            <Dialog.Overlay className="fixed inset-0 z-30 bg-black/70 backdrop-blur-md" />
            <Dialog.Content
              aria-describedby={undefined}
              className={clsx(
                'fixed top-1/2 left-1/2 z-30 max-h-[90dvh] w-[94vw] -translate-x-1/2 -translate-y-1/2 overflow-auto rounded-3xl border border-white/15 bg-ink p-5 pt-12 text-fg sm:p-8 sm:pt-14',
                open.kind === 'nebula' ? 'max-w-[1360px]' : 'max-w-4xl',
              )}
            >
              <Dialog.Title className="sr-only">{labels[open.kind]}</Dialog.Title>
              <Dialog.Close
                aria-label={t('trophies.close')}
                className="absolute top-2 right-3 grid size-9 cursor-pointer place-items-center rounded-full bg-white/10"
              >
                <X size={18} />
              </Dialog.Close>
              {content(open)}
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      )}
    </>
  );
}

import { ArrowRight, Plus } from 'lucide-react';
import { Link } from '@tanstack/react-router';
import clsx from 'clsx';
import { useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { MEDIA_KINDS, type FavoriteEntry, type MediaKind } from '@trackt/shared';
import { useDragScroll } from '../../lib/use-drag-scroll';
import { useLabels } from '../../lib/labels';
import { CoverCard } from '../media/CoverCard';
import { GlassCard } from '../ui/GlassCard';
import { KindIcon } from '../ui/KindIcon';
import { Tooltip } from '../ui/Tooltip';
import { InlineIcon } from '../ui/InlineIcon';

const ROW = 6;
const TOP = 'top';
type Tab = MediaKind | typeof TOP;

/**
 * Ranked per-kind favourites, shared by the own and the public profile
 * (ADR-0006 phase 4). One row at a time: TOP PICKS is every kind's #1, a kind
 * tab is that kind's ranking. `own` gates the trailing "find more" tile: on
 * someone else's profile it would act on *your* favourites.
 */
export function Favourites({
  favorites,
  own,
  emptyMessage,
  embedded = false,
}: {
  favorites: FavoriteEntry[];
  own: boolean;
  emptyMessage: string;
  embedded?: boolean;
}) {
  const { t } = useTranslation();
  const labels = useLabels();
  const [tab, setTab] = useState<Tab>(TOP);
  const [expanded, setExpanded] = useState(false);

  const blocks = MEDIA_KINDS.map((kind) => ({
    kind,
    items: favorites.filter((entry) => entry.kind === kind),
  })).filter((block) => block.items.length > 0);
  const block = tab === TOP ? undefined : blocks.find((candidate) => candidate.kind === tab);

  const heading = (
    <div className="flex items-baseline gap-3.5">
      <h2
        id="favourites-heading"
        className={embedded ? 'bento-title' : 'font-heading text-[32px] uppercase'}
      >
        {t('profile.favourites.title')}
        {embedded && ' · ' + favorites.length}
      </h2>
      {!embedded && favorites.length > 0 && (
        <span className="font-label text-xs font-semibold tracking-[0.08em] text-dim">
          {t('profile.favourites.total', { count: favorites.length })}
        </span>
      )}
    </div>
  );

  if (blocks.length === 0) {
    return (
      <section aria-labelledby="favourites-heading" className="flex flex-col gap-4">
        {heading}
        <GlassCard className="px-6 py-5 text-[15px] text-muted">{emptyMessage}</GlassCard>
      </section>
    );
  }

  const row = block
    ? (embedded || expanded ? block.items : block.items.slice(0, ROW)).map((entry) => ({
        entry,
        eyebrow: t('profile.favourites.rank', { rank: entry.rank }),
      }))
    : blocks.map(({ kind, items }) => ({
        entry: items[0] as FavoriteEntry,
        eyebrow: t('profile.favourites.topOf', { kind: labels.kindSingular(kind) }),
      }));
  const hidden = block ? block.items.length - ROW : 0;

  const pick = (next: Tab) => {
    setTab(next);
    setExpanded(false);
  };

  const tabs: { key: Tab; label: string; count: number | null }[] = [
    { key: TOP, label: t('profile.favourites.topPicks'), count: null },
    ...blocks.map(({ kind, items }) => ({
      key: kind,
      label: labels.kind(kind),
      count: items.length,
    })),
  ];

  return (
    <section
      aria-labelledby="favourites-heading"
      className={clsx('flex flex-col gap-1.5', embedded && 'h-full')}
    >
      {heading}
      <div
        className={clsx(
          'flex shrink-0 overflow-x-auto shadow-[inset_0_-1px_0_var(--color-divider)] [&>button]:shrink-0',
          embedded
            ? 'mb-[2cqh] scrollbar-none [&>button]:px-[min(1.4cqw,14px)] [&>button]:py-[3cqh] [&>button]:text-[clamp(10px,1.5cqw,12px)] [@container(height<240px)]:mb-0 [@container(height<240px)]:[&>button]:py-1'
            : 'mb-3.5',
        )}
      >
        {tabs.map((item) => {
          const on = item.key === tab;
          return (
            <button
              key={item.key}
              type="button"
              title={embedded ? item.label : undefined}
              aria-pressed={on}
              onClick={() => pick(item.key)}
              className={clsx(
                embedded &&
                  'whitespace-nowrap [@container(width<560px)]:flex-1 [@container(width<560px)]:justify-center [@container(width<560px)]:gap-1',
                'relative flex cursor-pointer items-center gap-2 px-3.5 py-3.25 font-label text-xs font-bold tracking-[0.08em] uppercase transition hover:text-fg',
                on ? 'text-fg' : 'text-muted',
              )}
            >
              {item.key !== TOP && <KindIcon kind={item.key} className="size-4 shrink-0" />}
              <span
                className={
                  embedded && item.key !== TOP ? '[@container(width<560px)]:sr-only' : undefined
                }
              >
                {item.label}
              </span>
              {item.count !== null && <span className="font-medium text-dim">{item.count}</span>}
              <span
                aria-hidden
                className={clsx(
                  'absolute inset-x-2.5 bottom-0 h-0.5 rounded-full',
                  on ? 'bg-prism' : 'bg-transparent',
                )}
              />
            </button>
          );
        })}
      </div>
      <FavouriteShelf key={tab} embedded={embedded}>
        {row.map(({ entry, eyebrow }) => (
          <li key={entry.id} className={embedded ? undefined : 'min-w-0'}>
            <Link to="/media/$slug" params={{ slug: entry.slug }} className="group/cover block">
              <CoverCard
                kind={entry.kind}
                title={entry.title}
                coverUrl={entry.coverUrl ?? undefined}
                className="transition-transform duration-150 group-hover/cover:-translate-y-0.75 motion-reduce:transition-none motion-reduce:group-hover/cover:translate-y-0"
                caption={
                  <span className="flex items-center gap-1.5 font-label text-[10px] font-bold tracking-label text-muted uppercase">
                    <KindIcon kind={entry.kind} className="size-3 shrink-0" />
                    {eyebrow}
                  </span>
                }
              />
            </Link>
          </li>
        ))}
        {own && block && block.items.length < ROW && (
          <li>
            <Tooltip label={t('profile.favourites.findMore')}>
              <Link
                to="/search"
                search={{ kind: block.kind }}
                aria-label={t('profile.favourites.findMore')}
                className="flex aspect-2/3 items-center justify-center rounded-cover border border-dashed border-white/20 text-faint transition squircle hover:border-pink hover:text-pink"
              >
                <Plus aria-hidden className="size-6" strokeWidth={2} />
              </Link>
            </Tooltip>
          </li>
        )}
      </FavouriteShelf>
      {!embedded && hidden > 0 && (
        <button
          type="button"
          onClick={() => setExpanded((value) => !value)}
          className="mt-3 inline-flex cursor-pointer items-center gap-1.5 self-start font-label text-xs font-bold tracking-[0.08em] text-pink"
        >
          {expanded
            ? t('profile.favourites.showFewer')
            : t('profile.favourites.seeAll', { count: block?.items.length ?? 0 })}
          {!expanded && <InlineIcon icon={ArrowRight} />}
        </button>
      )}
    </section>
  );
}

function FavouriteShelf({ embedded, children }: { embedded: boolean; children: ReactNode }) {
  const scroller = useRef<HTMLUListElement>(null);
  useDragScroll(scroller);
  return (
    <ul
      ref={embedded ? scroller : undefined}
      className={
        embedded
          ? 'favourite-shelf [container-type:size] flex scrollbar-thin min-h-0 flex-1 cursor-grab items-start justify-start overflow-x-auto overflow-y-hidden select-none data-dragging:cursor-grabbing pointer-coarse:snap-x data-dragging:[&_*]:cursor-grabbing [&_a]:cursor-grab'
          : 'grid grid-cols-[repeat(auto-fill,minmax(min(42%,140px),1fr))] gap-3.5'
      }
    >
      {children}
    </ul>
  );
}

import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useInView } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Picks, SearchResult } from '@trackt/shared';
import { useDragScroll } from '../../lib/use-drag-scroll';
import { useLabels } from '../../lib/labels';
import { DiscoverPoster } from '../search/DiscoverPoster';

const arrow =
  'grid size-9 cursor-pointer place-items-center rounded-full border border-glass-border-strong bg-glass transition-colors hover:bg-white/15 disabled:cursor-default disabled:opacity-30';

export function PicksShelf({ kind, type, genre, sourceTitle, items }: Picks['shelves'][number]) {
  const labels = useLabels();
  const { t } = useTranslation();
  const title = type
    ? t(`home.picks.shelves.${type}`, { source: sourceTitle ?? '', genre: genre ?? '' })
    : labels.kind(kind);
  const shelf = useRef<HTMLDivElement>(null);
  const visible = useInView(shelf, { once: true, margin: '600px 0px' });
  return (
    <div ref={shelf}>
      <PosterShelf
        title={title}
        genre={type ? labels.kind(kind) : genre}
        items={visible ? items : items.map((item) => ({ ...item, coverUrl: null }))}
      />
    </div>
  );
}

export function PosterShelf({
  title,
  prompt,
  genre,
  items,
}: {
  title: string;
  prompt?: string;
  genre?: string | null;
  items: (SearchResult & { reason?: string })[];
}) {
  const { t } = useTranslation();
  const row = useRef<HTMLDivElement>(null);
  const stopFling = useDragScroll(row);
  const [previous, setPrevious] = useState(false);
  const [next, setNext] = useState(false);

  useEffect(() => {
    const el = row.current;
    if (!el) return;
    const update = () => {
      setPrevious(el.scrollLeft > 1);
      setNext(el.scrollWidth - el.clientWidth - el.scrollLeft > 1);
    };
    const observer = new ResizeObserver(update);
    observer.observe(el);
    el.addEventListener('scroll', update);
    return () => {
      observer.disconnect();
      el.removeEventListener('scroll', update);
    };
  }, [items.length]);

  function move(direction: number) {
    const el = row.current;
    if (!el?.firstElementChild) return;
    stopFling();
    const stride =
      el.firstElementChild.getBoundingClientRect().width +
      parseFloat(getComputedStyle(el).columnGap);
    const page = Math.max(1, Math.floor(el.clientWidth / stride));
    el.scrollBy({
      left: direction * page * stride,
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches
        ? 'instant'
        : 'smooth',
    });
  }

  return (
    <section aria-label={[title, prompt, genre].filter(Boolean).join(' · ')}>
      <div className="mb-2 flex items-center justify-between gap-3">
        <h2 className="min-w-0 font-heading text-2xl wrap-anywhere uppercase sm:text-3xl">
          {prompt && (
            <img
              src="/icon.svg"
              width="32"
              height="32"
              alt="Pip"
              className="mr-2 inline-block align-middle"
            />
          )}
          {title}
          {prompt && (
            <span className="ml-2 font-sans text-lg font-semibold text-pink-ink normal-case sm:text-xl">
              “{prompt}”
            </span>
          )}
          {genre && <span className="text-pink-ink"> · {genre}</span>}
        </h2>
        {(previous || next) && (
          <div className="flex shrink-0 gap-2">
            <button
              type="button"
              className={arrow}
              aria-label={t('home.picks.previous')}
              disabled={!previous}
              onClick={() => move(-1)}
            >
              <ChevronLeft size={18} />
            </button>
            <button
              type="button"
              className={arrow}
              aria-label={t('home.picks.next')}
              disabled={!next}
              onClick={() => move(1)}
            >
              <ChevronRight size={18} />
            </button>
          </div>
        )}
      </div>
      <div
        ref={row}
        className="scrollbar-none grid cursor-grab auto-cols-[40%] grid-flow-col gap-3 overflow-x-auto overflow-y-hidden py-1 select-none data-dragging:cursor-grabbing sm:auto-cols-[26%] sm:gap-4 md:auto-cols-[21%] lg:auto-cols-[17%] xl:auto-cols-[14.5%] data-dragging:[&_*]:cursor-grabbing [&_a]:cursor-grab [&_a]:focus-visible:outline-offset-[-2px]"
        style={{
          maskImage: next ? 'linear-gradient(to right, black 93%, transparent)' : undefined,
        }}
      >
        {items.map((item) => (
          <DiscoverPoster key={item.id} item={item} context={item.reason} />
        ))}
      </div>
    </section>
  );
}

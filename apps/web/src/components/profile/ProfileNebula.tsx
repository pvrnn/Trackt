import { useNavigate } from '@tanstack/react-router';
import clsx from 'clsx';
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Maximize2, Minimize2 } from 'lucide-react';
import type { MediaKind } from '@trackt/shared';
import { profileGraphModel, useFlag, useProfileGraph } from '@trackt/client';
import { useLabels } from '../../lib/labels';
import { Chip } from '../ui/Chip';
import { GlassCard } from '../ui/GlassCard';
import { InlineIcon } from '../ui/InlineIcon';
import { kindDotClass } from '../ui/KindDot';
import { Bone } from '../ui/Skeleton';
import { profileCardClass, SectionHeading } from './ProfileSections';

const NebulaCanvas = lazy(() => import('./NebulaCanvas'));

/** In the profile's aside; the expanded overlay takes the page's normal width. */
const COMPACT_FRAME = 'h-[240px] sm:h-[280px]';
const BIG_FRAME = 'h-[62vh] sm:h-[72vh]';

const expandButtonClass =
  'inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-glass-border bg-glass px-4 py-2 font-label text-[11px] font-bold tracking-[0.08em] text-muted transition squircle hover:border-pink hover:text-pink';

// Floats on the compact card where the expanded view's search box sits.
const expandOverlayClass =
  'absolute top-3 right-3 z-10 flex h-9 cursor-pointer items-center gap-2 rounded-full border border-glass-border-strong bg-ink/70 px-3.5 font-label text-[11px] font-bold tracking-[0.08em] text-muted backdrop-blur transition hover:border-pink hover:text-pink';

/**
 * The profile nebula: the subject's library as an Obsidian-style graph, each
 * title linked to its genres. Nothing is fetched until the section nears the
 * viewport, and the simulation is its own chunk.
 */
export function ProfileNebula({ username }: { username: string }) {
  const enabled = useFlag('profile.graph');
  return enabled ? <Nebula username={username} /> : null;
}

function Nebula({ username }: { username: string }) {
  const { t } = useTranslation();
  const labels = useLabels();
  const navigate = useNavigate();
  const anchor = useRef<HTMLElement>(null);
  const [near, setNear] = useState(false);
  const [hidden, setHidden] = useState<ReadonlySet<MediaKind>>(new Set());
  const [expanded, setExpanded] = useState(false);

  // The expanded overlay is a page of its own: Escape closes, scroll stays put.
  useEffect(() => {
    if (!expanded) return;
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && setExpanded(false);
    document.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
    };
  }, [expanded]);

  useEffect(() => {
    const element = anchor.current;
    if (!element || near) return;
    const observer = new IntersectionObserver(([entry]) => entry?.isIntersecting && setNear(true), {
      rootMargin: '400px',
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [near]);

  const graph = useProfileGraph(username, { enabled: near });
  const model = useMemo(
    () => (graph.data ? profileGraphModel(graph.data, hidden) : null),
    [graph.data, hidden],
  );
  const kinds = useMemo(() => {
    const counts = new Map<MediaKind, number>();
    for (const title of graph.data?.titles ?? [])
      counts.set(title.kind, (counts.get(title.kind) ?? 0) + 1);
    return [...counts].sort(([, a], [, b]) => b - a);
  }, [graph.data]);

  // A graph of one title, or of none, is not worth a section.
  if (graph.isError || graph.data === null || (graph.data && graph.data.titles.length < 2))
    return null;

  const data = graph.data;
  const toggle = (kind: MediaKind) =>
    setHidden((current) => {
      const next = new Set(current);
      if (next.has(kind)) next.delete(kind);
      else next.add(kind);
      return next;
    });

  const hint =
    data && data.total > data.titles.length
      ? t('profile.nebula.capped', { shown: data.titles.length, total: data.total })
      : t('profile.nebula.hint');

  const heading = (big: boolean) => (
    <SectionHeading
      id="nebula-heading"
      title={t('profile.nebula.title')}
      aside={
        <>
          <span className="font-label text-xs font-semibold tracking-[0.08em] text-dim">
            {hint}
          </span>
          {big && (
            <>
              <span className="flex-1" />
              <button
                type="button"
                onClick={() => setExpanded(false)}
                className={expandButtonClass}
              >
                <InlineIcon icon={Minimize2} />
                {t('profile.nebula.collapse')}
              </button>
            </>
          )}
        </>
      }
    />
  );

  // The canvas with its overlays. One canvas at a time: the compact card unmounts while expanded.
  const canvas = (withControls: boolean) => (
    <>
      {model ? (
        <Suspense fallback={<Bone className="size-full rounded-none" />}>
          <NebulaCanvas
            model={model}
            onOpen={(slug) => void navigate({ to: '/media/$slug', params: { slug } })}
            controls={withControls}
          />
        </Suspense>
      ) : (
        <Bone className="size-full rounded-none" />
      )}
      {withControls && (
        <p className="pointer-events-none absolute top-3 left-4 font-label text-[11px] font-semibold tracking-[0.08em] text-faint">
          {t('profile.nebula.help')}
        </p>
      )}
    </>
  );

  // Expanded: the page's normal width, with every control — search, replay, zoom, filters.
  if (expanded) {
    return createPortal(
      <div
        className="fixed inset-0 z-40 overflow-y-auto bg-ink/80 backdrop-blur-sm"
        onClick={() => setExpanded(false)}
      >
        <div
          className="mx-auto flex min-h-full max-w-[1360px] flex-col gap-4 px-4 py-8 sm:px-10"
          onClick={(event) => event.stopPropagation()}
        >
          {heading(true)}
          {kinds.length > 1 && (
            <div className="flex flex-wrap gap-2">
              {kinds.map(([kind, count]) => (
                <Chip
                  key={kind}
                  selected={!hidden.has(kind)}
                  onClick={() => toggle(kind)}
                  className="inline-flex items-center gap-2"
                >
                  <span aria-hidden className={`size-2 rounded-full ${kindDotClass[kind]}`} />
                  {labels.kind(kind)}
                  <span className="text-dim">{count}</span>
                </Chip>
              ))}
            </div>
          )}
          <GlassCard className={`relative overflow-hidden ${BIG_FRAME}`}>{canvas(true)}</GlassCard>
        </div>
      </div>,
      document.body,
    );
  }

  // Compact: a boxed card like the Taste card above — canvas only, EXPAND floating on it.
  return (
    <section ref={anchor} className="min-w-0">
      <GlassCard
        as="section"
        aria-labelledby="nebula-heading"
        className={clsx(profileCardClass, 'gap-4')}
      >
        <SectionHeading
          id="nebula-heading"
          title={t('profile.nebula.title')}
          aside={
            <span className="font-label text-xs font-semibold tracking-[0.08em] text-dim">
              {hint}
            </span>
          }
        />
        <div className={`relative overflow-hidden rounded-cover ${COMPACT_FRAME}`}>
          {canvas(false)}
          <button
            type="button"
            onClick={() => setExpanded(true)}
            aria-label={t('profile.nebula.expand')}
            className={expandOverlayClass}
          >
            <InlineIcon icon={Maximize2} />
            {t('profile.nebula.expand')}
          </button>
        </div>
      </GlassCard>
    </section>
  );
}

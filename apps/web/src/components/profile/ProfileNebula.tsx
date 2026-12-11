import { useNavigate } from '@tanstack/react-router';
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { MediaKind } from '@trackt/shared';
import { profileGraphModel, useFlag, useProfileGraph } from '@trackt/client';
import { useLabels } from '../../lib/labels';
import { Chip } from '../ui/Chip';
import { GlassCard } from '../ui/GlassCard';
import { kindDotClass } from '../ui/KindDot';
import { Bone } from '../ui/Skeleton';
import { SectionHeading } from './ProfileSections';

const NebulaCanvas = lazy(() => import('./NebulaCanvas'));

const FRAME = 'h-[440px] sm:h-[540px]';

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

  return (
    <section ref={anchor} aria-labelledby="nebula-heading" className="flex min-w-0 flex-col gap-4">
      <SectionHeading
        id="nebula-heading"
        title={t('profile.nebula.title')}
        aside={
          <span className="font-label text-xs font-semibold tracking-[0.08em] text-dim">
            {data && data.total > data.titles.length
              ? t('profile.nebula.capped', { shown: data.titles.length, total: data.total })
              : t('profile.nebula.hint')}
          </span>
        }
      />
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
      <GlassCard className={`relative overflow-hidden ${FRAME}`}>
        {model ? (
          <Suspense fallback={<Bone className="size-full rounded-none" />}>
            <NebulaCanvas
              model={model}
              onOpen={(slug) => void navigate({ to: '/media/$slug', params: { slug } })}
            />
          </Suspense>
        ) : (
          <Bone className="size-full rounded-none" />
        )}
        <p className="pointer-events-none absolute top-3 left-4 font-label text-[11px] font-semibold tracking-[0.08em] text-faint">
          {t('profile.nebula.help')}
        </p>
      </GlassCard>
    </section>
  );
}

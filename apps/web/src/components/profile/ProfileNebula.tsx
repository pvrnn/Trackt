import { useNavigate } from '@tanstack/react-router';
import { lazy, Suspense, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { MediaKind } from '@trackt/shared';
import { profileGraphModel, useProfileGraph } from '@trackt/client';
import { useLabels } from '../../lib/labels';
import { Chip } from '../ui/Chip';
import { GlassCard } from '../ui/GlassCard';
import { KindIcon } from '../ui/KindIcon';
import { Bone } from '../ui/Skeleton';
import { SectionHeading } from './ProfileSections';

const NebulaCanvas = lazy(() => import('./NebulaCanvas'));

export function ProfileNebula({
  username,
  compact = false,
}: {
  username: string;
  compact?: boolean;
}) {
  const { t } = useTranslation();
  const labels = useLabels();
  const navigate = useNavigate();
  const [hidden, setHidden] = useState<ReadonlySet<MediaKind>>(new Set());
  const graph = useProfileGraph(username);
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
    return <p>{t('profile.bento.empty')}</p>;

  const data = graph.data;
  const toggle = (kind: MediaKind) =>
    setHidden((current) => {
      const next = new Set(current);
      if (next.has(kind)) next.delete(kind);
      else next.add(kind);
      return next;
    });

  if (compact)
    return (
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_55%_55%,#24163b,#0d0b15_75%)]">
        {model && (
          <Suspense fallback={<Bone className="size-full" />}>
            <NebulaCanvas
              model={model}
              controls={false}
              onOpen={(slug) => void navigate({ to: '/media/$slug', params: { slug } })}
            />
          </Suspense>
        )}
        <span className="pointer-events-none absolute top-3 left-3 font-label text-[clamp(9px,6cqmin,13px)] font-bold tracking-label uppercase">
          {t('profile.nebula.title')}{' '}
          {data && ' · ' + t('profile.bento.count', { count: data.total })}
        </span>
      </div>
    );
  const hint =
    data && data.total > data.titles.length
      ? t('profile.nebula.capped', { shown: data.titles.length, total: data.total })
      : t('profile.nebula.hint');

  return (
    <div className="flex flex-col gap-4">
      <SectionHeading
        id="nebula-heading"
        title={t('profile.nebula.title')}
        aside={
          <span className="font-label text-xs font-semibold tracking-[0.08em] text-dim">
            {hint}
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
              <KindIcon kind={kind} className="size-4 shrink-0" />
              {labels.kind(kind)}
              <span className="text-dim">{count}</span>
            </Chip>
          ))}
        </div>
      )}

      <GlassCard className="relative h-[63dvh] overflow-hidden">
        {model ? (
          <Suspense fallback={<Bone className="size-full rounded-none" />}>
            <NebulaCanvas
              model={model}
              onOpen={(slug) => void navigate({ to: '/media/$slug', params: { slug } })}
              controls
            />
          </Suspense>
        ) : (
          <Bone className="size-full rounded-none" />
        )}

        <p className="pointer-events-none absolute top-3 left-4 hidden font-label text-[11px] font-semibold tracking-[0.08em] text-faint lg:block">
          {t('profile.nebula.help')}
        </p>
      </GlassCard>
    </div>
  );
}

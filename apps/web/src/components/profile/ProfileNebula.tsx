import { useNavigate } from '@tanstack/react-router';
import { lazy, Suspense, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { profileGraphModel, useProfileGraph } from '@trackt/client';
import { Bone } from '../ui/Skeleton';

const NebulaCanvas = lazy(() => import('./NebulaCanvas'));

export function ProfileNebula({
  username,
  compact = false,
  onExpand,
}: {
  username: string;
  compact?: boolean;
  onExpand?: () => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { data, isError } = useProfileGraph(username);
  const model = useMemo(() => (data ? profileGraphModel(data) : null), [data]);

  if (isError || data === null || (data && data.titles.length < 2))
    return <p className="grid size-full place-items-center">{t('profile.bento.empty')}</p>;

  const loading = <Bone className="size-full rounded-none" />;
  return (
    <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_55%_55%,#24163b,#0d0b15_75%)]">
      {model ? (
        <Suspense fallback={loading}>
          <NebulaCanvas
            model={model}
            controls={!compact}
            onExpand={onExpand}
            onOpen={(slug) => void navigate({ to: '/media/$slug', params: { slug } })}
          />
        </Suspense>
      ) : (
        loading
      )}
      {compact && (
        <span className="pointer-events-none absolute top-3 left-3 font-label text-[clamp(9px,6cqmin,13px)] font-bold tracking-label uppercase">
          {t('profile.nebula.title')}
          {data && ' · ' + t('profile.bento.count', { count: data.total })}
        </span>
      )}
    </div>
  );
}

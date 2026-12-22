import { useState } from 'react';
import { coverGradient } from '@trackt/client';
import type { NewsArticleSummary, NewsLinkedWork } from '@trackt/shared';
import { KindIcon } from '../ui/KindIcon';

export function NewsArt({
  article,
  works = [],
  large = false,
  compact = false,
}: {
  article: Pick<NewsArticleSummary, 'title' | 'kinds' | 'coverUrl'>;
  compact?: boolean;
  works?: NewsLinkedWork[];
  large?: boolean;
}) {
  const [failed, setFailed] = useState<string[]>([]);
  const kind = article.kinds[0] ?? 'movie';
  const src = [
    article.coverUrl,
    ...works.filter((work) => work.role === 'subject').map((work) => work.coverUrl),
    ...works.filter((work) => work.role !== 'subject').map((work) => work.coverUrl),
  ].find((url) => url && !failed.includes(url));
  if (!src)
    return (
      <div
        aria-hidden
        className={
          compact
            ? 'relative grid aspect-[2/3] place-items-center overflow-hidden'
            : 'relative grid aspect-[2.4] place-items-center overflow-hidden'
        }
        style={{ background: coverGradient(kind, article.title) }}
      >
        <img
          src="/horizon.webp"
          alt=""
          className="absolute inset-0 size-full object-cover opacity-65 mix-blend-luminosity"
        />
        <div className="relative rounded-2xl border border-white/25 bg-ink/75 p-3 shadow-xl backdrop-blur-md">
          <KindIcon kind={kind} className={large ? 'size-12' : 'size-8'} />
        </div>
      </div>
    );
  return (
    <div aria-hidden className="relative isolate overflow-hidden bg-glass-well">
      {(large || compact) && (
        <img
          src={src}
          alt=""
          loading={large ? 'eager' : 'lazy'}
          className="absolute inset-0 -z-10 size-full scale-110 object-cover opacity-50 blur-xl"
        />
      )}
      <img
        key={src}
        src={src}
        alt=""
        loading={large ? 'eager' : 'lazy'}
        decoding="async"
        onError={() => setFailed((previous) => [...previous, src])}
        className={
          compact
            ? 'aspect-[2/3] w-full object-contain'
            : large
              ? 'block [aspect-ratio:auto_16/9] h-auto max-h-[min(60svh,32rem)] w-full object-contain'
              : 'block [aspect-ratio:auto_16/9] h-auto max-h-[360px] w-full object-cover object-[center_30%]'
        }
      />
    </div>
  );
}

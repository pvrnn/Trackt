import { Link } from '@tanstack/react-router';
import type { NewsArticleSummary } from '@trackt/shared';
import { NewsArt } from './NewsArt';
import { useFormat } from '../../lib/format';
import { useLabels } from '../../lib/labels';
import { KindDot } from '../ui/KindDot';
import { Bone } from '../ui/Skeleton';

export function NewsCard({ article }: { article: NewsArticleSummary }) {
  const labels = useLabels();
  const format = useFormat();
  return (
    <article className="overflow-hidden rounded-card border border-glass-border bg-glass">
      {/* The artwork stays clean: real covers carry their own lettering and can
          be any colour, so nothing to read sits on them. */}
      <Link
        to="/news/$slug"
        params={{ slug: article.slug }}
        aria-hidden
        tabIndex={-1}
        className="block"
      >
        <NewsArt key={article.id} article={article} />
      </Link>

      <div className="flex flex-col gap-2 px-4.5 py-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-full bg-pink-selected px-2.5 py-0.5 font-label text-[10px] font-bold tracking-label text-pink">
            {labels.topic(article.topic)}
          </span>
          {article.kinds.map((kind) => (
            <KindDot key={kind} kind={kind} showLabel />
          ))}
          <span className="font-label text-[11px] tracking-label text-dim">
            · {format.newsDate(article.publishedAt)}
          </span>
        </div>

        <Link
          to="/news/$slug"
          params={{ slug: article.slug }}
          className="text-[15px] leading-[1.3] font-bold hover:text-pink"
        >
          {article.title}
        </Link>

        {article.dek && <p className="text-[13px] leading-[1.55] text-muted">{article.dek}</p>}
      </div>
    </article>
  );
}

export function NewsCardSkeleton() {
  return (
    <div aria-hidden className="overflow-hidden rounded-card border border-glass-border bg-glass">
      <Bone className="h-[180px] rounded-none" />
      <div className="flex flex-col gap-2.5 px-4.5 py-4">
        <div className="flex items-center gap-2">
          <Bone className="h-4.5 w-16 rounded-full" />
          <Bone className="h-2.5 w-20" />
        </div>
        <Bone className="h-4 w-11/12" />
        <Bone className="h-4 w-3/5" />
        <Bone className="mt-1 h-3 w-full" />
        <Bone className="h-3 w-4/5" />
      </div>
    </div>
  );
}

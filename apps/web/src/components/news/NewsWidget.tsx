import { ArrowRight } from 'lucide-react';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import type { NewsArticleSummary } from '@trackt/shared';
import { coverGradient, useTrackedNews } from '@trackt/client';
import { useFormat } from '../../lib/format';
import { useLabels } from '../../lib/labels';

import { InlineIcon } from '../ui/InlineIcon';

/** In-progress titles asked for news: one rate-limited by-media read each. */
const NEWS_SOURCES = 4;
const NEWS_SHOWN = 3;

function coverStyle(article: NewsArticleSummary) {
  return article.coverUrl
    ? { backgroundImage: `url(${article.coverUrl})` }
    : { background: coverGradient(article.kinds[0] ?? 'series', article.title) };
}

function useMeta() {
  const labels = useLabels();
  const format = useFormat();
  return (article: NewsArticleSummary) => {
    const date = format.newsDate(article.publishedAt);
    const kind = article.kinds[0];
    return kind ? `${labels.kindSingular(kind).toUpperCase()} · ${date}` : date;
  };
}

function TopicTag({ article }: { article: NewsArticleSummary }) {
  const labels = useLabels();
  return (
    <span className="rounded-full bg-pink-selected px-2.5 py-0.75 font-label text-[10px] font-bold tracking-label text-[#e58cc4] uppercase">
      {labels.topic(article.topic)}
    </span>
  );
}

/** Home's "News · from what you track": short linked rows. */
export function NewsWidget({ mediaIds }: { mediaIds: readonly string[] }) {
  const { t } = useTranslation();
  const meta = useMeta();
  const { articles } = useTrackedNews(mediaIds.slice(0, NEWS_SOURCES), NEWS_SHOWN);
  if (!articles.length) return null;

  return (
    <section aria-labelledby="home-news" className="flex min-w-0 flex-col gap-4">
      <div className="flex flex-wrap items-baseline gap-x-3.5 gap-y-1">
        <h2 id="home-news" className="font-heading text-[30px] leading-none uppercase">
          {t('home.news.title')}
        </h2>
        <span className="font-label text-xs font-semibold tracking-label text-dim">
          {t('home.news.caption')}
        </span>
        <span className="flex-1" />
        <Link
          to="/news"
          className="tap-area inline-flex items-center gap-1.5 font-label text-xs font-bold tracking-label text-pink hover:brightness-115"
        >
          {t('home.news.all')}
          <InlineIcon icon={ArrowRight} />
        </Link>
      </div>

      <ul className="flex flex-col">
        {articles.map((article) => (
          <li key={article.id}>
            <Link
              to="/news/$slug"
              params={{ slug: article.slug }}
              className="group flex items-center gap-4 py-3.5 shadow-[inset_0_-1px_0_rgb(255_255_255/0.08)]"
            >
              <span
                aria-hidden
                className="h-[69px] w-[46px] shrink-0 rounded-thumb bg-cover bg-center ring-1 ring-white/14 ring-inset"
                style={coverStyle(article)}
              />
              <span className="flex min-w-0 flex-1 flex-col gap-1.75">
                <span className="flex flex-wrap items-center gap-2.5">
                  <TopicTag article={article} />
                  <span className="font-label text-[11px] font-medium tracking-label text-dim">
                    {meta(article)}
                  </span>
                </span>
                <span className="text-base leading-[1.3] font-semibold group-hover:text-pink">
                  {article.title}
                </span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

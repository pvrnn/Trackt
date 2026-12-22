import { Fragment, type ReactNode } from 'react';
import { Link } from '@tanstack/react-router';
import { ArrowUpRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { NewsLinkedWork } from '@trackt/shared';
import { KindDot } from '../ui/KindDot';
import { NewsArt } from './NewsArt';
import {
  parseMarkdown,
  newsWorkPlacements,
  type InlineToken,
  type MarkdownBlock,
} from '@trackt/client';

/**
 * The web half of the article renderer (ADR-0005).
 *
 * The tokenizer moved to `@trackt/client` when the mobile client needed the same
 * prose; what stays here is only the mapping from token to element. The
 * guarantee it exists for is unchanged and structural: this builds **React
 * elements, never HTML strings**, so there is no `dangerouslySetInnerHTML` on
 * the path and raw HTML in a model-authored body can only come out as text.
 */

function renderInline(tokens: InlineToken[], keyPrefix: string): ReactNode[] {
  return tokens.map((token, index) => {
    const key = `${keyPrefix}-${index}`;
    switch (token.type) {
      case 'strong':
        return <strong key={key}>{token.text}</strong>;
      case 'em':
        return <em key={key}>{token.text}</em>;
      case 'code':
        return (
          <code key={key} className="rounded bg-glass-well px-1.5 py-0.5 font-label text-[0.9em]">
            {token.text}
          </code>
        );
      case 'link':
        return (
          <a
            key={key}
            href={token.href}
            target="_blank"
            // noreferrer as well as noopener: outbound links from model-authored
            // prose should not leak this instance's URLs as referrers.
            rel="noopener noreferrer nofollow"
            className="text-pink underline underline-offset-2 hover:brightness-115"
          >
            {token.text}
          </a>
        );
      case 'text':
        return <Fragment key={key}>{token.text}</Fragment>;
    }
  });
}

const HEADING_SIZES = ['text-[26px]', 'text-[21px]', 'text-[17px]'];

function renderBlock(block: MarkdownBlock, key: string): ReactNode {
  switch (block.type) {
    case 'heading': {
      const className = `font-heading uppercase ${HEADING_SIZES[block.level - 1]} mt-2`;
      const content = renderInline(block.content, key);
      // h1 is the page's own title, so an article heading starts at h2.
      if (block.level === 1)
        return (
          <h2 key={key} className={className}>
            {content}
          </h2>
        );
      if (block.level === 2)
        return (
          <h3 key={key} className={className}>
            {content}
          </h3>
        );
      return (
        <h4 key={key} className={className}>
          {content}
        </h4>
      );
    }
    case 'paragraph':
      return (
        <p key={key} className="text-base leading-[1.75] text-fg/85">
          {renderInline(block.content, key)}
        </p>
      );
    case 'list': {
      const Tag = block.ordered ? 'ol' : 'ul';
      return (
        <Tag
          key={key}
          className={`flex list-outside flex-col gap-2 pl-5 text-base leading-[1.75] text-fg/85 ${
            block.ordered ? 'list-decimal' : 'list-disc'
          }`}
        >
          {block.items.map((item, index) => (
            <li key={`${key}-${index}`}>{renderInline(item, `${key}-${index}`)}</li>
          ))}
        </Tag>
      );
    }
    case 'quote':
      return (
        <blockquote
          key={key}
          className="border-l-2 border-pink pl-4 text-[15px] leading-[1.75] text-dim italic"
        >
          {renderInline(block.content, key)}
        </blockquote>
      );
  }
}

export function Markdown({ body, works }: { body: string; works: NewsLinkedWork[] }) {
  const { t } = useTranslation();
  const blocks = parseMarkdown(body);
  const placements = newsWorkPlacements(blocks, works);
  return (
    <div className="flex flex-col gap-5">
      {blocks.map((block, index) => (
        <Fragment key={index}>
          {renderBlock(block, `b-${index}`)}
          {placements.get(index)?.map((work) => (
            <Link
              key={work.id}
              to="/media/$slug"
              params={{ slug: work.slug }}
              className="group flex items-center gap-4 rounded-2xl border border-glass-border bg-glass p-2.5 pr-5 transition hover:border-pink/60 hover:bg-white/10"
            >
              <div className="w-16 shrink-0 overflow-hidden rounded-lg">
                <NewsArt
                  article={{ title: work.title, kinds: [work.kind], coverUrl: work.coverUrl }}
                  compact
                />
              </div>
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="flex items-center gap-2 text-xs text-muted">
                  <KindDot kind={work.kind} showLabel />
                  {work.year && `· ${work.year}`}
                </span>
                <span className="text-lg leading-tight font-bold">{work.title}</span>
                <span className="text-sm text-pink-ink">{t('news.article.viewWork')}</span>
              </div>
              <ArrowUpRight
                aria-hidden
                size={20}
                className="shrink-0 text-muted group-hover:text-pink-ink"
              />
            </Link>
          ))}
        </Fragment>
      ))}
    </div>
  );
}

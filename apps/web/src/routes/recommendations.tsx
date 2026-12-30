import { ArrowLeft, LayoutGrid } from 'lucide-react';
import { createFileRoute, Link } from '@tanstack/react-router';
import { m, useReducedMotion } from 'motion/react';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { usePicks } from '@trackt/client';
import type { MediaKind } from '@trackt/shared';
import { AppNav, type AppNavUser } from '../components/layout/AppNav';
import { AuraBackground } from '../components/layout/AuraBackground';
import { AskPip, type PipSelection } from '../components/recommendations/AskPip';
import { PicksShelf, PosterShelf } from '../components/recommendations/PicksShelf';
import { KindIcon } from '../components/ui/KindIcon';
import { useAuthedPage } from '../lib/auth-client';
import { useDragScroll } from '../lib/use-drag-scroll';
import { useLabels } from '../lib/labels';

export const Route = createFileRoute('/recommendations')({
  head: ({ match }) => ({ meta: [{ title: match.context.i18n.t('home.picks.more') }] }),
  validateSearch: (search: Record<string, unknown>): { pip?: true } =>
    search.pip === true || search.pip === 'true' ? { pip: true } : {},
  component: Recommendations,
});

function Recommendations() {
  const { navUser } = useAuthedPage();
  if (!navUser) return <div className="min-h-screen bg-ink" />;
  return <RecommendationsPage key={navUser.username} navUser={navUser} />;
}

function RecommendationsPage({ navUser }: { navUser: AppNavUser }) {
  const { t } = useTranslation();
  const { pip } = Route.useSearch();
  const [selections, setSelections] = useState<PipSelection[]>([]);
  const reduced = useReducedMotion();
  const { data, isError } = usePicks();
  const [selected, setSelected] = useState<MediaKind | null>(null);
  const results = data?.chatEnabled ? selections : [];
  const kinds = [
    ...new Set(
      [...(data?.shelves ?? []), ...results.flatMap((row) => row.items)].map((item) => item.kind),
    ),
  ];
  const filter = selected && kinds.includes(selected) ? selected : null;
  const matches = results
    .map((row) => ({ ...row, items: row.items.filter((item) => !filter || item.kind === filter) }))
    .filter((row) => row.items.length);
  return (
    <div className="min-h-screen bg-ink text-fg">
      <AuraBackground variant="app" />
      <div className="relative">
        <AppNav user={navUser} />
        <main className="mx-auto flex max-w-[1360px] flex-col gap-7 px-4 pt-5 pb-20 sm:gap-9 sm:px-10 sm:pt-7">
          <header>
            <Link
              to="/home"
              className="inline-flex items-center gap-2 text-sm text-muted hover:text-fg"
            >
              <ArrowLeft size={16} />
              {t('home.picks.back')}
            </Link>
            <div className="mt-1 grid grid-cols-[auto_1fr] items-center">
              <h1 className="flex min-h-16 items-center font-heading text-[clamp(1.5rem,8vw,2.25rem)] uppercase sm:text-display">
                {t('home.picks.title')}
              </h1>
              {data?.chatEnabled && (
                <AskPip
                  autoOpen={!!pip}
                  onSelection={(row) => {
                    setSelections((previous) => [row, ...previous]);
                    if (!row.items.some((item) => item.kind === filter)) setSelected(null);
                  }}
                />
              )}
            </div>
            {data && !data.chatEnabled && (
              <p className="mt-2 text-sm text-muted">{t('home.picks.disabled')}</p>
            )}
            {kinds.length > 1 && (
              <KindFilters kinds={kinds} filter={filter} onSelect={setSelected} />
            )}
          </header>
          {matches.map(({ id, prompt, items }) => (
            <m.div
              key={id}
              initial={reduced ? false : { height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              transition={{ duration: 0.35, ease: 'easeOut' }}
              className="min-w-0 overflow-hidden"
              aria-live="polite"
            >
              <PosterShelf
                key={filter}
                title={t('home.picks.selected')}
                prompt={prompt}
                items={items}
              />
            </m.div>
          ))}
          {!!results.length && !matches.length && (
            <button
              type="button"
              className="cursor-pointer text-sm text-pink-ink hover:underline"
              onClick={() => setSelected(null)}
            >
              {t('home.picks.showAll')}
            </button>
          )}
          {!data ? (
            <p role="status">{t(isError ? 'home.picks.error' : 'home.picks.loading')}</p>
          ) : !kinds.length ? (
            <p>{t('home.picks.empty')}</p>
          ) : (
            data.shelves
              .filter((s) => !filter || s.kind === filter)
              .map((shelf) => (
                <PicksShelf key={[shelf.kind, shelf.type, shelf.genre].join('-')} {...shelf} />
              ))
          )}
        </main>
      </div>
    </div>
  );
}

function KindFilters({
  kinds,
  filter,
  onSelect,
}: {
  kinds: MediaKind[];
  filter: MediaKind | null;
  onSelect: (kind: MediaKind | null) => void;
}) {
  const { t } = useTranslation();
  const labels = useLabels();
  const strip = useRef<HTMLDivElement>(null);
  useDragScroll(strip);
  return (
    <div
      ref={strip}
      className="mt-3 scrollbar-none flex gap-6 overflow-x-auto border-b border-glass-border select-none sm:mt-5 sm:gap-8"
    >
      {[null, ...kinds].map((kind) => (
        <button
          type="button"
          key={kind ?? 'all'}
          aria-pressed={kind === filter}
          onClick={(event) => {
            onSelect(kind);
            event.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' });
          }}
          className="relative flex shrink-0 cursor-pointer items-center gap-2 py-3.5 text-sm font-bold tracking-btn text-muted uppercase hover:text-fg focus-visible:-outline-offset-2 aria-pressed:text-fg aria-pressed:after:absolute aria-pressed:after:inset-x-0 aria-pressed:after:bottom-0 aria-pressed:after:h-[3px] aria-pressed:after:rounded-full aria-pressed:after:bg-(image:--gradient-prism)"
        >
          {kind ? <KindIcon kind={kind} /> : <LayoutGrid size={16} />}
          {kind ? labels.kind(kind) : t('home.picks.all')}
        </button>
      ))}
    </div>
  );
}

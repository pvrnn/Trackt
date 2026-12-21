import { ArrowLeft, ArrowUp, RotateCcw } from 'lucide-react';
import { useMutation } from '@tanstack/react-query';
import { createFileRoute, Link } from '@tanstack/react-router';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { askForPicks, usePicks } from '@trackt/client';
import type { MediaKind } from '@trackt/shared';
import { Pip } from '../components/pip/Pip';
import { AppNav } from '../components/layout/AppNav';
import { AuraBackground } from '../components/layout/AuraBackground';
import { DiscoverPoster } from '../components/search/DiscoverPoster';
import { GlassCard } from '../components/ui/GlassCard';
import { useAuthedPage } from '../lib/auth-client';
import { useLabels } from '../lib/labels';

export const Route = createFileRoute('/recommendations')({
  head: ({ match }) => ({ meta: [{ title: match.context.i18n.t('home.picks.more') }] }),
  component: Recommendations,
});

const rail =
  'grid grid-flow-col auto-cols-[40%] gap-4 overflow-x-auto pt-1 pb-4 sm:auto-cols-[23%] lg:auto-cols-[16%] xl:auto-cols-[13%]';

function Recommendations() {
  const { t } = useTranslation();
  const labels = useLabels();
  const { navUser } = useAuthedPage();
  const { data, isError } = usePicks();
  const [selected, setSelected] = useState<MediaKind | null>(null);
  if (!navUser) return <div className="min-h-screen bg-ink" />;
  const kinds = [...new Set(data?.shelves.map((s) => s.kind))];
  const filter = selected && kinds.includes(selected) ? selected : null;
  return (
    <div className="min-h-screen bg-ink text-fg">
      <AuraBackground variant="app" />
      <div className="relative">
        <AppNav user={navUser} />
        <main className="mx-auto flex max-w-[1360px] flex-col gap-8 px-4 pt-9 pb-20 sm:px-10">
          <div>
            <Link
              to="/home"
              className="mb-4 inline-flex items-center gap-2 text-sm text-muted hover:text-fg"
            >
              <ArrowLeft size={16} />
              {t('home.picks.back')}
            </Link>
            <h1 className="font-heading text-5xl uppercase">{t('home.picks.title')}</h1>
          </div>
          {!data ? (
            <p role="status">{t(isError ? 'home.picks.error' : 'home.picks.loading')}</p>
          ) : (
            <>
              {data.chatEnabled ? (
                <Chat key={navUser.username} />
              ) : (
                <div className="flex items-center gap-3 text-sm text-muted">
                  <Pip className="size-16" />
                  {t('home.picks.disabled')}
                </div>
              )}
              {!kinds.length && <p>{t('home.picks.empty')}</p>}
              {kinds.length > 1 && (
                <div className="flex flex-wrap gap-2">
                  {[null, ...kinds].map((kind) => (
                    <button
                      type="button"
                      key={kind ?? 'all'}
                      aria-pressed={kind === filter}
                      onClick={() => setSelected(kind)}
                      className="cursor-pointer rounded-full bg-white/8 px-5 py-2 text-sm font-semibold hover:bg-white/15 aria-pressed:bg-fg aria-pressed:text-ink"
                    >
                      {kind ? labels.kind(kind) : t('home.picks.all')}
                    </button>
                  ))}
                </div>
              )}
              {data.shelves
                .filter((s) => !filter || s.kind === filter)
                .map(({ kind, genre, items }) => (
                  <section key={kind + '-' + genre}>
                    <h2 className="mb-4 font-heading text-3xl uppercase">
                      {labels.kind(kind)}
                      {genre && <span className="text-pink-ink"> · {genre}</span>}
                    </h2>
                    <div className={rail}>
                      {items.map((item) => (
                        <DiscoverPoster key={item.id} item={item} />
                      ))}
                    </div>
                  </section>
                ))}
            </>
          )}
        </main>
      </div>
    </div>
  );
}

function Chat() {
  const { t } = useTranslation();
  const input = useRef<HTMLInputElement>(null);
  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState('');
  const [messages, setMessages] = useState<string[]>([]);
  const chat = useMutation({
    mutationFn: askForPicks,
    retry: false,
    onSuccess: (_, sent) => {
      setMessages(sent);
      setDraft('');
    },
  });
  const pose = chat.isPending
    ? 'Think'
    : focused || draft
      ? 'Listen'
      : chat.data?.length
        ? 'Found'
        : 'Idle';
  return (
    <GlassCard className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-4 bg-[radial-gradient(ellipse_at_0%_10%,#7341ab52,transparent_50%)] p-5 sm:gap-x-6 sm:p-7">
      <Pip
        className="size-16 drop-shadow-[0_6px_20px_#b79fff35] sm:row-span-2 sm:size-32 lg:size-40"
        pose={pose}
      />
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-heading text-2xl uppercase sm:text-3xl">{t('home.picks.widget')}</h2>
        {messages.length > 0 && (
          <button
            type="button"
            disabled={chat.isPending}
            onClick={() => {
              chat.reset();
              setMessages([]);
              setDraft('');
            }}
            className="cursor-pointer text-muted hover:text-fg"
            aria-label={t('home.picks.reset')}
            title={t('home.picks.reset')}
          >
            <RotateCcw size={18} />
          </button>
        )}
      </div>
      <div className="col-span-2 flex min-w-0 flex-col gap-3 sm:col-span-1">
        {messages.map((message, i) => (
          <p
            key={i}
            className="max-w-[85%] self-end rounded-2xl bg-white/10 px-4 py-2 text-sm wrap-anywhere"
          >
            {message}
          </p>
        ))}
        {chat.data && (
          <div aria-live="polite">
            {chat.data.length ? (
              <div className={rail}>
                {chat.data.map((item) => (
                  <DiscoverPoster key={item.id} item={item} context={item.reason} />
                ))}
              </div>
            ) : (
              t('home.picks.noMatch')
            )}
          </div>
        )}
        {chat.isError && <p role="alert">{t('home.picks.failed')}</p>}
        {chat.isPending && <p role="status">{t('home.picks.thinking')}</p>}
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (draft.trim() && !chat.isPending) chat.mutate([...messages, draft.trim()].slice(-6));
          }}
          className="flex items-center gap-2 rounded-2xl border border-white/15 bg-ink/60 p-2 focus-within:border-pink-ink"
        >
          <input
            ref={input}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            className="min-w-0 flex-1 px-2 outline-none"
            aria-label={t('home.picks.ask')}
            placeholder={t(messages.length ? 'home.picks.refine' : 'home.picks.placeholder')}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            maxLength={600}
            disabled={chat.isPending}
          />
          <button
            type="submit"
            disabled={!draft.trim() || chat.isPending}
            className="cursor-pointer rounded-full bg-pink-ink p-2.5 text-ink disabled:opacity-40"
            aria-label={t('home.picks.send')}
          >
            <ArrowUp size={20} />
          </button>
        </form>
        {!messages.length && !chat.isPending && (
          <div className="flex flex-wrap gap-2">
            {[t('home.picks.mystery'), t('home.picks.timeTravel'), t('home.picks.family')].map(
              (prompt) => (
                <button
                  type="button"
                  className="cursor-pointer rounded-full border border-white/15 px-3 py-1.5 text-left text-sm text-fg hover:border-pink-ink hover:bg-white/5"
                  key={prompt}
                  onClick={() => {
                    setDraft(prompt);
                    input.current?.focus();
                  }}
                >
                  {prompt}
                </button>
              ),
            )}
          </div>
        )}
        <p className="text-xs text-muted">{t('home.picks.privacy')}</p>
      </div>
    </GlassCard>
  );
}

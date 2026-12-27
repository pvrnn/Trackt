import { createFileRoute, Link } from '@tanstack/react-router';
import {
  ArrowLeft,
  Clock,
  Crown,
  Link2,
  UserRound,
  UsersRound,
  ExternalLink,
  Heart,
  Plus,
  Search,
  ThumbsDown,
  ThumbsUp,
  Trophy,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useDebounced, useMediaSearch, useParty } from '@trackt/client';
import { WATCHABLE_KINDS, type GroupPartyView } from '@trackt/shared';
import { Pip } from '../components/pip/Pip';
import { MarketingNav } from '../components/layout/MarketingNav';
import { AppNav } from '../components/layout/AppNav';
import { AuraBackground } from '../components/layout/AuraBackground';
import { GlassCard } from '../components/ui/GlassCard';
import { Button, buttonClassName } from '../components/ui/Button';
import { useOptionalSession } from '../lib/auth-client';
import { useLabels } from '../lib/labels';

export const Route = createFileRoute('/party/$id')({
  head: ({ match }) => ({
    meta: [{ title: match.context.i18n.t('party.title') }, { name: 'robots', content: 'noindex' }],
  }),
  component: PartyPage,
});

const openPartyEvents = (path: string) => new EventSource('/api/v1/' + path);

function PartyPage() {
  const { id } = Route.useParams();
  const { navUser, isPending } = useOptionalSession();
  const { t } = useTranslation();
  const { query, update, accessDenied } = useParty(id, openPartyEvents, !isPending);
  if (isPending) return <div className="min-h-screen bg-ink" />;
  return (
    <div className="min-h-screen bg-ink text-fg">
      <AuraBackground variant="app" />
      <div className="relative">
        {navUser ? <AppNav user={navUser} /> : <MarketingNav redirect={'/party/' + id} />}
        <main className="mx-auto max-w-[1320px] px-4 py-8 sm:px-10">
          {query.data?.phase === 'cancelled' ? (
            <PartyNotice state="cancelled" signedIn={!!navUser} />
          ) : query.isError ? (
            <PartyNotice
              state={accessDenied ? 'unavailable' : 'error'}
              signedIn={!!navUser}
              retry={() => void query.refetch()}
            />
          ) : query.data ? (
            <Ballot key={id} party={query.data} update={update} guest={!navUser} />
          ) : (
            t('party.loading')
          )}
        </main>
      </div>
    </div>
  );
}

function PartyNotice({
  state,
  signedIn,
  retry,
}: {
  state: 'cancelled' | 'unavailable' | 'error';
  signedIn: boolean;
  retry?: () => void;
}) {
  const { t } = useTranslation();
  const cancelled = state === 'cancelled';
  return (
    <section
      role={cancelled ? 'status' : 'alert'}
      className="flex min-h-[calc(100svh-11rem)] items-center justify-center py-6 text-center"
    >
      <div className="relative w-full max-w-[540px]">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 rounded-full bg-kind-movie/10 blur-3xl"
        />
        <div className="relative overflow-hidden rounded-[26px] border border-glass-border-strong bg-ink/80 shadow-2xl">
          <div className="relative bg-[radial-gradient(ellipse_at_top,rgba(217,107,176,0.16),transparent_73%)] px-6 pt-7 pb-8 sm:px-12 sm:pt-9">
            <Pip
              className="mx-auto size-28 drop-shadow-[0_8px_24px_rgba(217,107,176,0.28)] sm:size-32"
              pose="Listen"
            />
            <h1 className="mt-4 font-heading text-[clamp(2rem,6vw,2.85rem)] leading-tight uppercase">
              {t(
                cancelled
                  ? 'party.cancelled'
                  : state === 'unavailable'
                    ? 'party.unavailableTitle'
                    : 'party.loadError',
              )}
            </h1>
            <p className="mx-auto mt-3 max-w-sm text-[15px] leading-relaxed text-muted">
              {t(
                cancelled
                  ? 'party.cancelledInfo'
                  : state === 'unavailable'
                    ? 'party.unavailable'
                    : 'party.connectionHint',
              )}
            </p>
          </div>
          <div aria-hidden className="relative mx-5 border-t border-dashed border-white/20">
            {['-left-8', '-right-8'].map((side) => (
              <span
                key={side}
                className={
                  'absolute top-0 size-6 -translate-y-1/2 rounded-full border border-glass-border-strong bg-ink ' +
                  side
                }
              />
            ))}
          </div>
          <div className="flex flex-wrap justify-center gap-3 px-5 py-6">
            {state === 'error' && <Button onClick={retry}>{t('party.retry')}</Button>}
            <Link
              to={signedIn ? '/home' : '/'}
              className={buttonClassName({ variant: state === 'error' ? 'secondary' : 'primary' })}
            >
              <ArrowLeft size={17} />
              {t('party.back')}
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}

type Update = ReturnType<typeof useParty>['update'];
function GuestBanner() {
  const { t } = useTranslation();
  const { id } = Route.useParams();
  return (
    <aside className="mt-6 grid grid-cols-[auto_1fr] items-center gap-x-4 gap-y-3 rounded-card border border-pink/25 bg-pink-row p-4 sm:grid-cols-[auto_1fr_auto] sm:px-6">
      <Pip className="size-14 sm:size-20" />
      <div>
        <h2 className="text-lg leading-tight font-bold">{t('party.guestTitle')}</h2>
        <p className="mt-1 max-w-2xl text-sm leading-relaxed text-muted">
          {t('party.guestPrompt')}
        </p>
      </div>
      <Link
        to="/register"
        search={{ redirect: '/party/' + id }}
        className={buttonClassName({ className: 'col-span-2 sm:col-span-1' })}
      >
        {t('auth.createAccount')}
      </Link>
    </aside>
  );
}

function Lobby({ party, guest }: { party: GroupPartyView; guest: boolean }) {
  const { t } = useTranslation();
  const people = [...party.participants].sort((a, b) => Number(b.host) - Number(a.host));
  const linked = people.filter((person) => person.linked).length;
  return (
    <>
      {guest && <GuestBanner />}
      <section className="mt-7 grid items-start gap-6 lg:grid-cols-[minmax(0,1.8fr)_minmax(300px,1fr)]">
        <div>
          <div
            className="mb-4 flex flex-wrap items-center justify-between gap-2"
            aria-live="polite"
          >
            <h2 className="flex items-center gap-2 font-label text-lg font-bold">
              <UsersRound size={20} className="text-pink-ink" />
              {t('party.joined')} · {people.length}
            </h2>
            <span className="text-sm text-muted">
              {t('party.linkCount', { linked, total: people.length })}
            </span>
          </div>
          <GlassCard as="ul" className="divide-y divide-divider px-4 sm:px-6">
            {people.map((person, index) => (
              <li key={index} className="flex items-center gap-3 py-4">
                <span className="grid size-12 shrink-0 place-items-center overflow-hidden rounded-full bg-kind-movie font-bold">
                  {person.avatar ? (
                    <img alt="" src={person.avatar} className="size-full object-cover" />
                  ) : (
                    person.name[0]
                  )}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <strong className="truncate" title={person.name}>
                      {person.name}
                    </strong>
                    {person.self && <span className="text-sm text-muted">({t('party.you')})</span>}
                  </div>
                  {person.host && (
                    <span className="flex items-center gap-1 text-sm text-gold">
                      <Crown size={14} />
                      {t('party.host')}
                    </span>
                  )}
                </div>
                <span
                  className={
                    person.linked
                      ? 'flex items-center gap-1.5 text-sm text-kind-game'
                      : 'flex items-center gap-1.5 text-sm text-muted'
                  }
                >
                  {person.linked ? <Link2 size={16} /> : <UserRound size={16} />}
                  {t(person.linked ? 'party.linked' : 'party.guest')}
                </span>
              </li>
            ))}
          </GlassCard>
        </div>
        <aside className="flex items-start gap-3 lg:pt-10">
          {!guest && <Pip className="size-16" />}
          <div className="space-y-2 pt-2">
            <h2 className="font-bold">
              {t(
                guest
                  ? 'party.joinDiscord'
                  : party.host
                    ? 'party.hostNext'
                    : people.some((person) => person.self)
                      ? 'party.waiting'
                      : 'party.invited',
              )}
            </h2>
            <p className="text-sm leading-relaxed text-muted">
              {t(guest ? 'party.guestVoting' : 'party.explain')}
            </p>
          </div>
        </aside>
      </section>
    </>
  );
}

function Ballot({
  party: p,
  update,
  guest,
}: {
  party: GroupPartyView;
  update: Update;
  guest: boolean;
}) {
  const { t, i18n } = useTranslation();
  const labels = useLabels();
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!p.deadline) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [p.deadline]);
  const seconds = p.deadline ? Math.max(0, Math.ceil((p.deadline - now) / 1000)) : null;
  const voting = p.phase === 'voting';
  const locked = update.isPending || seconds === 0;
  const winner = p.items.find((item) => item.id === p.winner);
  return (
    <>
      <header className="flex flex-wrap items-center justify-between gap-5 border-b border-divider pb-6">
        <div>
          <div className="flex flex-wrap items-center gap-2 font-label text-xs font-bold tracking-label text-pink-ink uppercase">
            {t('party.title')} · {p.kind === 'any' ? t('party.any') : labels.kind(p.kind)} ·{' '}
            {new Date(p.scheduledAt).toLocaleString(i18n.language, {
              dateStyle: 'medium',
              timeStyle: 'short',
            })}
            {p.maxMinutes && ' · ≤ ' + p.maxMinutes + ' min'} ·{' '}
            {t(p.allowSeen ? 'party.seen' : 'party.fresh')}
          </div>
          <h1 className="mt-3 font-heading text-display uppercase">{t(`party.${p.phase}`)}</h1>
        </div>
        <a href={p.discordUrl} className={buttonClassName({ variant: 'secondary' })}>
          {t('party.discord')}
          <ExternalLink size={16} />
        </a>
      </header>
      {p.phase === 'lobby' ? (
        <Lobby party={p} guest={guest} />
      ) : (
        <div className="my-5 flex flex-wrap items-center gap-3">
          <div className="flex flex-wrap -space-x-2">
            {p.participants.map((person, index) => (
              <span
                key={index}
                title={person.name}
                className="grid size-10 place-items-center overflow-hidden rounded-full border-2 border-ink bg-kind-movie"
              >
                {person.avatar ? <img alt={person.name} src={person.avatar} /> : person.name[0]}
              </span>
            ))}
          </div>
          <strong>{t('party.progress', { voted: p.voted, total: p.participants.length })}</strong>
          {seconds !== null && (
            <span className="flex items-center gap-2 text-gold tabular-nums">
              <Clock size={17} />
              {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
            </span>
          )}
          {voting && p.host && (
            <div className="flex flex-wrap gap-2 sm:ml-auto [&>button]:max-sm:px-3">
              {!p.deadline && (
                <Button
                  variant="secondary"
                  disabled={locked || !p.items.length}
                  onClick={() => update.mutate({ action: 'timer' })}
                >
                  {t('party.timer')}
                </Button>
              )}
              <Button
                disabled={locked || !p.voted}
                onClick={() => update.mutate({ action: 'finish' })}
              >
                {t('party.finish')}
              </Button>
            </div>
          )}
        </div>
      )}
      {winner && (
        <div className="mb-7 flex items-center gap-3 text-gold">
          <Trophy />
          <div>
            <h2 className="font-heading text-section">{winner.title}</h2>
            {p.phase === 'finished' && <p className="mt-2 text-fg">{t('party.start')}</p>}
          </div>
        </div>
      )}
      {voting && (
        <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
          <p className="flex max-w-lg items-center gap-3 text-sm text-muted">
            <Pip className="size-12 shrink-0" />
            <span>
              {t(p.items.length ? 'party.help' : 'party.empty')} {p.hidden && t('party.blind')}
            </span>
          </p>
          {p.items.length < 25 ? (
            <Suggest party={p} update={update} locked={locked} />
          ) : (
            t('party.full')
          )}
        </div>
      )}
      {update.isError && (
        <p role="alert" className="mb-4 text-pink-ink">
          {t('party.error')}
        </p>
      )}
      <div className="grid grid-cols-2 gap-x-4 gap-y-8 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
        {p.items.map((item) => (
          <article key={item.id} className="min-w-0">
            <Link
              to="/media/$slug"
              params={{ slug: item.slug }}
              target="_blank"
              className="group block"
            >
              <div className="relative aspect-2/3 overflow-hidden rounded-cover bg-glass-well">
                {item.coverUrl ? (
                  <img
                    className="size-full object-cover transition-transform group-hover:scale-105 motion-reduce:transition-none"
                    src={item.coverUrl}
                    alt=""
                  />
                ) : (
                  <span className="block p-5 font-heading text-xl">{item.title}</span>
                )}
                {(item.match !== null || item.manual || item.id === p.winner) && (
                  <span className="absolute bottom-2 left-2 rounded-md bg-ink/90 px-2 py-1 font-label text-xs font-semibold text-pink-ink">
                    {item.id === p.winner ? (
                      <Trophy className="text-gold" />
                    ) : item.manual ? (
                      t('party.manual')
                    ) : (
                      t('party.match', { value: item.match })
                    )}
                  </span>
                )}
              </div>
              <h3 className="mt-3 truncate font-bold group-hover:text-pink-ink" title={item.title}>
                {item.title}
              </h3>
            </Link>
            <p className="mt-1 truncate text-sm text-muted">
              {[item.year, item.minutes && item.minutes + ' min', item.genres[0]]
                .filter(Boolean)
                .join(' · ')}
            </p>
            <div className="mt-3 flex gap-1">
              {(
                [
                  [2, Heart, 'party.love'],
                  [1, ThumbsUp, 'party.yes'],
                  [-2, ThumbsDown, 'party.no'],
                ] as const
              ).map(([value, Icon, key], index) => (
                <button
                  key={key}
                  type="button"
                  className="flex min-h-11 flex-1 cursor-pointer items-center justify-center gap-1 rounded-lg border border-glass-border bg-glass text-sm hover:border-pink disabled:cursor-default aria-pressed:border-pink aria-pressed:bg-pink-selected aria-pressed:text-pink-ink"
                  aria-label={t(key) + ' · ' + item.title}
                  title={t(key)}
                  aria-pressed={item.mine === value}
                  disabled={!voting || locked}
                  onClick={() =>
                    update.mutate({
                      action: 'vote',
                      id: item.id,
                      value: item.mine === value ? 0 : value,
                    })
                  }
                >
                  <Icon size={16} fill={item.mine === value ? 'currentColor' : 'none'} />
                  {item.totals?.[index]}
                </button>
              ))}
            </div>
            {item.commonGenre && (
              <p className="mt-2 text-sm text-pink-ink">
                {t('party.common', { genre: item.commonGenre })}
              </p>
            )}
            {item.description && (
              <details className="mt-2 text-sm text-muted">
                <summary className="cursor-pointer hover:text-fg">{t('party.details')}</summary>
                {item.description}
              </details>
            )}
          </article>
        ))}
      </div>
    </>
  );
}

function Suggest({
  party,
  update,
  locked,
}: {
  party: GroupPartyView;
  update: Update;
  locked: boolean;
}) {
  const { t } = useTranslation();
  const [text, setText] = useState('');
  const q = useDebounced(text, 300).trim();
  const search = useMediaSearch(q, party.kind === 'any' ? undefined : party.kind);
  const items = search.results
    .filter(
      (item) => WATCHABLE_KINDS.includes(item.kind) && !party.items.some((i) => i.id === item.id),
    )
    .slice(0, 6);
  return (
    <div
      className="relative w-full sm:max-w-sm"
      onKeyDown={(event) => {
        if (event.key === 'Escape') setText('');
      }}
    >
      <label className="flex items-center gap-2 rounded-full border border-glass-border-strong bg-glass px-4 py-3 focus-within:border-pink">
        <Search size={18} />
        <input
          aria-label={t('party.search')}
          placeholder={t('party.hint')}
          className="w-full text-sm outline-none"
          type="search"
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
      </label>
      {text.trim().length >= 3 && (
        <div className="absolute z-10 mt-2 w-full rounded-card border border-glass-border-strong bg-ink p-3 shadow-xl">
          {q !== text.trim() || search.status === 'loading' || search.isPlaceholder
            ? t('party.loading')
            : search.status === 'error'
              ? t('party.error')
              : !items.length
                ? t('party.noResults')
                : items.map((item) => (
                    <button
                      key={item.id}
                      disabled={locked}
                      className="flex w-full cursor-pointer items-center justify-between gap-3 rounded-lg p-2 text-left hover:bg-glass"
                      onClick={() =>
                        update.mutate(
                          { action: 'add', id: item.id },
                          { onSuccess: () => setText('') },
                        )
                      }
                    >
                      {item.title} {item.year}
                      <Plus size={16} />
                    </button>
                  ))}
        </div>
      )}
    </div>
  );
}

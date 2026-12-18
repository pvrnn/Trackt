import { ArrowLeft, ArrowRight, Check, Minus, Search } from 'lucide-react';
import { Link } from '@tanstack/react-router';
import clsx from 'clsx';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  coverGradient,
  useDebounced,
  useImportMatches,
  useImportPreview,
  useImportSources,
  useMediaSearch,
  useResolveImportMatch,
  type ImportMatch,
  type ImportMatchCandidate,
  type ResolveImportMatchInput,
} from '@trackt/client';
import type { LogStatus, MediaKind } from '@trackt/shared';
import { useFormat } from '../../lib/format';
import { useLabels } from '../../lib/labels';
import { BrandTile, sourceBrand } from '../ui/BrandLogo';
import { FilterBar, FilterCell } from '../ui/FilterBar';
import { KindIcon } from '../ui/KindIcon';
import { Bone, SkeletonRegion } from '../ui/Skeleton';
import { InlineIcon } from '../ui/InlineIcon';

/** How long a pick or a skip waits before it is sent, so UNDO can take it back. */
const UNDO_MS = 5_000;
/** Past this many rows the page grows SOURCE and KIND filters. */
const FILTER_FROM = 20;

type Answer = { action: 'pick'; mediaId: string; title: string } | { action: 'skip' };

type RowState =
  | { phase: 'pending'; answer: Answer }
  | { phase: 'done'; answer: Answer; merged: boolean }
  | { phase: 'error' };

const STATUS_KEYS = new Set<LogStatus>([
  'planned',
  'in_progress',
  'paused',
  'completed',
  'dropped',
]);

/**
 * The titles an import could not decide on (docs/design/Import Matches.dc.html).
 * A pick or a skip folds its row at once and is sent a few seconds later, so
 * UNDO is just not sending it; leaving the page sends whatever is still waiting.
 */
export function ImportMatches() {
  const { t } = useTranslation();
  const matchesQuery = useImportMatches();
  const sourcesQuery = useImportSources();
  const resolve = useResolveImportMatch();
  const [states, setStates] = useState<Record<string, RowState>>({});
  const [sourceFilter, setSourceFilter] = useState('all');
  const [kindFilter, setKindFilter] = useState('all');
  const timers = useRef(new Map<string, { timer: number; input: ResolveImportMatchInput }>());

  const sourceLabel = (id: string) =>
    sourcesQuery.data?.sources.find((source) => source.id === id)?.label ?? id;

  const send = (input: ResolveImportMatchInput) => {
    timers.current.delete(input.id);
    resolve.mutate(input, {
      onSuccess: (result) =>
        setStates((current) => {
          const state = current[input.id];
          if (state?.phase !== 'pending') return current;
          const merged = result.outcome === 'merged' || result.outcome === 'skipped';
          return { ...current, [input.id]: { phase: 'done', answer: state.answer, merged } };
        }),
      onError: () => setStates((current) => ({ ...current, [input.id]: { phase: 'error' } })),
    });
  };

  const answer = (match: ImportMatch, given: Answer) => {
    const input: ResolveImportMatchInput =
      given.action === 'pick'
        ? { id: match.id, action: 'pick', mediaId: given.mediaId }
        : { id: match.id, action: 'skip' };
    const timer = window.setTimeout(() => send(input), UNDO_MS);
    timers.current.set(match.id, { timer, input });
    setStates((current) => ({ ...current, [match.id]: { phase: 'pending', answer: given } }));
  };

  const undo = (id: string) => {
    const waiting = timers.current.get(id);
    if (waiting) window.clearTimeout(waiting.timer);
    timers.current.delete(id);
    setStates(({ [id]: _dropped, ...rest }) => rest);
  };

  // Leaving the page is not an undo: whatever is still waiting goes now.
  const flushRef = useRef<() => void>(() => {});
  flushRef.current = () => {
    for (const { timer, input } of [...timers.current.values()]) {
      window.clearTimeout(timer);
      send(input);
    }
  };
  useEffect(() => {
    const flush = () => flushRef.current();
    window.addEventListener('pagehide', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, []);

  const matches = useMemo(() => matchesQuery.data ?? [], [matchesQuery.data]);
  const shown = matches.filter(
    (match) =>
      (sourceFilter === 'all' || match.source === sourceFilter) &&
      (kindFilter === 'all' || match.kind === kindFilter),
  );
  const open = matches.filter((match) => {
    const phase = states[match.id]?.phase;
    return phase === undefined || phase === 'error';
  });
  const openSources = [...new Set(open.map((match) => match.source))];

  const scope =
    openSources.length > 1
      ? t('profile.import.matches.scopeMany', {
          count: open.length,
          sources: openSources.length,
        })
      : openSources.length === 1
        ? t('profile.import.matches.scope', {
            count: open.length,
            source: sourceLabel(openSources[0]!).toUpperCase(),
          })
        : null;

  return (
    <main className="mx-auto flex max-w-[1100px] flex-col gap-[22px] px-4 pt-12 pb-24 sm:px-6">
      <Link
        to="/profile"
        className="inline-flex items-center gap-1.5 self-start font-label text-[11px] font-bold tracking-[0.08em] text-muted hover:text-pink"
      >
        <InlineIcon icon={ArrowLeft} />
        {t('profile.import.matches.back')}
      </Link>
      <header className="flex flex-col gap-3">
        <div className="flex flex-wrap items-baseline gap-[18px]">
          <h1 className="m-0 font-display text-[clamp(2.75rem,7vw,4rem)] leading-none font-normal uppercase">
            {t('profile.import.matches.title')}
          </h1>
          {scope && (
            <span
              aria-live="polite"
              className="text-prism font-label text-[13px] font-bold tracking-[0.08em]"
            >
              {scope}
            </span>
          )}
        </div>
        <p className="m-0 max-w-[84ch] text-[15px] leading-[1.55] text-muted">
          {t('profile.import.matches.lede')}
        </p>
      </header>

      {(matches.length >= FILTER_FROM || sourceFilter !== 'all' || kindFilter !== 'all') && (
        <FilterBar>
          <FilterCell
            label={t('profile.import.matches.filterSource')}
            value={sourceFilter}
            onChange={setSourceFilter}
            items={[
              { value: 'all', label: t('profile.import.matches.allSources') },
              ...[...new Set(matches.map((match) => match.source))].map((id) => ({
                value: id,
                label: sourceLabel(id),
              })),
            ]}
          />
          <KindFilter matches={matches} value={kindFilter} onChange={setKindFilter} />
        </FilterBar>
      )}

      {matchesQuery.isPending ? (
        <SkeletonRegion label={t('profile.import.matches.loading')} className="flex flex-col gap-3">
          {[0, 1, 2].map((index) => (
            <Bone key={index} className="h-[260px] rounded-[18px]" />
          ))}
        </SkeletonRegion>
      ) : matchesQuery.isError ? (
        <p className="text-sm text-muted">{t('profile.import.matches.loadError')}</p>
      ) : open.length === 0 && Object.keys(states).length === 0 ? (
        <Settled />
      ) : (
        <div className="flex flex-col gap-3">
          {shown.map((match) => {
            const state = states[match.id];
            if (state && state.phase !== 'error') {
              return (
                <DoneRow
                  key={match.id}
                  state={state}
                  onUndo={state.phase === 'pending' ? () => undo(match.id) : undefined}
                />
              );
            }
            return (
              <MatchRow
                key={match.id}
                match={match}
                sourceName={sourceLabel(match.source)}
                failed={state?.phase === 'error'}
                onAnswer={(given) => answer(match, given)}
              />
            );
          })}
          {open.length === 0 && <Settled />}
        </div>
      )}
    </main>
  );
}

function KindFilter({
  matches,
  value,
  onChange,
}: {
  matches: ImportMatch[];
  value: string;
  onChange: (value: string) => void;
}) {
  const { t } = useTranslation();
  const labels = useLabels();
  const kinds = [...new Set(matches.map((match) => match.kind))];
  return (
    <FilterCell
      label={t('profile.import.matches.filterKind')}
      value={value}
      onChange={onChange}
      items={[
        { value: 'all', label: t('profile.import.matches.allKinds') },
        ...kinds.map((kind) => ({ value: kind, label: labels.kind(kind) })),
      ]}
    />
  );
}

function Settled() {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col items-center gap-2.5 rounded-[18px] border-[1.5px] border-dashed border-white/20 bg-white/3 px-8 py-[52px] text-center">
      <div className="font-display text-[40px] leading-none uppercase">
        {t('profile.import.matches.settled')}
      </div>
      <div className="text-[15px] text-muted">{t('profile.import.matches.settledCopy')}</div>
      <Link
        to="/history"
        className="mt-2.5 inline-flex items-center gap-1.5 font-label text-xs font-bold tracking-[0.08em] text-[#e58cc4] hover:text-fg"
      >
        {t('profile.import.matches.openHistory')}
        <InlineIcon icon={ArrowRight} />
      </Link>
    </div>
  );
}

function DoneRow({
  state,
  onUndo,
}: {
  state: Exclude<RowState, { phase: 'error' }>;
  onUndo: (() => void) | undefined;
}) {
  const { t } = useTranslation();
  const skipped = state.answer.action === 'skip';
  const label = skipped
    ? t('profile.import.matches.skipped')
    : state.phase === 'done' && state.merged
      ? t('profile.import.matches.merged')
      : t('profile.import.matches.logged');
  return (
    <div
      aria-live="polite"
      className="flex min-h-14 flex-wrap items-center gap-3 rounded-[14px] bg-white/3 py-2 pr-3 pl-[22px] shadow-[inset_0_0_0_1px_rgb(255_255_255/0.08)]"
    >
      <span
        aria-hidden
        className={clsx(
          'inline-flex size-6 shrink-0 items-center justify-center rounded-full text-[#14101a]',
          skipped ? 'bg-dim' : 'bg-kind-game',
        )}
      >
        {skipped ? (
          <Minus className="size-3.5" strokeWidth={3} />
        ) : (
          <Check className="size-3.5" strokeWidth={3} />
        )}
      </span>
      {state.answer.action === 'pick' && (
        <span className="text-[15px] font-semibold">{state.answer.title}</span>
      )}
      <span className="font-label text-[10px] font-bold tracking-[0.08em] text-dim">
        {state.answer.action === 'pick' ? `· ${label}` : label}
      </span>
      <span className="flex-1" />
      {onUndo && (
        <button
          type="button"
          onClick={onUndo}
          className="h-9 px-2.5 font-label text-[11px] font-bold tracking-[0.08em] text-[#e58cc4] hover:text-fg"
        >
          {t('profile.import.matches.undo')}
        </button>
      )}
    </div>
  );
}

function MatchRow({
  match,
  sourceName,
  failed,
  onAnswer,
}: {
  match: ImportMatch;
  sourceName: string;
  failed: boolean;
  onAnswer: (answer: Answer) => void;
}) {
  const { t } = useTranslation();
  const labels = useLabels();
  const format = useFormat();
  const [searching, setSearching] = useState(false);
  const brand = sourceBrand(match.source);

  const extra = [
    match.seasonNumber !== null && match.kind !== 'movie'
      ? t('profile.import.matches.season', { n: match.seasonNumber })
      : null,
    match.year !== null ? String(match.year) : null,
  ].filter(Boolean);

  const parts =
    match.progress > 0 && match.kind !== 'movie' && match.kind !== 'game'
      ? t(
          match.kind === 'manga' || match.kind === 'webtoon'
            ? 'profile.import.matches.chapters'
            : 'profile.import.matches.episodes',
          { count: match.progress },
        )
      : null;
  const dates = datedRange(match.startedAt, match.finishedAt, format.locale);
  const reason =
    match.outcome === 'tie'
      ? t('profile.import.matches.tie', { count: match.candidates.length })
      : t('profile.import.matches.close', { percent: Math.round(match.bestScore * 100) });

  return (
    <article
      aria-label={match.title}
      className="grid gap-4 rounded-[18px] border border-glass-border bg-white/5 p-4 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] md:gap-6 md:p-5"
    >
      <div className="flex min-w-0 flex-col gap-2.5">
        <div className="flex items-center gap-2 font-label text-xs font-bold tracking-label text-muted uppercase">
          {brand && <BrandTile brand={brand} className="size-6 rounded-md" />}
          {t('profile.import.matches.wrote', { source: sourceName })}
        </div>
        <h2 className="text-[22px] leading-tight font-bold wrap-anywhere">{match.title}</h2>
        <div className="flex flex-wrap items-center gap-2 text-sm text-muted">
          <KindIcon kind={match.kind} />
          {[labels.kindSingular(match.kind), ...extra].join(' · ')}
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm font-medium">
          <Status status={match.status} />
          {parts && <strong>{parts}</strong>}
          {dates && <span className="text-muted">{dates}</span>}
        </div>
        <p className="text-sm font-semibold text-amber-200">{reason}</p>
        {failed && (
          <p role="alert" className="m-0 text-sm text-red-400">
            {t('profile.import.matches.saveError')}
          </p>
        )}
        <div className="flex flex-wrap gap-3.5">
          <button
            type="button"
            aria-expanded={searching}
            onClick={() => setSearching((value) => !value)}
            className={clsx(
              'flex h-9 items-center gap-2 rounded-lg bg-white/6 px-3 text-sm font-semibold hover:bg-white/10',
              searching ? 'text-[#e58cc4]' : 'text-[#cfc9d8]',
            )}
          >
            <Search size={15} />
            {t('profile.import.matches.none')}
          </button>
          <button
            type="button"
            onClick={() => onAnswer({ action: 'skip' })}
            className="h-9 px-1 font-label text-[11px] font-bold tracking-[0.08em] text-dim hover:text-fg"
          >
            {t('profile.import.matches.skip')}
          </button>
        </div>
      </div>

      <div className="flex min-w-0 flex-col gap-3">
        {searching ? (
          <CatalogSearch
            match={match}
            onCancel={() => setSearching(false)}
            onPick={(mediaId, title) => onAnswer({ action: 'pick', mediaId, title })}
          />
        ) : (
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {match.candidates.map((candidate) => (
              <li key={candidate.id}>
                <CandidateTile
                  candidate={candidate}
                  progress={match.progress}
                  fallbackKind={match.kind}
                  onPick={() =>
                    onAnswer({
                      action: 'pick',
                      mediaId: candidate.id,
                      title: candidateTitle(candidate),
                    })
                  }
                />
              </li>
            ))}
          </ul>
        )}
      </div>
    </article>
  );
}

function datedRange(startedAt: string | null, finishedAt: string | null, locale: string) {
  const day = (iso: string) =>
    new Intl.DateTimeFormat(locale, {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      timeZone: 'UTC',
    })
      .format(new Date(`${iso}T00:00:00Z`))
      .replace(/\./g, '');
  if (!startedAt && !finishedAt) return null;
  if (!startedAt || !finishedAt || startedAt === finishedAt) return day((startedAt ?? finishedAt)!);
  return `${day(startedAt)} → ${day(finishedAt)}`;
}

function candidateTitle(candidate: Pick<ImportMatchCandidate, 'title' | 'year'>): string {
  return candidate.year !== null ? `${candidate.title} (${candidate.year})` : candidate.title;
}

const colors: Record<LogStatus, string> = {
  completed: 'text-emerald-300 bg-emerald-400/10',
  in_progress: 'text-sky-300 bg-sky-400/10',
  planned: 'text-violet-300 bg-violet-400/10',
  paused: 'text-amber-200 bg-amber-400/10',
  dropped: 'text-rose-300 bg-rose-400/10',
};
function Status({ status }: { status: string }) {
  const labels = useLabels();
  if (!STATUS_KEYS.has(status as LogStatus)) return <span>{status}</span>;
  const key = status as LogStatus;
  return (
    <span className={clsx('inline-flex rounded-md px-2 py-1 text-xs font-bold', colors[key])}>
      {labels.status(key)}
    </span>
  );
}

function LogImpact({
  preview: p,
  kind,
  progress,
  inLog,
}: {
  preview: ImportMatchCandidate['preview'];
  kind: MediaKind;
  progress: number;
  inLog?: boolean;
}) {
  const { t } = useTranslation();
  const labels = useLabels();
  const { locale } = useFormat();

  if (!p)
    return (
      <span className="text-sm text-muted">
        {t(inLog ? 'profile.import.matches.inLog' : 'profile.import.matches.noPreview')}
      </span>
    );
  const { previousStatus, status, total, checked, added } = p;
  const count = checked + added;
  const unit =
    kind === 'manga' || kind === 'webtoon'
      ? 'profile.import.matches.chapters'
      : 'profile.import.matches.episodes';
  const details = [
    datedRange(p.startedAt, p.finishedAt, locale),
    p.score !== null && '★ ' + p.score + '/10',
    p.favourite && t('profile.import.matches.favourite'),
    p.notes && t('profile.import.matches.notes'),
    p.repeats && t('profile.import.matches.repeats', { n: p.repeats }),
  ].filter(Boolean);
  const unchanged = previousStatus === status && !added && !details.length;
  return (
    <>
      <span className="flex flex-wrap items-center gap-1.5 text-sm">
        <span className={previousStatus ? 'text-amber-200' : 'text-muted'}>
          {t(
            unchanged
              ? 'profile.import.matches.unchanged'
              : previousStatus
                ? 'profile.import.matches.update'
                : 'profile.import.matches.create',
          )}
        </span>
        {previousStatus && previousStatus !== status && (
          <>
            {labels.status(previousStatus)} <ArrowRight size={14} />
          </>
        )}
        <Status status={status} />
      </span>
      {kind !== 'movie' && kind !== 'game' && (
        <span className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
          {total ? (
            <>
              {count === total && total > 1
                ? t('profile.import.matches.full', { parts: t(unit, { count: total }) })
                : count + ' / ' + t(unit, { count: total })}
            </>
          ) : (
            t(unit, { count }) + ' · ' + t('profile.import.matches.unknown')
          )}
          {previousStatus && added > 0 && (
            <strong className="text-emerald-300">
              {t('profile.import.matches.added', { count: added })}
            </strong>
          )}
          {!count && !previousStatus && (
            <span className="text-muted">· {t('profile.import.matches.zero')}</span>
          )}
        </span>
      )}
      {total && progress > total && count === total && !unchanged ? (
        <span className="text-sm text-amber-200">
          {t('profile.import.matches.limit', { parts: t(unit, { count: total }) })}
        </span>
      ) : null}
      {!!details.length && <span className="text-[13px] text-muted">{details.join(' · ')}</span>}
    </>
  );
}

function CandidateTile({
  candidate,
  progress,
  fallbackKind,
  onPick,
}: {
  candidate: ImportMatchCandidate;
  progress: number;
  fallbackKind: MediaKind;
  onPick: () => void;
}) {
  const { t } = useTranslation();
  const labels = useLabels();
  const kind = candidate.kind ?? fallbackKind;
  const percent = Math.round(candidate.score * 100);
  return (
    <button
      type="button"
      onClick={onPick}
      className="flex w-full cursor-pointer items-center gap-3 rounded-xl border border-glass-border bg-ink/40 p-2 text-left transition-colors hover:border-pink/70 hover:bg-pink/10 focus-visible:outline-pink sm:gap-4 sm:p-3"
    >
      <span
        aria-hidden
        className="aspect-[2/3] w-16 shrink-0 rounded-lg bg-cover bg-center sm:w-20"
        style={
          candidate.coverUrl
            ? { backgroundImage: `url(${candidate.coverUrl})` }
            : { background: coverGradient(kind, candidate.title) }
        }
      />
      <span className="flex min-w-0 flex-1 flex-col gap-1.5">
        <span className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
          <span className="flex items-center gap-2 text-sm text-muted">
            <KindIcon kind={kind} />
            {labels.kindSingular(kind)}
            {candidate.seasonNumber !== null && kind !== 'movie' && ` · S${candidate.seasonNumber}`}
            {candidate.year !== null && (
              <strong className="text-base text-fg">{candidate.year}</strong>
            )}
          </span>
          <span
            className={clsx(
              'flex items-center gap-1.5 text-xs font-semibold',
              percent === 100
                ? 'text-emerald-300'
                : percent >= 70
                  ? 'text-amber-200'
                  : 'text-rose-300',
            )}
          >
            {t('profile.import.matches.score')}{' '}
            <strong className="text-xl leading-none tabular-nums">{percent}%</strong>
          </span>
        </span>
        <strong className="text-base leading-tight wrap-anywhere sm:text-lg">
          {candidate.title}
        </strong>
        <LogImpact
          preview={candidate.preview}
          inLog={candidate.inLog}
          kind={kind}
          progress={progress}
        />
      </span>
    </button>
  );
}

/** "None of these": the instance's own search, right in the row. */
function CatalogSearch({
  match,
  onCancel,
  onPick,
}: {
  match: ImportMatch;
  onCancel: () => void;
  onPick: (mediaId: string, title: string) => void;
}) {
  const { t } = useTranslation();
  const labels = useLabels();
  const [query, setQuery] = useState(match.title);
  const debounced = useDebounced(query, 300);
  const search = useMediaSearch(debounced);
  const results = search.results.slice(0, 6);
  const [picked, setPicked] = useState<(typeof results)[number]>();
  const preview = useImportPreview(match.id, picked?.id);

  return (
    <div className="flex flex-col gap-2">
      <label className="flex h-[46px] items-center gap-2.5 rounded-xl bg-white/6 px-3.5 shadow-[inset_0_0_0_1px_var(--color-pink),0_0_0_4px_rgb(217_107_176/0.14)]">
        <Search aria-hidden className="size-[18px] shrink-0 text-dim" strokeWidth={2.2} />
        <input
          autoFocus
          value={query}
          onChange={(event) => {
            setPicked(undefined);
            setQuery(event.target.value);
          }}
          placeholder={t('profile.import.matches.searchPlaceholder')}
          aria-label={t('profile.import.matches.searchPlaceholder')}
          className="min-w-0 flex-1 border-0 bg-transparent p-0 text-base text-fg outline-none"
        />
        <button
          type="button"
          onClick={onCancel}
          className="h-9 px-1 font-label text-[11px] font-bold tracking-[0.08em] text-[#cfc9d8] hover:text-fg"
        >
          {t('profile.import.matches.cancel')}
        </button>
      </label>
      {search.status === 'success' && results.length === 0 && !search.isPlaceholder && (
        <p className="m-0 px-2.5 text-sm text-muted">
          {t('profile.import.matches.noResult', { query: debounced })}
        </p>
      )}
      {picked && (
        <div aria-live="polite" className="flex flex-col gap-2 rounded-xl bg-ink/50 p-3">
          <strong>
            {picked.title} {picked.year}
          </strong>
          {preview.data ? (
            <>
              <LogImpact preview={preview.data} kind={picked.kind} progress={match.progress} />
              <button
                type="button"
                className="rounded-lg bg-pink px-3 py-2 font-semibold text-ink"
                onClick={() => onPick(picked.id, candidateTitle(picked))}
              >
                {t('profile.import.matches.confirm')}
              </button>
            </>
          ) : (
            <span>
              {t(
                preview.isError
                  ? 'profile.import.matches.noPreview'
                  : 'profile.import.matches.loading',
              )}
            </span>
          )}
        </div>
      )}
      {results.map((result) => (
        <button
          key={result.id}
          type="button"
          onClick={() => setPicked(result)}
          aria-pressed={picked?.id === result.id}
          className="flex min-h-14 items-center gap-3 rounded-xl px-2.5 py-1.5 text-left hover:bg-pink/10 hover:shadow-[inset_0_0_0_1px_rgb(217_107_176/0.55)]"
        >
          <span
            aria-hidden
            className="h-[54px] w-9 shrink-0 rounded-md bg-cover bg-center shadow-[inset_0_0_0_1px_rgb(255_255_255/0.14)]"
            style={
              result.coverUrl
                ? { backgroundImage: `url(${result.coverUrl})` }
                : { background: coverGradient(result.kind, result.title) }
            }
          />
          <span className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="truncate text-[15px] font-semibold">{result.title}</span>
            <span className="flex items-center gap-[5px] font-label text-[10px] font-bold tracking-[0.08em] text-muted uppercase">
              <KindIcon kind={result.kind} />
              {labels.kindSingular(result.kind)}
              {result.year !== null && ` · ${result.year}`}
              {result.seasonNumber !== null &&
                result.kind !== 'movie' &&
                ` · S${result.seasonNumber}`}
            </span>
          </span>
        </button>
      ))}
    </div>
  );
}

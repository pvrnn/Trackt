import { ArrowRight, Search } from 'lucide-react';
import * as Popover from '@radix-ui/react-popover';
import { Link, useNavigate } from '@tanstack/react-router';
import clsx from 'clsx';
import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import type { SearchResult, UserSearchResult } from '@trackt/shared';
import {
  MIN_MEDIA_SEARCH_QUERY,
  coverGradient,
  gameSearchContext,
  useUserSearch,
  useMediaSearch,
  useDebounced,
} from '@trackt/client';
import { useTranslation } from 'react-i18next';
import { Avatar } from '../ui/Avatar';
import { KindDot } from '../ui/KindDot';

/**
 * Both endpoints sit behind a 60 req/min per-IP limit, and a settled keystroke
 * costs one request each, hence 250 ms rather than the 200 ms used elsewhere,
 * and the same three-character gate `/search` applies (`users/search` refuses
 * shorter queries itself; matching it here keeps the two sections appearing
 * together, and keeps Enter from landing on a page that says "keep typing").
 */
const DEBOUNCE_MS = 250;
const MIN_QUERY = MIN_MEDIA_SEARCH_QUERY;

/** Client-side caps: the panel is a shortcut, `/search` is the full grid. */
const MEDIA_LIMIT = 6;
const PEOPLE_LIMIT = 4;

/** A navigable panel row, in render order: the unit ↑/↓ and Enter operate on. */
type Row =
  | { kind: 'media'; result: SearchResult }
  | { kind: 'user'; result: UserSearchResult }
  | { kind: 'all' };

/**
 * Nav multisearch: typing opens a dropdown with matching titles above matching
 * people, each row a link to its page. Enter with nothing highlighted keeps the
 * original behaviour and carries the query to /search.
 *
 * Deliberately *not* limited server-side: the media query key stays identical to
 * the Discover page's (`['search', q, undefined]`), so pressing Enter renders
 * /search straight from this cache. The slicing is client-side instead.
 *
 * Renders on /search too: it owns the one global ⌘K listener in the app.
 */
export function NavSearch() {
  const navigate = useNavigate();
  const { t } = useTranslation();
  const inputRef = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const listboxId = useId();
  const [query, setQuery] = useState('');
  const [focused, setFocused] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [highlighted, setHighlighted] = useState(-1);

  const debounced = useDebounced(query, DEBOUNCE_MS).trim();
  const active = debounced.length >= MIN_QUERY;
  // Both hooks pass `signal` and keep previous data, so superseded keystrokes
  // abort and the panel holds the last results instead of flashing empty.
  const media = useMediaSearch(active ? debounced : '');
  const users = useUserSearch(active ? debounced : '');

  const mediaResults = media.status === 'error' ? [] : media.results.slice(0, MEDIA_LIMIT);
  const userResults = users.isError ? [] : (users.data ?? []).slice(0, PEOPLE_LIMIT);
  // The skeleton is for an empty panel only: once either side has landed it
  // renders, rather than being hidden behind the slower of the two.
  const hasResults = mediaResults.length > 0 || userResults.length > 0;
  const loading = !hasResults && (media.status === 'loading' || users.isFetching);
  // A side that failed degrades to the other while that one has something to
  // show. With nothing to show it must say so: reporting "nothing matches" for
  // a query whose title half never completed states a negative we don't have.
  const failed = !loading && !hasResults && (media.status === 'error' || users.isError);
  const empty = !loading && !failed && !hasResults;

  const rows: Row[] = [
    ...mediaResults.map((result): Row => ({ kind: 'media', result })),
    ...userResults.map((result): Row => ({ kind: 'user', result })),
    { kind: 'all' },
  ];

  // ⌘K / Ctrl-K focuses the pill from anywhere; on /search, Discover's own
  // query field (`data-discover-query`) takes it instead, as its ⌘K chip says.
  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'k') return;
      const discover = document.querySelector<HTMLInputElement>('[data-discover-query]');
      if (discover && discover.offsetParent !== null) {
        event.preventDefault();
        discover.focus();
        discover.select();
        return;
      }
      // The pill is `lg:flex`-only. Focusing a `display:none` input does
      // nothing, so below that breakpoint leave the browser's own Ctrl-K alone
      // rather than swallowing it for a shortcut that can't land.
      const input = inputRef.current;
      if (!input || input.offsetParent === null) return;
      event.preventDefault();
      input.focus();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // The two queries settle independently, so the row list grows *after* the
  // media half lands; keying this on `debounced` alone would leave an index
  // taken against the short list pointing at a different row once people
  // arrive, and Enter would open something the user never highlighted.
  const rowsKey = rows.map((row) => (row.kind === 'all' ? 'all' : row.result.id)).join('|');
  useEffect(() => setHighlighted(-1), [rowsKey]);

  // The panel scrolls at 70vh, and ↑/↓ only move `aria-activedescendant`;
  // nothing scrolls the way a focused element would, so on a short viewport the
  // highlight walked out of sight. `block: 'nearest'` scrolls only when needed,
  // and only the panel moves (the page isn't a scroll container here).
  // Rows are nested inside their TITLES/PEOPLE groups, so this goes by id
  // rather than child index: the same ids `aria-activedescendant` points at.
  useEffect(() => {
    if (highlighted < 0) return;
    document
      .getElementById(`${listboxId}-option-${highlighted}`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [highlighted, listboxId]);

  const open = active && focused && !dismissed;

  const seeAll = (q: string) => navigate({ to: '/search', search: { q: q || undefined } });

  const go = (row: Row) => {
    setDismissed(true);
    if (row.kind === 'media') navigate({ to: '/media/$slug', params: { slug: row.result.slug } });
    else if (row.kind === 'user')
      navigate({ to: '/users/$username', params: { username: row.result.username } });
    // The row's own label reads “See all results for <debounced>”. Going
    // anywhere else would betray it, and `debounced` is the key already warm
    // in the cache that /search is about to render from.
    else seeAll(debounced);
  };

  // Enter with nothing highlighted submits what has been *typed*, debounce or
  // not, so a fast typist never loses their last characters to the timer.
  const submit = (event: FormEvent) => {
    event.preventDefault();
    seeAll(query.trim());
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      // First Escape closes the panel, a second one clears the field. The
      // preventDefault matters: Chrome and Safari clear a `type="search"`
      // input on Escape natively, collapsing the two steps into one.
      event.preventDefault();
      if (open) setDismissed(true);
      else setQuery('');
      return;
    }
    if (!open) return;
    // Wrap within the flat row list; -1 (nothing highlighted) enters at either end.
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setHighlighted((current) => (current >= rows.length - 1 ? 0 : current + 1));
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      setHighlighted((current) => (current <= 0 ? rows.length - 1 : current - 1));
      return;
    }
    if (event.key === 'Enter' && highlighted >= 0) {
      const row = rows[highlighted];
      if (row) {
        event.preventDefault();
        go(row);
      }
    }
  };

  const optionId = (index: number) => `${listboxId}-option-${index}`;

  return (
    <Popover.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) setDismissed(true);
      }}
    >
      <Popover.Anchor asChild>
        <form
          ref={formRef}
          onSubmit={submit}
          className="hidden w-[260px] items-center gap-2.5 rounded-full border border-white/20 bg-white/10 px-4.5 py-2.5 transition-colors squircle focus-within:border-pink-ink focus-within:bg-white/15 lg:flex"
        >
          <Search aria-hidden className="size-4 shrink-0 text-dim" strokeWidth={2.2} />
          <input
            ref={inputRef}
            type="search"
            role="combobox"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              // Typing reopens a panel an earlier Escape closed. Done here
              // rather than in an effect on `query`, so the Escape that
              // *clears* the field doesn't immediately reopen the panel over
              // the results still sitting in the 250 ms debounce window.
              setDismissed(false);
            }}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            onKeyDown={onKeyDown}
            placeholder={t('shell.searchPlaceholder')}
            aria-label={t('shell.searchAria')}
            aria-expanded={open}
            aria-controls={listboxId}
            aria-autocomplete="list"
            aria-activedescendant={open && highlighted >= 0 ? optionId(highlighted) : undefined}
            autoComplete="off"
            className="w-full min-w-0 flex-1 bg-transparent text-sm text-ellipsis outline-none placeholder:text-muted"
          />
          <kbd className="rounded-md border border-glass-border px-1.5 py-0.5 font-label text-[10px] text-muted">
            ⌘K
          </kbd>
        </form>
      </Popover.Anchor>
      <Popover.Portal>
        <Popover.Content
          align="end"
          sideOffset={8}
          // Focus must never leave the input: Radix would otherwise move it into
          // the panel on open and back to the anchor on close, and a mousedown
          // on a row would blur the field before its click landed.
          onOpenAutoFocus={(event) => event.preventDefault()}
          onCloseAutoFocus={(event) => event.preventDefault()}
          onMouseDown={(event) => event.preventDefault()}
          // Radix exempts only `Popover.Trigger` from outside-dismissal, and
          // there is no trigger here (the anchor is the form). Without this,
          // clicking into the input to reposition the caret counts as an
          // interaction outside and closes the panel.
          onInteractOutside={(event) => {
            if (formRef.current?.contains(event.target as Node)) event.preventDefault();
          }}
          className="pop z-20 max-h-[min(70dvh,var(--radix-popover-content-available-height))] w-[420px] max-w-[calc(100vw-2rem)] overflow-y-auto rounded-[22px] border border-glass-border-strong bg-[#302c38]/90 bg-linear-to-br from-white/6 via-transparent to-pink/5 pt-1.5 shadow-[0_16px_48px_#0004,inset_0_1px_0_#ffffff0d] backdrop-blur-2xl squircle"
        >
          {/* Status copy sits *outside* the listbox: only `option` and `group`
              are valid children of `role="listbox"`, and a paragraph in there
              is announced as a malformed option. */}
          {loading && <LoadingRows />}
          {failed && (
            <p role="alert" className="px-4 py-3 text-sm text-red-400">
              {t('shell.searchUnavailable')}
            </p>
          )}
          {empty && (
            <p className="px-4 py-3 text-sm text-muted">
              {t('shell.nothingMatches', { query: debounced })}
            </p>
          )}

          <div id={listboxId} role="listbox" aria-label={t('shell.searchResults')}>
            {mediaResults.length > 0 && (
              <Section label={t('shell.titles')}>
                {mediaResults.map((result, index) => (
                  <MediaRow
                    key={result.id}
                    result={result}
                    id={optionId(index)}
                    highlighted={highlighted === index}
                    onHighlight={() => setHighlighted(index)}
                    onSelect={() => setDismissed(true)}
                  />
                ))}
              </Section>
            )}

            {userResults.length > 0 && (
              <Section label={t('shell.people')}>
                {userResults.map((result, index) => {
                  const rowIndex = mediaResults.length + index;
                  return (
                    <UserRow
                      key={result.id}
                      result={result}
                      id={optionId(rowIndex)}
                      highlighted={highlighted === rowIndex}
                      onHighlight={() => setHighlighted(rowIndex)}
                      onSelect={() => setDismissed(true)}
                    />
                  );
                })}
              </Section>
            )}

            <Link
              to="/search"
              search={{ q: debounced }}
              id={optionId(rows.length - 1)}
              role="option"
              aria-selected={highlighted === rows.length - 1}
              onMouseEnter={() => setHighlighted(rows.length - 1)}
              onClick={() => setDismissed(true)}
              className={clsx(
                'mt-1.5 flex items-center justify-between gap-3 border-t border-glass-border px-4 py-3.5 text-[13px] font-semibold text-pink-ink transition-colors',
                highlighted === rows.length - 1 ? 'bg-pink-row' : 'bg-glass',
              )}
            >
              <span className="truncate">{t('shell.seeAll', { query: debounced })}</span>
              <ArrowRight size={16} aria-hidden className="shrink-0" />
            </Link>
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

function Section({ label, children }: { label: string; children: ReactNode }) {
  const headingId = useId();
  return (
    <div role="group" aria-labelledby={headingId}>
      <h2
        id={headingId}
        className="px-4 pt-2.5 pb-1.5 font-label text-[11px] font-bold tracking-label text-muted"
      >
        {label}
      </h2>
      {children}
    </div>
  );
}

/** Shared row chrome: the highlight is driven by ↑/↓ *and* hover, never :hover alone. */
const ROW =
  'mx-1.5 flex items-center gap-3 rounded-xl px-2.5 py-2 text-left outline-none transition-colors';

function MediaRow({
  result,
  id,
  highlighted,
  onHighlight,
  onSelect,
}: {
  result: SearchResult;
  id: string;
  highlighted: boolean;
  onHighlight: () => void;
  onSelect: () => void;
}) {
  const { t } = useTranslation();
  const gameContext = gameSearchContext(result.kind, result.metadata ?? {});
  const context = [
    gameContext?.editionTitle
      ? t('discover.gameEdition', { name: gameContext.editionTitle })
      : gameContext?.role
        ? t(`discover.gameRole.${gameContext.role}`)
        : null,
    gameContext?.parentTitle ? t('discover.gameFor', { title: gameContext.parentTitle }) : null,
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <Link
      to="/media/$slug"
      params={{ slug: result.slug }}
      id={id}
      role="option"
      aria-selected={highlighted}
      onMouseEnter={onHighlight}
      onClick={onSelect}
      className={clsx(ROW, highlighted && 'bg-white/9')}
    >
      {result.coverUrl ? (
        <img
          src={result.coverUrl}
          alt=""
          className="h-12 w-8 shrink-0 rounded-md object-cover shadow-md ring-1 ring-white/10"
          loading="lazy"
        />
      ) : (
        <span
          aria-hidden
          className="h-12 w-8 shrink-0 rounded"
          style={{ background: coverGradient(result.kind, result.title) }}
        />
      )}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className={clsx('truncate text-sm font-bold', highlighted && 'text-pink-ink')}>
          {result.title}
        </span>
        <span className="flex items-center gap-2 font-label text-[11px] tracking-label uppercase">
          <KindDot kind={result.kind} showLabel />
          {result.year !== null && <span className="text-muted">· {result.year}</span>}
        </span>
        {context && <span className="truncate text-xs text-dim">{context}</span>}
      </span>
    </Link>
  );
}

function UserRow({
  result,
  id,
  highlighted,
  onHighlight,
  onSelect,
}: {
  result: UserSearchResult;
  id: string;
  highlighted: boolean;
  onHighlight: () => void;
  onSelect: () => void;
}) {
  return (
    <Link
      to="/users/$username"
      params={{ username: result.username }}
      id={id}
      role="option"
      aria-selected={highlighted}
      onMouseEnter={onHighlight}
      onClick={onSelect}
      className={clsx(ROW, highlighted && 'bg-white/9')}
    >
      <Avatar name={result.username} src={result.image} size={32} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className={clsx('truncate text-sm font-bold', highlighted && 'text-pink-ink')}>
          {result.name}
        </span>
        <span className="truncate text-xs text-dim">@{result.username}</span>
      </span>
    </Link>
  );
}

function LoadingRows() {
  return (
    <div aria-busy className="flex flex-col gap-2 px-4 py-3">
      {[0, 1, 2].map((row) => (
        <span key={row} className="h-10 animate-pulse rounded bg-glass-well" />
      ))}
    </div>
  );
}

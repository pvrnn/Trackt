import {
  CalendarDays,
  Activity,
  Tags,
  RotateCcw,
  Check,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import clsx from 'clsx';
import { useEffect, useRef, useState, type Ref } from 'react';
import { useTranslation } from 'react-i18next';
import { MAX_GENRE_FILTERS, type MediaKind, type StatusFilter } from '@trackt/shared';
import {
  SEARCH_YEAR_FLOOR,
  SELECTABLE_YEARS,
  isSelectableYear,
  useDebounced,
  useGenreSuggestions,
} from '@trackt/client';

/** The design's order: what is out now, then what is done, then what is coming. */
const STATUS_ORDER: StatusFilter[] = ['ongoing', 'ended', 'announced', 'cancelled'];

/** This year and the two before it; any other year, next year's included, is typed. */
const RECENT_YEARS = SELECTABLE_YEARS.slice(1, 4);

export interface DiscoverFiltersProps {
  /** The kind cell's value: genre suggestions come from that kind's vocabulary. */
  kind: MediaKind | undefined;
  year: number | undefined;
  genres: readonly string[];
  status: StatusFilter | undefined;
  onYear: (year: number | undefined) => void;
  onGenres: (genres: string[]) => void;
  onStatus: (status: StatusFilter | undefined) => void;
  /** Hits for the current filters, when the page knows them; names the SHOW button. */
  total: number | undefined;
}

/**
 * The console's last cell (`Search.dc.html` › FILTERS): its name, how many
 * filters are on, and a chevron. It only toggles: the panel renders outside
 * the bar, whose `overflow: hidden` and backdrop filter would clip it.
 */
export function FiltersCell({
  open,
  active,
  panelId,
  onToggle,
  ref,
}: {
  open: boolean;
  active: number;
  panelId: string;
  onToggle: () => void;
  ref?: Ref<HTMLButtonElement>;
}) {
  const { t } = useTranslation();
  return (
    <button
      ref={ref}
      type="button"
      aria-expanded={open}
      aria-haspopup="dialog"
      aria-controls={open ? panelId : undefined}
      onClick={onToggle}
      className={clsx(
        'fcell fcell-more cursor-pointer text-left focus-visible:shadow-[inset_0_0_0_2px_var(--color-pink)] focus-visible:outline-none',
        open && 'bg-white/[0.06]',
      )}
    >
      <SlidersHorizontal aria-hidden className="size-4 shrink-0 text-dim" strokeWidth={2.2} />
      <span
        className={clsx(
          'font-label text-xs font-bold tracking-[0.06em] whitespace-nowrap',
          active > 0 ? 'text-fg max-sm:sr-only' : 'text-muted',
        )}
      >
        {t('discover.filters')}
      </span>
      <span className="min-w-0 truncate pr-[22px] font-label text-xs font-bold tracking-[0.06em] text-pink-ink max-sm:empty:hidden">
        {active > 0 && t('discover.filtersActive', { count: active })}
      </span>
      <span
        aria-hidden
        className="fcell-chev transition-transform"
        // Replaces the stylesheet's 45° turn; a `rotate` utility would add to it.
        style={open ? { transform: 'rotate(225deg)', marginTop: -1 } : undefined}
      />
    </button>
  );
}

export function FilterPanel({
  id,
  kind,
  year,
  genres,
  status,
  onYear,
  onGenres,
  onStatus,
  total,
  onClose,
}: DiscoverFiltersProps & { id: string; onClose: () => void }) {
  const { t } = useTranslation();
  const active = genres.length + (status ? 1 : 0) + (year ? 1 : 0);

  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    panel.current?.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    const dismiss = (event: PointerEvent) => {
      if (
        event.target instanceof Element &&
        !panel.current?.contains(event.target) &&
        !event.target.closest(`[aria-controls="${id}"]`)
      )
        onClose();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('keydown', escape);
    };
  }, [id, onClose]);

  const statuses: { value: StatusFilter | undefined; label: string }[] = [
    { value: undefined, label: t('discover.anyStatus') },
    ...STATUS_ORDER.map((value) => ({ value, label: t(`discover.statusFilter.${value}`) })),
  ];

  return (
    <div
      id={id}
      role="dialog"
      aria-label={t('discover.moreFilters')}
      tabIndex={-1}
      ref={panel}
      className="discover-dialog absolute top-[calc(100%+8px)] right-0 z-[26] flex max-h-[max(230px,calc(100dvh-245px))] w-[min(496px,100%)] flex-col rounded-2xl border border-white/15 bg-[#201e23]/98 p-4 shadow-[0_20px_60px_#000b] backdrop-blur-xl outline-none sm:p-5"
    >
      <div className="-mx-1 flex min-h-0 flex-col gap-5 overflow-y-auto overscroll-contain px-1 py-1">
        <YearSection year={year} onYear={onYear} />
        <section className="flex flex-col gap-3">
          <h3>
            <Activity aria-hidden />
            {t('discover.status')}
          </h3>
          <div role="radiogroup" aria-label={t('discover.status')} className="flex flex-wrap gap-2">
            {statuses.map((option) => (
              <button
                key={option.value ?? 'any'}
                type="button"
                role="radio"
                aria-checked={status === option.value}
                onClick={() => onStatus(option.value)}
                className="fopt grow"
              >
                {option.label}
              </button>
            ))}
          </div>
        </section>

        <GenreSection kind={kind} genres={genres} onGenres={onGenres} />
      </div>
      <div className="mt-3 flex items-center justify-between gap-2 border-t border-divider pt-3">
        <button
          type="button"
          aria-disabled={active === 0}
          onClick={() => {
            if (active === 0) return;
            onYear(undefined);
            onGenres([]);
            onStatus(undefined);
          }}
          className={clsx(
            'inline-flex min-h-10 items-center gap-2 font-label text-xs font-bold tracking-btn',
            active > 0 ? 'cursor-pointer text-pink-ink' : 'cursor-default text-dim',
          )}
        >
          <RotateCcw size={15} aria-hidden />
          {t('discover.reset')}
        </button>

        <button
          type="button"
          onClick={onClose}
          className="inline-flex min-h-11 cursor-pointer items-center justify-center rounded-xl bg-prism px-5 font-label text-xs font-bold tracking-btn text-on-prism transition hover:brightness-110 max-sm:px-3 max-sm:text-[11px]"
        >
          {total === undefined
            ? t('discover.showResults')
            : total === 0
              ? t('discover.noMatches')
              : t('discover.showTitles', { count: total })}
        </button>
      </div>
    </div>
  );
}

/**
 * YEAR: the recent years one tap away, any other one typed, so the panel never
 * lists the century the URL accepts.
 */
function YearSection({
  year,
  onYear,
}: {
  year: number | undefined;
  onYear: (year: number | undefined) => void;
}) {
  const { t } = useTranslation();
  const typedYear = year !== undefined && !RECENT_YEARS.includes(year);
  const shown = typedYear ? String(year) : '';
  const [text, setText] = useState(shown);
  // RESET and the chips move `year` from outside the field; it follows.
  const [seenYear, setSeenYear] = useState(year);
  if (year !== seenYear) {
    setSeenYear(year);
    setText(shown);
  }
  const outOfRange = text.length === 4 && !isSelectableYear(Number(text));

  const pick = (next: number | undefined) => {
    setText('');
    onYear(next);
  };

  return (
    <section className="flex flex-col gap-3">
      <h3>
        <CalendarDays aria-hidden />
        {t('discover.year')}
      </h3>
      <div
        role="radiogroup"
        aria-label={t('discover.year')}
        className="grid grid-cols-4 gap-1.5 sm:grid-cols-[repeat(4,1fr)_128px]"
      >
        {[undefined, ...RECENT_YEARS].map((value) => (
          <button
            key={value ?? 'any'}
            type="button"
            role="radio"
            aria-checked={year === value}
            onClick={() => pick(value)}
            className="fopt"
          >
            {value ?? t('discover.anyYear')}
          </button>
        ))}
        <input
          type="text"
          inputMode="numeric"
          maxLength={4}
          value={text}
          onChange={(event) => {
            const digits = event.target.value.replace(/\D/g, '').slice(0, 4);
            setText(digits);
            const next = Number(digits);
            if (digits.length === 4 && isSelectableYear(next)) onYear(next);
            else if (digits.length === 0 && typedYear) onYear(undefined);
          }}
          // Half a year or one out of range never applied: show the one that did.
          onBlur={() => setText(shown)}
          aria-label={t('discover.otherYear')}
          aria-invalid={outOfRange || undefined}
          placeholder={t('discover.otherYear')}
          className={clsx(
            'fopt col-span-4 min-w-0 cursor-text text-center text-base text-fg placeholder:text-muted sm:col-span-1 sm:text-sm',
            'focus:shadow-[inset_0_0_0_1px_var(--color-pink)]',
            typedYear && 'bg-pink-row shadow-[inset_0_0_0_1px_rgb(217_107_176_/_0.6)]',
          )}
        />
      </div>
      {outOfRange && (
        <p role="status" className="text-[13px] text-dim">
          {t('discover.yearRange', { from: SEARCH_YEAR_FLOOR, to: SELECTABLE_YEARS[0] })}
        </p>
      )}
    </section>
  );
}

/**
 * GENRES: a search box over the vocabulary, never the vocabulary itself. The
 * picked genres stay listed (checked), and what the typed text finds follows.
 */
function GenreSection({
  kind,
  genres,
  onGenres,
}: {
  kind: MediaKind | undefined;
  genres: readonly string[];
  onGenres: (genres: string[]) => void;
}) {
  const { t } = useTranslation();
  const [text, setText] = useState('');
  const debounced = useDebounced(text, 200);
  const { genres: found, isFetching, isError } = useGenreSuggestions(kind, debounced);
  const typed = text.trim().length > 0;
  const settled = debounced === text && !isFetching;
  const full = genres.length >= MAX_GENRE_FILTERS;
  const options = [...genres, ...found.filter((genre) => !genres.includes(genre))];

  const toggle = (genre: string) => {
    if (genres.includes(genre)) onGenres(genres.filter((g) => g !== genre));
    else if (!full) onGenres([...genres, genre]);
  };

  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <h3>
          <Tags aria-hidden />
          {t('discover.genres')}
        </h3>
        {genres.length > 0 && (
          <span className="text-right font-label text-xs text-pink-ink">
            {t('discover.genresSelected', { count: genres.length })}
          </span>
        )}
      </div>
      <label className="fsearch min-h-11">
        <Search aria-hidden className="size-4 shrink-0 text-dim" strokeWidth={2.2} />
        <input
          type="search"
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            const first = found.find((genre) => !genres.includes(genre));
            if (event.key === 'Enter' && first && !full) {
              event.preventDefault();
              toggle(first);
              setText('');
            }
          }}
          aria-label={t('discover.genreSearch')}
          placeholder={t('discover.genreSearch')}
          autoComplete="off"
          className="min-w-0 flex-1 bg-transparent p-0 text-base text-fg outline-none placeholder:text-dim sm:text-sm [&::-webkit-search-cancel-button]:appearance-none"
        />
      </label>
      {options.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {options.map((genre) => {
            const on = genres.includes(genre);
            return (
              <button
                key={genre}
                type="button"
                aria-pressed={on}
                disabled={!on && full}
                onClick={() => toggle(genre)}
                className="fopt disabled:cursor-not-allowed disabled:opacity-40"
              >
                {on && (
                  <Check
                    aria-hidden
                    className="size-3.5 shrink-0 text-pink-ink"
                    strokeWidth={2.8}
                  />
                )}
                {genre}
              </button>
            );
          })}
        </div>
      )}
      <p role="status" className="text-[13px] text-muted empty:hidden">
        {isError && typed
          ? t('discover.genresFailed')
          : typed && settled && found.length === 0
            ? t('discover.genresNoMatch', { text: text.trim() })
            : full
              ? t('discover.genresMax', { count: MAX_GENRE_FILTERS })
              : ''}
      </p>
    </section>
  );
}

/** What the panel has set, one removable token each, under the bar. */
export function FilterTokens({
  year,
  genres,
  status,
  onYear,
  onGenres,
  onStatus,
}: Omit<DiscoverFiltersProps, 'kind' | 'total'>) {
  const { t } = useTranslation();
  if (genres.length === 0 && !status && !year) return null;
  const tokens = [
    ...(year
      ? [
          {
            key: 'year',
            label: t('discover.year'),
            value: String(year),
            remove: () => onYear(undefined),
          },
        ]
      : []),
    ...(status
      ? [
          {
            key: 'status',
            label: t('discover.status'),
            value: t(`discover.statusFilter.${status}`),
            remove: () => onStatus(undefined),
          },
        ]
      : []),
    ...genres.map((genre) => ({
      key: `genre:${genre}`,
      label: t('discover.genre'),
      value: genre.toUpperCase(),
      remove: () => onGenres(genres.filter((g) => g !== genre)),
    })),
  ];
  return (
    <div className="-mt-3.5 flex flex-wrap items-center gap-2">
      {tokens.map((token) => (
        <span key={token.key} className="ftok">
          <span className="text-dim">{token.label}</span>
          {token.value}
          <button
            type="button"
            onClick={token.remove}
            aria-label={t('discover.removeFilter', { label: token.label, value: token.value })}
          >
            <X aria-hidden className="size-3.5" strokeWidth={2.4} />
          </button>
        </span>
      ))}
      <button
        type="button"
        onClick={() => {
          onYear(undefined);
          onGenres([]);
          onStatus(undefined);
        }}
        className="h-9 cursor-pointer px-2 font-label text-[11px] font-bold tracking-[0.08em] text-pink-ink"
      >
        {t('discover.clear')}
      </button>
    </div>
  );
}

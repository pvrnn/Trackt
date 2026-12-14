import { LinearGradient } from 'expo-linear-gradient';
import {
  SEARCH_YEAR_FLOOR,
  SELECTABLE_YEARS,
  isSelectableYear,
  useDebounced,
  useGenreSuggestions,
} from '@trackt/client';
import { MAX_GENRE_FILTERS, type MediaKind, type StatusFilter } from '@trackt/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import {
  PRISM,
  color,
  nativeSurface,
  nativeInk,
  radius,
  smooth,
  space,
  stroke,
  surface,
} from '../theme/tokens';
import { font } from '../theme/typography';
import { Icon } from './Icon';
import { Sheet, useSheetController } from './Sheet';

/** What is out now, then what is done, then what is coming (`Search.dc.html`). */
const STATUS_ORDER: StatusFilter[] = ['ongoing', 'ended', 'announced', 'cancelled'];

/** This year and the two before it; any other year, next year's included, is typed. */
const RECENT_YEARS = SELECTABLE_YEARS.slice(1, 4);

/** The slab's FILTERS cell: its name, how many filters are on, and a chevron. */
export function FiltersCell({ active, onPress }: { active: number; onPress: () => void }) {
  const { t } = useTranslation();
  const count = active > 0 ? t('discover.filtersActive', { count: active }) : null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={count ? `${t('discover.filters')}: ${count}` : t('discover.filters')}
      onPress={onPress}
      style={({ pressed }) => [styles.cell, { opacity: pressed ? 0.7 : 1 }]}
    >
      <Icon name="sliders" color={color.dim} size={16} />
      <Text style={[styles.cellLabel, { color: active > 0 ? color.fg : color.muted }]}>
        {t('discover.filters')}
      </Text>
      <Text numberOfLines={1} style={[styles.cellLabel, styles.cellValue]}>
        {count}
      </Text>
      <Icon name="caret-down" color={color.muted} size={10} />
    </Pressable>
  );
}

export interface FilterSheetProps {
  kind: MediaKind | undefined;
  year: number | undefined;
  genres: readonly string[];
  status: StatusFilter | undefined;
  onYear: (year: number | undefined) => void;
  onGenres: (genres: string[]) => void;
  onStatus: (status: StatusFilter | undefined) => void;
  /** Hits for the current filters, when known; names the SHOW button. */
  total: number | undefined;
  onClose: () => void;
}

/** How many of the sheet's filters are set, for the FILTERS cell and RESET. */
export function activeFilterCount({
  year,
  genres,
  status,
}: Pick<FilterSheetProps, 'year' | 'genres' | 'status'>): number {
  return genres.length + (status ? 1 : 0) + (year !== undefined ? 1 : 0);
}

/** YEAR, STATUS and GENRES, in the sheet every choice on this app is made in. */
export function FilterSheet({
  kind,
  year,
  genres,
  status,
  onYear,
  onGenres,
  onStatus,
  total,
  onClose,
}: FilterSheetProps) {
  const { t } = useTranslation();
  const sheet = useSheetController(onClose);
  const active = activeFilterCount({ year, genres, status });
  const statuses: { value: StatusFilter | undefined; label: string }[] = [
    { value: undefined, label: t('discover.anyStatus') },
    ...STATUS_ORDER.map((value) => ({ value, label: t(`discover.statusFilter.${value}`) })),
  ];

  return (
    <Sheet
      backgroundColor={nativeSurface.filterPanel}
      title={t('discover.filters')}
      controller={sheet}
      tall
    >
      <YearSection year={year} onYear={onYear} />

      <View style={[styles.section, styles.divided]}>
        <View style={styles.head}>
          <Icon name="activity" color={color.pinkInk} size={19} />
          <Text style={styles.caption}>{t('discover.status')}</Text>
        </View>
        <View accessibilityRole="radiogroup" style={styles.opts}>
          {statuses.map((option) => (
            <Option
              statusOption
              key={option.value ?? 'any'}
              label={option.label}
              on={status === option.value}
              role="radio"
              onPress={() => onStatus(option.value)}
            />
          ))}
        </View>
      </View>

      <GenreSection kind={kind} genres={genres} onGenres={onGenres} />

      <View style={[styles.foot, styles.divided]}>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: active === 0 }}
          disabled={active === 0}
          style={styles.reset}
          onPress={() => {
            onYear(undefined);
            onGenres([]);
            onStatus(undefined);
          }}
        >
          <Icon name="reset" size={16} color={active ? color.pinkInk : color.dim} />
          <Text style={[styles.textButton, { color: active > 0 ? nativeInk.pinkInk : color.dim }]}>
            {t('discover.reset')}
          </Text>
        </Pressable>

        <Pressable
          accessibilityRole="button"
          onPress={sheet.dismiss}
          style={({ pressed }) => [styles.show, { opacity: pressed ? 0.85 : 1 }]}
        >
          <LinearGradient
            colors={PRISM}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 0 }}
            style={StyleSheet.absoluteFill}
          />
          <Text style={styles.showLabel}>
            {total === undefined
              ? t('discover.showResults')
              : total === 0
                ? t('discover.noMatches')
                : t(total === 1 ? 'discover.showTitles_one' : 'discover.showTitles_other', {
                    count: total,
                  })}
          </Text>
        </Pressable>
      </View>
    </Sheet>
  );
}

/**
 * The recent years one tap away, any other one typed, so the sheet never lists
 * the century the search accepts.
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
  const [focused, setFocused] = useState(false);
  // RESET, a token and the chips move `year` from outside the field; it follows.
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
    <View style={styles.section}>
      <View style={styles.head}>
        <Icon name="calendar" color={color.pinkInk} size={19} />
        <Text style={styles.caption}>{t('discover.year')}</Text>
      </View>
      <View
        accessibilityRole="radiogroup"
        accessibilityLabel={t('discover.year')}
        style={styles.opts}
      >
        {[undefined, ...RECENT_YEARS].map((value) => (
          <Option
            key={value ?? 'any'}
            label={value === undefined ? t('discover.anyYear') : String(value)}
            on={year === value}
            role="radio"
            onPress={() => pick(value)}
          />
        ))}
        <TextInput
          value={text}
          onChangeText={(value) => {
            const digits = value.replace(/\D/g, '').slice(0, 4);
            setText(digits);
            const next = Number(digits);
            if (digits.length === 4 && isSelectableYear(next)) onYear(next);
            else if (digits.length === 0 && typedYear) onYear(undefined);
          }}
          onFocus={() => setFocused(true)}
          // Half a year or one out of range never applied: show the one that did.
          onBlur={() => {
            setFocused(false);
            setText(shown);
          }}
          keyboardType="number-pad"
          maxLength={4}
          placeholder={t('discover.otherYear').toUpperCase()}
          placeholderTextColor={color.muted}
          accessibilityLabel={t('discover.otherYear')}
          style={[
            styles.opt,
            styles.yearInput,
            typedYear && styles.optOn,
            focused && styles.yearFocused,
          ]}
        />
      </View>
      {outOfRange ? (
        <Text accessibilityLiveRegion="polite" style={styles.note}>
          {t('discover.yearRange', { from: SEARCH_YEAR_FLOOR, to: SELECTABLE_YEARS[0] })}
        </Text>
      ) : null}
    </View>
  );
}

/** A search box over the genre vocabulary, never the vocabulary itself. */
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
  const [searchFocused, setSearchFocused] = useState(false);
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
  const note =
    isError && typed
      ? t('discover.genresFailed')
      : typed && settled && found.length === 0
        ? t('discover.genresNoMatch', { text: text.trim() })
        : !typed && genres.length === 0
          ? t('discover.genreHint')
          : full
            ? t('discover.genresMax', { count: MAX_GENRE_FILTERS })
            : null;

  return (
    <View style={[styles.section, styles.divided]}>
      <View style={styles.head}>
        <Icon name="tags" color={color.pinkInk} size={19} />
        <Text style={styles.caption}>{t('discover.genres')}</Text>
        {genres.length > 0 ? (
          <Text style={styles.meta}>{t('discover.genresSelected', { count: genres.length })}</Text>
        ) : null}
      </View>
      <View style={[styles.search, searchFocused && styles.yearFocused]}>
        <Icon name="search" color={color.dim} size={16} />
        <TextInput
          value={text}
          onFocus={() => setSearchFocused(true)}
          onBlur={() => setSearchFocused(false)}
          onChangeText={setText}
          placeholder={t('discover.genreSearch')}
          placeholderTextColor={color.muted}
          autoCorrect={false}
          autoCapitalize="none"
          returnKeyType="done"
          onSubmitEditing={() => {
            const first = found.find((genre) => !genres.includes(genre));
            if (first && !full) {
              toggle(first);
              setText('');
            }
          }}
          accessibilityLabel={t('discover.genreSearch')}
          style={styles.searchInput}
        />
      </View>
      {options.length > 0 ? (
        <View style={styles.opts}>
          {options.map((genre) => {
            const on = genres.includes(genre);
            return (
              <Option
                key={genre}
                label={genre.toUpperCase()}
                on={on}
                check
                disabled={!on && full}
                onPress={() => toggle(genre)}
              />
            );
          })}
        </View>
      ) : null}
      {note ? <Text style={styles.note}>{note}</Text> : null}
    </View>
  );
}

function Option({
  label,
  on,
  onPress,
  role = 'button',
  statusOption = false,
  check = false,
  disabled = false,
}: {
  label: string;
  on: boolean;
  onPress: () => void;
  role?: 'button' | 'radio';
  statusOption?: boolean;
  check?: boolean;
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole={role}
      accessibilityState={role === 'radio' ? { checked: on, disabled } : { selected: on, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.opt,
        statusOption && styles.statusOption,
        on && styles.optOn,
        { opacity: disabled ? 0.4 : pressed ? 0.7 : 1 },
      ]}
    >
      {check && on ? <Icon name="check" color={nativeInk.pinkInk} size={12} /> : null}
      <Text style={[styles.optLabel, { color: on ? '#ffb9dd' : '#dbd8df' }]}>{label}</Text>
    </Pressable>
  );
}

/** What the sheet has set, one removable token each, under the slab. */
export function FilterTokens({
  year,
  genres,
  status,
  onYear,
  onGenres,
  onStatus,
}: Omit<FilterSheetProps, 'kind' | 'total' | 'onClose'>) {
  const { t } = useTranslation();
  if (activeFilterCount({ year, genres, status }) === 0) return null;
  const tokens = [
    ...(year !== undefined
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
    <View style={styles.tokens}>
      {tokens.map((token) => (
        <View key={token.key} style={styles.token}>
          <Text style={[styles.tokenText, { color: color.dim }]}>{token.label}</Text>
          <Text style={styles.tokenText}>{token.value}</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('discover.removeFilter', {
              label: token.label,
              value: token.value,
            })}
            hitSlop={10}
            onPress={token.remove}
            style={({ pressed }) => [styles.tokenX, pressed && styles.tokenXPressed]}
          >
            <Icon name="close" color={color.muted} size={12} />
          </Pressable>
        </View>
      ))}
      <Pressable
        accessibilityRole="button"
        hitSlop={10}
        onPress={() => {
          onYear(undefined);
          onGenres([]);
          onStatus(undefined);
        }}
        style={styles.clear}
      >
        <Text style={[styles.textButton, { color: nativeInk.pinkInk }]}>{t('discover.clear')}</Text>
      </Pressable>
    </View>
  );
}

const TOKEN_RADIUS = 8;
const TOKEN_INSET = 2;
const TOKEN_X = 24;

const styles = StyleSheet.create({
  cell: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    minHeight: 46,
    paddingLeft: space.lg,
    paddingRight: space.md,
  },
  cellLabel: {
    fontFamily: font.label,
    fontSize: 12,
    letterSpacing: 0.72,
  },
  cellValue: {
    flex: 1,
    color: nativeInk.pinkInk,
  },
  caption: { flex: 1, fontFamily: font.label, fontSize: 14, letterSpacing: 0.8, color: color.fg },
  section: {
    paddingVertical: space.sm,
    gap: space.md,
  },
  divided: { paddingTop: space.lg, borderTopWidth: stroke, borderTopColor: surface.divider },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
  },
  meta: {
    flexShrink: 1,
    fontFamily: font.label,
    fontSize: 11,
    letterSpacing: 0.88,
    color: color.dim,
  },
  opts: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  opt: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 44,
    flexGrow: 1,
    justifyContent: 'center',
    backgroundColor: surface.glassWell,
    paddingHorizontal: 11,
    borderRadius: 10,
    ...smooth,
    borderWidth: stroke,
    borderColor: 'rgba(255,255,255,0.12)',
  },
  statusOption: { flexBasis: '30%', paddingHorizontal: 4 },
  optOn: {
    backgroundColor: 'rgba(217,107,176,0.19)',
    borderColor: 'rgba(243,142,201,0.75)',
    borderWidth: 1,
  },
  optLabel: {
    textAlign: 'center',
    flexShrink: 1,
    fontFamily: font.label,
    fontSize: 12,
    letterSpacing: 0.96,
  },
  yearInput: {
    width: '100%',
    textAlign: 'center',
    paddingVertical: 0,
    fontFamily: font.label,
    fontSize: 12,
    letterSpacing: 0.96,
    color: color.fg,
  },
  yearFocused: {
    borderColor: color.pinkInk,
  },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: radius.cover,
    ...smooth,
    borderWidth: stroke,
    borderColor: 'rgba(255,255,255,0.12)',
    backgroundColor: surface.glass,
  },
  searchInput: {
    flex: 1,
    minWidth: 0,
    minHeight: 44,
    padding: 0,
    fontFamily: font.body,
    fontSize: 15,
    color: color.fg,
  },
  note: {
    fontFamily: font.body,
    fontSize: 13,
    color: color.muted,
  },
  reset: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 6 },
  foot: { flexDirection: 'row', gap: space.xl, alignItems: 'center', paddingTop: space.md },
  textButton: {
    fontFamily: font.label,
    fontSize: 11,
    letterSpacing: 0.88,
  },
  show: {
    flex: 1,
    overflow: 'hidden',
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.cover,
    ...smooth,
    backgroundColor: color.pinkInk,
  },
  showLabel: {
    fontFamily: font.label,
    fontSize: 13,
    letterSpacing: 0.96,
    color: color.onPrism,
  },
  tokens: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: space.sm,
    marginTop: -space.sm,
    marginBottom: space.lg,
  },
  token: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    // The close button sits TOKEN_INSET inside the stroke on three sides.
    minHeight: TOKEN_X + 2 * (stroke + TOKEN_INSET),
    paddingLeft: 11,
    paddingRight: TOKEN_INSET,
    borderRadius: TOKEN_RADIUS,
    ...smooth,
    borderWidth: stroke,
    borderColor: 'rgba(255,255,255,0.12)',
    backgroundColor: 'rgba(255,255,255,0.06)',
  },
  tokenText: {
    fontFamily: font.label,
    fontSize: 11,
    letterSpacing: 0.88,
    color: color.fg,
  },
  tokenX: {
    width: TOKEN_X,
    height: TOKEN_X,
    borderRadius: TOKEN_RADIUS - stroke - TOKEN_INSET,
    ...smooth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tokenXPressed: {
    backgroundColor: 'rgba(255,255,255,0.1)',
  },
  clear: {
    minHeight: 30,
    justifyContent: 'center',
    paddingHorizontal: space.sm,
  },
});

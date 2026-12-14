import { CalendarDays } from 'lucide-react';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { LOG_DATE_FLOOR, type LogDates } from '@trackt/shared';
import { todayIso, validateLogDates } from '@trackt/client';
import { Button } from '../ui/Button';
import { DateCalendar } from '../ui/DateCalendar';
import { readIso } from '../../lib/date-input';
import { useFormat } from '../../lib/format';
import { useTypedDate } from '../../lib/use-typed-date';

type Field = keyof LogDates;

function DateField({
  label,
  value,
  onChange,
  open,
  toggle,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  open: boolean;
  toggle: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const { locale } = useFormat();
  const id = useId();
  const { inputProps } = useTypedDate({
    value,
    onChange,
    locale,
    panelOpen: open,
    openPanel: () => toggle(true),
    closePanel: () => toggle(false),
  });
  return (
    <div className="min-w-0">
      <label
        className="block font-label text-[10px] font-bold tracking-label text-muted"
        htmlFor={id}
      >
        {label}
      </label>
      <div className="mt-1.5 flex items-center rounded-lg border border-white/15 bg-black/20 focus-within:border-pink">
        <input
          id={id}
          {...inputProps}
          placeholder={t('date.picker.format')}
          className="min-w-0 flex-1 bg-transparent py-3 pl-2.5 text-[13px] font-semibold outline-none aria-invalid:text-red-400"
        />
        <button
          type="button"
          aria-expanded={open}
          aria-label={`${label} — ${t('date.picker.open')}`}
          onClick={() => toggle(!open)}
          className="cursor-pointer p-2 text-muted hover:text-pink-ink aria-expanded:text-pink-ink"
        >
          <CalendarDays size={16} />
        </button>
      </div>
    </div>
  );
}

export function LogDatesEditor({
  dates,
  onSave,
  onClose,
}: {
  dates: LogDates;
  onSave: (dates: LogDates) => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [range, setRange] = useState({
    startedAt: dates.startedAt ?? '',
    finishedAt: dates.finishedAt ?? '',
  });
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const form = useRef<HTMLFormElement>(null);
  const { locale } = useFormat();
  const [calendar, setCalendar] = useState<Field | null>(null);
  const [view, setView] = useState(() => readIso(todayIso())!);
  useEffect(() => {
    form.current?.scrollIntoView({ block: 'nearest' });
  }, [calendar]);
  const change = (field: Field, value: string) => {
    setRange((current) => ({ ...current, [field]: value }));
    setError(null);
    const date = readIso(value);
    if (date) setView(date);
  };

  /**
   * `validateLogDates` answers in display copy because mobile renders it as-is;
   * web owns its words, so the three problems map back onto catalog keys. A
   * fourth problem would rather show its English than the wrong translation.
   */
  const problemText = (problem: string) => {
    if (problem.startsWith('Dates start at')) {
      return t('media.dates.floor', { date: LOG_DATE_FLOOR });
    }
    if (problem === 'Dates can’t be in the future.') return t('media.dates.future');
    if (problem === 'The finish date is before the start date.') return t('media.dates.order');
    return problem;
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const next: LogDates = {
      startedAt: range.startedAt || null,
      finishedAt: range.finishedAt || null,
    };
    const problem = validateLogDates(next, todayIso());
    if (problem) {
      setError(problemText(problem));
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onSave(next);
      onClose();
    } catch {
      setError(t('media.saveFailed'));
      setSaving(false);
    }
  };

  return (
    <form
      ref={form}
      onSubmit={submit}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !event.defaultPrevented && !saving) {
          if (calendar) setCalendar(null);
          else onClose();
        }
      }}
      className="scroll-mt-28 scroll-mb-6 pb-4 motion-safe:animate-[log-expand_180ms_ease-out]"
    >
      <fieldset disabled={saving} className="flex min-w-0 flex-col gap-3">
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,134px),1fr))] gap-2.5">
          {(['startedAt', 'finishedAt'] as const).map((field) => (
            <DateField
              key={field}
              label={t(field === 'startedAt' ? 'media.dates.started' : 'media.dates.finished')}
              value={range[field]}
              onChange={(value) => change(field, value)}
              open={calendar === field}
              toggle={(open) => {
                setCalendar(open ? field : null);
                if (open)
                  setView(
                    readIso(range[field] || range.startedAt || range.finishedAt || todayIso())!,
                  );
              }}
            />
          ))}
        </div>
        {calendar && (
          <div className="mx-auto w-full max-w-[300px]">
            <DateCalendar
              locale={locale}
              today={todayIso()}
              min={LOG_DATE_FLOOR}
              max={todayIso()}
              selected={[range[calendar]]}
              view={view}
              onShift={(delta) => {
                const next = new Date(Date.UTC(view.year, view.month + delta, 1));
                setView({ year: next.getUTCFullYear(), month: next.getUTCMonth(), day: 1 });
              }}
              onPick={(iso) => {
                change(calendar, iso);
                setCalendar(null);
              }}
            />
          </div>
        )}
        {error && (
          <p role="alert" className="text-sm text-red-400">
            {error}
          </p>
        )}
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            className="cursor-pointer py-2 font-label text-[11px] font-bold tracking-btn text-muted hover:text-pink-ink"
            onClick={() => {
              setRange({ startedAt: '', finishedAt: '' });
              setCalendar(null);
              setError(null);
            }}
          >
            {t('media.dates.clear')}
          </button>
          <Button type="submit" disabled={saving}>
            {saving ? t('common.saving') : t('common.save')}
          </Button>
        </div>
      </fieldset>
    </form>
  );
}

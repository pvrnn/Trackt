import { Check } from 'lucide-react';
import clsx from 'clsx';
import { useTranslation } from 'react-i18next';
import { toggleMediaKind } from '@trackt/client';
import { MEDIA_KINDS, type MediaKind } from '@trackt/shared';
import { useLabels } from '../../lib/labels';
import { KindIcon } from '../ui/KindIcon';

export function MediaInterests({
  selected,
  onChange,
  compact = false,
  disabled = false,
}: {
  selected: readonly MediaKind[];
  onChange: (selected: MediaKind[]) => void;
  compact?: boolean;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const labels = useLabels();
  const all = selected.length === MEDIA_KINDS.length;
  return (
    <fieldset disabled={disabled} className="flex min-w-0 shrink-0 flex-col gap-3">
      <legend className="sr-only">{t('profile.edit.mediaTypes')}</legend>
      <div className="flex flex-wrap items-center justify-between gap-1">
        <strong className="text-sm">{t('profile.edit.mediaTypes')}</strong>
        <button
          type="button"
          className="cursor-pointer text-xs font-bold text-pink-ink hover:underline"
          onClick={() => onChange(all ? [] : [...MEDIA_KINDS])}
        >
          {t(all ? 'profile.edit.clearKinds' : 'profile.edit.allKinds')}
        </button>
      </div>
      <div className={clsx('grid grid-cols-2 gap-2', !compact && 'sm:grid-cols-3 sm:gap-3')}>
        {MEDIA_KINDS.map((kind) => {
          const checked = selected.includes(kind);
          return (
            <button
              type="button"
              key={kind}
              aria-pressed={checked}
              onClick={() => onChange(toggleMediaKind(selected, kind))}
              className={clsx(
                'flex cursor-pointer items-center border text-left font-semibold transition-colors hover:border-pink/60',
                compact
                  ? 'min-h-11 gap-1 rounded-xl px-1.5 text-[11px]'
                  : 'min-h-16 gap-1 rounded-2xl px-2 text-xs min-[380px]:gap-2 min-[380px]:text-sm sm:min-h-20 sm:px-4 sm:text-base',
                checked ? 'border-pink/70 bg-pink/10' : 'border-glass-border bg-glass',
              )}
            >
              <KindIcon
                kind={kind}
                className={
                  compact ? 'size-4 shrink-0' : 'size-4 shrink-0 min-[380px]:size-5 sm:size-6'
                }
              />
              {labels.kind(kind)}
              <span
                className={clsx(
                  'ml-auto grid size-4 shrink-0 place-items-center rounded-full',
                  checked ? 'bg-pink text-ink' : 'border border-white/25',
                )}
              >
                {checked && <Check size={12} strokeWidth={3} />}
              </span>
            </button>
          );
        })}
      </div>
      {compact && (
        <p className="text-xs leading-relaxed text-muted">{t('profile.edit.kindsHint')}</p>
      )}
    </fieldset>
  );
}

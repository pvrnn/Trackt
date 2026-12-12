import * as SelectPrimitive from '@radix-ui/react-select';
import clsx from 'clsx';
import { Check, ChevronDown, ChevronUp } from 'lucide-react';
import { useId, type ReactNode } from 'react';
import { RollingLabel } from './RollingLabel';

/**
 * Radix reserves the empty string for its own "nothing selected" state, so an
 * option that genuinely means none (LOG, RATE, UNKNOWN) needs a stand-in.
 * Call sites keep passing ''; the swap lives at this boundary only.
 */
const NONE = '__none__';

const toRadix = (value: string) => (value === '' ? NONE : value);
const fromRadix = (value: string) => (value === NONE ? '' : value);

export interface SelectItem {
  value: string;
  label: ReactNode;
}

export interface SelectProps {
  value: string;
  onChange: (value: string) => void;
  items: SelectItem[];
  /**
   * `pill` sits in an action row (media detail); `field` sits in a form well;
   * `bare` is a captioned value docked in a console that draws its own edges;
   * `cell` fills a `FilterCell`, which draws the label and the chevron.
   */
  variant?: 'pill' | 'field' | 'bare' | 'cell';
  /** `pill` only: paints the trigger pink to signal an active choice. */
  selected?: boolean;
  /**
   * `pill` and `cell`: a dim caption inside the trigger, before the value:
   * "STATUS Completed" rather than a bare "Completed". What names a pill in a
   * row of them, per `docs/design/History.dc.html`. A `cell` is labelled by it.
   */
  caption?: string;
  /** Renders inert and dimmed: the choice exists but doesn't apply right now. */
  disabled?: boolean;
  id?: string;
  'aria-label'?: string;
  /**
   * Prefer this over `aria-label` when the trigger shows the current value:
   * `aria-label` *replaces* the contents, so the pill announces "status" and
   * never "COMPLETED". Point it at a visually hidden label **and the trigger's
   * own id** to get "Status, COMPLETED".
   */
  'aria-labelledby'?: string;
  className?: string;
}

/**
 * The app's one dropdown, on Radix's listbox. Replaces the native `<select>`s,
 * whose popup the OS draws, ignoring the AURA PRISM font, glass surface and
 * pink accent no matter how the closed trigger is styled.
 */
export function Select({
  value,
  onChange,
  items,
  variant = 'field',
  selected = false,
  caption,
  disabled = false,
  id,
  className,
  ...props
}: SelectProps) {
  const pill = variant === 'pill' || variant === 'bare';
  const captionId = useId();
  const valueId = useId();
  // A combobox takes no name from its content, so the cell names itself caption + value.
  const cellLabelledBy = variant === 'cell' && caption ? `${captionId} ${valueId}` : undefined;
  return (
    <SelectPrimitive.Root
      value={toRadix(value)}
      onValueChange={(next) => onChange(fromRadix(next))}
      disabled={disabled}
    >
      <SelectPrimitive.Trigger
        id={id}
        aria-label={props['aria-label']}
        aria-labelledby={props['aria-labelledby'] ?? cellLabelledBy}
        className={clsx(
          // `*:flex` on pills: Radix's value span is inline and takes no className, so an icon in the label sat on the baseline.
          'cursor-pointer transition duration-300 outline-none',
          disabled && 'pointer-events-none opacity-40',
          variant === 'cell'
            ? [
                // Spans the whole cell, so the menu is anchored to, and as wide as, all of it.
                'fcell-select flex min-w-0 flex-1 items-center gap-2.5 self-stretch py-[19px] pr-[42px] pl-5 text-left',
                'font-label text-xs font-bold tracking-[0.06em] text-fg uppercase *:min-w-0 *:truncate',
              ]
            : variant === 'bare'
              ? [
                  'inline-flex items-center gap-2 py-3 pr-3 pl-4 font-label text-xs font-bold tracking-label *:flex *:items-center',
                  'focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-pink',
                  selected ? 'text-pink' : 'text-fg hover:text-pink',
                ]
              : pill
                ? [
                    'inline-flex items-center gap-2 rounded-full border py-[11px] pr-4 pl-5 *:flex *:items-center',
                    'font-label text-xs font-semibold tracking-label',
                    selected
                      ? 'border-pink bg-pink-selected text-pink'
                      : 'border-glass-border-strong bg-glass text-fg hover:border-pink hover:text-pink',
                  ]
                : [
                    'flex w-full items-center justify-between gap-2 rounded-cover border border-white/12',
                    'bg-white/6 px-[18px] py-3.5 font-sans text-[15px] text-fg',
                    'focus:border-pink/60 data-[state=open]:border-pink/60',
                  ],
          className,
        )}
      >
        {pill && caption && (
          <span className="font-label text-[10px] font-bold tracking-label text-dim">
            {caption}
          </span>
        )}
        {variant === 'cell' && caption && (
          <span id={captionId} className="fcell-label">
            {caption}
          </span>
        )}
        <SelectPrimitive.Value id={valueId}>
          {pill ? (
            <RollingLabel value={value}>
              {items.find((item) => item.value === value)?.label}
            </RollingLabel>
          ) : undefined}
        </SelectPrimitive.Value>
        {variant !== 'cell' && (
          <SelectPrimitive.Icon
            className={clsx(
              'flex shrink-0 transition-colors duration-300',
              pill ? (selected ? 'text-pink' : 'text-dim') : 'text-dim',
            )}
          >
            <ChevronDown aria-hidden className="size-3.5" strokeWidth={2.6} />
          </SelectPrimitive.Icon>
        )}
      </SelectPrimitive.Trigger>

      <SelectPrimitive.Portal>
        <SelectPrimitive.Content
          position="popper"
          sideOffset={6}
          // Above Modal's z-30, so the form dialog's own selects still open over it.
          className={clsx(
            'pop z-50 overflow-hidden rounded-card-sm border border-glass-border bg-ink squircle',
            // No backdrop blur: opened under the filter bar's own, Chrome flashes a light box.
            'shadow-2xl shadow-ink/70',
            'max-h-[var(--radix-select-content-available-height)]',
            'min-w-[var(--radix-select-trigger-width)]',
          )}
        >
          <SelectPrimitive.ScrollUpButton className="flex justify-center py-1 text-dim">
            <ChevronUp aria-hidden className="size-3.5" strokeWidth={2.6} />
          </SelectPrimitive.ScrollUpButton>
          <SelectPrimitive.Viewport className="p-1.5">
            {items.map((item) => (
              <SelectPrimitive.Item
                key={item.value}
                value={toRadix(item.value)}
                className={clsx(
                  // Concentric with the menu: 14px corner − 1px border − 6px viewport padding.
                  'flex cursor-pointer items-center justify-between gap-3 rounded-[7px] px-3 py-2 squircle',
                  'font-label text-xs font-semibold tracking-label text-muted outline-none select-none',
                  'data-[highlighted]:bg-pink-row data-[highlighted]:text-pink',
                  'data-[state=checked]:text-pink',
                )}
              >
                <SelectPrimitive.ItemText>{item.label}</SelectPrimitive.ItemText>
                <SelectPrimitive.ItemIndicator className="flex shrink-0">
                  <Check aria-hidden className="size-3.5" strokeWidth={2.8} />
                </SelectPrimitive.ItemIndicator>
              </SelectPrimitive.Item>
            ))}
          </SelectPrimitive.Viewport>
          <SelectPrimitive.ScrollDownButton className="flex justify-center py-1 text-dim">
            <ChevronDown aria-hidden className="size-3.5" strokeWidth={2.6} />
          </SelectPrimitive.ScrollDownButton>
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  );
}

/** Labeled glass select well: the `Input` treatment, for form rows. */
export function SelectField({
  label,
  id,
  ...props
}: Omit<SelectProps, 'variant' | 'selected'> & { label: string; id: string }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label
        htmlFor={id}
        className="font-label text-xs font-semibold tracking-label text-dim uppercase"
      >
        {label}
      </label>
      <Select {...props} id={id} variant="field" />
    </div>
  );
}

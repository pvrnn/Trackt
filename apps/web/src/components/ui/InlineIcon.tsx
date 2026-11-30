import clsx from 'clsx';
import type { LucideIcon, LucideProps } from 'lucide-react';

/**
 * A lucide glyph sized to the text beside it. The parent must lay out with
 * `inline-flex items-center` (or `flex`): an inline SVG sits on the baseline
 * and rides above the text's centre.
 */
export function InlineIcon({
  icon: Glyph,
  className,
  ...props
}: LucideProps & { icon: LucideIcon }) {
  return (
    <Glyph
      aria-hidden
      strokeWidth={2.4}
      className={clsx('size-[1.15em] shrink-0', className)}
      {...props}
    />
  );
}

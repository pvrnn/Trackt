import clsx from 'clsx';
import { AnimatePresence, animate, m, useMotionValue } from 'motion/react';
import { useEffect, useRef, type ReactNode } from 'react';

export const ROLL = { duration: 0.3, ease: [0.2, 0.8, 0.2, 1] } as const;

/**
 * A label that changes in place: the old one rolls up as the new one rolls in,
 * and the label eases to the new width instead of jumping to it.
 */
export function RollingLabel({
  value,
  children,
  className,
}: {
  /** What identifies the label; a new one rolls. */
  value: string;
  children: ReactNode;
  className?: string;
}) {
  const measure = useRef<HTMLSpanElement>(null);
  const width = useMotionValue<number | 'auto'>('auto');

  // Observed rather than read once: the width also moves when the web font lands.
  useEffect(() => {
    const node = measure.current;
    if (!node) return;
    const observer = new ResizeObserver(([entry]) => {
      const next = entry?.borderBoxSize[0]?.inlineSize;
      if (next === undefined) return;
      // The first reading only pins the width: animating from `auto` would jump.
      if (width.get() === 'auto') width.set(next);
      else animate(width, next, ROLL);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [width]);

  return (
    <m.span style={{ width }} className="relative grid overflow-hidden">
      <span
        ref={measure}
        aria-hidden
        className={clsx('invisible absolute flex items-center whitespace-nowrap', className)}
      >
        {children}
      </span>
      <AnimatePresence initial={false}>
        <m.span
          key={value}
          initial={{ y: '100%', opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: '-100%', opacity: 0 }}
          transition={ROLL}
          className={clsx('flex items-center whitespace-nowrap [grid-area:1/1]', className)}
        >
          {children}
        </m.span>
      </AnimatePresence>
    </m.span>
  );
}

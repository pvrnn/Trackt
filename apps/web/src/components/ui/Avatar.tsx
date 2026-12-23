import * as AvatarPrimitive from '@radix-ui/react-avatar';
import clsx from 'clsx';
import { defaultPortrait } from '@trackt/client';

export interface AvatarProps {
  name: string;
  /** Uploaded avatar URL; falls back to the pixel portrait when absent. */
  src?: string | null;
  size?: 32 | 36 | 40 | 44 | 48 | 120;
  className?: string;
}

const sizeClasses = {
  32: 'size-8 text-[13px]',
  36: 'size-9 text-sm',
  40: 'size-10 text-[15px]',
  44: 'size-11 text-base',
  48: 'size-12 text-[15px]',
  120: 'size-30 text-4xl',
} as const;

export function PixelPortrait({ portrait }: { portrait: ReturnType<typeof defaultPortrait> }) {
  return (
    <svg
      aria-hidden
      className="size-full rounded-full"
      shapeRendering="crispEdges"
      viewBox={`0 0 ${portrait.width} ${portrait.height}`}
    >
      {portrait.layers.map(({ fill, d }) => (
        <path key={fill} fill={fill} d={d} />
      ))}
    </svg>
  );
}

export function Avatar({ name, src, size = 32, className }: AvatarProps) {
  return (
    <AvatarPrimitive.Root
      title={name}
      className={clsx(
        'inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full font-bold',
        sizeClasses[size],
        className,
      )}
    >
      {src && <AvatarPrimitive.Image src={src} alt={name} className="size-full object-cover" />}
      <AvatarPrimitive.Fallback
        role="img"
        aria-label={name}
        delayMs={src ? 300 : undefined}
        className="size-full"
      >
        <PixelPortrait portrait={defaultPortrait(name)} />
      </AvatarPrimitive.Fallback>
    </AvatarPrimitive.Root>
  );
}

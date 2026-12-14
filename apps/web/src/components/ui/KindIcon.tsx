import { kindPaths } from '@trackt/client';
import type { MediaKind } from '@trackt/shared';

export function KindIcon({ kind, className }: { kind: MediaKind; className?: string }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 16 16"
      width="16"
      height="16"
      className={className}
      style={{ fill: `var(--color-kind-${kind})` }}
    >
      <path fillRule="evenodd" d={kindPaths[kind]} />
    </svg>
  );
}

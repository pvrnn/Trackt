/** Where a live party is: pure functions over the persisted clock columns. */

export interface PartyClock {
  itemStartedAt: Date | null;
  pausedAt: Date | null;
  pausedMs: number;
}

/** Time watched of the current item, excluding pauses; 0 before Start. */
export function elapsedMs(clock: PartyClock, now: Date): number {
  if (!clock.itemStartedAt) return 0;
  const until = clock.pausedAt ?? now;
  return Math.max(0, until.getTime() - clock.itemStartedAt.getTime() - clock.pausedMs);
}

export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 60_000));
  const hours = Math.floor(total / 60);
  return hours ? `${hours}h ${String(total % 60).padStart(2, '0')}m` : `${total}m`;
}

export function progressBar(fraction: number, width = 16): string {
  const filled = Math.round(Math.min(1, Math.max(0, fraction)) * width);
  return '▰'.repeat(filled) + '▱'.repeat(width - filled);
}

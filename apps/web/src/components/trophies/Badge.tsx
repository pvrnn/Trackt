import { badgeArtwork, type BadgeId } from '@trackt/client';

export function Badge({ id, className }: { id: BadgeId; className?: string }) {
  const { viewBox, layers } = badgeArtwork[id];
  return (
    <span aria-hidden className={className}>
      <svg className="size-full" viewBox={viewBox} shapeRendering="crispEdges">
        {layers.map(({ d, fill }) => (
          <path key={fill} d={d} fill={fill} />
        ))}
      </svg>
    </span>
  );
}

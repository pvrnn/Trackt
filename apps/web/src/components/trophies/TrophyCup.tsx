import { useId } from 'react';
import { cups, outline } from './cups';

export function TrophyCup({ level }: { level: number }) {
  const clip = useId();
  const { width, height, layers } = cups[level - 1]!;
  const glints = [
    [width * 0.85, 1],
    [width * 0.13, height * 0.55],
    [width * 0.33, 0],
    [width * 0.74, height * 0.82],
  ];
  return (
    <div
      className="absolute bottom-[28.4%] left-[69%] -translate-x-1/2"
      style={{ height: (level === 5 ? 64 : 23 + level * 7) + '%', aspectRatio: width / height }}
    >
      {level >= 3 && (
        <span className="absolute -inset-1/4 rounded-full bg-[radial-gradient(closest-side,#fff3a999,transparent)]" />
      )}
      <svg
        className="relative size-full overflow-visible"
        viewBox={`0 0 ${width} ${height}`}
        shapeRendering="crispEdges"
      >
        <defs>
          <clipPath id={clip}>
            {layers
              .filter((layer) => layer.fill !== outline)
              .map(({ d, fill }) => (
                <path key={fill} d={d} />
              ))}
          </clipPath>
        </defs>
        {layers.map(({ d, fill }) => (
          <path key={fill} d={d} fill={fill} />
        ))}
        {level > 1 && (
          <g clipPath={`url(#${clip})`}>
            <path
              className="cup-sheen"
              style={{ animationDuration: 8 - level + 's' }}
              fill="white"
              opacity=".65"
              d={`M-1 0h-${width / 6}l-${width / 3} ${height}h${width / 6}z`}
            />
          </g>
        )}
        {glints.slice(0, level - 1).map(([x, y], i) => (
          <g key={i} transform={`translate(${x} ${y}) scale(${height / 18})`}>
            <path
              className="cup-glint"
              style={{ animationDelay: -i * 0.7 + 's' }}
              fill="#fffde0"
              d="M-.35 -1.6h.7v1.25H1.6v.7H.35V1.6h-.7V.35H-1.6v-.7h1.25z"
            />
          </g>
        ))}
      </svg>
    </div>
  );
}

import { useEffect, useRef } from 'react';
import clsx from 'clsx';
import type { mountPip, PipPose } from './scene';

export function Pip({
  pose = 'Idle',
  className,
  still = false,
}: {
  pose?: PipPose;
  className: string;
  still?: boolean;
}) {
  const host = useRef<HTMLSpanElement>(null);
  const scene = useRef<Awaited<ReturnType<typeof mountPip>> | null>(null);
  const current = useRef(pose);
  useEffect(() => {
    current.current = pose;
    scene.current?.play(pose);
  }, [pose]);

  useEffect(() => {
    const node = host.current;
    if (!node || still) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    let visible = false;
    let loading = false;
    let disposed = false;
    function update() {
      if (!node || disposed) return;
      if (reduced.matches) {
        scene.current?.dispose();
        scene.current = null;
        return;
      }
      if (scene.current) {
        scene.current.setVisible(visible);
      } else if (visible && !loading) {
        loading = true;
        void import('./scene')
          .then(({ mountPip }) => mountPip(node))
          .then((pip) => {
            if (disposed || reduced.matches) {
              pip.dispose();
              return;
            }
            scene.current = pip;
            pip.play(current.current);
            pip.setVisible(visible);
          })
          .catch(() => {
            // Keep the transparent portrait on devices without WebGL.
          })
          .finally(() => {
            loading = false;
          });
      }
    }
    const observer = new IntersectionObserver(([entry]) => {
      visible = !!entry?.isIntersecting;
      update();
    });
    observer.observe(node);
    reduced.addEventListener('change', update);
    return () => {
      disposed = true;
      observer.disconnect();
      reduced.removeEventListener('change', update);
      scene.current?.dispose();
      scene.current = null;
    };
  }, [still]);

  return (
    <span
      ref={host}
      aria-hidden="true"
      className={clsx(
        'pointer-events-none relative block aspect-square shrink-0 [&:has(canvas)>img]:invisible',
        className,
      )}
    >
      <img
        alt=""
        src="/pip/Pip-alpha.png"
        width="1024"
        height="1024"
        draggable={false}
        className="size-full object-contain"
      />
    </span>
  );
}

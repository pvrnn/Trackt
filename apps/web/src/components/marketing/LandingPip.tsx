import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Pip, type PipHandle } from '../pip/Pip';

type Point = { x: number; y: number; size: number };
type Stop = Point & { trigger: number };

const FLIGHT_MS = 1250;
const APPROACH_MS = 1150;
const SWEEP_MS = 1400;

function ease(t: number) {
  return (1 - Math.cos(Math.PI * Math.min(1, t))) / 2;
}

function position(from: Point, to: Point, width: number, elapsed: number, finale: boolean) {
  const turn = Math.min(width - to.size / 2, width / 2 + 310);
  if (finale && elapsed >= APPROACH_MS) {
    const t = ease((elapsed - APPROACH_MS) / SWEEP_MS);
    const arc = Math.sin(Math.PI * t);
    return {
      x: turn + (to.x - turn) * t,
      y: to.y + arc * to.size * 0.24,
      size: to.size,
      tilt: -12 * arc,
    };
  }

  const t = ease(elapsed / (finale ? APPROACH_MS : FLIGHT_MS));
  const arc = Math.sin(Math.PI * t);
  const size = (from.size + (to.size - from.size) * t) * (width < 860 ? 1 - 0.25 * arc : 1);
  if (finale) {
    const angle = (t * Math.PI) / 2;
    return {
      x: from.x + (turn - from.x) * Math.sin(angle),
      y: to.y + (from.y - to.y) * Math.cos(angle),
      size,
      tilt: 12 * arc,
    };
  }

  const x = from.x + (to.x - from.x) * t;
  const room = width - size * 0.45 - x;
  const bow = width < 860 ? arc * (2 - arc) * room : arc * Math.min(180, room);
  return {
    x: x + bow,
    y: from.y + (to.y - from.y) * t,
    size,
    tilt: (to.x < from.x ? -12 : 12) * arc,
  };
}

export function LandingPip() {
  const { t } = useTranslation();
  const mascot = useRef<PipHandle>(null);
  const origin = useRef<HTMLDivElement>(null);
  const flight = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const home = origin.current;
    const pip = flight.current;
    const page = home?.closest('[data-landing]');
    if (!home || !pip || !page) return;

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    const targets = Array.from(page.querySelectorAll<HTMLElement>('[data-pip-stop]'));
    let stops: Stop[] = [];
    let width = 0;
    let index = -1;
    let frame = 0;
    let current: Point;

    const place = (point: Point, tilt = 0) => {
      current = point;
      const start = stops[0]!;
      const dx = point.x - start.x;
      const dy = point.y - start.y;
      pip.style.transform = `translate3d(${dx}px, ${dy}px, 0) scale(${point.size / start.size}) rotate(${tilt}deg)`;
    };

    const onScroll = () => {
      if (reduced.matches || !stops.length) return;
      const scroll = window.scrollY;
      let next = Math.max(0, index);
      while (next < stops.length - 1 && scroll >= stops[next + 1]!.trigger) next++;
      // A small dead zone keeps a trackpad bounce from reversing the flight.
      while (next > 0 && scroll < stops[next]!.trigger - 60) next--;
      if (next === index) return;

      cancelAnimationFrame(frame);
      const initial = index === -1;
      index = next;
      if (initial) return;

      // On a large scroll jump, start just outside the viewport.
      const y = Math.max(
        scroll - current.size,
        Math.min(scroll + window.innerHeight + current.size, current.y),
      );
      const from = { ...current, y };
      const finale = index === stops.length - 1;
      const duration = finale ? APPROACH_MS + SWEEP_MS : FLIGHT_MS;
      pip.style.pointerEvents = 'none';
      const start = performance.now();
      const tick = (now: number) => {
        const elapsed = Math.max(0, now - start);
        const point = position(from, stops[index]!, width, elapsed, finale);
        place(point, point.tilt);
        frame = elapsed < duration ? requestAnimationFrame(tick) : 0;
        if (!frame) pip.style.removeProperty('pointer-events');
      };
      frame = requestAnimationFrame(tick);
    };

    const measure = () => {
      if (reduced.matches) {
        cancelAnimationFrame(frame);
        frame = 0;
        index = -1;
        pip.style.removeProperty('transform');
        pip.style.removeProperty('pointer-events');
        return;
      }
      width = page.clientWidth;
      const bottom = document.documentElement.scrollHeight - window.innerHeight;
      stops = [home, ...targets].map((node, i) => {
        const rect = node.getBoundingClientRect();
        const y = rect.top + window.scrollY + rect.height / 2;
        if (i === targets.length) {
          const size = Math.min(108, Math.max(54, rect.left));
          const x = Math.max(size / 2, rect.left - size * 0.45);
          return { x, y, size, trigger: Math.min(bottom - 40, y - window.innerHeight * 0.84) };
        }
        if (node === home)
          return { x: rect.left + rect.width / 2, y, size: rect.width, trigger: 0 };
        // Balanced lines can end well before the heading's right edge.
        const size = parseFloat(getComputedStyle(node).paddingRight);
        const right = node.querySelector('span')!.getBoundingClientRect().right;
        return { x: right + size / 2, y, size, trigger: y - window.innerHeight * 0.74 };
      });
      // Keep successive stops distinct even when several headings fit on a tall screen.
      for (let i = stops.length - 2; i > 0; i--) {
        const stop = stops[i]!;
        stop.trigger = Math.max(i * 80, Math.min(stop.trigger, stops[i + 1]!.trigger - 180));
      }
      onScroll();
      if (!frame) place(stops[index]!);
    };

    const observer = new ResizeObserver(measure);
    observer.observe(page);
    observer.observe(home);
    for (const section of page.querySelectorAll('header, section, h2, footer'))
      observer.observe(section);
    measure();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', measure);
    reduced.addEventListener('change', measure);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', measure);
      reduced.removeEventListener('change', measure);
    };
  }, []);

  return (
    <div ref={origin} className="landing-pip pointer-events-none relative z-10">
      <div ref={flight} className="pointer-events-auto">
        <button
          type="button"
          aria-label={t('marketing.hero.greetPip')}
          className="block w-full cursor-pointer rounded-full hover:brightness-110"
          onClick={() => mascot.current?.greet()}
        >
          <Pip ref={mascot} className="w-full drop-shadow-[0_12px_14px_#45375d45]" />
        </button>
      </div>
    </div>
  );
}

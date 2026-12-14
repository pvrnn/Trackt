import { useCallback, useEffect, useRef, type RefObject } from 'react';

/** Below this many pixels a press is still a click on whatever is under it. */
const DRAG_THRESHOLD = 5;
/** A release slower than this (px/ms of pointer travel) does not fling. */
const MIN_FLING = 0.2;
/** A pointer held still this long (ms) before release has no speed left. */
const FLING_IDLE = 80;
/** Share of the fling's speed kept per 16 ms frame. */
const FLING_DECAY = 0.94;
/** Below this speed (px/ms) the fling stops. */
const FLING_STOP = 0.02;

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/**
 * Pan a scroller by grabbing it with the mouse — both directions, since the
 * Timeline pane scrolls sideways through time and vertically through its lanes
 * — and let a throw carry on at the speed the pointer was moving when it let
 * go. Touch and pens keep native scrolling. The pointer is captured only once
 * the press turns into a drag: capturing on pointerdown retargets the click to
 * the scroller, and a plain click on a link inside it would stop navigating.
 *
 * Returns a stop for the throw, so a control that scrolls the pane itself does
 * not fight a fling that is still running.
 */
export function useDragScroll(ref: RefObject<HTMLElement | null>): () => void {
  const stop = useRef<() => void>(() => {});
  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    let pointerId: number | null = null;
    let startX = 0;
    let startY = 0;
    let startScroll = 0;
    let startScrollTop = 0;
    let dragging = false;
    let lastX = 0;
    let lastY = 0;
    let lastAt = 0;
    /** Pointer speed in px/ms, smoothed so one jumpy sample cannot decide the throw. */
    let velocityX = 0;
    let velocityY = 0;
    let frame = 0;

    const stopFling = () => {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
    };
    stop.current = stopFling;

    const fling = (speedX: number, speedY: number) => {
      if (prefersReducedMotion()) return;
      // Scroll runs opposite the pointer: dragging left reveals the future.
      let left = -speedX;
      let top = -speedY;
      let last = performance.now();
      const step = (now: number) => {
        const dt = Math.min(now - last, 48);
        last = now;
        el.scrollLeft += left * dt;
        el.scrollTop += top * dt;
        const decay = Math.pow(FLING_DECAY, dt / 16);
        left *= decay;
        top *= decay;
        if (el.scrollLeft <= 0 || el.scrollLeft >= el.scrollWidth - el.clientWidth) left = 0;
        if (el.scrollTop <= 0 || el.scrollTop >= el.scrollHeight - el.clientHeight) top = 0;
        if (Math.abs(left) < FLING_STOP && Math.abs(top) < FLING_STOP) {
          frame = 0;
          return;
        }
        frame = requestAnimationFrame(step);
      };
      frame = requestAnimationFrame(step);
    };

    const suppressClick = (event: MouseEvent) => {
      event.preventDefault();
      event.stopPropagation();
    };

    const onDown = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse' || event.button !== 0) return;
      stopFling();
      pointerId = event.pointerId;
      startX = event.clientX;
      startY = event.clientY;
      startScroll = el.scrollLeft;
      startScrollTop = el.scrollTop;
      lastX = event.clientX;
      lastY = event.clientY;
      lastAt = event.timeStamp;
      velocityX = 0;
      velocityY = 0;
      dragging = false;
    };
    const onMove = (event: PointerEvent) => {
      if (event.pointerId !== pointerId) return;
      const dx = event.clientX - startX;
      const dy = event.clientY - startY;
      if (!dragging) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) < DRAG_THRESHOLD) return;
        dragging = true;
        el.setPointerCapture(event.pointerId);
        el.dataset.dragging = '';
        lastX = event.clientX;
        lastY = event.clientY;
        lastAt = event.timeStamp;
      }
      const dt = event.timeStamp - lastAt;
      if (dt > 0) {
        velocityX = velocityX * 0.7 + ((event.clientX - lastX) / dt) * 0.3;
        velocityY = velocityY * 0.7 + ((event.clientY - lastY) / dt) * 0.3;
        lastX = event.clientX;
        lastY = event.clientY;
        lastAt = event.timeStamp;
      }
      el.scrollLeft = startScroll - dx;
      el.scrollTop = startScrollTop - dy;
    };
    const onEnd = (event: PointerEvent) => {
      if (event.pointerId !== pointerId) return;
      pointerId = null;
      if (!dragging) return;
      dragging = false;
      delete el.dataset.dragging;
      if (el.hasPointerCapture(event.pointerId)) el.releasePointerCapture(event.pointerId);
      const stale = event.timeStamp - lastAt > FLING_IDLE;
      if (!stale && Math.max(Math.abs(velocityX), Math.abs(velocityY)) >= MIN_FLING) {
        fling(velocityX, velocityY);
      }
      // The release over a link still fires its click; swallow that one.
      window.addEventListener('click', suppressClick, { capture: true, once: true });
      setTimeout(() => window.removeEventListener('click', suppressClick, { capture: true }), 0);
    };
    // Links and covers are natively draggable, which would hijack the pan.
    const onDragStart = (event: DragEvent) => event.preventDefault();

    el.addEventListener('pointerdown', onDown);
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onEnd);
    el.addEventListener('pointercancel', onEnd);
    el.addEventListener('dragstart', onDragStart);
    // Reaching for the wheel is taking the scroller back from the throw.
    el.addEventListener('wheel', stopFling, { passive: true });
    return () => {
      stopFling();
      stop.current = () => {};
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onEnd);
      el.removeEventListener('pointercancel', onEnd);
      el.removeEventListener('dragstart', onDragStart);
      el.removeEventListener('wheel', stopFling);
      window.removeEventListener('click', suppressClick, { capture: true });
    };
  }, [ref]);
  return useCallback(() => stop.current(), []);
}

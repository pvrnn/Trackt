import {
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react';
import { dropTile, placeTile, resizeTile, type TileCorner, type GridTile } from '@trackt/client';
import { PROFILE_COLUMNS, profileColumns } from '@trackt/shared';

type Drag = {
  index: number;
  tile: GridTile;
  floating: { left: number; top: number; width: number; height: number };
  target: GridTile | null;
  resizing: boolean;
  overRemove: boolean;
};
export function useBentoDrag(
  board: RefObject<HTMLDivElement | null>,
  removeZone: RefObject<HTMLButtonElement | null>,
  remove: (index: number) => void,
  tiles: GridTile[],
  commit: (next: GridTile[] | null, index: number) => void,
) {
  const [drag, setDrag] = useState<Drag | null>(null);
  const cleanup = useRef<(() => void) | null>(null);
  useEffect(() => () => cleanup.current?.(), []);
  function start(
    event: ReactPointerEvent<HTMLButtonElement>,
    index: number,
    tile: GridTile,
    mode: 'move' | TileCorner | 'library',
  ) {
    if (!event.isPrimary || event.button !== 0 || !board.current || cleanup.current) return;
    const grid = board.current;
    const pane = grid.parentElement!;
    const handle = event.currentTarget;
    const pointer = event.pointerId;
    const initial = grid.getBoundingClientRect();
    const gap = parseFloat(getComputedStyle(grid).columnGap);
    const dx = (initial.width + gap) / PROFILE_COLUMNS;
    const dy = parseFloat(getComputedStyle(grid).gridAutoRows) + gap;
    const { x, y } = tile.position;
    const width = profileColumns(tile) * dx - gap;
    const height = tile.position.rows * dy - gap;
    const shiftX = mode === 'library' ? width / 2 : event.clientX - initial.left - x * dx;
    const shiftY = mode === 'library' ? height / 2 : event.clientY - initial.top - y * dy;
    let left = event.clientX,
      top = event.clientY;
    let active = false,
      frame = 0;
    let target: GridTile | null = null;
    handle.setPointerCapture(pointer);
    function draw() {
      const area = grid.getBoundingClientRect();
      const view = pane.getBoundingClientRect();
      const inside =
        left >= Math.max(view.left, area.left) - 6 &&
        left <= Math.min(view.right, area.right) + 6 &&
        top >= Math.max(view.top, area.top) - 6 &&
        top <= Math.min(view.bottom, area.bottom) + 6;
      target = null;
      if (inside || (mode !== 'move' && mode !== 'library')) {
        const col = Math.round((left - area.left - shiftX) / dx);
        const row = Math.round((top - area.top - shiftY) / dy);
        if (mode !== 'library' && mode !== 'move') {
          target = resizeTile(tile, mode, col - x, row - y);
        } else {
          target = placeTile(tile, col, row);
        }
      }
      const zone = removeZone.current?.getBoundingClientRect();
      const overRemove =
        !!zone &&
        (mode === 'move' || mode === 'library') &&
        index < tiles.length &&
        left >= zone.left &&
        left <= zone.right &&
        top >= zone.top &&
        top <= zone.bottom;
      setDrag({
        overRemove,
        index,
        tile,
        floating: { left: left - shiftX, top: top - shiftY, width, height },
        target,
        resizing: mode !== 'move' && mode !== 'library',
      });
      return overRemove;
    }
    function scroll() {
      const rect = pane.getBoundingClientRect();
      if (top >= rect.top && top <= rect.bottom && left >= rect.left && left <= rect.right) {
        const oldLeft = pane.scrollLeft;
        pane.scrollLeft += left < rect.left + 30 ? -8 : left > rect.right - 30 ? 8 : 0;
        if (oldLeft !== pane.scrollLeft) draw();
      }
      if (left >= rect.left && left <= rect.right) {
        const delta = top < rect.top + 48 ? -12 : top > rect.bottom - 48 ? 12 : 0;
        if (delta) {
          const old = pane.scrollTop;
          pane.scrollTop += delta;
          if (old !== pane.scrollTop) draw();
        }
      }
      frame = requestAnimationFrame(scroll);
    }
    function move(e: PointerEvent) {
      if (e.pointerId !== pointer) return;
      if (!active) {
        if (Math.hypot(e.clientX - left, e.clientY - top) < 5) return;
        active = true;
        frame = requestAnimationFrame(scroll);
      }
      left = e.clientX;
      top = e.clientY;
      draw();
    }
    function stop() {
      cancelAnimationFrame(frame);
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', end);
      handle.removeEventListener('lostpointercapture', stop);
      window.removeEventListener('keydown', escape, true);
      window.removeEventListener('blur', stop);
      if (handle.hasPointerCapture(pointer)) handle.releasePointerCapture(pointer);
      cleanup.current = null;
      setDrag(null);
    }
    function escape(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        stop();
      }
    }
    function end(e: PointerEvent) {
      if (e.pointerId !== pointer) return;
      if (active) {
        left = e.clientX;
        top = e.clientY;
        const overRemove = draw();
        // Pointer capture sends the synthetic click back to the original library button.
        handle.addEventListener('click', suppress, { once: true, capture: true });
        window.setTimeout(() => handle.removeEventListener('click', suppress, true), 0);
        if (overRemove) remove(index);
        else if (
          target &&
          (index === tiles.length ||
            target.position.x !== x ||
            target.position.y !== y ||
            target.position.rows !== tile.position.rows ||
            profileColumns(target) !== profileColumns(tile))
        )
          commit(dropTile(tiles, index, target), index);
      }
      stop();
    }
    function suppress(e: MouseEvent) {
      e.stopImmediatePropagation();
      e.preventDefault();
    }
    cleanup.current = stop;
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', end);
    handle.addEventListener('lostpointercapture', stop);
    window.addEventListener('keydown', escape, true);
    window.addEventListener('blur', stop);
  }
  return { drag, start };
}

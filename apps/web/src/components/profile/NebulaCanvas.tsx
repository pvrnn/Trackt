import { Maximize2, Minus, Plus } from 'lucide-react';
import {
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
  type Simulation,
  type SimulationLinkDatum,
  type SimulationNodeDatum,
} from 'd3-force';
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { MediaKind } from '@trackt/shared';
import type { GraphLink, GraphModel, GraphNode } from '@trackt/client';

type SimNode = GraphNode & SimulationNodeDatum & { r: number };
type SimLink = SimulationLinkDatum<SimNode> & { type: GraphLink['type'] };

interface Camera {
  x: number;
  y: number;
  k: number;
}

const MIN_ZOOM = 0.15;
const MAX_ZOOM = 4;
/** Below this zoom only hub labels are drawn; above it every title is named. */
const TITLE_LABEL_ZOOM = 2;
/** Pointer travel, in CSS px, past which a press is a drag rather than a click. */
const CLICK_SLOP = 4;
const KINDS: MediaKind[] = ['movie', 'series', 'anime', 'manga', 'webtoon', 'game'];

const radius = (node: GraphNode) =>
  node.type === 'genre' ? 4 + Math.sqrt(node.weight) * 1.5 : 3.2 + Math.min(node.weight, 6) * 0.5;

function readPalette() {
  const style = getComputedStyle(document.documentElement);
  const read = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback;
  return {
    fg: read('--color-fg', '#f0edf4'),
    muted: read('--color-muted', '#b8b1c4'),
    pink: read('--color-pink', '#d96bb0'),
    gold: read('--color-gold', '#d9a441'),
    ink: read('--color-ink', '#0e0c10'),
    kind: Object.fromEntries(
      KINDS.map((kind) => [kind, read(`--color-kind-${kind}`, '#8b5cf6')]),
    ) as Record<MediaKind, string>,
  };
}

/**
 * The nebula itself: a d3-force simulation drawn on one canvas, since an SVG
 * node per title and per link stalls past a few hundred titles. Drawing is on
 * demand, so a settled graph costs nothing until the pointer moves.
 */
export default function NebulaCanvas({
  model,
  onOpen,
}: {
  model: GraphModel;
  onOpen: (slug: string) => void;
}) {
  const { t } = useTranslation();
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const positions = useRef(new Map<string, { x: number; y: number }>());
  const controls = useRef<{ zoom: (factor: number) => void; fit: () => void } | null>(null);
  const onOpenRef = useRef(onOpen);
  onOpenRef.current = onOpen;

  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d');
    if (!wrap || !canvas || !context) return;
    const palette = readPalette();
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const nodes: SimNode[] = model.nodes.map((node, index) => {
      const known = positions.current.get(node.id);
      // Phyllotaxis seeding: deterministic, and already spread out enough that
      // the warm-up below settles instead of exploding from a single point.
      const angle = index * 2.39996;
      const spread = 14 * Math.sqrt(index + 1);
      return {
        ...node,
        r: radius(node),
        x: known?.x ?? Math.cos(angle) * spread,
        y: known?.y ?? Math.sin(angle) * spread,
      };
    });
    const links: SimLink[] = model.links.map((link) => ({ ...link }));

    const simulation: Simulation<SimNode, SimLink> = forceSimulation(nodes)
      .force(
        'link',
        forceLink<SimNode, SimLink>(links)
          .id((node) => node.id)
          .distance((link) => (link.type === 'relation' ? 26 : 70)),
      )
      .force(
        'charge',
        forceManyBody<SimNode>()
          .strength((node) => (node.type === 'genre' ? -320 : -34))
          .distanceMax(520)
          .theta(0.95),
      )
      .force(
        'collide',
        forceCollide<SimNode>((node) => node.r + 2),
      )
      .force('x', forceX<SimNode>(0).strength(0.02))
      .force('y', forceY<SimNode>(0).strength(0.07))
      .stop();

    // Most of the settling happens before the first frame, so the graph opens
    // as a shape rather than a burst.
    const warmTicks = reduced ? 300 : positions.current.size > 0 ? 20 : 140;
    for (let i = 0; i < warmTicks; i++) simulation.tick();

    let width = 0;
    let height = 0;
    let camera: Camera = { x: 0, y: 0, k: 1 };
    let hovered: SimNode | null = null;
    let focused: SimNode | null = null;
    let frame = 0;

    const fit = () => {
      if (!width || !height || nodes.length === 0) return;
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const node of nodes) {
        minX = Math.min(minX, node.x! - node.r);
        minY = Math.min(minY, node.y! - node.r);
        maxX = Math.max(maxX, node.x! + node.r);
        maxY = Math.max(maxY, node.y! + node.r);
      }
      const k = Math.min(width / (maxX - minX + 80), height / (maxY - minY + 80));
      camera = {
        k: Math.max(MIN_ZOOM, Math.min(1.6, k)),
        x: (minX + maxX) / 2,
        y: (minY + maxY) / 2,
      };
      schedule();
    };

    const toWorld = (sx: number, sy: number) => ({
      x: (sx - width / 2) / camera.k + camera.x,
      y: (sy - height / 2) / camera.k + camera.y,
    });

    const nodeAt = (sx: number, sy: number): SimNode | null => {
      const { x, y } = toWorld(sx, sy);
      let best: SimNode | null = null;
      let bestDistance = Infinity;
      for (const node of nodes) {
        const hit = node.r + 5 / camera.k;
        const d = (node.x! - x) ** 2 + (node.y! - y) ** 2;
        if (d < hit * hit && d < bestDistance) {
          best = node;
          bestDistance = d;
        }
      }
      return best;
    };

    function draw() {
      frame = 0;
      const ratio = window.devicePixelRatio || 1;
      context!.setTransform(ratio, 0, 0, ratio, 0, 0);
      context!.clearRect(0, 0, width, height);
      context!.save();
      context!.translate(width / 2, height / 2);
      context!.scale(camera.k, camera.k);
      context!.translate(-camera.x, -camera.y);

      const lit = hovered ?? focused;
      const near = lit ? model.neighbours.get(lit.id) : null;
      const isLit = (node: SimNode) => !lit || node === lit || near!.has(node.id);
      const px = 1 / camera.k;

      // Links in three batched strokes: dim, relation, highlighted.
      const dim = new Path2D();
      const relation = new Path2D();
      const bright = new Path2D();
      for (const link of links) {
        const source = link.source as SimNode;
        const target = link.target as SimNode;
        const path =
          lit && (source === lit || target === lit)
            ? bright
            : link.type === 'relation'
              ? relation
              : dim;
        path.moveTo(source.x!, source.y!);
        path.lineTo(target.x!, target.y!);
      }
      context!.lineWidth = px;
      context!.strokeStyle = lit ? 'rgba(255,255,255,0.035)' : 'rgba(255,255,255,0.09)';
      context!.stroke(dim);
      context!.setLineDash([3 * px, 3 * px]);
      context!.strokeStyle = lit ? 'rgba(217,164,65,0.12)' : 'rgba(217,164,65,0.45)';
      context!.stroke(relation);
      context!.setLineDash([]);
      context!.lineWidth = 1.4 * px;
      context!.strokeStyle = palette.pink;
      context!.globalAlpha = 0.75;
      context!.stroke(bright);
      context!.globalAlpha = 1;

      for (const node of nodes) {
        context!.globalAlpha = isLit(node) ? 1 : 0.14;
        context!.beginPath();
        context!.arc(node.x!, node.y!, node.r, 0, Math.PI * 2);
        if (node.type === 'genre') {
          const glow = context!.createRadialGradient(
            node.x!,
            node.y!,
            0,
            node.x!,
            node.y!,
            node.r * 2.4,
          );
          glow.addColorStop(0, 'rgba(217,107,176,0.35)');
          glow.addColorStop(1, 'rgba(217,107,176,0)');
          context!.fillStyle = glow;
          context!.fillRect(
            node.x! - node.r * 2.4,
            node.y! - node.r * 2.4,
            node.r * 4.8,
            node.r * 4.8,
          );
          context!.fillStyle = node === lit ? palette.pink : palette.fg;
          context!.fill();
        } else if (node.planned) {
          context!.lineWidth = 1.4 * px;
          context!.strokeStyle = palette.kind[node.kind];
          context!.fillStyle = palette.ink;
          context!.fill();
          context!.stroke();
        } else {
          context!.fillStyle = palette.kind[node.kind];
          context!.fill();
        }
        if (node === lit) {
          context!.lineWidth = 2 * px;
          context!.strokeStyle = palette.fg;
          context!.stroke();
        }
      }

      context!.textAlign = 'center';
      context!.textBaseline = 'top';
      for (const node of nodes) {
        const showTitle =
          node.type === 'title' &&
          (camera.k >= TITLE_LABEL_ZOOM
            ? isLit(node)
            : lit?.type === 'title' && near!.has(node.id));
        if (node.type === 'title' && !showTitle && node !== lit) continue;
        const genre = node.type === 'genre';
        context!.globalAlpha = isLit(node) ? 1 : 0.2;
        context!.font = `${genre ? 600 : 500} ${(genre ? 11 : 10.5) * px}px 'Space Grotesk Variable', sans-serif`;
        const label = genre ? node.label.toUpperCase() : truncate(node.label);
        const y = node.y! + node.r + 4 * px;
        context!.lineWidth = 3 * px;
        context!.lineJoin = 'round';
        context!.strokeStyle = palette.ink;
        context!.strokeText(label, node.x!, y);
        context!.fillStyle = genre || node === lit ? palette.fg : palette.muted;
        context!.fillText(label, node.x!, y);
      }
      context!.globalAlpha = 1;
      context!.restore();
    }

    function schedule() {
      if (!frame) frame = requestAnimationFrame(draw);
    }

    const resize = new ResizeObserver(([entry]) => {
      const first = width === 0;
      width = entry!.contentRect.width;
      height = entry!.contentRect.height;
      const ratio = window.devicePixelRatio || 1;
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      if (first) fit();
      else schedule();
    });
    resize.observe(wrap);

    simulation.on('tick', schedule);
    if (!reduced) simulation.alpha(positions.current.size > 0 ? 0.4 : 0.25).restart();
    // The camera stays where the first fit left it; nodes drift into place under it.

    // Pointer: drag a node to move it, drag the background to pan, click a
    // title to open it, click a genre to hold its highlight.
    let press: {
      x: number;
      y: number;
      node: SimNode | null;
      camera: Camera;
      moved: boolean;
    } | null = null;

    const local = (event: PointerEvent | WheelEvent) => {
      const rect = canvas.getBoundingClientRect();
      return { sx: event.clientX - rect.left, sy: event.clientY - rect.top };
    };

    const onPointerDown = (event: PointerEvent) => {
      const { sx, sy } = local(event);
      canvas.setPointerCapture(event.pointerId);
      press = { x: sx, y: sy, node: nodeAt(sx, sy), camera: { ...camera }, moved: false };
    };

    const onPointerMove = (event: PointerEvent) => {
      const { sx, sy } = local(event);
      if (press) {
        if (!press.moved && Math.hypot(sx - press.x, sy - press.y) < CLICK_SLOP) return;
        press.moved = true;
        if (press.node) {
          const { x, y } = toWorld(sx, sy);
          press.node.fx = x;
          press.node.fy = y;
          if (!reduced) simulation.alphaTarget(0.25).restart();
          else {
            press.node.x = x;
            press.node.y = y;
          }
        } else {
          camera = {
            ...camera,
            x: press.camera.x - (sx - press.x) / camera.k,
            y: press.camera.y - (sy - press.y) / camera.k,
          };
        }
        schedule();
        return;
      }
      const next = nodeAt(sx, sy);
      if (next !== hovered) {
        hovered = next;
        canvas.style.cursor = next ? 'pointer' : 'grab';
        schedule();
      }
    };

    const onPointerUp = (event: PointerEvent) => {
      if (!press) return;
      const { node, moved } = press;
      press = null;
      canvas.releasePointerCapture(event.pointerId);
      if (node && moved) {
        node.fx = null;
        node.fy = null;
        simulation.alphaTarget(0);
        return;
      }
      if (moved) return;
      if (node?.type === 'title') onOpenRef.current(node.slug);
      else {
        focused = node && node !== focused ? node : null;
        schedule();
      }
    };

    const onPointerLeave = () => {
      if (press || !hovered) return;
      hovered = null;
      schedule();
    };

    const zoomAt = (factor: number, sx: number, sy: number) => {
      const before = toWorld(sx, sy);
      const k = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, camera.k * factor));
      camera = {
        k,
        x: before.x - (sx - width / 2) / k,
        y: before.y - (sy - height / 2) / k,
      };
      schedule();
    };

    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const { sx, sy } = local(event);
      zoomAt(Math.exp(-event.deltaY * 0.0015), sx, sy);
    };

    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('pointercancel', onPointerUp);
    canvas.addEventListener('pointerleave', onPointerLeave);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    controls.current = {
      zoom: (factor) => zoomAt(factor, width / 2, height / 2),
      fit,
    };

    return () => {
      for (const node of nodes) positions.current.set(node.id, { x: node.x!, y: node.y! });
      simulation.stop();
      resize.disconnect();
      cancelAnimationFrame(frame);
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointercancel', onPointerUp);
      canvas.removeEventListener('pointerleave', onPointerLeave);
      canvas.removeEventListener('wheel', onWheel);
      controls.current = null;
    };
  }, [model]);

  const genres = model.nodes.filter((node) => node.type === 'genre').length;
  const titles = model.nodes.length - genres;
  const control =
    'grid size-8 cursor-pointer place-items-center rounded-full border border-glass-border-strong bg-ink/70 text-muted backdrop-blur transition hover:border-pink hover:text-pink';

  return (
    <div ref={wrapRef} className="relative size-full touch-none">
      <canvas
        ref={canvasRef}
        role="img"
        aria-label={t('profile.nebula.canvasLabel', { titles, genres })}
        className="absolute inset-0 size-full cursor-grab"
      />
      <div className="absolute right-3 bottom-3 flex gap-1.5">
        <button
          type="button"
          className={control}
          aria-label={t('profile.nebula.zoomIn')}
          onClick={() => controls.current?.zoom(1.35)}
        >
          <Plus className="size-4" />
        </button>
        <button
          type="button"
          className={control}
          aria-label={t('profile.nebula.zoomOut')}
          onClick={() => controls.current?.zoom(1 / 1.35)}
        >
          <Minus className="size-4" />
        </button>
        <button
          type="button"
          className={control}
          aria-label={t('profile.nebula.fit')}
          onClick={() => controls.current?.fit()}
        >
          <Maximize2 className="size-3.5" />
        </button>
      </div>
    </div>
  );
}

function truncate(label: string): string {
  return label.length > 28 ? `${label.slice(0, 27)}…` : label;
}

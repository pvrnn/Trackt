import { LocateFixed, Minus, Play, Plus, Search, Square } from 'lucide-react';
import {
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
  forceZ,
  type LinkForce,
  type Simulation,
} from 'd3-force-3d';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  LineSegments,
  PerspectiveCamera,
  Plane,
  Points,
  PointsMaterial,
  Raycaster,
  Scene,
  ShaderMaterial,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three';
import { MapControls } from 'three/examples/jsm/controls/MapControls.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import type { MediaKind } from '@trackt/shared';
import type { GraphLink, GraphModel, GraphNode } from '@trackt/client';
import { KindIcon } from '../ui/KindIcon';

type LayoutNode = GraphNode & {
  x?: number;
  y?: number;
  z?: number;
  vx?: number;
  vy?: number;
  vz?: number;
  fx?: number | null;
  fy?: number | null;
  fz?: number | null;
};
type LayoutLink = {
  source: string | LayoutNode;
  target: string | LayoutNode;
  type: GraphLink['type'];
};

/** A laid-out star: `at` is its replay day (days after the first), NEVER for the watchlist. */
interface Star {
  node: GraphNode;
  position: Vector3;
  size: number;
  at: number;
}

const DAY_MS = 86_400_000;
/** The replay's length: long enough to read the dates, short enough to sit through. */
const REPLAY_MS = 14_000;
const REPLAY_HOLD_MS = 1_200;
/** Pointer travel, in CSS px, past which a press is an orbit rather than a click. */
const CLICK_SLOP = 4;
const FOV = 50;
const NEVER = 1e9;
const KINDS: MediaKind[] = ['movie', 'series', 'anime', 'manga', 'webtoon', 'game'];

const STAR_VERTEX = /* glsl */ `
  attribute float aSize;
  attribute vec3 aColor;
  attribute float aAt;
  attribute float aLit;
  attribute float aRing;
  uniform float uClock;
  uniform float uPop;
  uniform float uReplay;
  uniform float uScale;
  uniform float uNear;
  uniform float uFar;
  uniform float uMinSize;
  varying vec3 vColor;
  varying float vAlpha;
  varying float vRing;
  varying float vFlare;
  void main() {
    float age = uReplay > 0.5 ? (uClock - aAt) / uPop : 1e3;
    float shown = step(0.0, age);
    float q = clamp(age, 0.0, 1.0) - 1.0;
    float grow = 1.0 + 2.70158 * q * q * q + 1.70158 * q * q;
    vFlare = uReplay > 0.5 ? (1.0 - clamp(age, 0.0, 1.0)) * shown : 0.0;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    float depth = -mv.z;
    // Depth cue: the far side of the galaxy is dimmer, like haze.
    float far = clamp((depth - uNear) / max(uFar - uNear, 1.0), 0.0, 1.0);
    float size = aSize * (aLit > 1.5 ? 2.0 : 1.0) * max(grow, 0.0) * (1.0 + vFlare * 2.5) * uScale / depth;
    gl_PointSize = clamp(size, uMinSize * min(grow * 4.0, 1.0), uMinSize * (aRing > 1.5 ? 24.0 : 9.0)) * shown;
    vColor = aColor;
    vAlpha = mix(0.1, 1.0, min(aLit, 1.0)) * mix(1.0, 0.3, far) * shown;
    vRing = aRing;
  }
`;

const STAR_FRAGMENT = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;
  varying float vRing;
  varying float vFlare;
  void main() {
    float d = length(gl_PointCoord - 0.5) * 2.0;
    if (d > 1.0) discard;
    float halo = exp(-d * d * 8.0) * 0.3;
    float shape;
    float white;
    if (vRing > 1.5) {
      // A genre: a soft, dim sun, so the titles around it stay legible.
      float core = smoothstep(0.32, 0.0, d);
      shape = core * 0.85 + exp(-d * d * 5.0) * 0.22;
      white = core * 0.35;
    } else if (vRing > 0.5) {
      shape = smoothstep(0.1, 0.0, abs(d - 0.36)) + halo * 0.3;
      white = 0.0;
    } else {
      float disc = smoothstep(0.5, 0.36, d);
      shape = disc + halo;
      white = disc * 0.12;
    }
    vec3 color = mix(vColor, vec3(1.0), white + vFlare * 0.6);
    gl_FragColor = vec4(color, shape * vAlpha);
  }
`;

const GAS_FRAGMENT = /* glsl */ `
  uniform float uGas;
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    float d = length(gl_PointCoord - 0.5) * 2.0;
    if (d > 1.0) discard;
    gl_FragColor = vec4(vColor, exp(-d * d * 4.5) * 0.045 * uGas * vAlpha);
  }
`;

const LINK_VERTEX = /* glsl */ `
  attribute vec3 aColor;
  attribute float aAt;
  attribute float aLit;
  uniform float uClock;
  uniform float uReplay;
  uniform float uNear;
  uniform float uFar;
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    float shown = uReplay > 0.5 ? step(aAt, uClock) : 1.0;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    float far = clamp((-mv.z - uNear) / max(uFar - uNear, 1.0), 0.0, 1.0);
    vColor = aColor;
    vAlpha = mix(0.03, 1.0, aLit) * mix(1.0, 0.25, far) * shown;
  }
`;

const LINK_FRAGMENT = /* glsl */ `
  uniform float uOpacity;
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    gl_FragColor = vec4(vColor, uOpacity * vAlpha);
  }
`;

function readPalette() {
  const style = getComputedStyle(document.documentElement);
  const read = (name: string, fallback: string) =>
    new Color(style.getPropertyValue(name).trim() || fallback);
  return {
    hub: read('--color-fg', '#f0edf4').lerp(new Color('#d96bb0'), 0.3).multiplyScalar(0.95),
    gold: read('--color-gold', '#d9a441'),
    ink: read('--color-ink', '#0e0c10'),
    kind: Object.fromEntries(
      KINDS.map((kind) => [kind, read(`--color-kind-${kind}`, '#8b5cf6')]),
    ) as Record<MediaKind, Color>,
  };
}

function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * The forces, shared by the up-front layout and the live replay. Genres push
 * hard and pull their titles close, so each genre reads as its own small
 * galaxy; a strong vertical pull keeps the whole thing a thin, navigable disc.
 */
function applyForces(
  simulation: Simulation,
  links: LayoutLink[],
): LinkForce<LayoutNode, LayoutLink> {
  const link = forceLink<LayoutNode, LayoutLink>(links)
    .id((node) => node.id)
    .distance((edge) => (edge.type === 'relation' ? 22 : 38));
  simulation
    .force('link', link)
    .force(
      'charge',
      forceManyBody<LayoutNode>()
        .strength((node) => (node.type === 'genre' ? -1500 : -18))
        .distanceMax(1400)
        .theta(0.95),
    )
    .force(
      'collide',
      forceCollide<LayoutNode>((node) => (node.type === 'genre' ? 16 : 5)),
    )
    .force('x', forceX<LayoutNode>(0).strength(0.025))
    .force('y', forceY<LayoutNode>(0).strength(0.35))
    .force('z', forceZ<LayoutNode>(0).strength(0.025));
  return link;
}

/** The settled layout: a flattened 3D galaxy of genre clusters. */
function layoutGalaxy(model: GraphModel): {
  stars: Star[];
  radius: number;
  nodes: LayoutNode[];
  links: LayoutLink[];
} {
  const count = model.nodes.length;
  // Fibonacci-sphere seeding: deterministic, and already spread in all three axes.
  const nodes: LayoutNode[] = model.nodes.map((node, index) => {
    const y = 1 - ((index + 0.5) / count) * 2;
    const ring = Math.sqrt(1 - y * y);
    const angle = index * 2.39996;
    const spread = 18 * Math.cbrt(count);
    return {
      ...node,
      x: Math.cos(angle) * ring * spread,
      y: y * spread * 0.3,
      z: Math.sin(angle) * ring * spread,
    };
  });
  const links: LayoutLink[] = model.links.map((link) => ({ ...link }));
  const simulation = forceSimulation(nodes, 3).stop();
  applyForces(simulation, links);
  simulation.tick(300);

  let radius = 1;
  for (const node of nodes) radius = Math.max(radius, Math.hypot(node.x!, node.y!, node.z!));
  const stars = nodes.map((node) => ({
    node,
    position: new Vector3(node.x!, node.y!, node.z!),
    size: node.type === 'genre' ? 22 + Math.sqrt(node.weight) * 4 : 12 + Math.min(node.weight, 6),
    at: NEVER,
  }));
  return { stars, radius, nodes, links };
}

/**
 * The nebula as a 3D galaxy: one `Points` draw for every star, one
 * `LineSegments` for every link, bloom on top. Replay and hover are shader
 * uniforms and per-star attributes, so neither rebuilds geometry per frame.
 */
export default function NebulaCanvas({
  model,
  onOpen,
  onExpand,
  controls = true,
}: {
  model: GraphModel;
  onExpand?: () => void;
  onOpen: (slug: string) => void;
  /** False in the compact embed: search, replay and zoom stay in the expanded view. */
  controls?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const [playing, setPlaying] = useState(false);
  const [failed, setFailed] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const labelsRef = useRef<HTMLDivElement>(null);
  const replayRef = useRef<HTMLDivElement>(null);
  const controlsRef = useRef<{
    zoom: (factor: number) => void;
    reset: () => void;
    replay: () => void;
    stop: () => void;
    focus: (id: string) => void;
  } | null>(null);
  const expandRef = useRef(onExpand);
  expandRef.current = onExpand;
  const onOpenRef = useRef(onOpen);
  onOpenRef.current = onOpen;
  const copy = useRef({ locale: i18n.language, titles: '' });
  copy.current = { locale: i18n.language, titles: t('profile.nebula.replayTitles') };

  const [query, setQuery] = useState('');
  const matches = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    if (!needle) return [];
    return model.nodes
      .filter((node) => node.label.toLocaleLowerCase().includes(needle))
      .sort(
        (a, b) =>
          Number(b.label.toLocaleLowerCase().startsWith(needle)) -
            Number(a.label.toLocaleLowerCase().startsWith(needle)) ||
          a.label.localeCompare(b.label),
      )
      .slice(0, 8);
  }, [model, query]);
  const pick = (id: string) => {
    controlsRef.current?.focus(id);
    setQuery('');
  };

  const canReplay = model.nodes.some((node) => node.type === 'title' && node.since !== null);
  const genres = model.nodes.filter((node) => node.type === 'genre').length;
  const ariaLabel = t('profile.nebula.canvasLabel', {
    titles: model.nodes.length - genres,
    genres,
  });

  useEffect(() => {
    const wrap = wrapRef.current;
    const labelLayer = labelsRef.current;
    const replayLayer = replayRef.current;
    if (!wrap || !labelLayer || !replayLayer) return;

    let renderer: WebGLRenderer;
    try {
      renderer = new WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    } catch {
      setFailed(true);
      return;
    }
    const palette = readPalette();
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const { stars, radius, nodes: layoutNodes, links: layoutLinks } = layoutGalaxy(model);
    const index = new Map(stars.map((star, i) => [star.node.id, i]));

    // Replay days, counted from just before the first dated title.
    const dated = stars.flatMap((star) =>
      star.node.type === 'title' && star.node.since ? [Date.parse(star.node.since)] : [],
    );
    const origin = dated.length ? Math.min(...dated) - 3 * DAY_MS : Date.now();
    for (const star of stars) {
      if (star.node.type === 'title' && star.node.since)
        star.at = (Date.parse(star.node.since) - origin) / DAY_MS;
    }
    for (const link of model.links) {
      if (link.type !== 'genre') continue;
      const genre = stars[index.get(link.target)!]!;
      genre.at = Math.min(genre.at, stars[index.get(link.source)!]!.at);
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    const canvas = renderer.domElement;
    canvas.className = 'absolute inset-0 size-full';
    canvas.style.touchAction = 'none';
    canvas.style.cursor = 'grab';
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', ariaLabel);
    wrap.prepend(canvas);

    const scene = new Scene();
    scene.background = palette.ink;
    const camera = new PerspectiveCamera(FOV, 1, 1, radius * 40);
    // Map-style: drag pans across the disc, right-drag or two fingers tilt and
    // turn, the wheel zooms toward the pointer, and the tilt is bounded so the
    // disc never goes edge-on.
    const orbit = new MapControls(camera, canvas);
    orbit.enableDamping = !reduced;
    orbit.autoRotate = !controls && !reduced;
    orbit.autoRotateSpeed = 0.65;
    orbit.enableZoom = controls;
    orbit.dampingFactor = 0.1;
    orbit.screenSpacePanning = false;
    orbit.zoomToCursor = true;
    orbit.minDistance = radius * 0.08;
    orbit.maxDistance = radius * 5;
    orbit.minPolarAngle = 0.12;
    orbit.maxPolarAngle = 1.15;

    // Background stars: far, fixed-size, and faint enough to stay out of the bloom.
    const dust = new BufferGeometry();
    const dustPositions = new Float32Array(1400 * 3);
    const random = mulberry32(42);
    for (let i = 0; i < 1400; i++) {
      const theta = Math.PI * 2 * random();
      const phi = Math.acos(random() * 2 - 1);
      const r = radius * (6 + 6 * random());
      dustPositions.set(
        [
          r * Math.sin(phi) * Math.cos(theta),
          r * Math.cos(phi),
          r * Math.sin(phi) * Math.sin(theta),
        ],
        i * 3,
      );
    }
    dust.setAttribute('position', new BufferAttribute(dustPositions, 3));
    const dustMaterial = new PointsMaterial({
      color: 0x8a82a0,
      size: 1.3,
      sizeAttenuation: false,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
    });
    scene.add(new Points(dust, dustMaterial));

    const uniforms = {
      uClock: { value: 0 },
      uPop: { value: 1 },
      uReplay: { value: 0 },
      uScale: { value: 1 },
      uOpacity: { value: 0.1 },
      uGas: { value: 1 },
      uNear: { value: 0 },
      uFar: { value: 1 },
      uMinSize: { value: 3 },
    };

    const starGeometry = new BufferGeometry();
    const positions = new Float32Array(stars.length * 3);
    const colors = new Float32Array(stars.length * 3);
    const sizes = new Float32Array(stars.length);
    const ats = new Float32Array(stars.length);
    const lit = new Float32Array(stars.length).fill(1);
    const rings = new Float32Array(stars.length);
    stars.forEach((star, i) => {
      positions.set([star.position.x, star.position.y, star.position.z], i * 3);
      const color = star.node.type === 'genre' ? palette.hub : palette.kind[star.node.kind];
      colors.set([color.r, color.g, color.b], i * 3);
      sizes[i] = star.size;
      ats[i] = star.at;
      rings[i] = star.node.type === 'genre' ? 2 : star.node.planned ? 1 : 0;
    });
    starGeometry.setAttribute('position', new BufferAttribute(positions, 3));
    starGeometry.setAttribute('aColor', new BufferAttribute(colors, 3));
    starGeometry.setAttribute('aSize', new BufferAttribute(sizes, 1));
    starGeometry.setAttribute('aAt', new BufferAttribute(ats, 1));
    const litAttribute = new BufferAttribute(lit, 1);
    starGeometry.setAttribute('aLit', litAttribute);
    starGeometry.setAttribute('aRing', new BufferAttribute(rings, 1));
    const starMaterial = new ShaderMaterial({
      uniforms,
      vertexShader: STAR_VERTEX,
      fragmentShader: STAR_FRAGMENT,
      blending: AdditiveBlending,
      transparent: true,
      depthWrite: false,
    });
    scene.add(new Points(starGeometry, starMaterial));

    // Gas: a wide, faint cloud on every hub, tinted by the kinds around it.
    const hubs = stars.flatMap((star, i) => (star.node.type === 'genre' ? [i] : []));
    const gasGeometry = new BufferGeometry();
    const gasColors = new Float32Array(hubs.length * 3);
    const gasPositions = new Float32Array(hubs.length * 3);
    const gasSizes = new Float32Array(hubs.length);
    const gasAts = new Float32Array(hubs.length);
    hubs.forEach((hub, j) => {
      const star = stars[hub]!;
      const tint = new Color(0, 0, 0);
      let n = 0;
      for (const id of model.neighbours.get(star.node.id) ?? []) {
        const other = stars[index.get(id)!]!.node;
        if (other.type !== 'title') continue;
        tint.add(palette.kind[other.kind]);
        n += 1;
      }
      if (n) tint.multiplyScalar(1 / n);
      gasColors.set([tint.r, tint.g, tint.b], j * 3);
      gasPositions.set([star.position.x, star.position.y, star.position.z], j * 3);
      gasSizes[j] = 160 + Math.sqrt(star.node.weight) * 45;
      gasAts[j] = star.at;
    });
    gasGeometry.setAttribute('position', new BufferAttribute(gasPositions, 3));
    gasGeometry.setAttribute('aColor', new BufferAttribute(gasColors, 3));
    gasGeometry.setAttribute('aSize', new BufferAttribute(gasSizes, 1));
    gasGeometry.setAttribute('aAt', new BufferAttribute(gasAts, 1));
    gasGeometry.setAttribute('aLit', new BufferAttribute(new Float32Array(hubs.length).fill(1), 1));
    gasGeometry.setAttribute('aRing', new BufferAttribute(new Float32Array(hubs.length), 1));
    const gasMaterial = new ShaderMaterial({
      uniforms,
      vertexShader: STAR_VERTEX,
      fragmentShader: GAS_FRAGMENT,
      blending: AdditiveBlending,
      transparent: true,
      depthWrite: false,
    });
    scene.add(new Points(gasGeometry, gasMaterial));

    // Genre links take a tint of their title's kind; relations are gold.
    const linkGeometry = new BufferGeometry();
    const linkPositions = new Float32Array(model.links.length * 6);
    const linkColors = new Float32Array(model.links.length * 6);
    const linkAts = new Float32Array(model.links.length * 2);
    const linkLit = new Float32Array(model.links.length * 2).fill(1);
    const linkEnds: [number, number][] = [];
    model.links.forEach((link, i) => {
      const a = index.get(link.source)!;
      const b = index.get(link.target)!;
      linkEnds.push([a, b]);
      const from = stars[a]!;
      const to = stars[b]!;
      linkPositions.set(
        [
          from.position.x,
          from.position.y,
          from.position.z,
          to.position.x,
          to.position.y,
          to.position.z,
        ],
        i * 6,
      );
      const tint =
        link.type === 'relation'
          ? palette.gold.clone().multiplyScalar(2.2)
          : from.node.type === 'title'
            ? palette.kind[from.node.kind].clone().lerp(palette.hub, 0.5)
            : palette.hub;
      linkColors.set([tint.r, tint.g, tint.b, tint.r, tint.g, tint.b], i * 6);
      const at = Math.max(from.at, to.at);
      linkAts[i * 2] = at;
      linkAts[i * 2 + 1] = at;
    });
    linkGeometry.setAttribute('position', new BufferAttribute(linkPositions, 3));
    linkGeometry.setAttribute('aColor', new BufferAttribute(linkColors, 3));
    linkGeometry.setAttribute('aAt', new BufferAttribute(linkAts, 1));
    const linkLitAttribute = new BufferAttribute(linkLit, 1);
    linkGeometry.setAttribute('aLit', linkLitAttribute);
    const linkMaterial = new ShaderMaterial({
      uniforms,
      vertexShader: LINK_VERTEX,
      fragmentShader: LINK_FRAGMENT,
      blending: AdditiveBlending,
      transparent: true,
      depthWrite: false,
    });
    scene.add(new LineSegments(linkGeometry, linkMaterial));

    const composer = new EffectComposer(renderer);
    composer.addPass(new RenderPass(scene, camera));
    const bloom = new UnrealBloomPass(new Vector2(1, 1), 0.5, 0.3, 0.4);
    composer.addPass(bloom);
    composer.addPass(new OutputPass());

    // Hub labels and the hovered title's name: DOM, projected each frame.
    const hubLabels = stars.flatMap((star, i) => {
      if (!controls || star.node.type !== 'genre') return [];
      const element = document.createElement('span');
      element.className =
        'absolute top-0 left-0 font-label text-[11px] font-semibold tracking-[0.08em] whitespace-nowrap text-fg uppercase [text-shadow:0_0_6px_rgb(14_12_16)]';
      element.textContent = star.node.label;
      labelLayer.append(element);
      return [{ element, i }];
    });
    const titleLabel = document.createElement('span');
    titleLabel.className =
      'absolute top-0 left-0 hidden rounded-full border border-glass-border-strong bg-ink/80 px-2.5 py-1 font-label text-[11px] font-semibold whitespace-nowrap text-fg';
    labelLayer.append(titleLabel);

    const replayDate = replayLayer.querySelector<HTMLElement>('[data-date]')!;
    const replayCount = replayLayer.querySelector<HTMLElement>('[data-count]')!;
    const replayBar = replayLayer.querySelector<HTMLElement>('[data-bar]')!;
    const dateFormat = new Intl.DateTimeFormat(copy.current.locale, {
      month: 'short',
      year: 'numeric',
      timeZone: 'UTC',
    });

    let width = 0;
    let height = 0;
    let hovered: number | null = null;
    let replay: { startedAt: number; span: number } | null = null;
    let visible = true;
    let frame = 0;
    let flight: {
      from: Vector3;
      to: Vector3;
      eyeFrom: Vector3;
      eyeTo: Vector3;
      start: number;
    } | null = null;
    let live: {
      simulation: Simulation;
      link: LinkForce<LayoutNode, LayoutLink>;
      born: number;
      bornLinks: number;
      settled: { x: number; y: number; z: number }[];
    } | null = null;
    // Birth order, for the live replay: stars and links sorted by the day they appear.
    const starOrder = stars.map((_, i) => i).sort((a, b) => stars[a]!.at - stars[b]!.at);
    const linkOrder = layoutLinks
      .map((_, i) => i)
      .sort((a, b) => linkAts[a * 2]! - linkAts[b * 2]!);
    const scratch = new Vector3();

    const homeEye = () => {
      const distance = (radius * (controls ? 0.95 : 0.72)) / Math.tan(((FOV / 2) * Math.PI) / 180);
      const tall = width && height ? Math.max(1, height / width) : 1;
      return new Vector3(0, distance * 0.8 * tall, distance * 0.62 * tall);
    };

    const home = () => {
      camera.position.copy(homeEye());
      orbit.target.set(0, 0, 0);
      orbit.update();
    };

    const setLit = () => {
      const center = hovered;
      const near = center === null ? null : model.neighbours.get(stars[center]!.node.id)!;
      stars.forEach((star, i) => {
        lit[i] = i === center ? 2 : !near || near.has(star.node.id) ? 1 : 0;
      });
      linkEnds.forEach(([a, b], i) => {
        const on = center === null ? 0.5 : a === center || b === center ? 1 : 0;
        linkLit[i * 2] = on;
        linkLit[i * 2 + 1] = on;
      });
      uniforms.uOpacity.value = center === null ? 0.1 : 0.55;
      uniforms.uGas.value = center === null ? 1 : 0.35;
      litAttribute.needsUpdate = true;
      linkLitAttribute.needsUpdate = true;
    };
    setLit();

    /** The opening view: centred, untilted, and nothing in focus. */
    const resetView = () => {
      hovered = null;
      setLit();
      if (reduced) {
        home();
      } else {
        flight = {
          from: orbit.target.clone(),
          to: new Vector3(0, 0, 0),
          eyeFrom: camera.position.clone(),
          eyeTo: homeEye(),
          start: performance.now(),
        };
      }
      schedule();
    };

    const project = (i: number) => {
      scratch.copy(stars[i]!.position).project(camera);
      return {
        x: (scratch.x * 0.5 + 0.5) * width,
        y: (-scratch.y * 0.5 + 0.5) * height,
        behind: scratch.z > 1,
      };
    };

    const starAt = (sx: number, sy: number): number | null => {
      let best: number | null = null;
      let bestDistance = Infinity;
      stars.forEach((star, i) => {
        if (replay && star.at > uniforms.uClock.value) return;
        const point = project(i);
        if (point.behind) return;
        const depth = scratch.copy(star.position).sub(camera.position).length();
        const diameter = (star.size * uniforms.uScale.value) / depth / renderer.getPixelRatio();
        const hit = Math.max(14, diameter * 0.45);
        const d = Math.hypot(point.x - sx, point.y - sy);
        if (d < hit && d < bestDistance) {
          best = i;
          bestDistance = d;
        }
      });
      return best;
    };

    function placeLabels() {
      for (const { element, i } of hubLabels) {
        const point = project(i);
        const off =
          point.behind || (replay !== null && stars[i]!.at > uniforms.uClock.value) || lit[i] === 0;
        element.style.display = off ? 'none' : '';
        if (!off) {
          const depth = scratch.copy(stars[i]!.position).distanceTo(camera.position);
          const far = (depth - uniforms.uNear.value) / (uniforms.uFar.value - uniforms.uNear.value);
          element.style.opacity = String(1 - Math.min(Math.max(far, 0), 1) * 0.65);
        }
        if (!off)
          element.style.transform = `translate(${point.x}px, ${point.y + 12}px) translateX(-50%)`;
      }
      const named = hovered;
      if (named !== null && stars[named]!.node.type === 'title') {
        const point = project(named);
        titleLabel.textContent = stars[named]!.node.label;
        titleLabel.classList.remove('hidden');
        titleLabel.style.transform = `translate(${point.x}px, ${point.y - 34}px) translateX(-50%)`;
      } else titleLabel.classList.add('hidden');
    }

    function tickReplay(now: number) {
      if (!replay) return;
      const elapsed = now - replay.startedAt;
      const clock = (Math.min(elapsed, REPLAY_MS) / REPLAY_MS) * replay.span;
      uniforms.uClock.value = clock;
      const count = stars.filter((star) => star.node.type === 'title' && star.at <= clock).length;
      replayDate.textContent = dateFormat.format(origin + clock * DAY_MS).toUpperCase();
      replayCount.textContent = `${count} ${copy.current.titles}`;
      replayBar.style.width = `${(clock / replay.span) * 100}%`;
      if (live) growLive(clock);
      if (elapsed >= REPLAY_MS + REPLAY_HOLD_MS) stopReplay(false);
    }

    /** Stars born by `clock` join the live simulation at the centre and find their place. */
    function growLive(clock: number) {
      if (!live) return;
      let changed = false;
      while (live.born < starOrder.length && stars[starOrder[live.born]!]!.at <= clock) {
        const node = layoutNodes[starOrder[live.born]!]!;
        const jitter = radius * 0.02;
        node.x = (Math.random() - 0.5) * jitter;
        node.y = (Math.random() - 0.5) * jitter * 0.3;
        node.z = (Math.random() - 0.5) * jitter;
        node.vx = node.vy = node.vz = 0;
        live.born += 1;
        changed = true;
      }
      while (
        live.bornLinks < linkOrder.length &&
        linkAts[linkOrder[live.bornLinks]! * 2]! <= clock
      ) {
        live.bornLinks += 1;
        changed = true;
      }
      if (changed) {
        live.simulation.nodes(starOrder.slice(0, live.born).map((i) => layoutNodes[i]!));
        live.link.links(linkOrder.slice(0, live.bornLinks).map((i) => layoutLinks[i]!));
        live.simulation.alpha(Math.max(live.simulation.alpha(), 0.6));
      }
      live.simulation.tick();
      syncPositions();
    }

    /** Copies the simulation's positions into every buffer that draws them. */
    function syncPositions() {
      layoutNodes.forEach((node, i) => {
        stars[i]!.position.set(node.x!, node.y!, node.z!);
        positions.set([node.x!, node.y!, node.z!], i * 3);
      });
      linkEnds.forEach(([a, b], i) => {
        const from = stars[a]!.position;
        const to = stars[b]!.position;
        linkPositions.set([from.x, from.y, from.z, to.x, to.y, to.z], i * 6);
      });
      hubs.forEach((hub, j) => {
        const at = stars[hub]!.position;
        gasPositions.set([at.x, at.y, at.z], j * 3);
      });
      starGeometry.getAttribute('position').needsUpdate = true;
      linkGeometry.getAttribute('position').needsUpdate = true;
      gasGeometry.getAttribute('position').needsUpdate = true;
    }

    function tickFlight(now: number) {
      if (!flight) return;
      const t = Math.min(1, (now - flight.start) / 700);
      const ease = 1 - (1 - t) ** 3;
      orbit.target.lerpVectors(flight.from, flight.to, ease);
      camera.position.lerpVectors(flight.eyeFrom, flight.eyeTo, ease);
      if (t >= 1) flight = null;
    }

    /** Centre a search match until the pointer moves. */
    const focusOn = (i: number) => {
      hovered = i;
      setLit();
      const to = stars[i]!.position.clone();
      const offset = camera.position.clone().sub(orbit.target);
      offset.setLength(Math.min(offset.length(), radius * 0.6));
      flight = {
        from: orbit.target.clone(),
        to,
        eyeFrom: camera.position.clone(),
        eyeTo: to.clone().add(offset),
        start: performance.now(),
      };
      schedule();
    };

    function render(now: number) {
      frame = 0;
      tickReplay(now);
      tickFlight(now);
      tickDrag();
      orbit.update();
      const distance = camera.position.distanceTo(orbit.target);
      uniforms.uNear.value = distance - radius;
      uniforms.uFar.value = distance + radius;
      composer.render();
      placeLabels();
      if (visible && (orbit.enableDamping || replay || flight || shaping)) schedule();
    }

    function schedule() {
      if (!frame) frame = requestAnimationFrame(render);
    }

    const startReplay = () => {
      if (!dated.length) return;
      shaping = null;
      const span = (Date.now() - origin) / DAY_MS;
      replay = { startedAt: performance.now(), span };
      uniforms.uReplay.value = 1;
      uniforms.uClock.value = 0;
      uniforms.uPop.value = span * 0.03;
      const simulation = forceSimulation([], 3).stop().alphaDecay(0.012);
      live = {
        simulation,
        link: applyForces(simulation, []),
        born: 0,
        bornLinks: 0,
        settled: layoutNodes.map((node) => ({ x: node.x!, y: node.y!, z: node.z! })),
      };
      hovered = null;
      setLit();
      replayLayer.classList.remove('hidden');
      setPlaying(true);
      schedule();
    };

    /** `restore` snaps back to the settled layout; a finished replay keeps where it grew to. */
    const stopReplay = (restore = true) => {
      if (live && restore) {
        live.settled.forEach((at, i) => Object.assign(layoutNodes[i]!, at));
        syncPositions();
      } else if (live) {
        // Let the last arrivals settle before the layout freezes.
        live.simulation.nodes(layoutNodes).alpha(0.3);
        live.link.links(layoutLinks);
        live.simulation.tick(120);
        syncPositions();
      }
      live = null;
      replay = null;
      uniforms.uReplay.value = 0;
      replayLayer.classList.add('hidden');
      setLit();
      setPlaying(false);
      schedule();
    };

    const resize = new ResizeObserver(([entry]) => {
      const first = width === 0;
      width = entry!.contentRect.width;
      height = entry!.contentRect.height;
      if (!width || !height) return;
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      renderer.setSize(width, height, false);
      composer.setSize(width, height);
      bloom.resolution.set(width, height);
      uniforms.uMinSize.value = 3 * renderer.getPixelRatio();
      uniforms.uScale.value =
        (height * renderer.getPixelRatio()) / (2 * Math.tan(((FOV / 2) * Math.PI) / 180));
      if (first) home();
      schedule();
    });
    resize.observe(wrap);

    // The loop sleeps while the section is scrolled away or the tab is hidden.
    const seen = new IntersectionObserver(([entry]) => {
      visible = !!entry?.isIntersecting && document.visibilityState === 'visible';
      if (visible) schedule();
    });
    seen.observe(wrap);
    const onVisibility = () => {
      visible = document.visibilityState === 'visible';
      if (visible) schedule();
    };
    document.addEventListener('visibilitychange', onVisibility);
    orbit.addEventListener('change', schedule);

    // Grabbing a star runs the whole layout live around it; where it is dropped, it stays.
    let shaping: Simulation | null = null;
    let dragged: number | null = null;
    const grabPlane = new Plane();
    const ray = new Raycaster();
    const pointer = new Vector2();
    function tickDrag() {
      if (!shaping) return;
      shaping.tick();
      syncPositions();
      if (dragged === null && shaping.alpha() < 0.02) shaping = null;
    }
    const dragTo = (sx: number, sy: number) => {
      const node = layoutNodes[dragged!]!;
      pointer.set((sx / width) * 2 - 1, -(sy / height) * 2 + 1);
      ray.setFromCamera(pointer, camera);
      if (!ray.ray.intersectPlane(grabPlane, scratch)) return;
      node.fx = scratch.x;
      node.fy = scratch.y;
      node.fz = scratch.z;
      schedule();
    };

    let press: { x: number; y: number; moved: boolean; star: number | null } | null = null;
    const local = (event: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      return { sx: event.clientX - rect.left, sy: event.clientY - rect.top };
    };
    const onPointerDown = (event: PointerEvent) => {
      if (!event.isPrimary || event.button !== 0) {
        if (press) press.moved = true;
        return;
      }
      const { sx, sy } = local(event);
      const star = !replay ? starAt(sx, sy) : null;
      press = { x: sx, y: sy, moved: false, star };
      if (star === null) return;
      // Captured before MapControls sees it, so grabbing a star never pans the map.
      event.stopImmediatePropagation();
      canvas.setPointerCapture(event.pointerId);
    };
    const onPointerMove = (event: PointerEvent) => {
      const { sx, sy } = local(event);
      if (press) {
        if (!press.moved && Math.hypot(sx - press.x, sy - press.y) >= CLICK_SLOP) {
          press.moved = true;
          if (press.star !== null) {
            dragged = press.star;
            hovered = dragged;
            setLit();
            const at = stars[dragged]!.position;
            grabPlane.setFromNormalAndCoplanarPoint(new Vector3(0, 1, 0), at);
            if (!shaping) {
              shaping = forceSimulation(layoutNodes, 3).stop().alphaDecay(0.03);
              applyForces(shaping, layoutLinks);
            }
            shaping.alphaTarget(0.3).alpha(Math.max(shaping.alpha(), 0.3));
            canvas.style.cursor = 'grabbing';
          }
        }
        if (dragged !== null && press.moved) dragTo(sx, sy);
        return;
      }
      const next = starAt(sx, sy);
      if (next !== hovered) {
        hovered = next;
        canvas.style.cursor = next !== null ? 'pointer' : 'grab';
        setLit();
        schedule();
      }
    };
    const onPointerUp = (event: PointerEvent) => {
      if (!press) return;
      const moved = press.moved;
      press = null;
      if (dragged !== null) {
        dragged = null;
        shaping?.alphaTarget(0);
        canvas.style.cursor = 'pointer';
        schedule();
      }
      if (moved || event.type === 'pointercancel' || !event.isPrimary || event.button !== 0) return;
      if (!controls) {
        expandRef.current?.();
        return;
      }
      const { sx, sy } = local(event);
      const hit = starAt(sx, sy);
      const node = hit === null ? null : stars[hit]!.node;
      if (node?.type === 'title') onOpenRef.current(node.slug);
    };
    const onPointerLeave = () => {
      if (dragged !== null) return;
      press = null;
      hovered = null;
      setLit();
      schedule();
    };
    canvas.addEventListener('pointerdown', onPointerDown, { capture: true });
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('pointercancel', onPointerUp);
    canvas.addEventListener('pointerleave', onPointerLeave);

    controlsRef.current = {
      zoom: (factor) => {
        camera.position
          .sub(orbit.target)
          .multiplyScalar(1 / factor)
          .add(orbit.target);
        orbit.update();
        schedule();
      },
      reset: resetView,
      replay: startReplay,
      stop: () => stopReplay(),
      focus: (id) => {
        const i = index.get(id);
        if (i !== undefined) focusOn(i);
      },
    };

    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      seen.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
      canvas.removeEventListener('pointerdown', onPointerDown, { capture: true });
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointercancel', onPointerUp);
      canvas.removeEventListener('pointerleave', onPointerLeave);
      orbit.dispose();
      for (const geometry of [dust, starGeometry, gasGeometry, linkGeometry]) geometry.dispose();
      for (const material of [dustMaterial, starMaterial, gasMaterial, linkMaterial])
        material.dispose();
      composer.dispose();
      renderer.dispose();
      canvas.remove();
      labelLayer.replaceChildren();
      replayLayer.classList.add('hidden');
      controlsRef.current = null;
      setPlaying(false);
    };
  }, [model, ariaLabel, controls]);

  const surface =
    'cursor-pointer rounded-full border border-glass-border-strong bg-ink/70 text-muted backdrop-blur transition hover:border-pink hover:text-pink';
  const pill = `${surface} flex h-8 items-center gap-1.5 px-3.5 font-label text-[11px] font-bold tracking-[0.08em]`;
  const control = `${surface} grid size-8 place-items-center`;

  if (failed)
    return (
      <p className="grid size-full place-items-center px-6 text-center text-sm text-muted">
        {t('profile.nebula.noWebgl')}
      </p>
    );

  return (
    <div ref={wrapRef} className="relative size-full overflow-hidden">
      <div ref={labelsRef} aria-hidden className="pointer-events-none absolute inset-0" />
      {controls && (
        <div className="absolute top-3 right-15 w-64 max-w-[calc(100%-10rem)]">
          <label className="flex h-9 items-center gap-2 rounded-full border border-glass-border-strong bg-ink/70 px-3.5 backdrop-blur focus-within:border-pink">
            <Search aria-hidden className="size-3.5 shrink-0 text-dim" />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && matches[0]) pick(matches[0].id);
                if (event.key === 'Escape') setQuery('');
              }}
              placeholder={t('profile.nebula.search')}
              aria-label={t('profile.nebula.search')}
              className="w-full bg-transparent font-sans text-[13px] text-fg outline-none placeholder:text-faint"
            />
          </label>
          {matches.length > 0 && (
            <ul className="mt-1.5 overflow-hidden rounded-card-sm border border-glass-border-strong bg-ink/90 py-1 backdrop-blur">
              {matches.map((node) => (
                <li key={node.id}>
                  <button
                    type="button"
                    onClick={() => pick(node.id)}
                    className="flex w-full cursor-pointer items-center gap-2.5 px-3.5 py-1.5 text-left text-[13px] text-muted hover:bg-pink-row hover:text-fg"
                  >
                    {node.type === 'genre' ? (
                      <span aria-hidden className="size-2 shrink-0 rounded-full bg-fg" />
                    ) : (
                      <KindIcon kind={node.kind} className="size-4 shrink-0" />
                    )}
                    <span
                      className={
                        node.type === 'genre'
                          ? 'truncate font-label text-[11px] font-semibold tracking-[0.08em] uppercase'
                          : 'truncate'
                      }
                    >
                      {node.label}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <div ref={replayRef} aria-hidden className="pointer-events-none absolute inset-0 hidden">
        <p
          data-date
          className="absolute bottom-20 left-5 font-heading text-[44px] leading-none text-fg sm:bottom-11"
        />
        <p
          data-count
          className="absolute bottom-14 left-5.5 font-label text-[11px] font-semibold tracking-[0.08em] text-muted sm:bottom-5"
        />
        <span className="absolute inset-x-0 bottom-0 h-[3px] bg-white/8" />
        <span
          data-bar
          className="absolute bottom-0 left-0 h-[3px] w-0"
          style={{ backgroundImage: 'var(--gradient-prism)' }}
        />
      </div>
      {controls && (
        <div className="absolute right-3 bottom-3 flex gap-1.5">
          {canReplay && (
            <button
              type="button"
              className={pill}
              aria-pressed={playing}
              onClick={() =>
                playing ? controlsRef.current?.stop() : controlsRef.current?.replay()
              }
            >
              {playing ? <Square className="size-3" /> : <Play className="size-3.5" />}
              {t(playing ? 'profile.nebula.stop' : 'profile.nebula.replay')}
            </button>
          )}
          <button
            type="button"
            className={control}
            aria-label={t('profile.nebula.zoomIn')}
            onClick={() => controlsRef.current?.zoom(1.35)}
          >
            <Plus className="size-4" />
          </button>
          <button
            type="button"
            className={control}
            aria-label={t('profile.nebula.zoomOut')}
            onClick={() => controlsRef.current?.zoom(1 / 1.35)}
          >
            <Minus className="size-4" />
          </button>
          <button
            type="button"
            className={control}
            aria-label={t('profile.nebula.reset')}
            onClick={() => controlsRef.current?.reset()}
          >
            <LocateFixed className="size-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}

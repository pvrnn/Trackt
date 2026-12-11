/** The slice of d3-force-3d the nebula uses; the package ships no types. */
declare module 'd3-force-3d' {
  export interface Node3D {
    id: string;
    x?: number;
    y?: number;
    z?: number;
    vx?: number;
    vy?: number;
    vz?: number;
    fx?: number | null;
    fy?: number | null;
    fz?: number | null;
  }
  export interface Link3D<N> {
    source: string | N;
    target: string | N;
  }
  interface Force {
    (alpha: number): void;
  }
  export interface Simulation {
    force(name: string, force: Force | null): this;
    nodes(nodes: Node3D[]): this;
    alpha(): number;
    alpha(alpha: number): this;
    alphaTarget(target: number): this;
    alphaDecay(decay: number): this;
    velocityDecay(decay: number): this;
    stop(): this;
    tick(iterations?: number): this;
  }
  export function forceSimulation<N extends Node3D>(nodes: N[], dimensions?: 1 | 2 | 3): Simulation;
  export interface LinkForce<N, L> extends Force {
    links(links: L[]): this;
    id(accessor: (node: N) => string): this;
    distance(distance: number | ((link: L) => number)): this;
    strength(strength: number | ((link: L) => number)): this;
  }
  export function forceLink<N, L extends Link3D<N>>(links: L[]): LinkForce<N, L>;
  export interface ManyBodyForce<N> extends Force {
    strength(strength: number | ((node: N) => number)): this;
    distanceMax(distance: number): this;
    theta(theta: number): this;
  }
  export function forceManyBody<N>(): ManyBodyForce<N>;
  export interface CollideForce<N> extends Force {
    radius(radius: number | ((node: N) => number)): this;
  }
  export function forceCollide<N>(radius?: number | ((node: N) => number)): CollideForce<N>;
  export interface PositionForce<N> extends Force {
    strength(strength: number | ((node: N) => number)): this;
  }
  export function forceX<N>(x?: number): PositionForce<N>;
  export function forceY<N>(y?: number): PositionForce<N>;
  export function forceZ<N>(z?: number): PositionForce<N>;
}

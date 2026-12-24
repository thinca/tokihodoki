import type { Grid } from "../../core/grid.ts";
import type { BoardState, Highlight, Problem } from "../../core/types.ts";

export const UNKNOWN = 0;
export const LINE = 1;
export const CROSS = 2;

export interface SlitherProblem extends Problem {
  /** -1: no clue, -2: "?", otherwise the number. */
  clues: number[];
}

export interface Counts {
  lines: number;
  unknowns: number;
}

export function countEdges(state: BoardState, edges: readonly number[]): Counts {
  let lines = 0;
  let unknowns = 0;
  for (const e of edges) {
    const v = state.edges[e];
    if (v === LINE) lines++;
    else if (v === UNKNOWN) unknowns++;
  }
  return { lines, unknowns };
}

export function edgesWith(state: BoardState, edges: readonly number[], value: number): number[] {
  return edges.filter((e) => state.edges[e] === value);
}

export function edgeHighlights(edges: readonly number[], role: Highlight["role"]): Highlight[] {
  return edges.map((index) => ({ kind: "edge", index, role }));
}

export function cellHighlight(index: number, role: Highlight["role"] = "reason"): Highlight {
  return { kind: "cell", index, role };
}

export function vertexHighlight(index: number, role: Highlight["role"] = "reason"): Highlight {
  return { kind: "vertex", index, role };
}

/** Connected components of drawn lines, identified by vertex. */
export class LineComponents {
  private readonly parent: number[];
  readonly degree: number[];

  constructor(grid: Grid, state: BoardState) {
    this.parent = Array.from({ length: grid.vertexCount }, (_, i) => i);
    this.degree = new Array<number>(grid.vertexCount).fill(0);
    for (let e = 0; e < grid.edgeCount; e++) {
      if (state.edges[e] !== LINE) continue;
      const [a, b] = grid.edgeVertices[e];
      this.degree[a]++;
      this.degree[b]++;
      this.union(a, b);
    }
  }

  find(v: number): number {
    while (this.parent[v] !== v) {
      this.parent[v] = this.parent[this.parent[v]];
      v = this.parent[v];
    }
    return v;
  }

  private union(a: number, b: number): void {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent[ra] = rb;
  }

  /** Groups of line edges, each with a flag telling whether it forms a closed loop. */
  groups(grid: Grid, state: BoardState): { edges: number[]; closed: boolean }[] {
    const byRoot = new Map<number, { edges: number[]; closed: boolean }>();
    for (let e = 0; e < grid.edgeCount; e++) {
      if (state.edges[e] !== LINE) continue;
      const root = this.find(grid.edgeVertices[e][0]);
      let group = byRoot.get(root);
      if (!group) {
        group = { edges: [], closed: true };
        byRoot.set(root, group);
      }
      group.edges.push(e);
      for (const v of grid.edgeVertices[e]) {
        if (this.degree[v] !== 2) group.closed = false;
      }
    }
    return [...byRoot.values()];
  }
}

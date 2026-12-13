import type { Grid } from "../../core/grid.ts";
import { decodeNumber16 } from "../../core/pzpr-url.ts";
import type { BoardState, Problem } from "../../core/types.ts";
import { HashiEngine } from "../../native/tokihodoki_engine.js";

/** Most bridges between two islands. */
export const MAX_BRIDGES = 2;

/**
 * Each link has two elements in the edge layer: its first bridge (`firstOf`) and its second one
 * (`secondOf`). A player draws a bridge where they know of at least one, and the second where
 * they know of two; only the first takes a cross, as no puzzle needs to note "at most one".
 */
export const UNKNOWN = 0;
export const BRIDGE = 1;
/** No bridge, on the first element of a link. */
export const NONE = 2;

/** Where bridges may go between two islands that see each other along a row or a column. */
export interface Link {
  /** The islands, by index, the first one above or to the left. */
  from: number;
  to: number;
  horizontal: boolean;
  /** The cells between the islands. */
  cells: number[];
}

export interface HashiProblem extends Problem {
  /** -1 for an empty cell, -2 for an island without a number, otherwise the number of bridges of the island. */
  clues: number[];
  /** The cells of the islands. */
  islands: number[];
  /** Per cell, its island, or -1. */
  islandAt: number[];
  links: Link[];
  /** Per island, its links by index. */
  linksOf: number[][];
  /** Pairs of links, horizontal first, that cross each other and so cannot both have bridges. */
  crossings: [number, number][];
  /** Per link, the links crossing it. */
  crossingsOf: number[][];
}

export function createHashiProblem(grid: Grid, clues: number[]): HashiProblem {
  const islands: number[] = [];
  const islandAt = clues.map(() => -1);
  clues.forEach((clue, cell) => {
    if (clue === -1) return;
    islandAt[cell] = islands.length;
    islands.push(cell);
  });
  const links: Link[] = [];
  const linksOf: number[][] = islands.map(() => []);
  const linkThrough = new Map<number, number>();
  for (const [from, cell] of islands.entries()) {
    const { r, c } = grid.cellPosition(cell);
    for (const horizontal of [true, false]) {
      const cells: number[] = [];
      for (let k = 1; ; k++) {
        const next = horizontal ? (c + k < grid.cols ? grid.cell(r, c + k) : -1) : r + k < grid.rows ? grid.cell(r + k, c) : -1;
        if (next < 0) break;
        const to = islandAt[next];
        if (to < 0) {
          cells.push(next);
          continue;
        }
        const id = links.length;
        links.push({ from, to, horizontal, cells });
        linksOf[from].push(id);
        linksOf[to].push(id);
        if (horizontal) for (const x of cells) linkThrough.set(x, id);
        break;
      }
    }
  }
  const crossings: [number, number][] = [];
  links.forEach((link, id) => {
    if (link.horizontal) return;
    for (const x of link.cells) {
      const across = linkThrough.get(x);
      if (across !== undefined) crossings.push([across, id]);
    }
  });
  crossings.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const crossingsOf: number[][] = links.map(() => []);
  for (const [a, b] of crossings) {
    crossingsOf[a].push(b);
    crossingsOf[b].push(a);
  }
  return { grid, clues, islands, islandAt, links, linksOf, crossings, crossingsOf };
}

export function decodeHashi(grid: Grid, body: string): HashiProblem {
  return createHashiProblem(grid, decodeNumber16(body, grid.cellCount));
}

export function firstOf(link: number): number {
  return 2 * link;
}

export function secondOf(link: number): number {
  return 2 * link + 1;
}

export function linkOf(element: number): number {
  return element >> 1;
}

/** Bridges drawn on the link. */
export function drawn(state: BoardState, link: number): number {
  return (state.edges[firstOf(link)] === BRIDGE ? 1 : 0) + (state.edges[secondOf(link)] === BRIDGE ? 1 : 0);
}

/** Bridges drawn to the island. */
export function drawnAt(problem: HashiProblem, state: BoardState, island: number): number {
  return problem.linksOf[island].reduce((sum, l) => sum + drawn(state, l), 0);
}

/** The number of the island, or -1 for one without a number. */
export function clueOf(problem: HashiProblem, island: number): number {
  const clue = problem.clues[problem.islands[island]];
  return clue >= 0 ? clue : -1;
}

/** Per island, the group of islands joined to it by bridges drawn, as the index of the group. */
export function groupsOf(problem: HashiProblem, state: BoardState, joined: (link: number) => boolean = (l) => drawn(state, l) > 0): number[] {
  const group = problem.islands.map(() => -1);
  let count = 0;
  for (let start = 0; start < group.length; start++) {
    if (group[start] >= 0) continue;
    group[start] = count;
    const stack = [start];
    while (stack.length > 0) {
      const island = stack.pop()!;
      for (const l of problem.linksOf[island]) {
        const { from, to } = problem.links[l];
        const other = from === island ? to : from;
        if (group[other] < 0 && joined(l)) {
          group[other] = count;
          stack.push(other);
        }
      }
    }
    count++;
  }
  return group;
}

const engines = new WeakMap<HashiProblem, HashiEngine>();

/** The compiled engine for the problem, made once. */
export function engineOf(problem: HashiProblem): HashiEngine {
  let engine = engines.get(problem);
  if (!engine) {
    engine = new HashiEngine(
      Int32Array.from(problem.islands.map((_, i) => clueOf(problem, i))),
      Int32Array.from(problem.links.flatMap((link) => [link.from, link.to])),
      Int32Array.from(problem.crossings.flat()),
    );
    engines.set(problem, engine);
  }
  return engine;
}

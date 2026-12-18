import type { Grid, Segment } from "../../core/grid.ts";
import type { BoardState, Problem } from "../../core/types.ts";

export const UNKNOWN = 0;
export const LINE = 1;
export const CROSS = 2;

export const NONE = 0;
export const WHITE = 1;
export const BLACK = 2;

/** The four sides of a cell, in the order of `Grid.cellEdges`. */
export const UP = 0;
export const DOWN = 1;
export const LEFT = 2;
export const RIGHT = 3;
export const OPPOSITE = [DOWN, UP, RIGHT, LEFT];
export const DIRECTION_NAMES = ["上", "下", "左", "右"];

export interface MasyuProblem extends Problem {
  /** Per cell: NONE, WHITE or BLACK. */
  pearls: number[];
}

/**
 * Lines join the centers of cells side by side: each crosses the side between them, so the sides
 * of the cells hold the lines, and those on the border of the board hold none.
 */
export function isLink(grid: Grid, edge: number): boolean {
  return grid.edgeCells[edge].length === 2;
}

/** Per cell and side, the link through that side, or -1 on the border. */
export function linkAt(grid: Grid, cell: number, side: number): number {
  const edge = grid.cellEdges[cell][side];
  return isLink(grid, edge) ? edge : -1;
}

/** The cell beyond the side, or -1. */
export function stepFrom(grid: Grid, cell: number, side: number): number {
  const { r, c } = grid.cellPosition(cell);
  const [dr, dc] = [
    [-1, 0],
    [1, 0],
    [0, -1],
    [0, 1],
  ][side];
  return grid.cell(r + dr, c + dc);
}

export function linkSegment(grid: Grid, edge: number): Segment {
  const [a, b] = grid.edgeCells[edge];
  const pa = grid.cellPosition(a);
  const pb = grid.cellPosition(b);
  return [pa.c + 0.5, pa.r + 0.5, pb.c + 0.5, pb.r + 0.5];
}

/** pzprjs `decodeCircle`: the cells in threes as digits in base 27, each 1 white and 2 black. */
export function decodeCircles(body: string, cellCount: number): number[] {
  const pearls = new Array<number>(cellCount).fill(NONE);
  for (let i = 0, c = 0; c < cellCount && i < body.length; i++) {
    const v = parseInt(body[i], 27);
    for (const w of [9, 3, 1]) {
      if (c < cellCount) pearls[c] = Math.floor(v / w) % 3;
      c++;
    }
  }
  return pearls;
}

export function encodeCircles(pearls: number[]): string {
  let body = "";
  for (let c = 0; c < pearls.length; c += 3) body += ((pearls[c] ?? 0) * 9 + (pearls[c + 1] ?? 0) * 3 + (pearls[c + 2] ?? 0)).toString(27);
  return body;
}

export interface Paths {
  /** Per cell, the lines through its sides. */
  degree: number[];
  /** Per cell with lines, the id of the path or loop it is on, else -1. */
  pathOf: number[];
  /** Per path: its cells, its two ends (none for a loop) and its links. */
  paths: { cells: number[]; ends: number[]; links: number[] }[];
}

/** The lines drawn, as paths and loops. */
export function pathsOf(grid: Grid, state: BoardState): Paths {
  const degree = new Array<number>(grid.cellCount).fill(0);
  for (let e = 0; e < grid.edgeCount; e++) {
    if (state.edges[e] !== LINE || !isLink(grid, e)) continue;
    for (const c of grid.edgeCells[e]) degree[c]++;
  }
  const pathOf = new Array<number>(grid.cellCount).fill(-1);
  const paths: Paths["paths"] = [];
  for (let s = 0; s < grid.cellCount; s++) {
    if (degree[s] === 0 || pathOf[s] >= 0) continue;
    const id = paths.length;
    const cells = [s];
    const links = new Set<number>();
    pathOf[s] = id;
    for (let k = 0; k < cells.length; k++) {
      for (const e of grid.cellEdges[cells[k]]) {
        if (state.edges[e] !== LINE || !isLink(grid, e)) continue;
        links.add(e);
        for (const m of grid.edgeCells[e]) {
          if (pathOf[m] < 0) {
            pathOf[m] = id;
            cells.push(m);
          }
        }
      }
    }
    paths.push({ cells, ends: cells.filter((c) => degree[c] === 1), links: [...links] });
  }
  return { degree, pathOf, paths };
}

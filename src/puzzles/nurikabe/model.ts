import type { BoardState, Problem } from "../../core/types.ts";

export const UNKNOWN = 0;
export const BLACK = 1;
export const WHITE = 2;

export interface NurikabeProblem extends Problem {
  /** -1: no clue, -2: "?" (island of unknown size), otherwise the island size. */
  clues: number[];
}

export function hasClue(problem: NurikabeProblem, cell: number): boolean {
  return problem.clues[cell] !== -1;
}

export interface Region {
  cells: number[];
  /** Cells with clues in this region. */
  clues: number[];
  /** Undecided cells adjacent to the region. */
  exits: number[];
}

export interface Regions {
  list: Region[];
  /** Region index for each cell, -1 for cells of other colors. */
  of: number[];
}

export function findRegions(problem: NurikabeProblem, state: BoardState, color: number): Regions {
  const { grid } = problem;
  const of = new Array<number>(grid.cellCount).fill(-1);
  const list: Region[] = [];
  for (let start = 0; start < grid.cellCount; start++) {
    if (state.cells[start] !== color || of[start] >= 0) continue;
    const id = list.length;
    const region: Region = { cells: [], clues: [], exits: [] };
    const exits = new Set<number>();
    const stack = [start];
    of[start] = id;
    while (stack.length > 0) {
      const cell = stack.pop()!;
      region.cells.push(cell);
      if (hasClue(problem, cell)) region.clues.push(cell);
      for (const n of grid.cellNeighbors[cell]) {
        const v = state.cells[n];
        if (v === UNKNOWN) exits.add(n);
        else if (v === color && of[n] < 0) {
          of[n] = id;
          stack.push(n);
        }
      }
    }
    region.exits = [...exits];
    list.push(region);
  }
  return { list, of };
}

/** Size required by the single clue of a region, or null if it has none, several, or "?". */
export function requiredSize(problem: NurikabeProblem, region: Region): number | null {
  if (region.clues.length !== 1) return null;
  const clue = problem.clues[region.clues[0]];
  return clue >= 0 ? clue : null;
}

/**
 * Cells that some numbered island could still grow into.
 * Over-approximates: absorbing other white cells on the way is not counted as extra size.
 */
export function reachableCells(problem: NurikabeProblem, state: BoardState, whites: Regions): boolean[] {
  const { grid } = problem;
  const reachable = new Array<boolean>(grid.cellCount).fill(false);
  for (let id = 0; id < whites.list.length; id++) {
    const region = whites.list[id];
    if (region.clues.length !== 1) continue;
    const clue = problem.clues[region.clues[0]];
    const budget = clue >= 0 ? clue - region.cells.length : Infinity;
    const touchesOtherIsland = (cell: number) =>
      grid.cellNeighbors[cell].some((n) => {
        const other = whites.of[n];
        return other >= 0 && other !== id && whites.list[other].clues.length > 0;
      });
    const dist = new Map<number, number>();
    for (const cell of region.cells) {
      reachable[cell] = true;
      dist.set(cell, 0);
    }
    const queue = [...region.cells];
    for (let head = 0; head < queue.length; head++) {
      const cell = queue[head];
      const d = dist.get(cell)!;
      if (d >= budget) continue;
      for (const n of grid.cellNeighbors[cell]) {
        if (dist.has(n) || state.cells[n] === BLACK) continue;
        const other = whites.of[n];
        if (other >= 0 && whites.list[other].clues.length > 0) continue;
        if (touchesOtherIsland(n)) continue;
        dist.set(n, d + 1);
        reachable[n] = true;
        queue.push(n);
      }
    }
  }
  return reachable;
}

/** Top-left cells of every 2x2 block, with the block's cells. */
export function* blocks2x2(problem: NurikabeProblem): Generator<number[]> {
  const { grid } = problem;
  for (let r = 0; r + 1 < grid.rows; r++) {
    for (let c = 0; c + 1 < grid.cols; c++) {
      yield [grid.cell(r, c), grid.cell(r, c + 1), grid.cell(r + 1, c), grid.cell(r + 1, c + 1)];
    }
  }
}

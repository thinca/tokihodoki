import type { BoardState, Problem } from "../../core/types.ts";
import { NurikabeEngine } from "../../native/tokihodoki_engine.js";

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

/** Top-left cells of every 2x2 block, with the block's cells. */
export function* blocks2x2(problem: NurikabeProblem): Generator<number[]> {
  const { grid } = problem;
  for (let r = 0; r + 1 < grid.rows; r++) {
    for (let c = 0; c + 1 < grid.cols; c++) {
      yield [grid.cell(r, c), grid.cell(r, c + 1), grid.cell(r + 1, c), grid.cell(r + 1, c + 1)];
    }
  }
}

const engines = new WeakMap<NurikabeProblem, NurikabeEngine>();

/** The compiled engine for the problem, made once. */
export function engineOf(problem: NurikabeProblem): NurikabeEngine {
  let engine = engines.get(problem);
  if (!engine) {
    engine = new NurikabeEngine(problem.grid.cols, problem.grid.rows, Int32Array.from(problem.clues));
    engines.set(problem, engine);
  }
  return engine;
}

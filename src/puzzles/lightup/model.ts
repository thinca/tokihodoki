import type { Grid } from "../../core/grid.ts";
import type { BoardState, Problem } from "../../core/types.ts";
import { LightUpEngine } from "../../native/tokihodoki_engine.js";

export const UNKNOWN = 0;
export const LIGHT = 1;
/** Marked as taking no light. */
export const NONE = 2;

/** -1 for a white cell, -2 for a black cell without a number, otherwise the number of a black cell. */
export interface LightUpProblem extends Problem {
  clues: number[];
  /** Per white cell, the other white cells it sees along its row and column, up to black cells. */
  sight: number[][];
}

export function isWall(problem: LightUpProblem, cell: number): boolean {
  return problem.clues[cell] !== -1;
}

export function createLightUpProblem(grid: Grid, clues: number[]): LightUpProblem {
  const sight = clues.map((clue, cell) => {
    if (clue !== -1) return [];
    const seen: number[] = [];
    const { r, c } = grid.cellPosition(cell);
    for (const [dr, dc] of [
      [-1, 0],
      [1, 0],
      [0, -1],
      [0, 1],
    ]) {
      for (let y = r + dr, x = c + dc; y >= 0 && y < grid.rows && x >= 0 && x < grid.cols; y += dr, x += dc) {
        const other = grid.cell(y, x);
        if (clues[other] !== -1) break;
        seen.push(other);
      }
    }
    return seen;
  });
  return { grid, clues, sight };
}

/** Whether a light shines on the cell: on it, or seen from it. */
export function isLit(problem: LightUpProblem, state: BoardState, cell: number): boolean {
  return state.cells[cell] === LIGHT || problem.sight[cell].some((c) => state.cells[c] === LIGHT);
}

/** White cells around a numbered cell. */
export function around(problem: LightUpProblem, cell: number): number[] {
  return problem.grid.cellNeighbors[cell].filter((n) => !isWall(problem, n));
}

const engines = new WeakMap<LightUpProblem, LightUpEngine>();

/** The compiled engine for the problem, made once. */
export function engineOf(problem: LightUpProblem): LightUpEngine {
  let engine = engines.get(problem);
  if (!engine) {
    engine = new LightUpEngine(problem.grid.cols, problem.grid.rows, Int32Array.from(problem.clues));
    engines.set(problem, engine);
  }
  return engine;
}

/** The index the compiled engine takes the technique by. */
export function techniqueIndex(id: string): number {
  return LightUpEngine.techniqueIds().indexOf(id);
}

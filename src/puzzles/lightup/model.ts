import type { Grid } from "../../core/grid.ts";
import type { BoardState, Problem } from "../../core/types.ts";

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

/** Cells that may still take a light: undecided ones that no light shines on. */
export function open(problem: LightUpProblem, state: BoardState, cell: number): boolean {
  return !isWall(problem, cell) && state.cells[cell] === UNKNOWN && !isLit(problem, state, cell);
}

/** The cells a light could still be put on to light the cell: itself and the cells it sees. */
export function lightersOf(problem: LightUpProblem, state: BoardState, cell: number): number[] {
  return [cell, ...problem.sight[cell]].filter((c) => open(problem, state, c));
}

/** Per cell, whether a light shines on it, found once for a board that is checked all over. */
export function litCells(problem: LightUpProblem, state: BoardState): boolean[] {
  const lit = new Array<boolean>(problem.grid.cellCount).fill(false);
  state.cells.forEach((v, c) => {
    if (v !== LIGHT) return;
    lit[c] = true;
    for (const x of problem.sight[c]) lit[x] = true;
  });
  return lit;
}

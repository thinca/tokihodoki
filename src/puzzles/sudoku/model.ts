import type { Grid } from "../../core/grid.ts";
import type { BoardState, Problem } from "../../core/types.ts";
import { SudokuEngine } from "../../native/tokihodoki_engine.js";

export const EMPTY = 0;

export type HouseKind = "row" | "column" | "box";

export interface House {
  kind: HouseKind;
  cells: number[];
}

export interface SudokuProblem extends Problem {
  size: number;
  boxWidth: number;
  boxHeight: number;
  /** -1: empty, otherwise the given digit. */
  clues: number[];
  houses: House[];
  /** Houses containing each cell. */
  housesOf: number[][];
  peers: number[][];
}

/** The sizes whose blocks hold every digit once. */
export const SIZES = [4, 6, 9, 16, 25];

export function boxShape(size: number): { boxWidth: number; boxHeight: number } {
  const base = Math.floor(Math.sqrt(size));
  if (size === 6) return { boxWidth: 3, boxHeight: 2 };
  return { boxWidth: base, boxHeight: base };
}

export function createSudokuProblem(grid: Grid, clues: number[]): SudokuProblem {
  const size = grid.cols;
  const { boxWidth, boxHeight } = boxShape(size);
  const houses: House[] = [];
  for (let r = 0; r < size; r++) houses.push({ kind: "row", cells: Array.from({ length: size }, (_, c) => grid.cell(r, c)) });
  for (let c = 0; c < size; c++) houses.push({ kind: "column", cells: Array.from({ length: size }, (_, r) => grid.cell(r, c)) });
  for (let br = 0; br < size; br += boxHeight) {
    for (let bc = 0; bc < size; bc += boxWidth) {
      const cells: number[] = [];
      for (let r = br; r < br + boxHeight; r++) for (let c = bc; c < bc + boxWidth; c++) cells.push(grid.cell(r, c));
      houses.push({ kind: "box", cells });
    }
  }
  const housesOf: number[][] = Array.from({ length: grid.cellCount }, () => []);
  houses.forEach((house, i) => house.cells.forEach((c) => housesOf[c].push(i)));
  const peers = housesOf.map((hs, cell) => {
    const set = new Set<number>();
    for (const h of hs) for (const c of houses[h].cells) if (c !== cell) set.add(c);
    return [...set];
  });
  return { grid, size, boxWidth, boxHeight, clues, houses, housesOf, peers };
}

export function candidates(problem: SudokuProblem, state: BoardState, cell: number): number[] {
  if (state.cells[cell] !== EMPTY) return [];
  const used = new Set<number>();
  for (const p of problem.peers[cell]) if (state.cells[p] !== EMPTY) used.add(state.cells[p]);
  const result: number[] = [];
  for (let d = 1; d <= problem.size; d++) if (!used.has(d)) result.push(d);
  return result;
}

export function houseKindLabel(kind: HouseKind): string {
  return kind === "row" ? "ヨコ列" : kind === "column" ? "タテ列" : "ブロック";
}

export function houseLabel(house: House): string {
  return houseKindLabel(house.kind);
}

const engines = new WeakMap<SudokuProblem, SudokuEngine>();

/** The compiled engine for the problem, made once. */
export function engineOf(problem: SudokuProblem): SudokuEngine {
  let engine = engines.get(problem);
  if (!engine) {
    engine = new SudokuEngine(problem.size, problem.boxWidth, problem.boxHeight);
    engines.set(problem, engine);
  }
  return engine;
}

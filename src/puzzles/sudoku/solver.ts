import type { SolveResult } from "../../core/engine.ts";
import { SatSolver, addCount, positive, solveUniquely } from "../../core/sat.ts";
import type { BoardState } from "../../core/types.ts";
import { satSolveResult } from "../common.ts";
import { EMPTY, type SudokuProblem } from "./model.ts";

/**
 * Solves sudoku for the answer and the mistake check with the SAT solver, one variable per cell
 * and digit, true where the digit goes.
 */
export function solveSudoku(problem: SudokuProblem, initial: BoardState, timeLimitMs: number): SolveResult {
  const deadline = performance.now() + timeLimitMs;
  const { grid, size, houses } = problem;
  const solver = new SatSolver();
  const digit = (cell: number, d: number) => cell * size + d - 1;
  const digits = Array.from({ length: size }, (_, i) => i + 1);
  for (let v = 0; v < grid.cellCount * size; v++) solver.newVariable();
  for (let c = 0; c < grid.cellCount; c++) {
    addCount(solver, digits.map((d) => positive(digit(c, d))), 1, 1);
    if (initial.cells[c] !== EMPTY) solver.addClause([positive(digit(c, initial.cells[c]))]);
  }
  for (const house of houses) {
    for (const d of digits) addCount(solver, house.cells.map((c) => positive(digit(c, d))), 1, 1);
  }
  const variables = Array.from({ length: grid.cellCount * size }, (_, v) => v);
  const result = solveUniquely(solver, variables, () => [], deadline);
  return satSolveResult(result, initial, (values) => ({
    cells: Array.from({ length: grid.cellCount }, (_, c) => digits.find((d) => values[digit(c, d)])!),
    edges: initial.edges.slice(),
    notes: initial.notes.slice(),
  }));
}

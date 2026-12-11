import type { SolveResult } from "../../core/engine.ts";
import { SatSolver, addCount, negative, positive, solveUniquely } from "../../core/sat.ts";
import type { BoardState } from "../../core/types.ts";
import { satSolveResult } from "../common.ts";
import { LIGHT, NONE, around, isWall, type LightUpProblem } from "./model.ts";

/**
 * Solves Light Up for the answer and the mistake check by putting the rules to a SAT solver, one
 * variable per cell, numbered as the cells, true for a light. Black cells are always false.
 */
export function solveLightUp(problem: LightUpProblem, initial: BoardState, timeLimitMs: number): SolveResult {
  const deadline = performance.now() + timeLimitMs;
  const { grid, clues, sight } = problem;
  const solver = new SatSolver();
  for (let c = 0; c < grid.cellCount; c++) solver.newVariable();
  for (let c = 0; c < grid.cellCount; c++) {
    if (isWall(problem, c)) {
      solver.addClause([negative(c)]);
      if (clues[c] >= 0) addCount(solver, around(problem, c).map(positive), clues[c], clues[c]);
      continue;
    }
    if (initial.cells[c] === LIGHT) solver.addClause([positive(c)]);
    if (initial.cells[c] === NONE) solver.addClause([negative(c)]);
    solver.addClause([positive(c), ...sight[c].map(positive)]);
    for (const s of sight[c]) if (s > c) solver.addClause([negative(c), negative(s)]);
  }
  const cells = Array.from({ length: grid.cellCount }, (_, c) => c);
  const result = solveUniquely(solver, cells, () => [], deadline);
  return satSolveResult(result, initial, (values) => ({
    cells: values.map((light, c) => (isWall(problem, c) ? initial.cells[c] : light ? LIGHT : NONE)),
    edges: initial.edges.slice(),
    notes: initial.notes.slice(),
  }));
}

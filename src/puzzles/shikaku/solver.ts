import type { SolveResult } from "../../core/engine.ts";
import { SatSolver, addCount, positive, solveUniquely } from "../../core/sat.ts";
import type { BoardState } from "../../core/types.ts";
import { satSolveResult } from "../common.ts";
import { BORDER, OPEN, clueCells, isInner, rectsOf, type Rect, type ShikakuProblem } from "./model.ts";

/**
 * Solves Shikaku for the answer and the mistake check by putting the rules to a SAT solver: one
 * variable per rectangle a clue may cover, one of them per clue, and each cell in exactly one.
 */
export function solveShikaku(problem: ShikakuProblem, initial: BoardState, timeLimitMs: number): SolveResult {
  const deadline = performance.now() + timeLimitMs;
  const { grid } = problem;
  const solver = new SatSolver();
  const chosen = new Map<number, Rect>();
  const covering: number[][] = Array.from({ length: grid.cellCount }, () => []);
  for (const k of clueCells(problem)) {
    const vars = rectsOf(problem, initial, k).map((rect) => {
      const v = solver.newVariable();
      chosen.set(v, rect);
      for (const x of rect.cells) covering[x].push(v);
      return v;
    });
    addCount(solver, vars.map(positive), 1, 1);
  }
  for (const vars of covering) addCount(solver, vars.map(positive), 1, 1);
  const variables = [...chosen.keys()];
  const result = solveUniquely(solver, variables, () => [], deadline);
  return satSolveResult(result, initial, (values) => {
    const owner = new Array<number>(grid.cellCount).fill(-1);
    values.forEach((on, i) => {
      if (on) for (const x of chosen.get(variables[i])!.cells) owner[x] = i;
    });
    return {
      cells: initial.cells.slice(),
      edges: initial.edges.map((_, e) => (isInner(grid, e) ? (owner[grid.edgeCells[e][0]] === owner[grid.edgeCells[e][1]] ? OPEN : BORDER) : 0)),
      notes: initial.notes.slice(),
    };
  });
}

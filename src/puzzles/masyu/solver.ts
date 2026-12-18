import type { SolveResult } from "../../core/engine.ts";
import { SatSolver, solveUniquely } from "../../core/sat.ts";
import type { BoardState } from "../../core/types.ts";
import { centerLoop } from "../center-lines.ts";
import { satSolveResult } from "../common.ts";
import { BLACK, DOWN, LEFT, RIGHT, UP, WHITE, linkAt, stepFrom, type MasyuProblem } from "./model.ts";

/** Solves ましゅ for the answer and the mistake check with the SAT solver, the loop as `centerLoop` states it. */
export function solveMasyu(problem: MasyuProblem, initial: BoardState, timeLimitMs: number): SolveResult {
  const deadline = performance.now() + timeLimitMs;
  const { grid, pearls } = problem;
  const solver = new SatSolver();
  const loop = centerLoop(solver, grid, initial);
  const { line, none } = loop;
  const side = (c: number, s: number) => linkAt(grid, c, s);
  for (let c = 0; c < grid.cellCount; c++) {
    const own = [UP, DOWN, LEFT, RIGHT].map((s) => side(c, s));
    if (pearls[c] === 0) continue;
    solver.addClause(own.filter((e) => e >= 0).map(line));
    const [up, down, left, right] = own;
    if (pearls[c] === WHITE) {
      // Straight through: a line on one side goes on through the opposite one.
      for (const [a, b] of [
        [up, down],
        [left, right],
      ]) {
        if (a < 0 || b < 0) {
          for (const e of [a, b]) if (e >= 0) solver.addClause([none(e)]);
          continue;
        }
        solver.addClause([none(a), line(b)]);
        solver.addClause([none(b), line(a)]);
        const sideA = a === up ? UP : LEFT;
        const beyond = [side(stepFrom(grid, c, sideA), sideA), side(stepFrom(grid, c, sideA === UP ? DOWN : RIGHT), sideA === UP ? DOWN : RIGHT)];
        if (beyond.every((e) => e >= 0)) solver.addClause([none(a), none(beyond[0]), none(beyond[1])]);
      }
    } else if (pearls[c] === BLACK) {
      for (const [a, b] of [
        [up, down],
        [left, right],
      ]) {
        if (a >= 0 && b >= 0) solver.addClause([none(a), none(b)]);
      }
      for (const s of [UP, DOWN, LEFT, RIGHT]) {
        const e = side(c, s);
        if (e < 0) continue;
        const further = side(stepFrom(grid, c, s), s);
        solver.addClause(further < 0 ? [none(e)] : [none(e), line(further)]);
      }
    }
  }
  const variables = loop.links.filter((v) => v >= 0);
  const result = solveUniquely(solver, variables, loop.cuts, deadline, loop.conflicts);
  return satSolveResult(result, initial, (values) => {
    const byVariable = new Map(variables.map((v, i) => [v, values[i]]));
    return { cells: initial.cells.slice(), edges: loop.edges((v) => byVariable.get(v)!), notes: initial.notes.slice() };
  });
}

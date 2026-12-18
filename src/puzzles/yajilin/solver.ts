import type { SolveResult } from "../../core/engine.ts";
import { SatSolver, addCount, negative, positive, solveUniquely } from "../../core/sat.ts";
import type { BoardState } from "../../core/types.ts";
import { centerLoop } from "../center-lines.ts";
import { satSolveResult } from "../common.ts";
import { BLACK, WHITE, cellsSeen, type YajilinProblem } from "./model.ts";

/**
 * Solves ヤジリン for the answer and the mistake check with the SAT solver: a variable per cell,
 * numbered as the cells, true for black, and the loop as `centerLoop` states it, passing every
 * cell that is neither black nor a clue.
 */
export function solveYajilin(problem: YajilinProblem, initial: BoardState, timeLimitMs: number): SolveResult {
  const deadline = performance.now() + timeLimitMs;
  const { grid, clues } = problem;
  const solver = new SatSolver();
  for (let c = 0; c < grid.cellCount; c++) solver.newVariable();
  const loop = centerLoop(solver, grid, initial);
  const { line, none } = loop;
  for (let c = 0; c < grid.cellCount; c++) {
    const own = grid.cellEdges[c].filter((e) => loop.links[e] >= 0);
    if (clues[c] !== null) {
      solver.addClause([negative(c)]);
      for (const e of own) solver.addClause([none(e)]);
      continue;
    }
    if (initial.cells[c] === BLACK) solver.addClause([positive(c)]);
    if (initial.cells[c] === WHITE) solver.addClause([negative(c)]);
    for (const e of own) solver.addClause([negative(c), none(e)]);
    solver.addClause([positive(c), ...own.map(line)]);
    for (const n of grid.cellNeighbors[c]) if (n > c) solver.addClause([negative(c), negative(n)]);
  }
  clues.forEach((clue, c) => {
    if (!clue || clue.direction < 0 || clue.count < 0) return;
    const seen = cellsSeen(grid, c, clue.direction);
    addCount(solver, seen.map(positive), clue.count, clue.count);
  });
  const cells = Array.from({ length: grid.cellCount }, (_, c) => c);
  const variables = [...cells, ...loop.links.filter((v) => v >= 0)];
  const result = solveUniquely(solver, variables, loop.cuts, deadline, loop.conflicts);
  return satSolveResult(result, initial, (values) => {
    const byVariable = new Map(variables.map((v, i) => [v, values[i]]));
    return {
      cells: cells.map((c) => (clues[c] !== null ? 0 : byVariable.get(c) ? BLACK : WHITE)),
      edges: loop.edges((v) => byVariable.get(v)!),
      notes: initial.notes.slice(),
    };
  });
}

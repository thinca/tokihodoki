import type { SolveResult } from "../../core/engine.ts";
import { SatSolver, addCount, negative, positive, solveUniquely, type Literal } from "../../core/sat.ts";
import type { BoardState } from "../../core/types.ts";
import { apartConflicts, apartCuts, satSolveResult } from "../common.ts";
import { CROSS, LINE, type SlitherProblem } from "./model.ts";

/**
 * Solves Slitherlink for the answer and the mistake check with the SAT solver. A variable per
 * cell tells it inside the loop, and a line is drawn where the inside meets the outside, so that
 * lines always close. They form one loop when the inside holds together, the outside reaches the
 * border from everywhere, and no vertex has four lines. The two first would take too many clauses
 * up front: solutions breaking them are ruled out as they come.
 */
export function solveSlither(problem: SlitherProblem, initial: BoardState, timeLimitMs: number): SolveResult {
  const deadline = performance.now() + timeLimitMs;
  const { grid, clues } = problem;
  const solver = new SatSolver();
  for (let c = 0; c < grid.cellCount; c++) solver.newVariable();
  const inside = positive;
  const outside = negative;
  const edges = Array.from({ length: grid.edgeCount }, () => solver.newVariable());
  for (let e = 0; e < grid.edgeCount; e++) {
    const line = positive(edges[e]);
    const none = negative(edges[e]);
    const [a, b] = grid.edgeCells[e];
    if (b === undefined) {
      solver.addClause([none, inside(a)]);
      solver.addClause([line, outside(a)]);
    } else {
      solver.addClause([none, inside(a), inside(b)]);
      solver.addClause([none, outside(a), outside(b)]);
      solver.addClause([line, inside(a), outside(b)]);
      solver.addClause([line, outside(a), inside(b)]);
    }
    if (initial.edges[e] === LINE) solver.addClause([line]);
    if (initial.edges[e] === CROSS) solver.addClause([none]);
  }
  for (let v = 0; v < grid.vertexCount; v++) {
    if (grid.vertexEdges[v].length === 4) solver.addClause(grid.vertexEdges[v].map((e) => negative(edges[e])));
  }
  clues.forEach((clue, c) => {
    if (clue >= 0) addCount(solver, grid.cellEdges[c].map((e) => positive(edges[e])), clue, clue);
  });
  solver.addClause(Array.from({ length: grid.cellCount }, (_, c) => inside(c)));
  const onBorder = (c: number) => grid.cellNeighbors[c].length < 4;
  const cuts = (value: (v: number) => boolean): Literal[][] => [
    ...apartCuts(grid, value, inside),
    ...apartCuts(grid, (c) => !value(c), outside, onBorder),
  ];
  const check = (value: (v: number) => number): Literal[][] => [
    ...apartConflicts(grid, value, inside),
    ...apartConflicts(grid, (c) => -value(c), outside, onBorder),
  ];
  const result = solveUniquely(solver, edges, cuts, deadline, check);
  return satSolveResult(result, initial, (values) => ({
    cells: initial.cells.slice(),
    edges: values.map((line) => (line ? LINE : CROSS)),
    notes: initial.notes.slice(),
  }));
}

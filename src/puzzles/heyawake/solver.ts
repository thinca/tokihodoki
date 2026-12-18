import type { SolveResult } from "../../core/engine.ts";
import { SatSolver, addCount, negative, positive, solveUniquely } from "../../core/sat.ts";
import type { BoardState } from "../../core/types.ts";
import { apartConflicts, apartCuts, satSolveResult } from "../common.ts";
import { BLACK, WHITE, type HeyawakeProblem } from "./model.ts";

/**
 * Solves Heyawake for the answer and the mistake check, which need the solution only, not a way a
 * player would follow, by putting the rules to a SAT solver, one variable per cell, numbered as the
 * cells, true for shaded. Connected unshaded cells would take too many clauses up front: each
 * solution with them apart is ruled out instead, until one keeps them together.
 */
export function solveHeyawake(problem: HeyawakeProblem, initial: BoardState, timeLimitMs: number): SolveResult {
  const deadline = performance.now() + timeLimitMs;
  const { grid, rooms, borderEdges } = problem;
  const solver = new SatSolver();
  for (let c = 0; c < grid.cellCount; c++) solver.newVariable();
  const cells = Array.from({ length: grid.cellCount }, (_, c) => c);
  initial.cells.forEach((value, c) => {
    if (value === BLACK) solver.addClause([positive(c)]);
    if (value === WHITE) solver.addClause([negative(c)]);
  });
  for (let c = 0; c < grid.cellCount; c++) {
    for (const n of grid.cellNeighbors[c]) if (n > c) solver.addClause([negative(c), negative(n)]);
  }
  solver.addClause(cells.map(positive));
  for (const room of rooms) {
    if (room.clue >= 0) addCount(solver, room.cells.map(positive), room.clue, room.clue);
  }
  const lines = [
    ...Array.from({ length: grid.rows }, (_, r) => Array.from({ length: grid.cols }, (_, c) => grid.cell(r, c))),
    ...Array.from({ length: grid.cols }, (_, c) => Array.from({ length: grid.rows }, (_, r) => grid.cell(r, c))),
  ];
  for (const line of lines) {
    const borders = line.slice(0, -1).flatMap((c, i) => (borderEdges.has(grid.edgeBetween(c, line[i + 1])) ? [i] : []));
    for (let k = 0; k + 1 < borders.length; k++) {
      solver.addClause(line.slice(borders[k], borders[k + 1] + 2).map(positive));
    }
  }
  const result = solveUniquely(
    solver,
    cells,
    (shaded) => apartCuts(grid, (c) => !shaded(c), negative),
    deadline,
    (shaded) => apartConflicts(grid, (c) => -shaded(c), negative),
  );
  return satSolveResult(result, initial, (values) => ({
    cells: values.map((black) => (black ? BLACK : WHITE)),
    edges: initial.edges.slice(),
    notes: initial.notes.slice(),
  }));
}

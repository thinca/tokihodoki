import type { SolveResult } from "../../core/engine.ts";
import { SatSolver, addCount, negative, positive, solveUniquely, type Literal } from "../../core/sat.ts";
import type { BoardState } from "../../core/types.ts";
import { CROSS, LINE, isLink, pathsOf } from "../center-lines.ts";
import { satSolveResult } from "../common.ts";
import type { NumberlinkProblem } from "./model.ts";

/**
 * Solves ナンバーリンク for the answer and the mistake check with the SAT solver: a variable per
 * link, and per cell one per number telling which number the line through it joins, the same
 * along each line. A numbered cell has one line and any other cell none or two. A loop away from
 * the numbers would take too many clauses to rule out up front: each solution with one is ruled
 * out by its links.
 */
export function solveNumberlink(problem: NumberlinkProblem, initial: BoardState, timeLimitMs: number): SolveResult {
  const deadline = performance.now() + timeLimitMs;
  const { grid, numbers } = problem;
  const solver = new SatSolver();
  const links = Array.from({ length: grid.edgeCount }, (_, e) => (isLink(grid, e) ? solver.newVariable() : -1));
  const line = (e: number): Literal => positive(links[e]);
  const none = (e: number): Literal => negative(links[e]);
  const values = [...new Set(numbers.filter((v) => v >= 0))];
  const colors = Array.from({ length: grid.cellCount }, () => values.map(() => solver.newVariable()));
  for (let e = 0; e < grid.edgeCount; e++) {
    if (links[e] < 0) continue;
    if (initial.edges[e] === LINE) solver.addClause([line(e)]);
    if (initial.edges[e] === CROSS) solver.addClause([none(e)]);
    const [a, b] = grid.edgeCells[e];
    for (let k = 0; k < values.length; k++) {
      solver.addClause([none(e), negative(colors[a][k]), positive(colors[b][k])]);
      solver.addClause([none(e), positive(colors[a][k]), negative(colors[b][k])]);
    }
  }
  for (let c = 0; c < grid.cellCount; c++) {
    const own = grid.cellEdges[c].filter((e) => links[e] >= 0);
    addCount(solver, colors[c].map(positive), 0, 1);
    if (numbers[c] !== -1) {
      addCount(solver, own.map(line), 1, 1);
      if (numbers[c] >= 0) solver.addClause([positive(colors[c][values.indexOf(numbers[c])])]);
      continue;
    }
    addCount(solver, own.map(line), 0, 2);
    for (const e of own) {
      solver.addClause([none(e), ...own.filter((x) => x !== e).map(line)]);
      solver.addClause([none(e), ...colors[c].map(positive)]);
    }
  }
  const variables = links.filter((v) => v >= 0);
  const cuts = (value: (v: number) => boolean): Literal[][] => {
    const board: BoardState = { cells: [], edges: links.map((v) => (v >= 0 && value(v) ? LINE : CROSS)), notes: [] };
    return pathsOf(grid, board)
      .paths.filter((p) => p.ends.length === 0)
      .map((p) => p.links.map(none));
  };
  const result = solveUniquely(solver, variables, cuts, deadline);
  return satSolveResult(result, initial, (vals) => {
    const byVariable = new Map(variables.map((v, i) => [v, vals[i]]));
    return { cells: initial.cells.slice(), edges: links.map((v) => (v >= 0 && byVariable.get(v) ? LINE : CROSS)), notes: initial.notes.slice() };
  });
}

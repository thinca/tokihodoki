import type { SolveResult } from "../../core/engine.ts";
import { Grid } from "../../core/grid.ts";
import { SatSolver, negative, positive, solveUniquely, type Literal } from "../../core/sat.ts";
import type { BoardState } from "../../core/types.ts";
import { apartConflicts, apartCuts, satSolveResult } from "../common.ts";
import { BLACK, CROSS, DOWN, LEFT, LINE, RIGHT, UP, WHITE, isLink, linkAt, stepFrom, type MasyuProblem } from "./model.ts";

/**
 * Solves ましゅ for the answer and the mistake check with the SAT solver, as Slitherlink is solved
 * on its cells, here on the corners of the cells: a variable per corner inside the board tells it
 * inside the loop, the corners on the border being outside, and a line crosses the side of two
 * cells where the inside meets the outside, so that lines always close. They form one loop when
 * the inside holds together, the outside reaches the border from everywhere, and no cell has four
 * lines. The two first would take too many clauses up front: solutions breaking them are ruled
 * out as they come.
 */
export function solveMasyu(problem: MasyuProblem, initial: BoardState, timeLimitMs: number): SolveResult {
  const deadline = performance.now() + timeLimitMs;
  const { grid, pearls } = problem;
  const corners = new Grid(grid.cols - 1, grid.rows - 1);
  const solver = new SatSolver();
  for (let k = 0; k < corners.cellCount; k++) solver.newVariable();
  /** The corner of the board as a cell of `corners`, or -1 on the border. */
  const cornerOf = (v: number) => {
    const { r, c } = grid.vertexPosition(v);
    return corners.cell(r - 1, c - 1);
  };
  const links = Array.from({ length: grid.edgeCount }, (_, e) => (isLink(grid, e) ? solver.newVariable() : -1));
  const line = (e: number): Literal => positive(links[e]);
  const none = (e: number): Literal => negative(links[e]);
  for (let e = 0; e < grid.edgeCount; e++) {
    if (links[e] < 0) continue;
    const [a, b] = grid.edgeVertices[e].map(cornerOf);
    const sides = [a, b].filter((k) => k >= 0);
    if (sides.length === 1) {
      solver.addClause([none(e), positive(sides[0])]);
      solver.addClause([line(e), negative(sides[0])]);
    } else {
      solver.addClause([none(e), positive(a), positive(b)]);
      solver.addClause([none(e), negative(a), negative(b)]);
      solver.addClause([line(e), positive(a), negative(b)]);
      solver.addClause([line(e), negative(a), positive(b)]);
    }
    if (initial.edges[e] === LINE) solver.addClause([line(e)]);
    if (initial.edges[e] === CROSS) solver.addClause([none(e)]);
  }
  const side = (c: number, s: number) => linkAt(grid, c, s);
  for (let c = 0; c < grid.cellCount; c++) {
    const own = [UP, DOWN, LEFT, RIGHT].map((s) => side(c, s));
    if (own.every((e) => e >= 0)) solver.addClause(own.map(none));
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
  const onBorder = (k: number) => corners.cellNeighbors[k].length < 4;
  const variables = links.filter((v) => v >= 0);
  const cuts = (value: (v: number) => boolean): Literal[][] => [
    ...apartCuts(corners, value, positive),
    ...apartCuts(corners, (k) => !value(k), negative, onBorder),
  ];
  const check = (value: (v: number) => number): Literal[][] => [
    ...apartConflicts(corners, value, positive),
    ...apartConflicts(corners, (k) => -value(k), negative, onBorder),
  ];
  const result = solveUniquely(solver, variables, cuts, deadline, check);
  return satSolveResult(result, initial, (values) => {
    const byVariable = new Map(variables.map((v, i) => [v, values[i]]));
    return {
      cells: initial.cells.slice(),
      edges: links.map((v) => (v < 0 ? CROSS : byVariable.get(v) ? LINE : CROSS)),
      notes: initial.notes.slice(),
    };
  });
}

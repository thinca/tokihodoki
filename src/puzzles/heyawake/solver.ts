import type { SolveResult } from "../../core/engine.ts";
import { SatSolver, addExactly, negative, positive, solveUniquely, type Literal } from "../../core/sat.ts";
import type { BoardState } from "../../core/types.ts";
import { BLACK, WHITE, type HeyawakeProblem } from "./model.ts";

/**
 * Solves Heyawake for the answer and the mistake check, which need the solution only, not a way a
 * player would follow, by putting the rules to a SAT solver, one variable per cell, numbered as the
 * cells, true for shaded. Connected unshaded cells would take too many clauses up front: each
 * solution with them apart is ruled out instead, until one keeps them together.
 */
export function solveHeyawake(problem: HeyawakeProblem, initial: BoardState, timeLimitMs: number): SolveResult {
  const deadline = performance.now() + timeLimitMs;
  const { grid, rooms, roomOf } = problem;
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
  for (const room of rooms) {
    if (room.clue >= 0) addExactly(solver, room.cells.map(positive), room.clue);
  }
  const lines = [
    ...Array.from({ length: grid.rows }, (_, r) => Array.from({ length: grid.cols }, (_, c) => grid.cell(r, c))),
    ...Array.from({ length: grid.cols }, (_, c) => Array.from({ length: grid.rows }, (_, r) => grid.cell(r, c))),
  ];
  for (const line of lines) {
    const borders = line.slice(0, -1).flatMap((c, i) => (roomOf[c] === roomOf[line[i + 1]] ? [] : [i]));
    for (let k = 0; k + 1 < borders.length; k++) {
      solver.addClause(line.slice(borders[k], borders[k + 1] + 2).map(positive));
    }
  }
  const result = solveUniquely(solver, cells, (shaded) => separated(problem, cells.map((c) => shaded(c))), deadline);
  const state = (values: boolean[]): BoardState => ({
    cells: values.map((black) => (black ? BLACK : WHITE)),
    edges: initial.edges.slice(),
    notes: initial.notes.slice(),
  });
  return { status: result.status, state: result.values && result.status !== "stuck" ? state(result.values) : initial, hypotheses: 0 };
}

/**
 * Clauses ruling out the unshaded cells falling apart as they do: for each group but the largest,
 * one of the shaded cells around it must be unshaded.
 */
function separated({ grid }: HeyawakeProblem, shaded: boolean[]): Literal[][] {
  const group = new Int32Array(grid.cellCount).fill(-1);
  const groups: number[][] = [];
  for (let start = 0; start < grid.cellCount; start++) {
    if (shaded[start] || group[start] >= 0) continue;
    const members = [start];
    group[start] = groups.length;
    for (let i = 0; i < members.length; i++) {
      for (const n of grid.cellNeighbors[members[i]]) {
        if (shaded[n] || group[n] >= 0) continue;
        group[n] = groups.length;
        members.push(n);
      }
    }
    groups.push(members);
  }
  if (groups.length <= 1) return [];
  const largest = groups.reduce((a, b) => (b.length > a.length ? b : a));
  return groups
    .filter((members) => members !== largest)
    .map((members) => [...new Set(members.flatMap((c) => grid.cellNeighbors[c].filter((n) => shaded[n])))].map(negative));
}

import type { SolveResult } from "../../core/engine.ts";
import { SatSolver, addCount, negative, positive, solveUniquely, type Literal } from "../../core/sat.ts";
import type { BoardState } from "../../core/types.ts";
import { apartConflicts, apartCuts, cellGroups, satSolveResult } from "../common.ts";
import { BLACK, WHITE, blocks2x2, hasClue, type NurikabeProblem } from "./model.ts";

/**
 * Solves Nurikabe for the answer and the mistake check with the SAT solver. A variable per cell
 * tells it shaded; each unshaded cell belongs to the island of one clue, through a variable per
 * cell and clue near enough to reach it, so that islands can be counted and kept apart. Variables
 * telling a cell is within d steps of its clue through its island keep each numbered island
 * together. Islands of "?" falling apart, and shaded cells falling apart, are ruled out as they
 * come, as they would take too many clauses up front.
 */
export function solveNurikabe(problem: NurikabeProblem, initial: BoardState, timeLimitMs: number): SolveResult {
  const deadline = performance.now() + timeLimitMs;
  const { grid, clues } = problem;
  const solver = new SatSolver();
  for (let c = 0; c < grid.cellCount; c++) solver.newVariable();
  const shaded = positive;
  const unshaded = negative;
  initial.cells.forEach((value, c) => {
    if (value === BLACK) solver.addClause([shaded(c)]);
    if (value === WHITE) solver.addClause([unshaded(c)]);
  });
  for (const block of blocks2x2(problem)) solver.addClause(block.map(unshaded));
  const clueCells = clues.flatMap((_, c) => (hasClue(problem, c) ? [c] : []));
  /** owners[c]: the clue cells whose island may take c, with the variable telling it does. */
  const owners = Array.from({ length: grid.cellCount }, () => new Map<number, number>());
  for (const k of clueCells) {
    const size = clues[k];
    const { r, c: col } = grid.cellPosition(k);
    for (let c = 0; c < grid.cellCount; c++) {
      const at = grid.cellPosition(c);
      if (size < 0 || c === k || Math.abs(at.r - r) + Math.abs(at.c - col) < size) owners[c].set(k, solver.newVariable());
    }
  }
  for (let c = 0; c < grid.cellCount; c++) {
    const mine = [...owners[c].values()];
    solver.addClause([shaded(c), ...mine.map(positive)]);
    for (const o of mine) solver.addClause([negative(o), unshaded(c)]);
    addCount(solver, mine.map(positive), 0, 1);
    if (hasClue(problem, c)) solver.addClause([positive(owners[c].get(c)!)]);
    for (const n of grid.cellNeighbors[c]) {
      for (const [k, o] of owners[c]) {
        const theirs = owners[n].get(k);
        solver.addClause([negative(o), shaded(n), ...(theirs === undefined ? [] : [positive(theirs)])]);
      }
    }
  }
  for (const k of clueCells) {
    if (clues[k] < 0) continue;
    const island = owners.flatMap((mine) => (mine.has(k) ? [positive(mine.get(k)!)] : []));
    addCount(solver, island, clues[k], clues[k]);
    keepTogether(problem, solver, owners, k);
  }
  const cells = Array.from({ length: grid.cellCount }, (_, c) => c);
  const cuts = (value: (v: number) => boolean): Literal[][] => {
    const isShaded = (c: number) => value(c);
    const strays = cellGroups(grid, (c) => !isShaded(c))
      .filter((island) => !island.some((c) => hasClue(problem, c)))
      .map((island) => {
        const around = [...new Set(island.flatMap((c) => grid.cellNeighbors[c].filter(isShaded)))];
        return [...island.map(shaded), ...around.map(unshaded)];
      });
    return [...strays, ...apartCuts(grid, isShaded, shaded)];
  };
  const result = solveUniquely(solver, cells, cuts, deadline, (value) => apartConflicts(grid, value, shaded));
  return satSolveResult(result, initial, (values) => ({
    cells: values.map((black) => (black ? BLACK : WHITE)),
    edges: initial.edges.slice(),
    notes: initial.notes.slice(),
  }));
}

/**
 * Adds clauses keeping the island of clue k together: each cell it takes is within as many steps
 * of k, through cells it takes, as the island has cells less one. A cell is not within fewer steps
 * than its distance from k, so those variables are left out.
 */
function keepTogether({ grid, clues }: NurikabeProblem, solver: SatSolver, owners: Map<number, number>[], k: number): void {
  const steps = clues[k] - 1;
  const { r, c: col } = grid.cellPosition(k);
  const distance = (c: number) => {
    const at = grid.cellPosition(c);
    return Math.abs(at.r - r) + Math.abs(at.c - col);
  };
  /** within[c][d - distance(c)]: c is within d steps of k. */
  const within = new Map<number, number[]>();
  for (let c = 0; c < grid.cellCount; c++) {
    if (c === k || !owners[c].has(k)) continue;
    within.set(c, Array.from({ length: steps - distance(c) + 1 }, () => solver.newVariable()));
  }
  /** The literal for "c is within d steps", true or false where it is known without a variable. */
  const withinLit = (c: number, d: number): Literal | boolean => {
    if (c === k) return true;
    const vars = within.get(c);
    return vars && d >= distance(c) ? positive(vars[d - distance(c)]) : false;
  };
  for (const [c, vars] of within) {
    const owned = positive(owners[c].get(k)!);
    solver.addClause([negative(owners[c].get(k)!), positive(vars[vars.length - 1])]);
    vars.forEach((v, i) => {
      const d = distance(c) + i;
      solver.addClause([negative(v), owned]);
      const via = [withinLit(c, d - 1), ...grid.cellNeighbors[c].map((n) => withinLit(n, d - 1))];
      if (via.includes(true)) return;
      solver.addClause([negative(v), ...via.filter((lit): lit is Literal => lit !== false)]);
    });
  }
}

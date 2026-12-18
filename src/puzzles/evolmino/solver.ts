import type { SolveResult } from "../../core/engine.ts";
import { SatSolver, addCount, negate, negative, positive, solveUniquely, type Literal } from "../../core/sat.ts";
import type { BoardState } from "../../core/types.ts";
import { satSolveResult } from "../common.ts";
import { EMPTY, MAY_EMPTY, MAY_SQUARE, SQUARE, blocksOf, type EvolminoProblem } from "./model.ts";

/**
 * Solves シンカミノ for the answer and the mistake check by putting the rules to a SAT solver.
 *
 * - A variable per cell, numbered as the cells, true for a square.
 * - Per arrow cell, which cells its block takes, among those it reaches without passing another
 *   arrow cell. A block takes the squares next to its cells, so that two arrow cells never share
 *   one.
 * - Along each arrow, the shape of the last block so far, relative to its arrow cell. Each block
 *   after the first holds that shape moved, by an offset chosen per arrow cell, and exactly one
 *   square more. Comparing each block with every earlier one would take clauses by the product of
 *   their sizes for every two arrow cells.
 *
 * A group of squares with no arrow cell may still be taken by a block apart from its arrow cell;
 * each solution with one is ruled out by that group, as it lies with the cells around it empty.
 */
export function solveEvolmino(problem: EvolminoProblem, initial: BoardState, timeLimitMs: number): SolveResult {
  const deadline = performance.now() + timeLimitMs;
  const { grid, shaded, given, arrows, arrowOf } = problem;
  const solver = new SatSolver();
  for (let c = 0; c < grid.cellCount; c++) solver.newVariable();
  const cells = Array.from({ length: grid.cellCount }, (_, c) => c);
  const sq = positive;
  const fresh = () => positive(solver.newVariable());
  const clause = (...lits: Literal[]) => solver.addClause(lits);
  const not = negate;

  for (const c of cells) {
    if (shaded[c] || initial.cells[c] === EMPTY) clause(not(sq(c)));
    else if (given[c] || initial.cells[c] === SQUARE) clause(sq(c));
  }
  for (const line of arrows) addCount(solver, line.map(sq), 2, line.length);

  const key = (dr: number, dc: number) => `${dr},${dc}`;
  const offsetOf = (from: number, to: number) => {
    const a = grid.cellPosition(from);
    const b = grid.cellPosition(to);
    return [b.r - a.r, b.c - a.c] as const;
  };
  const moved = (cell: number, dr: number, dc: number) => {
    const { r, c } = grid.cellPosition(cell);
    return grid.cell(r + dr, c + dc);
  };

  /** Per arrow cell, the cells its block may take, each with its variable. */
  const takes = new Map<number, Map<number, Literal>>();
  const takers: Literal[][] = cells.map(() => []);
  for (const line of arrows) {
    for (const anchor of line) {
      const reach = new Map<number, Literal>([[anchor, sq(anchor)]]);
      const todo = [anchor];
      while (todo.length > 0) {
        for (const m of grid.cellNeighbors[todo.pop()!]) {
          if (reach.has(m) || shaded[m] || arrowOf[m] >= 0) continue;
          reach.set(m, fresh());
          todo.push(m);
        }
      }
      takes.set(anchor, reach);
      for (const [x, lit] of reach) {
        takers[x].push(lit);
        if (x === anchor) continue;
        clause(not(lit), sq(x));
        clause(not(lit), sq(anchor));
      }
      for (const [x, lit] of reach) {
        for (const y of grid.cellNeighbors[x]) {
          if (shaded[y]) continue;
          const other = reach.get(y);
          clause(not(lit), not(sq(y)), ...(other === undefined ? [] : [other]));
        }
      }
    }
  }
  for (const c of cells) {
    if (shaded[c]) continue;
    clause(not(sq(c)), ...takers[c]);
    addCount(solver, takers[c], 0, 1);
    // Redundant, but it lets propagation see that a lone square off the arrows has no block.
    if (arrowOf[c] < 0) clause(not(sq(c)), ...grid.cellNeighbors[c].map(sq));
  }

  for (const line of arrows) {
    const universe = new Map<string, [number, number]>();
    for (const anchor of line) {
      for (const x of takes.get(anchor)!.keys()) {
        const [dr, dc] = offsetOf(anchor, x);
        universe.set(key(dr, dc), [dr, dc]);
      }
    }
    const shapeAt = (anchor: number, dr: number, dc: number): Literal | null => {
      const x = moved(anchor, dr, dc);
      return x < 0 ? null : (takes.get(anchor)!.get(x) ?? null);
    };
    let seen: Literal | null = null;
    let last: Map<string, Literal> | null = null;
    for (const anchor of line) {
      if (seen !== null && last !== null) evolve(anchor, seen, last);
      const nowSeen = fresh();
      clause(not(sq(anchor)), nowSeen);
      if (seen !== null) {
        clause(not(seen), nowSeen);
        clause(not(nowSeen), sq(anchor), seen);
      } else clause(not(nowSeen), sq(anchor));
      const now = new Map<string, Literal>();
      for (const [k, [dr, dc]] of universe) {
        const shape = shapeAt(anchor, dr, dc);
        const before = last?.get(k) ?? null;
        const lit = fresh();
        now.set(k, lit);
        if (shape !== null) {
          clause(not(sq(anchor)), not(shape), lit);
          clause(not(sq(anchor)), shape, not(lit));
        } else clause(not(sq(anchor)), not(lit));
        if (before !== null) {
          clause(sq(anchor), not(before), lit);
          clause(sq(anchor), before, not(lit));
        } else clause(sq(anchor), not(lit));
      }
      seen = nowSeen;
      last = now;
    }

    /** The block of the arrow cell, after an earlier one, as the last shape moved with one square more. */
    function evolve(anchor: number, seen: Literal, last: Map<string, Literal>) {
      const reach = takes.get(anchor)!;
      const on = fresh();
      clause(not(on), sq(anchor));
      clause(not(on), seen);
      clause(on, not(sq(anchor)), not(seen));
      const offsets = [...reach.keys()].map((x) => ({ x, lit: fresh(), offset: offsetOf(anchor, x) }));
      clause(not(on), ...offsets.map((o) => o.lit));
      addCount(solver, offsets.map((o) => o.lit), 0, 1);
      const extra = new Map([...reach.keys()].map((x) => [x, fresh()]));
      clause(not(on), ...extra.values());
      addCount(solver, [...extra.values()], 0, 1);
      for (const [x, lit] of extra) clause(not(lit), reach.get(x)!);
      for (const { lit: chosen, offset: [ur, uc] } of offsets) {
        // The earlier arrow cell lands on the cell of the offset, relative to this one.
        for (const [k, [dr, dc]] of universe) {
          const target = moved(anchor, dr + ur, dc + uc);
          const taken = target < 0 ? undefined : reach.get(target);
          clause(not(on), not(chosen), not(last.get(k)!), ...(taken === undefined ? [] : [taken]));
        }
        for (const [x, taken] of reach) {
          const [dr, dc] = offsetOf(anchor, x);
          const covered = last.get(key(dr - ur, dc - uc));
          clause(not(on), not(chosen), not(taken), ...(covered === undefined ? [] : [covered]), extra.get(x)!);
          if (covered !== undefined) clause(not(chosen), not(extra.get(x)!), not(covered));
        }
      }
    }
  }

  const cuts = (square: (v: number) => boolean): Literal[][] => {
    const masks = Uint8Array.from(cells, (c) => (square(c) ? MAY_SQUARE : MAY_EMPTY));
    const { blocks } = blocksOf(problem, masks);
    return blocks
      .filter((block) => block.anchors.length === 0)
      .map((block) => {
        const inside = new Set(block.cells);
        const around = new Set(block.cells.flatMap((c) => grid.cellNeighbors[c]).filter((m) => !inside.has(m) && !shaded[m]));
        return [...block.cells.map(negative), ...[...around].map(positive)];
      });
  };

  const result = solveUniquely(solver, cells, cuts, deadline);
  return satSolveResult(result, initial, (values) => ({
    cells: values.map((on) => (on ? SQUARE : EMPTY)),
    edges: initial.edges.slice(),
    notes: initial.notes.slice(),
  }));
}

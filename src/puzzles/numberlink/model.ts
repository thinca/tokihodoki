import type { BoardState, Problem } from "../../core/types.ts";
import { NumberlinkEngine } from "../../native/tokihodoki_engine.js";
import { pathsOf } from "../center-lines.ts";

export interface NumberlinkProblem extends Problem {
  /** Per cell: its number, -2 for "?", or -1 for none. */
  numbers: number[];
}

export interface Strand {
  cells: number[];
  links: number[];
  /** The cells the strand may still grow from: its ends that are not finished numbers. */
  ends: number[];
  /** The numbered cells on it. */
  numbered: number[];
  /** Whether it is closed on itself. */
  loop: boolean;
}

/**
 * The lines drawn as strands, with a number alone counted as a strand of one cell: each grows
 * from its open ends, which are the ends of its lines but numbered cells, already ended there.
 */
export function strandsOf(problem: NumberlinkProblem, state: BoardState): { strands: Strand[]; strandOf: number[]; degree: number[] } {
  const { grid, numbers } = problem;
  const { degree, pathOf, paths } = pathsOf(grid, state);
  const strands: Strand[] = paths.map((p) => {
    const numbered = p.cells.filter((c) => numbers[c] !== -1);
    const loop = p.ends.length === 0;
    return { cells: p.cells, links: p.links, ends: p.ends.filter((c) => numbers[c] === -1), numbered, loop };
  });
  const strandOf = pathOf.slice();
  for (let c = 0; c < grid.cellCount; c++) {
    if (numbers[c] === -1 || degree[c] > 0) continue;
    strandOf[c] = strands.length;
    strands.push({ cells: [c], links: [], ends: [c], numbered: [c], loop: false });
  }
  return { strands, strandOf, degree };
}

/** The number a strand joins, -1 if it holds none, or null if it holds two that differ. */
export function numberOf(problem: NumberlinkProblem, strand: Strand): number | null {
  const values = [...new Set(strand.numbered.map((c) => problem.numbers[c]).filter((v) => v !== -2))];
  if (values.length > 1) return null;
  return values[0] ?? -1;
}

const engines = new WeakMap<NumberlinkProblem, NumberlinkEngine>();

/** The compiled engine for the problem, made once. */
export function engineOf(problem: NumberlinkProblem): NumberlinkEngine {
  let engine = engines.get(problem);
  if (!engine) {
    engine = new NumberlinkEngine(problem.grid.cols, problem.grid.rows, Int32Array.from(problem.numbers));
    engines.set(problem, engine);
  }
  return engine;
}

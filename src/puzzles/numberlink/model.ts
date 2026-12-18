import type { BoardState, Problem } from "../../core/types.ts";
import { CROSS, DOWN, LEFT, RIGHT, UP, linkAt, pathsOf, stepFrom } from "../center-lines.ts";

export const SIDES = [UP, DOWN, LEFT, RIGHT];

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

/**
 * Whether the line may still go from the cell through the side: the link is open, and beyond it
 * a cell with no line yet, or an open end of another strand.
 */
export function openSide(problem: NumberlinkProblem, state: BoardState, cell: number, side: number, strands = strandsOf(problem, state)): boolean {
  const e = linkAt(problem.grid, cell, side);
  if (e < 0 || state.edges[e] === CROSS || state.edges[e] === 1) return false;
  const next = stepFrom(problem.grid, cell, side);
  const { strandOf, degree } = strands;
  if (problem.numbers[next] !== -1) return degree[next] === 0;
  return degree[next] === 0 || (degree[next] === 1 && strandOf[next] !== strandOf[cell]);
}

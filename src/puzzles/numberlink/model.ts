import type { BoardState, Change, Problem } from "../../core/types.ts";
import { NumberlinkEngine } from "../../native/tokihodoki_engine.js";
import { CROSS, UNKNOWN, pathsOf } from "../center-lines.ts";
import { listed } from "../common.ts";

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

/** The open ends beside an open end, or a number without a line, that lines from other numbers end at. */
export function endsApart(problem: NumberlinkProblem, state: BoardState, end: number): { cell: number; numbers: [number, number] }[] {
  const { strands, strandOf } = strandsOf(problem, state);
  return endsApartIn(problem, strands, strandOf, end);
}

function endsApartIn(problem: NumberlinkProblem, strands: Strand[], strandOf: number[], end: number): { cell: number; numbers: [number, number] }[] {
  const own = strands[strandOf[end]];
  const number = own && numberOf(problem, own);
  if (!own?.ends.includes(end) || own.numbered.length === 2 || number === null || number < 0) return [];
  return problem.grid.cellNeighbors[end].flatMap((cell) => {
    const other = strands[strandOf[cell]];
    const its = other && numberOf(problem, other);
    return other?.ends.includes(cell) && its !== null && its >= 0 && its !== number ? [{ cell, numbers: [number, its] as [number, number] }] : [];
  });
}

/** Crosses between the ends of lines from different numbers, which the hints that rest on them tell the reason of. */
export function crossesBetweenApart(problem: NumberlinkProblem, state: BoardState): Change[] {
  const { strands, strandOf } = strandsOf(problem, state);
  const links = new Set(strands.flatMap((s) => s.ends).flatMap((end) => endsApartIn(problem, strands, strandOf, end).map(({ cell }) => problem.grid.edgeBetween(end, cell))));
  return [...links].filter((e) => state.edges[e] === UNKNOWN).map((index) => ({ layer: "edges", index, value: CROSS }));
}

/** What going on from an end to the lines labeled would join, as 「B へ進むと 3 と 5 が」 for each number. */
export function joiningApart(apart: { numbers: [number, number] }[], label: (i: number) => string): string {
  const labels = new Map<string, string[]>();
  apart.forEach(({ numbers: [own, other] }, i) => {
    const joined = `${own} と ${other} が`;
    labels.set(joined, [...(labels.get(joined) ?? []), label(i)]);
  });
  const ways = (names: string[]) => (names.length === 1 ? `${names[0]} へ進むと` : `${listed(names)} の${names.length === 2 ? "どちら" : "どれ"}へ進んでも`);
  return [...labels].map(([joined, names]) => `${ways(names)} ${joined}`).join("、");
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

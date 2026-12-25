import { Grid, type Segment } from "../core/grid.ts";
import { negative, positive, type Literal, type SatSolver } from "../core/sat.ts";
import type { BoardState, Change, ContradictionCase, Highlight } from "../core/types.ts";
import { apartConflicts, apartCuts } from "./common.ts";

/** The values of the links of puzzles whose lines join the centers of cells side by side. */
export const UNKNOWN = 0;
export const LINE = 1;
export const CROSS = 2;

/** The four sides of a cell, in the order of `Grid.cellEdges`. */
export const UP = 0;
export const DOWN = 1;
export const LEFT = 2;
export const RIGHT = 3;
export const OPPOSITE = [DOWN, UP, RIGHT, LEFT];
export const DIRECTION_NAMES = ["上", "下", "左", "右"];

/**
 * Lines join the centers of cells side by side: each crosses the side between them, so the sides
 * of the cells hold the lines, and those on the border of the board hold none.
 */
export function isLink(grid: Grid, edge: number): boolean {
  return grid.edgeCells[edge].length === 2;
}

/** Per cell and side, the link through that side, or -1 on the border. */
export function linkAt(grid: Grid, cell: number, side: number): number {
  const edge = grid.cellEdges[cell][side];
  return isLink(grid, edge) ? edge : -1;
}

/** The cell beyond the side, or -1. */
export function stepFrom(grid: Grid, cell: number, side: number): number {
  const { r, c } = grid.cellPosition(cell);
  const [dr, dc] = [
    [-1, 0],
    [1, 0],
    [0, -1],
    [0, 1],
  ][side];
  return grid.cell(r + dr, c + dc);
}

export function linkSegment(grid: Grid, edge: number): Segment {
  const [a, b] = grid.edgeCells[edge];
  const pa = grid.cellPosition(a);
  const pb = grid.cellPosition(b);
  return [pa.c + 0.5, pa.r + 0.5, pb.c + 0.5, pb.r + 0.5];
}

/** Crosses on the links left of the cells the line has passed: through both its sides, or as many as `sides` tells. */
export function crossesAroundPassed(grid: Grid, state: BoardState, sides: (cell: number) => number = () => 2): Change[] {
  const links = new Set<number>();
  for (let c = 0; c < grid.cellCount; c++) {
    const around = grid.cellEdges[c].filter((e) => isLink(grid, e));
    if (around.filter((e) => state.edges[e] === LINE).length < sides(c)) continue;
    for (const e of around) if (state.edges[e] === UNKNOWN) links.add(e);
  }
  return [...links].map((index) => ({ layer: "edges", index, value: CROSS }));
}

export interface Paths {
  /** Per cell, the lines through its sides. */
  degree: number[];
  /** Per cell with lines, the id of the path or loop it is on, else -1. */
  pathOf: number[];
  /** Per path: its cells, its two ends (none for a loop) and its links. */
  paths: { cells: number[]; ends: number[]; links: number[] }[];
}

/** The lines drawn, as paths and loops. */
export function pathsOf(grid: Grid, state: BoardState): Paths {
  const degree = new Array<number>(grid.cellCount).fill(0);
  for (let e = 0; e < grid.edgeCount; e++) {
    if (state.edges[e] !== LINE || !isLink(grid, e)) continue;
    for (const c of grid.edgeCells[e]) degree[c]++;
  }
  const pathOf = new Array<number>(grid.cellCount).fill(-1);
  const paths: Paths["paths"] = [];
  for (let s = 0; s < grid.cellCount; s++) {
    if (degree[s] === 0 || pathOf[s] >= 0) continue;
    const id = paths.length;
    const cells = [s];
    const links = new Set<number>();
    pathOf[s] = id;
    for (let k = 0; k < cells.length; k++) {
      for (const e of grid.cellEdges[cells[k]]) {
        if (state.edges[e] !== LINE || !isLink(grid, e)) continue;
        links.add(e);
        for (const m of grid.edgeCells[e]) {
          if (pathOf[m] < 0) {
            pathOf[m] = id;
            cells.push(m);
          }
        }
      }
    }
    paths.push({ cells, ends: cells.filter((c) => degree[c] === 1), links: [...links] });
  }
  return { degree, pathOf, paths };
}

/**
 * The loop for the SAT solver, as Slitherlink is solved on its cells, here on the corners of the
 * cells: a variable per corner inside the board tells it inside the loop, the corners on the
 * border being outside, and a line crosses the side of two cells where the inside meets the
 * outside, so that lines always close. They form one loop when the inside holds together, the
 * outside reaches the border from everywhere, and no cell has four lines; the two first would
 * take too many clauses up front, so `cuts` and `conflicts` rule out what breaks them as it comes.
 */
export function centerLoop(solver: SatSolver, grid: Grid, initial: BoardState) {
  const corners = new Grid(grid.cols - 1, grid.rows - 1);
  const insideOf = Array.from({ length: corners.cellCount }, () => solver.newVariable());
  const cornerOf = (v: number) => {
    const { r, c } = grid.vertexPosition(v);
    return corners.cell(r - 1, c - 1);
  };
  const links = Array.from({ length: grid.edgeCount }, (_, e) => (isLink(grid, e) ? solver.newVariable() : -1));
  const line = (e: number): Literal => positive(links[e]);
  const none = (e: number): Literal => negative(links[e]);
  for (let e = 0; e < grid.edgeCount; e++) {
    if (links[e] < 0) continue;
    const [a, b] = grid.edgeVertices[e].map(cornerOf).map((k) => (k < 0 ? -1 : insideOf[k]));
    const sides = [a, b].filter((v) => v >= 0);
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
  for (let c = 0; c < grid.cellCount; c++) {
    const own = grid.cellEdges[c].filter((e) => links[e] >= 0);
    if (own.length === 4) solver.addClause(own.map(none));
  }
  solver.addClause(insideOf.map(positive));
  const onBorder = (k: number) => corners.cellNeighbors[k].length < 4;
  const inside = (k: number) => positive(insideOf[k]);
  const outside = (k: number) => negative(insideOf[k]);
  return {
    links,
    line,
    none,
    cuts: (value: (v: number) => boolean): Literal[][] => [
      ...apartCuts(corners, (k) => value(insideOf[k]), inside),
      ...apartCuts(corners, (k) => !value(insideOf[k]), outside, onBorder),
    ],
    conflicts: (value: (v: number) => number): Literal[][] => [
      ...apartConflicts(corners, (k) => value(insideOf[k]), inside),
      ...apartConflicts(corners, (k) => -value(insideOf[k]), outside, onBorder),
    ],
    /** The board of the links of a solution. */
    edges: (value: (v: number) => boolean) => links.map((v) => (v < 0 || !value(v) ? CROSS : LINE)),
  };
}

/** The ways of a line breaking a rule, as `Compared` of wasm/src/engine.rs tells them, on the board one after another. */
export function brokenWays(ways: number[][], messages: string[], closedEarly: number): ContradictionCase[] {
  return ways.map(([rule, count, ...rest]) => {
    const marks = rest.slice(count);
    return {
      changes: marks.flatMap((index, i): Change[] => (i % 2 === 0 ? [{ layer: "edges", index, value: marks[i + 1] }] : [])),
      message: messages[rule],
      highlights: rest.slice(0, count).map((index): Highlight => ({ kind: rule === closedEarly ? "edge" : "cell", index, role: "error" })),
    };
  });
}

/** What is left once the ways of a line breaking a rule are dropped, after what counts them. */
export function waysLeft(ways: number, broken: number, noun: string): string {
  const kept = ways - broken;
  return kept === 1 ? `${broken} 通りはルールに反するので、残る${noun}は 1 通りだけです` : `${broken} 通りはルールに反します。残る ${kept} 通りでは、${kept === 2 ? "どちら" : "どれ"}でも ? は同じになります`;
}

import type { Grid } from "../../core/grid.ts";
import type { Problem } from "../../core/types.ts";
import { EvolminoEngine } from "../../native/tokihodoki_engine.js";

export const UNKNOWN = 0;
export const SQUARE = 1;
export const EMPTY = 2;

/** What a cell may still be, as bits: the analysis of `scripts/discovery/` shares these. */
export const MAY_EMPTY = 1;
export const MAY_SQUARE = 2;

export interface EvolminoProblem extends Problem {
  /** Per cell: shaded, where no square may go. */
  shaded: boolean[];
  /** Per cell: a square given. */
  given: boolean[];
  /** The cells of each arrow, from its start to its end. */
  arrows: number[][];
  /** Per cell: the arrow it is on, or -1. */
  arrowOf: number[];
  /** Per cell: its place along its arrow, from 0 at the start, or -1. */
  position: number[];
}

export function createEvolminoProblem(grid: Grid, shaded: boolean[], given: boolean[], arrows: number[][]): EvolminoProblem {
  const arrowOf = new Array<number>(grid.cellCount).fill(-1);
  const position = new Array<number>(grid.cellCount).fill(-1);
  arrows.forEach((cells, a) =>
    cells.forEach((c, i) => {
      arrowOf[c] = a;
      position[c] = i;
    }),
  );
  return { grid, shaded, given, arrows, arrowOf, position };
}

/**
 * pzprjs evolmino: the cells in threes as digits in base 27 (each 1 shaded, 2 a square), then the
 * arrows as the borders they cross, first those pointing up or left, then down or right, each a
 * run of base-36 gaps between them.
 */
export function decodeEvolmino(grid: Grid, body: string): EvolminoProblem {
  const { cellCount } = grid;
  const shaded = new Array<boolean>(cellCount).fill(false);
  const given = new Array<boolean>(cellCount).fill(false);
  let i = 0;
  for (let c = 0; c < cellCount; c += 3, i++) {
    const v = parseInt(body[i] ?? "0", 27);
    [Math.floor(v / 9), Math.floor(v / 3) % 3, v % 3].forEach((value, k) => {
      if (c + k >= cellCount) return;
      if (value === 1) shaded[c + k] = true;
      if (value === 2) given[c + k] = true;
    });
  }
  const borders = borderCells(grid);
  const next = new Array<number>(cellCount).fill(-1);
  const prev = new Array<number>(cellCount).fill(-1);
  for (const towardsFirst of [true, false]) {
    let id = 0;
    for (; i < body.length; i++) {
      const ch = body[i];
      if (ch === "z") id += 35;
      else {
        id += parseInt(ch, 36);
        if (id < borders.length) {
          const [a, b] = borders[id];
          const [from, to] = towardsFirst ? [b, a] : [a, b];
          if (next[from] >= 0 || prev[to] >= 0) throw new Error("枝分かれや合流のある矢印があります。");
          next[from] = to;
          prev[to] = from;
        }
        id++;
      }
      if (id >= borders.length) {
        i++;
        break;
      }
    }
  }
  const arrows: number[][] = [];
  for (let c = 0; c < cellCount; c++) {
    if (prev[c] >= 0 || next[c] < 0) continue;
    const cells = [c];
    while (next[cells[cells.length - 1]] >= 0) cells.push(next[cells[cells.length - 1]]);
    arrows.push(cells);
  }
  return createEvolminoProblem(grid, shaded, given, arrows);
}

export function encodeEvolmino(problem: EvolminoProblem): string {
  const { grid, shaded, given, arrows } = problem;
  let body = "";
  for (let c = 0; c < grid.cellCount; c += 3) {
    let v = 0;
    for (let k = 0; k < 3; k++) v = v * 3 + (c + k < grid.cellCount ? (shaded[c + k] ? 1 : given[c + k] ? 2 : 0) : 0);
    body += v.toString(27);
  }
  const borders = borderCells(grid);
  const index = new Map(borders.map(([a, b], id) => [`${a},${b}`, id]));
  const towardsFirst = new Array<boolean>(borders.length).fill(false);
  const towardsSecond = new Array<boolean>(borders.length).fill(false);
  for (const cells of arrows) {
    for (let k = 0; k + 1 < cells.length; k++) {
      const [from, to] = [cells[k], cells[k + 1]];
      if (from < to) towardsSecond[index.get(`${from},${to}`)!] = true;
      else towardsFirst[index.get(`${to},${from}`)!] = true;
    }
  }
  for (const marked of [towardsFirst, towardsSecond]) {
    let gap = 0;
    for (const on of marked) {
      if (!on) {
        gap++;
        continue;
      }
      while (gap >= 35) {
        body += "z";
        gap -= 35;
      }
      body += gap.toString(36);
      gap = 0;
    }
    // Skipping past the last border ends the run.
    while (gap >= 35) {
      body += "z";
      gap -= 35;
    }
    if (gap > 0) body += gap.toString(36);
  }
  return body;
}

/** The two cells of each border inside the grid, in the order of pzprjs: vertical borders first, then horizontal ones. */
function borderCells(grid: Grid): [number, number][] {
  const { rows, cols } = grid;
  const borders: [number, number][] = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c + 1 < cols; c++) borders.push([grid.cell(r, c), grid.cell(r, c + 1)]);
  for (let r = 0; r + 1 < rows; r++) for (let c = 0; c < cols; c++) borders.push([grid.cell(r, c), grid.cell(r + 1, c)]);
  return borders;
}

export interface Block {
  cells: number[];
  /** Its cells on arrows. */
  anchors: number[];
  /** Whether no cell around it may become a square, so that it is whole. */
  closed: boolean;
}

/** The squares in blocks, and per cell the block it is in, or -1. */
export function blocksOf(problem: EvolminoProblem, masks: Uint8Array): { blocks: Block[]; blockOf: Int32Array } {
  const { grid, arrowOf } = problem;
  const blockOf = new Int32Array(grid.cellCount).fill(-1);
  const blocks: Block[] = [];
  for (let s = 0; s < grid.cellCount; s++) {
    if (masks[s] !== MAY_SQUARE || blockOf[s] >= 0) continue;
    const cells = [s];
    blockOf[s] = blocks.length;
    let closed = true;
    for (let k = 0; k < cells.length; k++) {
      for (const m of grid.cellNeighbors[cells[k]]) {
        if (masks[m] === MAY_SQUARE) {
          if (blockOf[m] < 0) {
            blockOf[m] = blocks.length;
            cells.push(m);
          }
        } else if (masks[m] & MAY_SQUARE) closed = false;
      }
    }
    blocks.push({ cells, anchors: cells.filter((c) => arrowOf[c] >= 0), closed });
  }
  return { blocks, blockOf };
}

/** The shape of the cells wherever they lie, as a key. */
export function shapeKey(grid: Grid, cells: readonly number[]): string {
  if (cells.length === 0) return "";
  const at = cells.map((c) => grid.cellPosition(c));
  const top = Math.min(...at.map(({ r }) => r));
  const left = Math.min(...at.map(({ c }) => c));
  return at
    .map(({ r, c }) => (r - top) * 64 + (c - left))
    .sort((a, b) => a - b)
    .join(",");
}

/** Whether the second block is the first moved, with a square added. */
export function evolvesTo(grid: Grid, first: readonly number[], second: readonly number[]): boolean {
  if (second.length !== first.length + 1) return false;
  const key = shapeKey(grid, first);
  return second.some((y) => shapeKey(grid, second.filter((c) => c !== y)) === key);
}

/** The cells in one piece among those given, from the first. */
export function connected(grid: Grid, cells: readonly number[]): boolean {
  if (cells.length === 0) return true;
  const inside = new Set(cells);
  const seen = new Set([cells[0]]);
  const todo = [cells[0]];
  while (todo.length > 0) {
    for (const m of grid.cellNeighbors[todo.pop()!]) {
      if (inside.has(m) && !seen.has(m)) {
        seen.add(m);
        todo.push(m);
      }
    }
  }
  return seen.size === cells.length;
}

const engines = new WeakMap<EvolminoProblem, EvolminoEngine>();

/** The compiled engine for the problem, made once. */
export function engineOf(problem: EvolminoProblem): EvolminoEngine {
  let engine = engines.get(problem);
  if (!engine) {
    const cells = Int32Array.from(problem.shaded, (s, c) => (s ? 1 : problem.given[c] ? 2 : 0));
    const arrows = Int32Array.from(problem.arrows.flatMap((cells) => [cells.length, ...cells]));
    engine = new EvolminoEngine(problem.grid.cols, problem.grid.rows, cells, arrows);
    engines.set(problem, engine);
  }
  return engine;
}

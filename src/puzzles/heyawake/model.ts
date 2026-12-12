import type { Grid } from "../../core/grid.ts";
import { decodeBorder, decodeNumber16, encodeBorder, encodeNumber16, type Borders } from "../../core/pzpr-url.ts";
import type { BoardState, Problem } from "../../core/types.ts";
import { HeyawakeEngine } from "../../native/tokihodoki_engine.js";

export const UNKNOWN = 0;
export const BLACK = 1;
export const WHITE = 2;

export interface Room {
  cells: number[];
  /** -1: no clue, -2: "?", otherwise the number of shaded cells. */
  clue: number;
  /** Cell where the clue is drawn. */
  top: number;
}

export interface HeyawakeProblem extends Problem {
  rooms: Room[];
  roomOf: number[];
  /** Grid edges lying on room borders. */
  borderEdges: Set<number>;
}

export function createHeyawakeProblem(grid: Grid, borderEdges: Set<number>, clues: number[] | null): HeyawakeProblem {
  const roomOf = new Array<number>(grid.cellCount).fill(-1);
  const rooms: Room[] = [];
  for (let start = 0; start < grid.cellCount; start++) {
    if (roomOf[start] >= 0) continue;
    const id = rooms.length;
    const cells: number[] = [];
    const stack = [start];
    roomOf[start] = id;
    while (stack.length > 0) {
      const cell = stack.pop()!;
      cells.push(cell);
      for (const n of grid.cellNeighbors[cell]) {
        if (roomOf[n] < 0 && !borderEdges.has(grid.edgeBetween(cell, n))) {
          roomOf[n] = id;
          stack.push(n);
        }
      }
    }
    cells.sort((a, b) => a - b);
    rooms.push({ cells, clue: clues?.[id] ?? -1, top: topCell(grid, cells) });
  }
  return { grid, rooms, roomOf, borderEdges };
}

/** Same rule as pzprjs: the leftmost cell, then the topmost among them. */
function topCell(grid: Grid, cells: number[]): number {
  return cells.reduce((best, cell) => {
    const a = grid.cellPosition(cell);
    const b = grid.cellPosition(best);
    return a.c < b.c || (a.c === b.c && a.r < b.r) ? cell : best;
  });
}

export function decodeHeyawake(grid: Grid, body: string): HeyawakeProblem {
  const { vertical, horizontal, rest } = decodeBorder(body, grid.cols, grid.rows);
  const borderEdges = new Set<number>();
  vertical.forEach((on, i) => {
    if (on) borderEdges.add(grid.vEdge(Math.floor(i / (grid.cols - 1)), (i % (grid.cols - 1)) + 1));
  });
  horizontal.forEach((on, i) => {
    if (on) borderEdges.add(grid.hEdge(Math.floor(i / grid.cols) + 1, i % grid.cols));
  });
  const problem = createHeyawakeProblem(grid, borderEdges, null);
  const clues = decodeNumber16(rest, problem.rooms.length);
  problem.rooms.forEach((room, i) => (room.clue = clues[i]));
  return problem;
}

export function encodeHeyawake(problem: HeyawakeProblem): string {
  const { grid, borderEdges } = problem;
  const borders: Borders = { vertical: [], horizontal: [] };
  for (let r = 0; r < grid.rows; r++) {
    for (let c = 1; c < grid.cols; c++) borders.vertical.push(borderEdges.has(grid.vEdge(r, c)));
  }
  for (let r = 1; r < grid.rows; r++) {
    for (let c = 0; c < grid.cols; c++) borders.horizontal.push(borderEdges.has(grid.hEdge(r, c)));
  }
  return encodeBorder(borders) + encodeNumber16(problem.rooms.map((room) => room.clue));
}

export function countIn(state: BoardState, cells: readonly number[], value: number): number {
  let n = 0;
  for (const c of cells) if (state.cells[c] === value) n++;
  return n;
}

/**
 * The run of white cells through `cell` along one axis, assuming `cell` itself is white,
 * and the number of room borders it crosses.
 */
export function whiteRun(problem: HeyawakeProblem, state: BoardState, cell: number, horizontal: boolean): { cells: number[]; borders: number } {
  const { grid } = problem;
  const { r, c } = grid.cellPosition(cell);
  const cells = [cell];
  let borders = 0;
  for (const dir of [-1, 1]) {
    let prev = cell;
    for (let k = 1; ; k++) {
      const next = horizontal ? grid.cell(r, c + dir * k) : grid.cell(r + dir * k, c);
      if (next < 0 || state.cells[next] !== WHITE) break;
      if (problem.borderEdges.has(grid.edgeBetween(prev, next))) borders++;
      cells.push(next);
      prev = next;
    }
  }
  return { cells, borders };
}

/** Whether all white cells stay connected through non-black cells when `blocked` is also black. */
export function whitesConnected(problem: HeyawakeProblem, state: BoardState, blocked = -1): boolean {
  const { grid } = problem;
  let start = -1;
  let whites = 0;
  for (let c = 0; c < grid.cellCount; c++) {
    if (state.cells[c] === WHITE && c !== blocked) {
      whites++;
      if (start < 0) start = c;
    }
  }
  if (start < 0) return true;
  const seen = new Uint8Array(grid.cellCount);
  seen[start] = 1;
  const stack = [start];
  let reached = 0;
  while (stack.length > 0) {
    const cell = stack.pop()!;
    if (state.cells[cell] === WHITE) reached++;
    for (const n of grid.cellNeighbors[cell]) {
      if (seen[n] || n === blocked || state.cells[n] === BLACK) continue;
      seen[n] = 1;
      stack.push(n);
    }
  }
  return reached === whites;
}

const engines = new WeakMap<HeyawakeProblem, HeyawakeEngine>();

/** The compiled engine for the problem, made once. */
export function engineOf(problem: HeyawakeProblem): HeyawakeEngine {
  let engine = engines.get(problem);
  if (!engine) {
    const { grid, rooms, roomOf, borderEdges } = problem;
    engine = new HeyawakeEngine(grid.cols, grid.rows, Int32Array.from(roomOf), Int32Array.from(rooms.map((room) => room.clue)), Int32Array.from(borderEdges));
    engines.set(problem, engine);
  }
  return engine;
}

import type { Grid } from "../../core/grid.ts";
import type { BoardState, Problem } from "../../core/types.ts";

export const UNKNOWN = 0;
export const BORDER = 1;
/** Marked as having no border. */
export const OPEN = 2;

/** -1 for no clue, -2 for "?" (a rectangle of any size), otherwise the size of the rectangle. */
export interface ShikakuProblem extends Problem {
  clues: number[];
}

export interface Rect {
  top: number;
  left: number;
  height: number;
  width: number;
  cells: number[];
}

export function clueCells(problem: ShikakuProblem): number[] {
  return problem.clues.flatMap((k, c) => (k === -1 ? [] : [c]));
}

/** Edges inside the board: those between two cells. */
export function isInner(grid: Grid, edge: number): boolean {
  return grid.edgeCells[edge].length === 2;
}

function rectOf(grid: Grid, top: number, left: number, height: number, width: number): Rect {
  const cells: number[] = [];
  for (let r = top; r < top + height; r++) for (let c = left; c < left + width; c++) cells.push(grid.cell(r, c));
  return { top, left, height, width, cells };
}

/** Edges between two cells of the rectangle, and those between one of them and a cell outside. */
export function edgesOf(grid: Grid, rect: Rect): { inside: number[]; boundary: number[] } {
  const member = new Set(rect.cells);
  const inside = new Set<number>();
  const boundary = new Set<number>();
  for (const c of rect.cells) {
    for (const e of grid.cellEdges[c]) {
      if (!isInner(grid, e)) continue;
      if (grid.edgeCells[e].every((x) => member.has(x))) inside.add(e);
      else boundary.add(e);
    }
  }
  return { inside: [...inside], boundary: [...boundary] };
}

/**
 * The rectangles the clue at `cell` may cover: of its size, holding no other clue, with no border
 * decided inside nor an edge without one decided around.
 */
export function rectsOf(problem: ShikakuProblem, state: BoardState, cell: number): Rect[] {
  const { grid, clues } = problem;
  const { r, c } = grid.cellPosition(cell);
  const size = clues[cell];
  const shapes: [number, number][] = [];
  for (let h = 1; h <= grid.rows; h++) {
    for (let w = 1; w <= grid.cols; w++) if (size < 0 ? true : h * w === size) shapes.push([h, w]);
  }
  const rects: Rect[] = [];
  for (const [h, w] of shapes) {
    for (let top = Math.max(0, r - h + 1); top <= r && top + h <= grid.rows; top++) {
      for (let left = Math.max(0, c - w + 1); left <= c && left + w <= grid.cols; left++) {
        const rect = rectOf(grid, top, left, h, w);
        if (rect.cells.some((x) => x !== cell && clues[x] !== -1)) continue;
        const { inside, boundary } = edgesOf(grid, rect);
        if (inside.some((e) => state.edges[e] === BORDER) || boundary.some((e) => state.edges[e] === OPEN)) continue;
        rects.push(rect);
      }
    }
  }
  return rects;
}

/**
 * The rectangles of every clue, narrowed down until nothing changes: a cell every rectangle of a
 * clue covers is that clue's, so no other clue's rectangle may cover it; and a cell only one
 * clue's rectangles cover must be covered by the one of that clue.
 */
export function allRects(problem: ShikakuProblem, state: BoardState): Map<number, Rect[]> {
  const rects = new Map(clueCells(problem).map((k) => [k, rectsOf(problem, state, k)]));
  for (let changed = true; changed; ) {
    changed = false;
    const sure = new Map<number, number>();
    for (const [k, list] of rects) for (const x of common(list)) sure.set(x, k);
    const owners = coverers(problem, rects);
    for (const [k, list] of rects) {
      const mine = owners.flatMap((o, x) => (o.length === 1 && o[0] === k ? [x] : []));
      const kept = list.filter((rect) => rect.cells.every((x) => (sure.get(x) ?? k) === k) && mine.every((x) => rect.cells.includes(x)));
      if (kept.length !== list.length) {
        rects.set(k, kept);
        changed = true;
      }
    }
  }
  return rects;
}

/** Cells every one of the rectangles covers. */
export function common(rects: Rect[]): number[] {
  if (rects.length === 0) return [];
  return rects[0].cells.filter((x) => rects.every((r) => r.cells.includes(x)));
}

/** Per cell, the clues some rectangle of which covers it. */
export function coverers(problem: ShikakuProblem, rects: Map<number, Rect[]>): number[][] {
  const owners: number[][] = Array.from({ length: problem.grid.cellCount }, () => []);
  for (const [k, list] of rects) {
    const seen = new Set<number>();
    for (const rect of list) for (const x of rect.cells) seen.add(x);
    for (const x of seen) owners[x].push(k);
  }
  return owners;
}

/** Cells joined through edges without a border: the regions the borders drawn so far make. */
export function regions(problem: ShikakuProblem, state: BoardState): number[][] {
  const { grid } = problem;
  const seen = new Array<boolean>(grid.cellCount).fill(false);
  const result: number[][] = [];
  for (let start = 0; start < grid.cellCount; start++) {
    if (seen[start]) continue;
    const cells = [start];
    seen[start] = true;
    for (let i = 0; i < cells.length; i++) {
      for (const e of grid.cellEdges[cells[i]]) {
        if (!isInner(grid, e) || state.edges[e] === BORDER) continue;
        const next = grid.edgeCells[e].find((x) => x !== cells[i])!;
        if (seen[next]) continue;
        seen[next] = true;
        cells.push(next);
      }
    }
    result.push(cells);
  }
  return result;
}

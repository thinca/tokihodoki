import type { Grid } from "../../src/core/grid.ts";

const WHITE_BIT = 1;
const BLACK_BIT = 2;

/**
 * A room with a number of black cells as a step's form knows it, by how many black cells it still
 * needs against what its undecided cells can hold apart: none, all of them, the most they can
 * hold, or else fewer, where the shapes of the undecided cells tell where they may go ("o" marks
 * the cell the step decides).
 */
export function roomLabelOn(grid: Grid, cells: number[], clue: number, masks: Uint8Array, target: number): string {
  const need = clue - cells.filter((c) => masks[c] === BLACK_BIT).length;
  const open = cells.filter((c) => masks[c] === (WHITE_BIT | BLACK_BIT));
  if (need === 0) return "room needing none";
  if (need === open.length) return "room needing all left";
  if (need === mostApart(grid, open)) return "room needing the most it holds";
  return `room needing ${need} in ${piecesOf(grid, open)
    .map((piece) => drawing(grid, piece, target))
    .sort()
    .join(" ")}`;
}

function piecesOf(grid: Grid, cells: number[]): number[][] {
  const left = new Set(cells);
  const pieces: number[][] = [];
  for (const start of cells) {
    if (!left.has(start)) continue;
    left.delete(start);
    const piece = [start];
    for (let i = 0; i < piece.length; i++) {
      for (const n of grid.cellNeighbors[piece[i]]) {
        if (!left.has(n)) continue;
        left.delete(n);
        piece.push(n);
      }
    }
    pieces.push(piece);
  }
  return pieces;
}

/** The cells drawn in rows joined by "/", the same however turned or flipped. */
function drawing(grid: Grid, cells: number[], target: number): string {
  const points = cells.map((cell) => ({ ...grid.cellPosition(cell), mark: cell === target ? "o" : "#" }));
  let best: string | null = null;
  for (let t = 0; t < 8; t++) {
    const moved = points.map(({ r, c, mark }) => {
      const [a, b] = t & 4 ? [c, r] : [r, c];
      return { r: t & 1 ? -a : a, c: t & 2 ? -b : b, mark };
    });
    const top = Math.min(...moved.map((p) => p.r));
    const left = Math.min(...moved.map((p) => p.c));
    const rows = Math.max(...moved.map((p) => p.r)) - top + 1;
    const cols = Math.max(...moved.map((p) => p.c)) - left + 1;
    const board = Array.from({ length: rows }, () => Array<string>(cols).fill("."));
    for (const { r, c, mark } of moved) board[r - top][c - left] = mark;
    const drawn = board.map((row) => row.join("")).join("/");
    if (best === null || drawn < best) best = drawn;
  }
  return best!;
}

/**
 * The most cells that can be taken with no two side by side: as the cells of a grid split into two
 * colors like a checkerboard, it is the count less the largest matching of neighbors (König).
 */
function mostApart(grid: Grid, cells: number[]): number {
  const inSet = new Set(cells);
  const even = cells.filter((cell) => {
    const { r, c } = grid.cellPosition(cell);
    return (r + c) % 2 === 0;
  });
  const partner = new Map<number, number>();
  const augment = (cell: number, seen: Set<number>): boolean => {
    for (const n of grid.cellNeighbors[cell]) {
      if (!inSet.has(n) || seen.has(n)) continue;
      seen.add(n);
      const other = partner.get(n);
      if (other === undefined || augment(other, seen)) {
        partner.set(n, cell);
        return true;
      }
    }
    return false;
  };
  let matched = 0;
  for (const cell of even) if (augment(cell, new Set())) matched++;
  return cells.length - matched;
}

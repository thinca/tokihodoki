import type { BoardState, Contradiction, Highlight } from "../../core/types.ts";
import { CROSS, DOWN, LEFT, LINE, RIGHT, UP, linkAt, pathsOf, stepFrom } from "../center-lines.ts";
import { cellHighlights } from "../common.ts";
import { BLACK, WHITE, cellsSeen, onLoop, type YajilinProblem } from "./model.ts";

const SIDES = [UP, DOWN, LEFT, RIGHT];

/** Whether the loop may still go from the cell through the side. */
export function openSide(problem: YajilinProblem, state: BoardState, cell: number, side: number): boolean {
  const e = linkAt(problem.grid, cell, side);
  if (e < 0 || state.edges[e] === CROSS) return false;
  const next = stepFrom(problem.grid, cell, side);
  return problem.clues[next] === null && state.cells[next] !== BLACK;
}

/** Whether the cell may still be black: no clue, no line, not marked white, no black beside it. */
export function mayBeBlack(problem: YajilinProblem, state: BoardState, cell: number): boolean {
  if (problem.clues[cell] !== null || state.cells[cell] === WHITE || onLoop(problem, state, cell)) return false;
  return state.cells[cell] === BLACK || problem.grid.cellNeighbors[cell].every((n) => state.cells[n] !== BLACK);
}

/** The fewest and the most black cells the clue may still see. */
export function blackBounds(problem: YajilinProblem, state: BoardState, cells: number[]): { least: number; most: number } {
  let least = 0;
  let most = 0;
  let previous = false;
  for (const c of cells) {
    if (state.cells[c] === BLACK) {
      least++;
      most++;
      previous = true;
      continue;
    }
    const next = cells[cells.indexOf(c) + 1];
    const can: boolean = !previous && mayBeBlack(problem, state, c) && !(next !== undefined && state.cells[next] === BLACK);
    if (can) most++;
    previous = can;
  }
  return { least, most };
}

/** A rule the board surely breaks, with where. */
export function brokenRule(problem: YajilinProblem, state: BoardState): Contradiction | null {
  const { grid, clues } = problem;
  const at = (cells: number[]): Highlight[] => cellHighlights(cells, "error");
  const { degree, paths } = pathsOf(grid, state);
  for (let c = 0; c < grid.cellCount; c++) {
    if (state.cells[c] === BLACK) {
      const n = grid.cellNeighbors[c].find((m) => state.cells[m] === BLACK);
      if (n !== undefined) return { message: "黒マスが隣り合っています。", highlights: at([c, n]) };
      continue;
    }
    if (clues[c] !== null) {
      const clue = clues[c]!;
      if (clue.direction < 0 || clue.count < 0) continue;
      const { least, most } = blackBounds(problem, state, cellsSeen(grid, c, clue.direction));
      if (least > clue.count) return { message: "矢印の先の黒マスが数字より多くなっています。", highlights: at([c]) };
      if (most < clue.count) return { message: "矢印の先に、数字の数だけ黒マスを置けません。", highlights: at([c]) };
      continue;
    }
    if (degree[c] > 2) return { message: "線が枝分かれしています。", highlights: at([c]) };
    const open = SIDES.filter((s) => openSide(problem, state, c, s)).length;
    if (onLoop(problem, state, c) && open < 2) return { message: "線が通るはずのマスで、線が行き止まりになっています。", highlights: at([c]) };
    if (open < 2 && !mayBeBlack(problem, state, c)) return { message: "線も通らず、黒マスにもできないマスがあります。", highlights: at([c]) };
  }
  const loop = paths.find((p) => p.ends.length === 0);
  if (loop) {
    const inLoop = new Set(loop.cells);
    const left = Array.from({ length: grid.cellCount }, (_, c) => c).find((c) => !inLoop.has(c) && onLoop(problem, state, c));
    if (left !== undefined) {
      return { message: "輪っかが閉じていますが、ほかにも線の通るマスが残っています。", highlights: loop.links.map((index) => ({ kind: "edge" as const, index, role: "error" as const })) };
    }
  }
  return null;
}

/** What the finished board breaks, taking undecided links as having no line and the cells no line passes as black. */
export function finishedErrors(problem: YajilinProblem, state: BoardState): Contradiction[] {
  const { grid, clues } = problem;
  const lines: BoardState = { ...state, edges: state.edges.map((v) => (v === LINE ? LINE : CROSS)) };
  const { degree, paths } = pathsOf(grid, lines);
  const black = (c: number) => clues[c] === null && degree[c] === 0;
  const errors: Contradiction[] = [];
  const at = (cells: number[]) => cellHighlights(cells, "error");
  for (let c = 0; c < grid.cellCount; c++) {
    if (degree[c] === 1) errors.push({ message: "線が途切れています。", highlights: at([c]) });
    if (degree[c] > 2) errors.push({ message: "線が枝分かれしています。", highlights: at([c]) });
    if (black(c) && grid.cellNeighbors[c].some((n) => n > c && black(n))) errors.push({ message: "黒マスが隣り合っています。", highlights: at([c]) });
    const clue = clues[c];
    if (clue && clue.direction >= 0 && clue.count >= 0 && cellsSeen(grid, c, clue.direction).filter(black).length !== clue.count) {
      errors.push({ message: "矢印の先の黒マスの数が数字と違います。", highlights: at([c]) });
    }
  }
  if (paths.length === 0) errors.push({ message: "線が引かれていません。", highlights: [] });
  if (paths.length > 1) errors.push({ message: "輪っかが 1 つではありません。", highlights: paths.flatMap((p) => p.links.map((index) => ({ kind: "edge" as const, index, role: "error" as const }))) });
  return errors;
}

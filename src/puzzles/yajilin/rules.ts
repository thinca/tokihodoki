import type { BoardState, Contradiction } from "../../core/types.ts";
import { CROSS, LINE, pathsOf } from "../center-lines.ts";
import { cellHighlights } from "../common.ts";
import { BLACK, cellsSeen, type YajilinProblem } from "./model.ts";

/** What the finished board breaks, taking undecided links as having no line. Cells no line passes have to be shaded, as in puzz.link. */
export function finishedErrors(problem: YajilinProblem, state: BoardState): Contradiction[] {
  const { grid, clues } = problem;
  const lines: BoardState = { ...state, edges: state.edges.map((v) => (v === LINE ? LINE : CROSS)) };
  const { degree, paths } = pathsOf(grid, lines);
  const black = (c: number) => state.cells[c] === BLACK;
  const errors: Contradiction[] = [];
  const at = (cells: number[]) => cellHighlights(cells, "error");
  for (let c = 0; c < grid.cellCount; c++) {
    if (degree[c] === 1) errors.push({ message: "線が途切れています。", highlights: at([c]) });
    if (degree[c] > 2) errors.push({ message: "線が枝分かれしています。", highlights: at([c]) });
    if (degree[c] > 0 && state.cells[c] === BLACK) errors.push({ message: "黒マスに線が通っています。", highlights: at([c]) });
    if (black(c) && grid.cellNeighbors[c].some((n) => n > c && black(n))) errors.push({ message: "黒マスが隣り合っています。", highlights: at([c]) });
    const clue = clues[c];
    if (clue && clue.direction >= 0 && clue.count >= 0 && cellsSeen(grid, c, clue.direction).filter(black).length !== clue.count) {
      errors.push({ message: "矢印の先の黒マスの数が数字と違います。", highlights: at([c]) });
    }
  }
  const left = state.cells.flatMap((_, c) => (clues[c] === null && degree[c] === 0 && !black(c) ? [c] : []));
  if (left.length > 0) errors.push({ message: "線も通らず、黒マスにもなっていないマスがあります。", highlights: at(left) });
  if (paths.length === 0) errors.push({ message: "線が引かれていません。", highlights: [] });
  if (paths.length > 1) errors.push({ message: "輪っかが 1 つではありません。", highlights: paths.flatMap((p) => p.links.map((index) => ({ kind: "edge" as const, index, role: "error" as const }))) });
  return errors;
}

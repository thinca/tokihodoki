import type { BoardState, Contradiction } from "../../core/types.ts";
import { cellHighlights } from "../common.ts";
import { CROSS, DOWN, LEFT, LINE, OPPOSITE, RIGHT, UP, WHITE, linkAt, pathsOf, stepFrom, type MasyuProblem } from "./model.ts";

/** The value of the link through the side, CROSS for the border. */
function sideValue(problem: MasyuProblem, state: BoardState, cell: number, side: number): number {
  if (cell < 0) return CROSS;
  const e = linkAt(problem.grid, cell, side);
  return e < 0 ? CROSS : state.edges[e];
}

/** What the finished board breaks, taking the links left undecided as having no line. */
export function finishedErrors(problem: MasyuProblem, state: BoardState): Contradiction[] {
  const { grid, pearls } = problem;
  const lines: BoardState = { ...state, edges: state.edges.map((v) => (v === LINE ? LINE : CROSS)) };
  const { degree, paths } = pathsOf(grid, lines);
  const errors: Contradiction[] = [];
  const at = (cells: number[]) => cellHighlights(cells, "error");
  const line = (c: number, s: number) => sideValue(problem, lines, c, s) === LINE;
  for (let c = 0; c < grid.cellCount; c++) {
    if (degree[c] > 2) errors.push({ message: "線が枝分かれしています。", highlights: at([c]) });
    else if (degree[c] === 1) errors.push({ message: "線が途切れています。", highlights: at([c]) });
    else if (pearls[c] !== 0 && degree[c] === 0) errors.push({ message: "線が通っていない丸があります。", highlights: at([c]) });
    if (degree[c] !== 2 || pearls[c] === 0) continue;
    const straight = (line(c, UP) && line(c, DOWN)) || (line(c, LEFT) && line(c, RIGHT));
    if (pearls[c] === WHITE) {
      const side = line(c, UP) ? UP : LEFT;
      const turnsNext = (n: number, s: number) => n >= 0 && !line(n, s);
      if (!straight) errors.push({ message: "白丸で線が曲がっています。", highlights: at([c]) });
      else if (!turnsNext(stepFrom(grid, c, side), side) && !turnsNext(stepFrom(grid, c, OPPOSITE[side]), OPPOSITE[side])) {
        errors.push({ message: "白丸の前後のどちらでも線が曲がっていません。", highlights: at([c]) });
      }
    } else {
      if (straight) errors.push({ message: "黒丸で線が曲がっていません。", highlights: at([c]) });
      else if ([UP, DOWN, LEFT, RIGHT].some((s) => line(c, s) && !line(stepFrom(grid, c, s), s))) {
        errors.push({ message: "黒丸から出た線が、その先 2 マスまっすぐ進んでいません。", highlights: at([c]) });
      }
    }
  }
  if (paths.length === 0) errors.push({ message: "線が引かれていません。", highlights: [] });
  if (paths.length > 1) errors.push({ message: "輪っかが 1 つではありません。", highlights: paths.flatMap((p) => p.links.map((index) => ({ kind: "edge" as const, index, role: "error" as const }))) });
  return errors;
}

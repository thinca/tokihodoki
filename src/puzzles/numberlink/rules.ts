import type { BoardState, Contradiction } from "../../core/types.ts";
import { CROSS, LINE, pathsOf } from "../center-lines.ts";
import { cellHighlights } from "../common.ts";
import { numberOf, strandsOf, type NumberlinkProblem } from "./model.ts";

function linkHighlights(links: number[]) {
  return links.map((index) => ({ kind: "edge" as const, index, role: "error" as const }));
}

/** What the finished board breaks, taking the links left undecided as having no line. */
export function finishedErrors(problem: NumberlinkProblem, state: BoardState): Contradiction[] {
  const { grid, numbers } = problem;
  const lines: BoardState = { ...state, edges: state.edges.map((v) => (v === LINE ? LINE : CROSS)) };
  const { degree } = pathsOf(grid, lines);
  const { strands } = strandsOf(problem, lines);
  const errors: Contradiction[] = [];
  for (let c = 0; c < grid.cellCount; c++) {
    if (degree[c] > 2) errors.push({ message: "線が枝分かれしています。", highlights: cellHighlights([c], "error") });
    else if (numbers[c] !== -1 && degree[c] !== 1) errors.push({ message: degree[c] === 0 ? "線がつながっていない数字があります。" : "数字のマスから線が 2 本以上出ています。", highlights: cellHighlights([c], "error") });
    else if (numbers[c] === -1 && degree[c] === 1) errors.push({ message: "線が途切れています。", highlights: cellHighlights([c], "error") });
  }
  for (const strand of strands) {
    if (strand.loop) errors.push({ message: "数字につながらない輪っかがあります。", highlights: linkHighlights(strand.links) });
    else if (numberOf(problem, strand) === null) errors.push({ message: "違う数字が線でつながっています。", highlights: cellHighlights(strand.numbered, "error") });
  }
  return errors;
}

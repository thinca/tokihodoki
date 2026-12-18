import type { BoardState, Contradiction } from "../../core/types.ts";
import { CROSS, LINE, linkAt, pathsOf, stepFrom } from "../center-lines.ts";
import { cellHighlights } from "../common.ts";
import { SIDES, numberOf, openSide, strandsOf, type NumberlinkProblem, type Strand } from "./model.ts";

function linkHighlights(links: number[]) {
  return links.map((index) => ({ kind: "edge" as const, index, role: "error" as const }));
}

/**
 * Whether an open end of the strand may still reach the other strand holding its number, through
 * cells with no line yet.
 */
export function reachesPartner(problem: NumberlinkProblem, state: BoardState, strand: Strand, data = strandsOf(problem, state)): boolean {
  const { grid, numbers } = problem;
  const value = numberOf(problem, strand);
  if (value === null || value < 0) return true;
  const { strands, strandOf, degree } = data;
  const own = strandOf[strand.cells[0]];
  const targets = new Set(strands.flatMap((s, i) => (i !== own && numberOf(problem, s) === value ? s.ends : [])));
  if (targets.size === 0) return true;
  const seen = new Set(strand.ends);
  const todo = [...strand.ends];
  while (todo.length > 0) {
    const c = todo.pop()!;
    for (const s of SIDES) {
      const e = linkAt(grid, c, s);
      if (e < 0 || state.edges[e] === CROSS) continue;
      const next = stepFrom(grid, c, s);
      if (targets.has(next)) return true;
      if (seen.has(next) || numbers[next] !== -1 || degree[next] > 0) continue;
      seen.add(next);
      todo.push(next);
    }
  }
  return false;
}

/** A rule the board surely breaks, with where. */
export function brokenRule(problem: NumberlinkProblem, state: BoardState): Contradiction | null {
  const { grid, numbers } = problem;
  const data = strandsOf(problem, state);
  const { strands, degree } = data;
  for (let c = 0; c < grid.cellCount; c++) {
    if (degree[c] > 2) return { message: "線が枝分かれしています。", highlights: cellHighlights([c], "error") };
    if (numbers[c] !== -1 && degree[c] > 1) return { message: "数字のマスから線が 2 本以上出ています。", highlights: cellHighlights([c], "error") };
  }
  for (const strand of strands) {
    if (strand.loop) return { message: "数字につながらない輪っかができています。", highlights: linkHighlights(strand.links) };
    if (numberOf(problem, strand) === null) return { message: "違う数字が線でつながっています。", highlights: cellHighlights(strand.numbered, "error") };
    const joined = strand.numbered.length === 2;
    for (const end of strand.ends) {
      if (joined) break;
      if (!SIDES.some((s) => openSide(problem, state, end, s, data))) return { message: "線が行き止まりになっています。", highlights: cellHighlights([end], "error") };
    }
    if (!joined && strand.numbered.length > 0 && !reachesPartner(problem, state, strand, data)) {
      return { message: "同じ数字まで線を延ばせません。", highlights: cellHighlights(strand.numbered, "error") };
    }
  }
  return null;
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

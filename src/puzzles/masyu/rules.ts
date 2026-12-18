import type { BoardState, Contradiction, Highlight } from "../../core/types.ts";
import { cellHighlights } from "../common.ts";
import { BLACK, CROSS, DOWN, LEFT, LINE, OPPOSITE, RIGHT, UP, WHITE, linkAt, pathsOf, stepFrom, type MasyuProblem } from "./model.ts";

/** The value of the link through the side, CROSS for the border. */
export function sideValue(problem: MasyuProblem, state: BoardState, cell: number, side: number): number {
  if (cell < 0) return CROSS;
  const e = linkAt(problem.grid, cell, side);
  return e < 0 ? CROSS : state.edges[e];
}

/** Whether a line may still run straight through the cell along the axis of the side. */
export function straightPossible(problem: MasyuProblem, state: BoardState, cell: number, side: number): boolean {
  const across = side === UP || side === DOWN ? [LEFT, RIGHT] : [UP, DOWN];
  return (
    sideValue(problem, state, cell, side) !== CROSS &&
    sideValue(problem, state, cell, OPPOSITE[side]) !== CROSS &&
    across.every((s) => sideValue(problem, state, cell, s) !== LINE)
  );
}

/**
 * Whether a white pearl may still be passed along the axis of the side: straight through it, with
 * the line turning in at least one of the cells before and after it.
 */
export function whiteAxisPossible(problem: MasyuProblem, state: BoardState, cell: number, side: number): boolean {
  if (!straightPossible(problem, state, cell, side)) return false;
  const { grid } = problem;
  const before = stepFrom(grid, cell, side);
  const after = stepFrom(grid, cell, OPPOSITE[side]);
  const goesOn = (c: number, s: number) => sideValue(problem, state, c, s) === LINE;
  return !(goesOn(before, side) && goesOn(after, OPPOSITE[side]));
}

/**
 * Whether the line may still leave a black pearl through the side: not through the opposite side
 * too, and on straight through the next cell.
 */
export function blackLegPossible(problem: MasyuProblem, state: BoardState, cell: number, side: number): boolean {
  if (sideValue(problem, state, cell, side) === CROSS || sideValue(problem, state, cell, OPPOSITE[side]) === LINE) return false;
  const next = stepFrom(problem.grid, cell, side);
  return straightPossible(problem, state, next, side);
}

/** A rule the board surely breaks, with where. */
export function brokenRule(problem: MasyuProblem, state: BoardState): Contradiction | null {
  const { grid, pearls } = problem;
  const { degree, paths } = pathsOf(grid, state);
  const at = (cells: number[]): Highlight[] => cellHighlights(cells, "error");
  const open = (c: number) => [UP, DOWN, LEFT, RIGHT].filter((s) => sideValue(problem, state, c, s) !== CROSS).length;
  for (let c = 0; c < grid.cellCount; c++) {
    if (degree[c] > 2) return { message: "線が枝分かれしています。", highlights: at([c]) };
    if (degree[c] === 1 && open(c) < 2) return { message: "線が行き止まりになっています。", highlights: at([c]) };
    if (pearls[c] !== 0 && open(c) < 2) return { message: "丸を線が通れません。", highlights: at([c]) };
    if (pearls[c] === WHITE && !whiteAxisPossible(problem, state, c, UP) && !whiteAxisPossible(problem, state, c, LEFT)) {
      return { message: "白丸を、前後のどちらかで曲がるようにまっすぐ通れません。", highlights: at([c]) };
    }
    if (pearls[c] === BLACK) {
      const vertical = blackLegPossible(problem, state, c, UP) || blackLegPossible(problem, state, c, DOWN);
      const horizontal = blackLegPossible(problem, state, c, LEFT) || blackLegPossible(problem, state, c, RIGHT);
      const leftAway = [UP, DOWN, LEFT, RIGHT].some((s) => sideValue(problem, state, c, s) === LINE && !blackLegPossible(problem, state, c, s));
      if (!vertical || !horizontal || leftAway) return { message: "黒丸で曲がり、その先 2 マスまっすぐ進むことができません。", highlights: at([c]) };
    }
  }
  const loop = paths.find((p) => p.ends.length === 0);
  if (loop && (paths.length > 1 || pearls.some((p, c) => p !== 0 && degree[c] === 0))) {
    return { message: "輪っかが閉じていますが、ほかにも線や丸が残っています。", highlights: [...loop.links.map((index) => ({ kind: "edge" as const, index, role: "error" as const }))] };
  }
  return null;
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

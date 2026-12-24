import type { Grid } from "../../core/grid.ts";
import { numberAt } from "../../core/pzpr-url.ts";
import type { Problem } from "../../core/types.ts";
import { YajilinEngine } from "../../native/tokihodoki_engine.js";
import { DOWN, LEFT, RIGHT, UP, stepFrom } from "../center-lines.ts";

export const UNKNOWN = 0;
export const BLACK = 1;
export const WHITE = 2;

export interface Clue {
  /** UP, DOWN, LEFT or RIGHT, or -1 for none. */
  direction: number;
  /** The black cells in that direction, -1 for "?", or -2 for a clue cell without a number. */
  count: number;
}

export interface YajilinProblem extends Problem {
  /** Per cell: its clue, or null. */
  clues: (Clue | null)[];
}

/** pzprjs directions 1-4 are up, down, left and right, 0 none. */
const FROM_PZPR = [-1, UP, DOWN, LEFT, RIGHT];
const TO_PZPR = new Map([
  [-1, 0],
  [UP, 1],
  [DOWN, 2],
  [LEFT, 3],
  [RIGHT, 4],
]);

/**
 * pzprjs `decodeArrowNumber16`: per clue a direction digit and its number in one to three hex
 * digits ("0"-"4" then one digit or "." for "?", "5"-"9" then two, "-" then a direction and
 * three), "+" for a clue cell without a number, and runs of cells without a clue as letters.
 */
export function decodeArrowNumbers(body: string, cellCount: number): (Clue | null)[] {
  const clues: (Clue | null)[] = new Array(cellCount).fill(null);
  let c = 0;
  for (let i = 0; i < body.length && c < cellCount; i++) {
    const ch = body[i];
    if (ch === "+") clues[c] = { direction: -1, count: -2 };
    else if (ch >= "0" && ch <= "4") {
      clues[c] = { direction: FROM_PZPR[parseInt(ch, 16)], count: body[i + 1] === "." ? -1 : numberAt(body, i + 1, 1) };
      i++;
    } else if (ch >= "5" && ch <= "9") {
      clues[c] = { direction: FROM_PZPR[parseInt(ch, 16) - 5], count: numberAt(body, i + 1, 2) };
      i += 2;
    } else if (ch === "-") {
      clues[c] = { direction: FROM_PZPR[numberAt(body, i + 1, 1)] ?? -1, count: numberAt(body, i + 2, 3) };
      i += 4;
    } else if (ch >= "a" && ch <= "z") c += parseInt(ch, 36) - 10;
    c++;
  }
  return clues;
}

export function encodeArrowNumbers(clues: (Clue | null)[]): string {
  let body = "";
  let gap = 0;
  const flush = () => {
    while (gap > 0) {
      const n = Math.min(gap, 26);
      body += (n + 9).toString(36);
      gap -= n;
    }
  };
  for (const clue of clues) {
    if (!clue) {
      gap++;
      continue;
    }
    flush();
    const d = TO_PZPR.get(clue.direction)!;
    if (clue.count === -2) body += "+";
    else if (clue.count < 0) body += `${d}.`;
    else if (clue.count < 16) body += `${d}${clue.count.toString(16)}`;
    else if (clue.count < 256) body += `${d + 5}${clue.count.toString(16).padStart(2, "0")}`;
    else body += `-${d}${clue.count.toString(16).padStart(3, "0")}`;
  }
  flush();
  return body;
}

/** The cells from the clue on in its direction, to the border. */
export function cellsSeen(grid: Grid, cell: number, direction: number): number[] {
  const cells: number[] = [];
  for (let c = stepFrom(grid, cell, direction); c >= 0; c = stepFrom(grid, c, direction)) cells.push(c);
  return cells;
}

const engines = new WeakMap<YajilinProblem, YajilinEngine>();

/** The compiled engine for the problem, made once. */
export function engineOf(problem: YajilinProblem): YajilinEngine {
  let engine = engines.get(problem);
  if (!engine) {
    const { grid, clues } = problem;
    engine = new YajilinEngine(grid.cols, grid.rows, Int32Array.from(clues, (clue) => clue?.direction ?? -2), Int32Array.from(clues, (clue) => clue?.count ?? 0));
    engines.set(problem, engine);
  }
  return engine;
}

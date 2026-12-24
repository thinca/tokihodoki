import { numberAt } from "../../core/pzpr-url.ts";
import type { Problem } from "../../core/types.ts";
import { MasyuEngine } from "../../native/tokihodoki_engine.js";

export { CROSS, DIRECTION_NAMES, DOWN, LEFT, LINE, OPPOSITE, RIGHT, UNKNOWN, UP, isLink, linkAt, linkSegment, pathsOf, stepFrom, type Paths } from "../center-lines.ts";

export const NONE = 0;
export const WHITE = 1;
export const BLACK = 2;

export interface MasyuProblem extends Problem {
  /** Per cell: NONE, WHITE or BLACK. */
  pearls: number[];
}

/** pzprjs `decodeCircle`: the cells in threes as digits in base 27, each 1 white and 2 black. */
export function decodeCircles(body: string, cellCount: number): number[] {
  const pearls = new Array<number>(cellCount).fill(NONE);
  for (let i = 0, c = 0; c < cellCount && i < body.length; i++) {
    const v = numberAt(body, i, 1, 27);
    for (const w of [9, 3, 1]) {
      if (c < cellCount) pearls[c] = Math.floor(v / w) % 3;
      c++;
    }
  }
  return pearls;
}

export function encodeCircles(pearls: number[]): string {
  let body = "";
  for (let c = 0; c < pearls.length; c += 3) body += ((pearls[c] ?? 0) * 9 + (pearls[c + 1] ?? 0) * 3 + (pearls[c + 2] ?? 0)).toString(27);
  return body;
}

const engines = new WeakMap<MasyuProblem, MasyuEngine>();

/** The compiled engine for the problem, made once. */
export function engineOf(problem: MasyuProblem): MasyuEngine {
  let engine = engines.get(problem);
  if (!engine) {
    engine = new MasyuEngine(problem.grid.cols, problem.grid.rows, Int32Array.from(problem.pearls));
    engines.set(problem, engine);
  }
  return engine;
}

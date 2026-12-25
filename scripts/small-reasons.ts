/**
 * Looks at the boards of スリザーリンク puzzles where the hints assume something for reasons of few
 * rule instances (`scripts/discovery/small-reasons.ts`), to find techniques the hints lack.
 *
 *   node scripts/small-reasons.ts [--tries=4] [--reach=5] [--cost=8] [--no-loop] [--out=<file>] url... | @file...
 *
 * Tells per board how many steps the hint takes after its assumption and the smallest reason
 * found for any undecided edge. `--out` writes the reasons up to `--cost`, a line of JSON each,
 * with their form: what they consist of regardless of place, rotation and reflection.
 */
import { appendFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import "../src/core/native-node.ts";
import { findHypothesis, propagate } from "../src/core/engine.ts";
import { parsePzprUrl } from "../src/core/pzpr-url.ts";
import { cloneState, type BoardState } from "../src/core/types.ts";
import { slither } from "../src/puzzles/slither/index.ts";
import { LINE, UNKNOWN, type SlitherProblem } from "../src/puzzles/slither/model.ts";
import { slitherModel } from "./discovery/slither.ts";
import { costOf, smallReason, type Reason } from "./discovery/small-reasons.ts";
import { targetsOf } from "./grade-puzzles.ts";

export interface StuckBoard {
  state: BoardState;
  /** Deductions the hint follows after its assumption. */
  steps: number;
}

/** The boards where the hints assume something, along the way they lead through the puzzle. */
export function stuckBoards(problem: SlitherProblem, decide: (state: BoardState) => BoardState = (s) => propagate(slither, problem, s).state): StuckBoard[] {
  const boards: StuckBoard[] = [];
  let state = slither.createState(problem);
  for (;;) {
    state = decide(state);
    if (slither.check(problem, state).solved) return boards;
    const hypothesis = findHypothesis(slither, problem, state, { timeLimitMs: 20000 });
    if (!hypothesis) throw new Error("no assumption found");
    boards.push({ state, steps: hypothesis.steps.length });
    state = cloneState(state);
    for (const ch of hypothesis.conclusion) state[ch.layer][ch.index] = ch.value;
  }
}

export const masksOf = (state: BoardState) => Uint8Array.from(state.edges, (v) => (v === UNKNOWN ? 3 : v === LINE ? 2 : 1));

/** A part of a form: a clue, a point, a line or a cross known, or the edge decided, in doubled coordinates. */
export type Part = [y: number, x: number, what: string];

const TURNS: ((y: number, x: number) => [number, number])[] = [1, -1].flatMap((a) => [1, -1].flatMap((b) => [(y: number, x: number): [number, number] => [a * y, b * x], (y: number, x: number): [number, number] => [a * x, b * y]]));

/** The form in each rotation and reflection, moved to start at row and column 0 of the cells. */
export function turned(parts: readonly Part[]): Part[][] {
  return TURNS.map((turn) => {
    const moved = parts.map(([y, x, what]): Part => [...turn(y, x), what]);
    const least = (i: 0 | 1) => 2 * Math.floor(Math.min(...moved.map((p) => p[i])) / 2);
    const [y0, x0] = [least(0), least(1)];
    return moved.map(([y, x, what]): Part => [y - y0, x - x0, what]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  });
}

/** An edge a point lacks at the border counts as known to be crossed, as it decides the same. */
export function partsOf({ grid, clues }: SlitherProblem, masks: Uint8Array, reason: Reason): Part[] {
  const clued = clues.flatMap((clue, cell) => (clue >= 0 ? [cell] : []));
  const spot = (e: number): [number, number] => {
    const { r, c, horizontal } = grid.edgePosition(e);
    return horizontal ? [2 * r, 2 * c + 1] : [2 * r + 1, 2 * c];
  };
  const parts = new Map<string, Part>();
  const put = (y: number, x: number, what: string) => parts.set(`${y},${x}`, [y, x, what]);
  for (const i of reason.constraints) {
    if (i < clued.length) {
      const { r, c } = grid.cellPosition(clued[i]);
      put(2 * r + 1, 2 * c + 1, String(clues[clued[i]]));
      continue;
    }
    const v = i - clued.length;
    const [y, x] = [2 * Math.floor(v / (grid.cols + 1)), 2 * (v % (grid.cols + 1))];
    put(y, x, "+");
    for (const [ey, ex] of [[y - 1, x], [y + 1, x], [y, x - 1], [y, x + 1]]) {
      if (ey < 0 || ex < 0 || ey > 2 * grid.rows || ex > 2 * grid.cols) put(ey, ex, "x");
    }
  }
  for (const e of reason.facts) put(...spot(e), masks[e] === 2 ? "L" : "x");
  put(...spot(reason.target), reason.value ? "!" : "?");
  return [...parts.values()];
}

export function formOf(parts: readonly Part[]): string {
  return turned(parts).map((p) => JSON.stringify(p)).sort()[0];
}

/** The form as text: L a line and x a cross known, ! a line and ? a cross decided, + a point used. */
export function draw(parts: readonly Part[]): string {
  const height = Math.max(...parts.map((p) => p[0]));
  const width = Math.max(...parts.map((p) => p[1]));
  const at = new Map(parts.map(([y, x, what]) => [`${y},${x}`, what]));
  return Array.from({ length: height + 1 }, (_, y) => Array.from({ length: width + 1 }, (_, x) => at.get(`${y},${x}`) ?? (y % 2 === 0 && x % 2 === 0 ? "." : " ")).join(" ")).join("\n");
}

if (import.meta.main) {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { tries: { type: "string", default: "4" }, reach: { type: "string", default: "5" }, cost: { type: "string", default: "8" }, "no-loop": { type: "boolean" }, out: { type: "string" } },
  });
  let seed = 1;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  if (values.out) writeFileSync(values.out, "");
  for (const { name, url } of targetsOf(positionals)) {
    const problem = slither.decode(parsePzprUrl(url)!);
    const model = slitherModel(problem);
    const answer = slither.solveAnswer(problem, slither.createState(problem), 10000).state!;
    for (const [at, { state, steps }] of stuckBoards(problem).entries()) {
      const started = performance.now();
      const masks = masksOf(state);
      const reasons = [...masks.keys()]
        .filter((e) => masks[e] === 3)
        .flatMap((e) => smallReason(model, masks, e, answer.edges[e] === LINE ? 1 : 0, { tries: Number(values.tries), maxReach: Number(values.reach), loop: !values["no-loop"], random }) ?? [])
        .sort((a, b) => costOf(a) - costOf(b) || a.facts.length - b.facts.length);
      const told = reasons[0] ? `${costOf(reasons[0])}${reasons[0].loop ? " with the loop" : ""}, ${reasons.filter((r) => costOf(r) === costOf(reasons[0])).length} edges` : "none";
      console.log(`${name} #${at + 1}: ${steps} steps after the assumption; smallest reason ${told} (${masks.filter((m) => m === 3).length} undecided, ${Math.round(performance.now() - started)} ms)`);
      if (!values.out) continue;
      for (const reason of reasons.filter((r) => costOf(r) <= Number(values.cost))) {
        const parts = partsOf(problem, masks, reason);
        appendFileSync(values.out, `${JSON.stringify({ url, board: at, steps, cost: costOf(reason), loop: reason.loop, facts: reason.facts.length, target: reason.target, form: formOf(parts) })}\n`);
      }
    }
  }
}

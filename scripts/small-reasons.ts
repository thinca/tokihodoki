/**
 * Looks at the boards of puzzles where the hints assume something for reasons of few rule
 * instances (`scripts/discovery/small-reasons.ts`), to find techniques the hints lack.
 *
 *   node scripts/small-reasons.ts [--reach=3] [--seconds=50] [--part=1/4] [--out=<file>] url... | @file...
 *
 * Tells per board what the cheapest reasons found consist of, and at the end on how many boards
 * each kind of reason is among the cheapest. `--out` writes those reasons, a line of JSON each,
 * for スリザーリンク with their form: what they consist of regardless of place, rotation and
 * reflection. It looks at no further puzzle after `--seconds`, and `--part` takes one of several
 * parts of the puzzles, to run them at the same time.
 */
import { appendFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import "../src/core/native-node.ts";
import { findHypothesis, propagate } from "../src/core/engine.ts";
import { parsePzprUrl } from "../src/core/pzpr-url.ts";
import { cloneState, type BoardState, type Problem, type PuzzleDefinition } from "../src/core/types.ts";
import { findPuzzleByPzprId } from "../src/puzzles/registry.ts";
import type { SlitherProblem } from "../src/puzzles/slither/model.ts";
import { reasonModelOf } from "./discovery/reason-models.ts";
import { ONE, OPEN, costOf, findReason, seen, signature, type Reason, type ReasonModel } from "./discovery/small-reasons.ts";
import { targetsOf } from "./grade-puzzles.ts";

export interface StuckBoard {
  state: BoardState;
  /** Deductions the hint follows after its assumption. */
  steps: number;
}

/** The boards where the hints assume something, along the way they lead through the puzzle, until they find nothing to assume. */
export function* stuckBoards<P extends Problem>(def: PuzzleDefinition<P>, problem: P, decide: (state: BoardState) => BoardState = (s) => propagate(def, problem, s).state): Generator<StuckBoard> {
  let state = def.createState(problem);
  for (;;) {
    state = decide(state);
    if (def.check(problem, state).solved) return;
    const hypothesis = findHypothesis(def, problem, state, { timeLimitMs: 20000 });
    if (!hypothesis) return;
    yield { state, steps: hypothesis.steps.length };
    state = cloneState(state);
    for (const ch of hypothesis.conclusion) state[ch.layer][ch.index] = ch.value;
  }
}

/** Elements looked at closely, those with the cheapest reasons at a first look. */
const CLOSELY = 6;

/** The cheapest reasons found on the board, of as many rule instances each. */
export function cheapestReasons(model: ReasonModel, masks: Uint8Array, answer: Uint8Array, reach: number, random: () => number): Reason[] {
  const byCost = (a: Reason, b: Reason) => costOf(model, a.rules) - costOf(model, b.rules) || a.facts.length - b.facts.length;
  const open = [...masks.keys()].filter((e) => masks[e] === OPEN && answer[e] !== OPEN && (model.shows?.(e, answer[e] === ONE) ?? true));
  const first = open.flatMap((e) => findReason(model, masks, e, answer[e] === ONE, { tries: 1, maxReach: reach, enough: 4, random, allFacts: true }) ?? []).sort(byCost);
  const close = first.slice(0, CLOSELY).map((r) => findReason(model, masks, r.target, r.one, { tries: 4, maxReach: reach, enough: 3, random }) ?? r).sort(byCost);
  return close.filter((r) => costOf(model, r.rules) === costOf(model, close[0].rules));
}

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
function partsOf({ grid, clues }: SlitherProblem, masks: Uint8Array, reason: Reason): Part[] {
  const clued = clues.flatMap((clue, cell) => (clue >= 0 ? [cell] : []));
  const spot = (e: number): [number, number] => {
    const { r, c, horizontal } = grid.edgePosition(e);
    return horizontal ? [2 * r, 2 * c + 1] : [2 * r + 1, 2 * c];
  };
  const parts = new Map<string, Part>();
  const put = (y: number, x: number, what: string) => parts.set(`${y},${x}`, [y, x, what]);
  const loop = clued.length + grid.vertexEdges.length;
  for (const i of reason.rules) {
    if (i === loop) continue;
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
  put(...spot(reason.target), reason.one ? "!" : "?");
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
    options: { reach: { type: "string", default: "3" }, seconds: { type: "string", default: "50" }, part: { type: "string", default: "1/1" }, out: { type: "string" } },
  });
  const [part, parts] = values.part.split("/").map(Number);
  let seed = 1;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  if (values.out) writeFileSync(values.out, "");
  const started = performance.now();
  const boardsOf = new Map<string, number>();
  const targets = targetsOf(positionals).filter((_, i) => i % parts === part - 1);
  let looked = 0;
  for (const { name, url } of targets) {
    if (performance.now() - started > Number(values.seconds) * 1000) break;
    looked++;
    const parsed = parsePzprUrl(url)!;
    const def = findPuzzleByPzprId(parsed.pid)!;
    const problem = def.decode(parsed);
    const model = reasonModelOf(def.id, problem);
    if (!model) {
      console.log(`${name}: ${def.name} is not stated in reason-models.ts`);
      continue;
    }
    const answer = model.masks(def.solveAnswer(problem, def.createState(problem), 10000).state!);
    let at = 0;
    for (const { state, steps } of stuckBoards(def, problem)) {
      at++;
      const masks = seen(model, model.masks(state));
      const reasons = cheapestReasons(model, masks, answer, Number(values.reach), random);
      const kinds = new Set(reasons.map((r) => signature(model, r)));
      for (const kind of kinds) boardsOf.set(kind, (boardsOf.get(kind) ?? 0) + 1);
      console.log(`${name} #${at}: ${steps} steps after the assumption; ${reasons[0] ? `cheapest reasons ${costOf(model, reasons[0].rules)}: ${[...kinds].join(", ")}` : "no reason found"}`);
      if (!values.out) continue;
      for (const reason of reasons) {
        const told = { url, board: at, steps, cost: costOf(model, reason.rules), kinds: signature(model, reason), target: model.elementName(reason.target), one: reason.one, rules: reason.rules.map((r) => model.rules[r].name), facts: reason.facts.map((e) => `${masks[e] === ONE ? "" : "not "}${model.elementName(e)}`) };
        appendFileSync(values.out, `${JSON.stringify(def.id === "slither" ? { ...told, form: formOf(partsOf(problem as SlitherProblem, masks, reason)) } : told)}\n`);
      }
    }
  }
  console.log(`${looked} of ${targets.length} puzzles looked at`);
  for (const [kind, n] of [...boardsOf].sort((a, b) => b[1] - a[1])) console.log(`${n} boards: ${kind}`);
}

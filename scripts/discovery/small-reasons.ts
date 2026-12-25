/**
 * Finds the fewest rule instances that decide an element, wherever on the board they lie, for the
 * models of `engine.ts`: assuming the other value, a SAT solver tells whether some rule instances
 * and decided elements leave a way to fill the board, and those the contradiction does without are
 * left out one after another. What is left is minimal but not surely the smallest, so it is
 * looked for several times in different orders.
 *
 * The approach is that of "Using Small MUSes to Explain How to Solve Pen and Paper Puzzles"
 * (Espasa et al., https://arxiv.org/abs/2104.15040), which
 * https://zenn.dev/semiexp/articles/6f0f7a942633b5 applies to Slitherlink among others. Where
 * `engine.ts` tries combinations of rule instances from the smallest on, and so stops at a few,
 * this starts from all of them.
 */
import { SatSolver, negative, positive } from "../../src/core/sat.ts";
import type { ConstraintModel } from "./engine.ts";
import { loopAmong } from "./slither.ts";

/** The rule that the elements of value 1 are lines forming one loop, by the points each joins. */
export interface LoopRule {
  ends: readonly (readonly [number, number])[];
}

export interface Reason {
  target: number;
  /** The value index it decides. */
  value: number;
  constraints: number[];
  /** The decided elements it rests on. */
  facts: number[];
  loop: boolean;
}

export type LoopModel = ConstraintModel & { loop: LoopRule };

/** Loops ruled out one at a time before giving up on telling whether the rules leave a way. */
const MAX_CUTS = 200;

/** Reasoning over the whole board weighs as much as a few rule instances. */
const LOOP_COST = 2;

export const costOf = (r: Reason) => r.constraints.length + (r.loop ? LOOP_COST : 0);

const better = (a: Reason, b: Reason | null) => !b || costOf(a) < costOf(b) || (costOf(a) === costOf(b) && a.facts.length < b.facts.length);

/** Whether the rules and the decided elements surely leave no way with the target taking the other value. */
export function decides(model: LoopModel, masks: Uint8Array, { target, value, constraints, facts, loop }: Reason): boolean {
  const solver = new SatSolver();
  const variables = new Map<number, number>();
  const variableOf = (e: number) => {
    let v = variables.get(e);
    if (v === undefined) variables.set(e, (v = solver.newVariable()));
    return v;
  };
  const literal = (e: number, isOne: boolean) => (isOne ? positive(variableOf(e)) : negative(variableOf(e)));
  solver.addClause([literal(target, value === 0)]);
  for (const e of facts) solver.addClause([literal(e, masks[e] === 2)]);
  for (const c of constraints) {
    const { scope, holds } = model.constraints[c];
    for (let bits = 0; bits < 1 << scope.length; bits++) {
      if (!holds(scope.map((_, i) => (bits >> i) & 1))) solver.addClause(scope.map((e, i) => literal(e, !((bits >> i) & 1))));
    }
  }
  for (let cuts = 0; cuts <= MAX_CUTS; cuts++) {
    if (!solver.solve()) return true;
    if (!loop) return false;
    const lines = [...variables].filter(([, v]) => solver.value(v)).map(([e]) => e);
    const closed = loopAmong(model.loop.ends, lines);
    const others = closed && lines.filter((e) => !closed.includes(e));
    if (!closed || !others?.length) return false;
    for (const other of others) solver.addClause([...closed, other].map((e) => literal(e, false)));
  }
  return false;
}

function shuffled<T>(items: readonly T[], random: () => number): T[] {
  const list = items.slice();
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

/** The items left after leaving out, in runs and then one by one, those `enough` holds without. */
function reduced(items: number[], enough: (left: number[]) => boolean): number[] {
  let left = items;
  for (let run = Math.ceil(items.length / 2); run >= 1; run = run === 1 ? 0 : Math.ceil(run / 2)) {
    for (let at = 0; at < left.length; ) {
      const without = [...left.slice(0, at), ...left.slice(at + run)];
      if (enough(without)) left = without;
      else at += run;
    }
  }
  return left;
}

/** Rule instances by how many they are away from the target, those holding over it first. */
function rings(model: ConstraintModel, target: number): number[][] {
  const at = new Map<number, number[]>();
  model.constraints.forEach(({ scope }, c) => scope.forEach((e) => at.set(e, [...(at.get(e) ?? []), c])));
  const seen = new Set<number>();
  const found: number[][] = [];
  for (let front = [target]; ; ) {
    const ring = [...new Set(front.flatMap((e) => at.get(e) ?? []))].filter((c) => !seen.has(c));
    if (ring.length === 0) return found;
    ring.forEach((c) => seen.add(c));
    found.push(ring);
    front = ring.flatMap((c) => model.constraints[c].scope);
  }
}

export interface ReasonOptions {
  /** Orders to leave things out in, per reach and with and without the loop. */
  tries: number;
  /** How far from the target, in rule instances, the rules may lie. */
  maxReach: number;
  loop: boolean;
  random: () => number;
}

/** The smallest reason found for the target to take the value, or null when none is within reach. */
export function smallReason(model: LoopModel, masks: Uint8Array, target: number, value: number, { tries, maxReach, loop, random }: ReasonOptions): Reason | null {
  const known = [...masks.keys()].filter((e) => masks[e] !== 3);
  const near = rings(model, target);
  let best: Reason | null = null;
  for (const withLoop of loop ? [false, true] : [false]) {
    let reaches = 0;
    for (let reach = 1; reach <= Math.min(maxReach, near.length) && reaches < 2; reach++) {
      const constraints = near.slice(0, reach).flat();
      const factsOf = (cs: number[]) => {
        if (withLoop) return known;
        const scope = new Set(cs.flatMap((c) => model.constraints[c].scope));
        return known.filter((e) => scope.has(e));
      };
      const whole = { target, value, constraints, facts: factsOf(constraints), loop: withLoop };
      if (!decides(model, masks, whole)) continue;
      reaches++;
      for (let i = 0; i < tries; i++) {
        const cs = reduced(shuffled(constraints, random), (left) => decides(model, masks, { ...whole, constraints: left, facts: factsOf(left) }));
        const few = { ...whole, constraints: cs };
        if (best && costOf(few) > costOf(best)) continue;
        const reason = { ...few, facts: reduced(shuffled(factsOf(cs), random), (facts) => decides(model, masks, { ...few, facts })) };
        if (better(reason, best)) best = reason;
      }
    }
    if (best) break;
  }
  return best;
}

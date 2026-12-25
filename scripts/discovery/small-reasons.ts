/**
 * Finds the fewest rule instances that decide something, wherever on the board they lie, for the
 * puzzles stated in `reason-models.ts`: assuming the other value, a SAT solver tells whether some
 * rule instances and decided elements leave a way to fill the board, and those the contradiction
 * does without are left out one after another. What is left is minimal but not surely the
 * smallest, so it is looked for several times in different orders.
 *
 * The approach is that of "Using Small MUSes to Explain How to Solve Pen and Paper Puzzles"
 * (Espasa et al., https://arxiv.org/abs/2104.15040), which
 * https://zenn.dev/semiexp/articles/6f0f7a942633b5 applies to Slitherlink among others. Where
 * `engine.ts` tries combinations of rule instances from the smallest on, and so stops at a few,
 * this starts from all of them.
 */
import { SatSolver, negative, positive } from "../../src/core/sat.ts";
import type { BoardState } from "../../src/core/types.ts";

/** An element with (positive) or without (negative) what it stands for: element e is e + 1 or -(e + 1). */
export type Term = number;
export const is = (e: number): Term => e + 1;
export const not = (e: number): Term => -(e + 1);

/** What is known of an element: ZERO without, ONE with, OPEN either. */
export const ZERO = 1;
export const ONE = 2;
export const OPEN = 3;

export interface Rule {
  /** What the rule is regardless of where, to group reasons by. */
  kind: string;
  name: string;
  /** The elements it holds over; for a rule reaching over the board, none. */
  scope: number[];
  clauses?: Term[][];
  /** For a rule reaching over the board, a clause it implies that the values break, or null; OPEN elements are free. */
  broken?(masks: Uint8Array): Term[] | null;
  /** How many rule instances it weighs as, 1 when not given. */
  cost?: number;
}

export interface ReasonModel {
  elementCount: number;
  rules: Rule[];
  /** What a player sees without counting it as a step of the reason, such as two lights shining on each other. */
  given: Term[][];
  /** What the board of the hints tells of the elements. */
  masks(state: BoardState): Uint8Array;
  /** Whether a hint can decide the element so; always when not given. */
  shows?(element: number, one: boolean): boolean;
  /** Puts what an element is found to be on the board. */
  put(state: BoardState, element: number, one: boolean): void;
  elementName(element: number): string;
}

export interface Reason {
  target: number;
  one: boolean;
  rules: number[];
  facts: number[];
}

export const costOf = (model: ReasonModel, rules: readonly number[]) => rules.reduce((sum, r) => sum + (model.rules[r].cost ?? 1), 0);

/** The kinds of the rules of a reason, in order, with how many of each. */
export function signature(model: ReasonModel, { rules }: Reason): string {
  const counts = new Map<string, number>();
  for (const r of rules) counts.set(model.rules[r].kind, (counts.get(model.rules[r].kind) ?? 0) + 1);
  return [...counts].sort(([a], [b]) => (a < b ? -1 : 1)).map(([kind, n]) => (n > 1 ? `${kind}×${n}` : kind)).join(" + ") || "nothing";
}

/** Clauses that rule out solutions breaking a rule over the whole board, before giving up. */
const MAX_CUTS = 5000;

function clausesAt(model: ReasonModel): Term[][][] {
  const at: Term[][][] = Array.from({ length: model.elementCount }, () => []);
  for (const clause of model.given) for (const t of clause) at[Math.abs(t) - 1].push(clause);
  return at;
}
const givenAt = new WeakMap<ReasonModel, Term[][][]>();

/** The clauses of the model with what is known of the elements put in, so that they tell only of the rest. */
interface Facts {
  known: Uint8Array;
  given: (Term[] | null)[][];
  rules: Map<number, Term[][]>;
}

function put(clause: readonly Term[], known: Uint8Array): Term[] | null {
  const rest: Term[] = [];
  for (const t of clause) {
    const m = known[Math.abs(t) - 1];
    if (m === OPEN) rest.push(t);
    else if ((m === ONE) === t > 0) return null;
  }
  return rest;
}

function factsOf(model: ReasonModel, masks: Uint8Array, facts: readonly number[]): Facts {
  const known = new Uint8Array(model.elementCount).fill(OPEN);
  for (const e of facts) known[e] = masks[e];
  return { known, given: [], rules: new Map() };
}

/** Whether the rules surely leave no way with the target taking the other value, the facts being known. */
function impossible(model: ReasonModel, facts: Facts, target: number, one: boolean, rules: readonly number[]): boolean {
  let at = givenAt.get(model);
  if (!at) givenAt.set(model, (at = clausesAt(model)));
  const { known } = facts;
  const solver = new SatSolver();
  const variables = new Int32Array(model.elementCount).fill(-1);
  const variableOf = (e: number) => (variables[e] >= 0 ? variables[e] : (variables[e] = solver.newVariable()));
  const add = (clause: readonly Term[]) => solver.addClause(clause.map((t) => (t > 0 ? positive(variableOf(t - 1)) : negative(variableOf(-t - 1)))));
  if (!add([one ? not(target) : is(target)])) return true;
  const wide = rules.map((r) => model.rules[r]).filter((r) => r.broken);
  const scope = new Set(wide.length > 0 ? known.keys() : [target, ...rules.flatMap((r) => model.rules[r].scope)]);
  const done = new Set<Term[]>();
  for (const e of scope) {
    for (const clause of (facts.given[e] ??= at[e].map((c) => put(c, known)))) {
      if (!clause) continue;
      if (clause.length > 1) {
        // A clause over two elements comes up from either, as two arrays.
        const other = Math.abs(clause[0]) - 1 === e ? clause[1] : clause[0];
        if (clause.length === 2 && scope.has(Math.abs(other) - 1) && Math.abs(other) - 1 < e) continue;
      }
      if (done.has(clause)) continue;
      done.add(clause);
      if (!add(clause)) return true;
    }
  }
  for (const r of rules) {
    let clauses = facts.rules.get(r);
    if (!clauses) facts.rules.set(r, (clauses = (model.rules[r].clauses ?? []).flatMap((c) => put(c, known) ? [put(c, known)!] : [])));
    for (const clause of clauses) if (!add(clause)) return true;
  }
  if (wide.length === 0) return !solver.solve();
  for (const e of scope) if (known[e] === OPEN) variableOf(e);
  for (let cuts = 0; cuts <= MAX_CUTS; cuts++) {
    if (!solver.solve()) return true;
    const found = known.map((m, e) => (m !== OPEN ? m : solver.value(variables[e]) ? ONE : ZERO));
    const broken = wide.flatMap((rule) => {
      const clause = rule.broken!(found);
      return clause ? [clause] : [];
    });
    if (broken.length === 0) return false;
    for (const clause of broken) {
      const rest = put(clause, known);
      if (rest && !add(rest)) return true;
    }
  }
  return false;
}

/** Whether the rules and the decided elements surely leave no way with the target taking the other value. */
export const decides = (model: ReasonModel, masks: Uint8Array, { target, one, rules, facts }: Reason) => impossible(model, factsOf(model, masks, facts), target, one, rules);

/** What is known with what is seen from it without counting: the last element left of a clause given. */
export function seen(model: ReasonModel, masks: Uint8Array): Uint8Array {
  const known = masks.slice();
  for (let more = true; more; ) {
    more = false;
    for (const clause of model.given) {
      const rest = put(clause, known);
      if (rest?.length !== 1) continue;
      known[Math.abs(rest[0]) - 1] = rest[0] > 0 ? ONE : ZERO;
      more = true;
    }
  }
  return known;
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

/** The rules over a few elements, by how many they are away from the target. */
function rings(model: ReasonModel, masks: Uint8Array, target: number): number[][] {
  let at = givenAt.get(model);
  if (!at) givenAt.set(model, (at = clausesAt(model)));
  const rulesAt = new Map<number, number[]>();
  model.rules.forEach(({ scope }, r) => scope.forEach((e) => rulesAt.set(e, [...(rulesAt.get(e) ?? []), r])));
  const seen = new Set<number>();
  const found: number[][] = [];
  for (let front = [target]; ; ) {
    const near = new Set(front.flatMap((e) => [e, ...at[e].flatMap((clause) => clause.map((t) => Math.abs(t) - 1))]).filter((e) => masks[e] === OPEN));
    const ring = [...new Set([...near].flatMap((e) => rulesAt.get(e) ?? []))].filter((r) => !seen.has(r));
    if (ring.length === 0) return found;
    ring.forEach((r) => seen.add(r));
    found.push(ring);
    front = [...near, ...ring.flatMap((r) => model.rules[r].scope)];
  }
}

export interface SearchOptions {
  tries: number;
  maxReach: number;
  /** Looks no further when a reason of this cost is found without the rules over the whole board. */
  enough: number;
  random: () => number;
  /** Leaves in all that is decided, to tell only which rules a reason takes. */
  allFacts?: boolean;
}

/** What is known on a board, kept over the targets looked at on it. */
const boardFacts = new WeakMap<Uint8Array, Facts>();

/** The cheapest reason found for the target to be as told, or null when none is within reach. */
export function findReason(model: ReasonModel, masks: Uint8Array, target: number, one: boolean, { tries, maxReach, enough, random, allFacts }: SearchOptions): Reason | null {
  let all = boardFacts.get(masks);
  const known = [...masks.keys()].filter((e) => masks[e] !== OPEN);
  if (!all) boardFacts.set(masks, (all = factsOf(model, masks, known)));
  const enoughRules = (rules: readonly number[]) => impossible(model, all, target, one, rules);
  const near = rings(model, masks, target);
  const wide = model.rules.flatMap((rule, r) => (rule.broken ? [r] : []));
  let best: Reason | null = null;
  const better = (a: Reason) => !best || costOf(model, a.rules) < costOf(model, best.rules) || (costOf(model, a.rules) === costOf(model, best.rules) && a.facts.length < best.facts.length);
  for (const more of wide.length > 0 ? [[], wide] : [[]]) {
    let reaches = 0;
    for (let reach = more.length > 0 ? 0 : 1; reach <= Math.min(maxReach, near.length) && reaches < 2; reach++) {
      const rules = [...near.slice(0, reach).flat(), ...more];
      const whole: Reason = { target, one, rules, facts: known };
      if (!enoughRules(rules)) continue;
      reaches++;
      for (let i = 0; i < tries; i++) {
        // Dear rules are tried first, as leaving one out saves more.
        const order = shuffled(rules, random).sort((a, b) => (model.rules[b].cost ?? 1) - (model.rules[a].cost ?? 1));
        const few = { ...whole, rules: reduced(order, enoughRules) };
        if (best && costOf(model, few.rules) > costOf(model, (best as Reason).rules)) continue;
        const reason = allFacts ? few : { ...few, facts: reduced(shuffled(known, random), (facts) => decides(model, masks, { ...few, facts })) };
        if (better(reason)) best = reason;
      }
    }
    if (best && costOf(model, (best as Reason).rules) <= enough) break;
  }
  return best;
}

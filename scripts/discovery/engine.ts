/**
 * Finds how a puzzle can be solved step by step, in steps as small as a player would take, to
 * learn from it what its techniques are and what a player needs to note down on the way.
 *
 * A puzzle is stated as elements, each taking one of a few values, and rules split into instances
 * that each hold over a few elements (a local constraint, such as the number of one island), and
 * rules over the whole board (a global rule, such as connectivity). What is known of an element is
 * the set of values it may still take, as a bit set over the values: the most general thing a
 * player could note, of which the marks of a puzzle (a cross, a dot) are special cases.
 *
 * A step at level k takes k local constraints that share elements, with or without the global
 * rules, tries every assignment of their elements that the known values allow, and rules out the
 * values no assignment takes. Steps of lower levels are taken first, as a player takes the
 * simplest reasoning first. For each step, the facts it needs (values ruled out before) are cut
 * down to a minimal set, which tells what kind of knowledge solving relies on.
 *
 * Rules that count, such as the number of an island or of a room, can also be stated as sums
 * (`LinearConstraint`), which players reason about by counting rather than by trying each way:
 * a counting step takes the bounds of a sum, or of a few sums added or subtracted where they share
 * elements, and rules out the values that would push it out of its bounds. A packing step splits
 * a sum into pieces, pairs of elements that a rule lets take less together than apart (two cells
 * side by side cannot both be black), and when the pieces at their most only just reach the sum,
 * each of them has to. Neither tries assignments of the whole sum, so they reach where trying
 * every way cannot, as in large rooms.
 *
 * Players also note what ties elements together where no value is ruled out yet: one of two cells
 * is black, or two cells are alike. A relating step takes k local constraints, as a step of level k
 * does, and finds the pairs of their elements whose values it ties more than the constraints over
 * just the two do; each such relation becomes a local constraint over the pair, which later steps
 * combine as any other. Pairs tied as alike or opposite, of two-valued elements, join into chains,
 * each a local constraint over all its elements with two ways, as a player follows a chain of
 * alternating cells as one thing; a chain counts as one element against the limits of a step.
 * With the global rules, a relation or chain is also taken with another it shares no element with,
 * as what a player has noted is kept in mind wherever it lies, while the global rule ties them
 * across the board; and with a rule instance around it it shares no element with.
 */

export interface LocalConstraint {
  /** What kind of rule instance it is, as "island" or "crossing", to tell the steps apart. */
  kind: string;
  /** The elements it holds over. */
  scope: number[];
  /** Whether values of the scope, in its order, satisfy it. */
  holds(values: number[]): boolean;
  /**
   * Whether values of some of the scope, -1 for the others, may still satisfy it, to cut the
   * assignments tried short. Without it, the constraint is checked once all are assigned.
   */
  possible?(values: number[]): boolean;
  /** A short name to tell where it is, as "island (3,4)". */
  name: string;
  /** What it is regardless of where, to group steps of the same form, as "island 3/2" for a 3 with two links. */
  label: string;
  /**
   * The label as a step's form knows the board (`masks`), told by what is left of the rule rather
   * than all of it, so that forms differing only in what is decided read the same; `target` is the
   * element the step decides.
   */
  labelOn?(masks: Uint8Array, target: number): string;
}

/** A rule that a sum of the values of elements, each weighted, lies between bounds. */
export interface LinearConstraint {
  kind: string;
  /** The elements it counts, with what each value of `values` adds. */
  terms: { element: number; weights: number[] }[];
  least: number;
  most: number;
  name: string;
  label: string;
}

export interface GlobalRule {
  kind: string;
  /** Whether a board on which each element may take the values of its bit set surely breaks the rule. */
  broken(masks: Uint8Array): boolean;
}

export interface ConstraintModel {
  elementCount: number;
  /** The values of the elements; bit i of a mask stands for values[i]. */
  values: number[];
  /** What is known of the elements from the start (givens); all values otherwise. */
  initial?: Uint8Array;
  constraints: LocalConstraint[];
  globals: GlobalRule[];
  /**
   * The same local constraint with another number, for those that have one (the number of an
   * island or a room), with the numbers it may take; null for the others. The forms of steps are
   * generalized by trying them with other numbers.
   */
  withNumber?(constraint: number, number: number): LocalConstraint | null;
  numbersOf?(constraint: number): number[] | null;
  /** Rules that count, also stated as sums for counting steps; each holds as a local constraint as well. */
  linear?: LinearConstraint[];
  /** A short name of an element, for the reports. */
  elementName(element: number): string;
  /**
   * Ways a player could note what is known of an element on the board, by name: each gives, for
   * what is known (a mask), what the marks of that way would tell (a mask allowing at least as
   * much). Comparing them tells which marks a puzzle needs.
   */
  notations?: Record<string, (mask: number) => number>;
}

/** A value ruled out of an element. */
export interface Fact {
  element: number;
  /** The index of the value in `values`. */
  value: number;
}

export interface Step {
  /**
   * How it reasons: trying the ways of local constraints, counting with sums, or following each
   * way of one local constraint with the simplest steps for what holds in all (branching).
   */
  kind: "local" | "count" | "packing" | "branch" | "relate";
  /** The number of local constraints used, and the global rules if any, the number of sums, or the number of ways branched into. */
  level: number;
  /** For branching steps, the ways that hold after the simplest steps. */
  alive?: number;
  /** For counting and packing steps, the sums, each added (1) or subtracted (-1). */
  sums?: { constraint: number; sign: number }[];
  constraints: number[];
  globals: boolean;
  /** The values it rules out; none for relating steps. */
  ruledOut: Fact[];
  /** For relating steps, the local constraint it adds, among those `Trace.model` has. */
  derived?: number;
  /** Per value ruled out, or for relating steps for the relation, a minimal set of facts known before that it needs. */
  needs: Fact[][];
  /** The masks before the step. */
  before: Uint8Array;
}

export interface Trace {
  steps: Step[];
  /** The masks at the end. */
  masks: Uint8Array;
  solved: boolean;
  /** Whether a contradiction was met, which means the model or the puzzle is wrong. */
  broken: boolean;
  /** The model with the relations the steps add, whose constraints the steps refer to. */
  model: ConstraintModel;
  /** Per relation or chain, the relating steps it rests on. */
  origins: Map<number, Step[]>;
}

export interface TraceOptions {
  /** The most local constraints in a step. */
  maxLevel?: number;
  /** The most local constraints in a step with the global rules. */
  maxGlobalLevel?: number;
  /** The most undecided elements a step tries all assignments of, as a player cannot either. */
  maxScope?: number;
  /** The same for steps with the global rules, which look at the whole board for each assignment. */
  maxGlobalScope?: number;
  /** The most sums a counting step combines; 0 leaves counting out. */
  maxCountLevel?: number;
  /** Whether to take packing steps. */
  packing?: boolean;
  /** The most ways of a local constraint a branching step follows; 0 leaves branching out. */
  maxBranch?: number;
  /** Whether a branching step may rule out ways that break a rule, which is close to assuming them. */
  eliminate?: boolean;
  /** The most local constraints a relating step combines; 0 leaves relations out. */
  maxRelateLevel?: number;
  /** Stops once the masks satisfy it, as when the facts sought are found. */
  until?: (masks: Uint8Array) => boolean;
}

const bit = (i: number) => 1 << i;

function popcount(x: number): number {
  let n = 0;
  for (; x; x &= x - 1) n++;
  return n;
}

/** The elements of the constraints, in order. */
export function scopeOf(model: ConstraintModel, constraints: number[]): number[] {
  const set = new Set<number>();
  for (const c of constraints) for (const e of model.constraints[c].scope) set.add(e);
  return [...set].sort((a, b) => a - b);
}

/**
 * The values of the scope that some assignment allowed by the masks takes, as masks aligned with
 * the scope, satisfying the constraints and, when asked, not breaking the global rules; null when
 * there is no such assignment.
 */
export function supported(model: ConstraintModel, masks: Uint8Array, constraints: number[], scope: number[], globals: boolean): number[] | null {
  const support = new Array<number>(scope.length).fill(0);
  let unseen = scope.reduce((n, e) => n + popcount(masks[e]), 0);
  const any = assignments(model, masks, constraints, scope, globals, (values) => {
    for (let k = 0; k < scope.length; k++) {
      if (support[k] & bit(values[k])) continue;
      support[k] |= bit(values[k]);
      unseen--;
    }
    return unseen === 0;
  });
  return any ? support : null;
}

/**
 * Visits each assignment of the scope `supported` takes, as value indices aligned with the scope,
 * until `visit` tells it has seen enough; false when there is none.
 */
function assignments(model: ConstraintModel, masks: Uint8Array, constraints: number[], scope: number[], globals: boolean, visit: (values: number[]) => boolean): boolean {
  const position = new Map(scope.map((e, i) => [e, i]));
  const values = scope.map((e) => (popcount(masks[e]) === 1 ? 31 - Math.clz32(masks[e]) : -1));
  const open = scope.flatMap((_, i) => (values[i] < 0 ? [i] : []));
  const valuesOf = (c: number) => model.constraints[c].scope.map((e) => {
    const v = values[position.get(e)!];
    return v < 0 ? -1 : model.values[v];
  });
  // Each constraint is checked once its last undecided element is assigned, and before as far as it can be.
  const due: number[][] = open.map(() => []);
  const early: number[][] = open.map(() => []);
  for (const c of constraints) {
    const at = [...new Set(model.constraints[c].scope.map((e) => open.indexOf(position.get(e)!)).filter((i) => i >= 0))];
    if (at.length === 0) {
      if (!model.constraints[c].holds(valuesOf(c))) return false;
      continue;
    }
    const last = Math.max(...at);
    due[last].push(c);
    if (model.constraints[c].possible) for (const i of at) if (i < last) early[i].push(c);
  }
  const work = globals ? masks.slice() : masks;
  let any = false;
  let enough = false;
  const walk = (i: number) => {
    if (i === open.length) {
      if (globals) {
        for (const k of open) work[scope[k]] = bit(values[k]);
        if (model.globals.some((g) => g.broken(work))) return;
      }
      any = true;
      enough = visit(values);
      return;
    }
    const at = open[i];
    const mask = masks[scope[at]];
    for (let v = 0; v < model.values.length; v++) {
      if (!(mask & bit(v))) continue;
      values[at] = v;
      let ok = true;
      for (const c of due[i]) {
        if (!model.constraints[c].holds(valuesOf(c))) {
          ok = false;
          break;
        }
      }
      for (const c of early[i]) {
        if (!ok) break;
        ok = model.constraints[c].possible!(valuesOf(c));
      }
      if (ok) walk(i + 1);
      if (enough) break;
    }
    values[at] = -1;
  };
  walk(0);
  return any;
}

/** Whether the value is still ruled out for the element with these masks. */
function stillRuledOut(model: ConstraintModel, masks: Uint8Array, constraints: number[], scope: number[], globals: boolean, fact: Fact): boolean {
  const support = supported(model, masks, constraints, scope, globals);
  if (!support) return true;
  const k = scope.indexOf(fact.element);
  return !(support[k] & bit(fact.value));
}

/**
 * A minimal set of the facts known before that the step needs to rule out the value: each fact is
 * dropped in turn, giving the value back, when the value stays ruled out without it.
 */
function neededFacts(model: ConstraintModel, masks: Uint8Array, constraints: number[], scope: number[], globals: boolean, target: Fact, maxScope: number): Fact[] {
  const inScope = new Set(scope);
  const elements = globals ? [...scope, ...Array.from({ length: model.elementCount }, (_, e) => e).filter((e) => !inScope.has(e))] : scope;
  const facts: Fact[] = [];
  for (const e of elements) {
    for (let v = 0; v < model.values.length; v++) {
      if (masks[e] & bit(v) || (e === target.element && v === target.value)) continue;
      facts.push({ element: e, value: v });
    }
  }
  const relaxed = masks.slice();
  const kept = facts.map(() => true);
  const open = () => openCount(model, relaxed, constraints, scope);
  // Whole runs of facts are given back at once, halving those that cannot be, as most facts of a
  // step with the global rules lie far from it. A fact is kept when giving it back would leave
  // more elements open than a step takes, as no player would reason over them all either.
  const leaveOut = (from: number, to: number) => {
    for (let i = from; i < to; i++) relaxed[facts[i].element] |= bit(facts[i].value);
    if (open() > maxScope) {
      for (let i = from; i < to; i++) relaxed[facts[i].element] &= ~bit(facts[i].value);
      if (to - from > 1) {
        const middle = (from + to) >> 1;
        leaveOut(from, middle);
        leaveOut(middle, to);
      }
      return;
    }
    if (stillRuledOut(model, relaxed, constraints, scope, globals, target)) {
      kept.fill(false, from, to);
      return;
    }
    for (let i = from; i < to; i++) relaxed[facts[i].element] &= ~bit(facts[i].value);
    if (to - from > 1) {
      const middle = (from + to) >> 1;
      leaveOut(from, middle);
      leaveOut(middle, to);
    }
  };
  if (facts.length > 0) leaveOut(0, facts.length);
  return facts.filter((_, i) => kept[i]);
}

/** The undecided elements of the scope, a chain among the constraints counting as one. */
function openCount(model: ConstraintModel, masks: Uint8Array, constraints: number[], scope: number[]): number {
  let open = scope.filter((e) => popcount(masks[e]) > 1).length;
  for (const c of constraints) {
    if (model.constraints[c].kind !== CHAIN) continue;
    const n = model.constraints[c].scope.filter((e) => popcount(masks[e]) > 1).length;
    if (n > 1) open -= n - 1;
  }
  return open;
}

/** The sets of `size` local constraints joined through shared elements, each sorted, among those `of` lists. */
function joinedSets(model: ConstraintModel, size: number, of: number[][]): number[][] {
  return grown(model, size, of, [...new Set(of.flat())].sort((a, b) => a - b).map((c) => [c]));
}

/** The sets of `size` joined constraints that hold one of the `seeds`, grown from them through shared elements. */
function grown(model: ConstraintModel, size: number, of: number[][], seeds: number[][]): number[][] {
  let sets = seeds;
  for (let k = 1; k < size; k++) {
    const seen = new Set<string>();
    const next: number[][] = [];
    for (const set of sets) {
      const near = new Set<number>();
      for (const c of set) for (const e of model.constraints[c].scope) for (const d of of[e]) if (!set.includes(d)) near.add(d);
      for (const d of near) {
        const more = [...set, d].sort((a, b) => a - b);
        const key = more.join(",");
        if (seen.has(key)) continue;
        seen.add(key);
        next.push(more);
      }
    }
    sets = next;
  }
  return sets;
}

/** The steps of one level on the board: what each set of constraints rules out. */
function stepsAt(model: ConstraintModel, masks: Uint8Array, level: number, globals: boolean, sets: number[][], maxScope: number): Step[] | "broken" {
  const steps: Step[] = [];
  const taken = new Set<string>();
  const before = masks.slice();
  const consider = (constraints: number[], scope: number[]) => {
    const support = supported(model, masks, constraints, scope, globals);
    if (!support) return "broken" as const;
    const ruledOut: Fact[] = [];
    scope.forEach((e, k) => {
      for (let v = 0; v < model.values.length; v++) {
        if (masks[e] & bit(v) && !(support[k] & bit(v)) && !taken.has(`${e}:${v}`)) ruledOut.push({ element: e, value: v });
      }
    });
    if (ruledOut.length === 0) return null;
    for (const f of ruledOut) taken.add(`${f.element}:${f.value}`);
    steps.push({ kind: "local", level, constraints, globals, ruledOut, needs: ruledOut.map((f) => neededFacts(model, masks, constraints, scope, globals, f, maxScope)), before });
    return null;
  };
  if (level === 0) {
    for (let e = 0; e < model.elementCount; e++) {
      if (popcount(masks[e]) < 2) continue;
      if (consider([], [e]) === "broken") return "broken";
    }
    return steps;
  }
  for (const set of sets) {
    const scope = scopeOf(model, set);
    const open = openCount(model, masks, set, scope);
    if (open === 0 || open > maxScope) continue;
    // A constraint with nothing undecided adds nothing to the others, which a lower level took.
    if (set.length > 1 && set.some((c) => model.constraints[c].scope.every((e) => popcount(masks[e]) === 1))) continue;
    if (consider(set, scope) === "broken") return "broken";
  }
  return steps;
}

const RELATION = "relation";
const CHAIN = "chain";

/** The pairs of values two elements may take together, as bits at `a * values + b`. */
type Pairs = number;

/** The pairs of values each two open elements of the scope take in some assignment, by "i,j" of their positions. */
function pairsOf(model: ConstraintModel, masks: Uint8Array, constraints: number[], scope: number[]): Map<string, Pairs> | null {
  const open = scope.flatMap((e, i) => (popcount(masks[e]) > 1 ? [i] : []));
  const n = model.values.length;
  const pairs = new Map<string, Pairs>();
  for (let x = 0; x < open.length; x++) for (let y = x + 1; y < open.length; y++) pairs.set(`${open[x]},${open[y]}`, 0);
  let unseen = 0;
  for (let x = 0; x < open.length; x++) for (let y = x + 1; y < open.length; y++) unseen += popcount(masks[scope[open[x]]]) * popcount(masks[scope[open[y]]]);
  const any = assignments(model, masks, constraints, scope, false, (values) => {
    for (let x = 0; x < open.length; x++) {
      for (let y = x + 1; y < open.length; y++) {
        const key = `${open[x]},${open[y]}`;
        const was = pairs.get(key)!;
        const pair = bit(values[open[x]] * n + values[open[y]]);
        if (was & pair) continue;
        pairs.set(key, was | pair);
        unseen--;
      }
    }
    return unseen === 0;
  });
  return any ? pairs : null;
}

/** The pairs the masks of the two elements allow, each value of either taken in some pair of `within`. */
function product(model: ConstraintModel, ma: number, mb: number): Pairs {
  const n = model.values.length;
  let pairs = 0;
  for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) if (ma & bit(a) && mb & bit(b)) pairs |= bit(a * n + b);
  return pairs;
}

function marginals(model: ConstraintModel, pairs: Pairs): [number, number] {
  const n = model.values.length;
  let ma = 0;
  let mb = 0;
  for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) if (pairs & bit(a * n + b)) (ma |= bit(a), (mb |= bit(b)));
  return [ma, mb];
}

/**
 * The pairs the two elements may take by what ties just them: the constraints over them alone, the
 * others of their scopes decided, and a chain through both.
 */
function pairsKnown(model: ConstraintModel, masks: Uint8Array, of: number[][], a: number, b: number): Pairs {
  const over = of[a].filter((c) => of[b].includes(c) && (model.constraints[c].kind === CHAIN || model.constraints[c].scope.every((e) => e === a || e === b || popcount(masks[e]) === 1)));
  if (over.length === 0) return product(model, masks[a], masks[b]);
  const scope = scopeOf(model, over);
  const pairs = pairsOf(model, masks, over, scope);
  return pairs?.get(`${scope.indexOf(a)},${scope.indexOf(b)}`) ?? 0;
}

/** The relation over the two elements as a local constraint, named by the pairs it allows. */
function relation(model: ConstraintModel, a: number, b: number, pairs: Pairs): LocalConstraint {
  const n = model.values.length;
  const index = (v: number) => model.values.indexOf(v);
  const listed = (swap: boolean) => {
    const out: string[] = [];
    for (let x = 0; x < n; x++) for (let y = 0; y < n; y++) if (pairs & bit(swap ? y * n + x : x * n + y)) out.push(`${model.values[x]}${model.values[y]}`);
    return out.join(" ");
  };
  const [one] = [listed(false), listed(true)].sort();
  return {
    kind: RELATION,
    scope: [a, b],
    name: `relation ${model.elementName(a)} ${model.elementName(b)}`,
    label: `relation ${one}`,
    holds: ([x, y]) => (pairs & bit(index(x) * n + index(y))) !== 0,
    possible: ([x, y]) => {
      for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) if (pairs & bit(i * n + j) && (x < 0 || index(x) === i) && (y < 0 || index(y) === j)) return true;
      return false;
    },
  };
}

/** A chain of two-valued elements, each alike (parity 0) or opposite (1) to the first. */
function chain(model: ConstraintModel, members: number[], parity: number[]): LocalConstraint {
  const index = (v: number) => model.values.indexOf(v);
  const consistent = (values: number[]) => {
    let first = -1;
    for (let i = 0; i < values.length; i++) {
      if (values[i] < 0) continue;
      const base = index(values[i]) ^ parity[i];
      if (first < 0) first = base;
      else if (first !== base) return false;
    }
    return true;
  };
  return {
    kind: CHAIN,
    scope: members,
    name: `chain ${members.map((e) => model.elementName(e)).join(" ")}`,
    label: `chain of ${members.length}`,
    holds: consistent,
    possible: consistent,
  };
}

/** Whether the pairs tie two two-valued elements alike (0) or opposite (1), or neither (null). */
function parityOf(model: ConstraintModel, pairs: Pairs): number | null {
  if (model.values.length !== 2) return null;
  if (pairs === (bit(0) | bit(3))) return 0;
  if (pairs === (bit(1) | bit(2))) return 1;
  return null;
}

/**
 * Relating steps: for each set of `level` constraints, the pairs of their open elements whose
 * values the set ties more than the constraints over just the two do, and than the masks.
 */
function relatingSteps(model: ConstraintModel, masks: Uint8Array, level: number, sets: number[][], of: number[][], maxScope: number, linked: (a: number, b: number) => boolean): { step: Step; a: number; b: number; pairs: Pairs }[] {
  const found: { step: Step; a: number; b: number; pairs: Pairs }[] = [];
  const taken = new Set<string>();
  const before = masks.slice();
  for (const set of sets) {
    const scope = scopeOf(model, set);
    const open = openCount(model, masks, set, scope);
    if (open < 2 || open > maxScope) continue;
    const pairs = pairsOf(model, masks, set, scope);
    if (!pairs) continue;
    for (const [key, allowed] of pairs) {
      const [i, j] = key.split(",").map(Number);
      const [a, b] = [scope[i], scope[j]];
      if (taken.has(`${a},${b}`)) continue;
      const [ma, mb] = marginals(model, allowed);
      // Values ruled out are the business of other steps.
      if (ma !== masks[a] || mb !== masks[b] || allowed === product(model, ma, mb)) continue;
      const known = pairsKnown(model, masks, of, a, b);
      // Pairs tied alike or opposite join a chain even when the constraints over them tie them so.
      const chained = parityOf(model, known & allowed) !== null && !linked(a, b);
      const excluded = chained ? product(model, masks[a], masks[b]) & ~allowed : known & ~allowed;
      if (excluded === 0) continue;
      taken.add(`${a},${b}`);
      const needs = minimalFacts(model, masks, scope, { element: -1, value: -1 }, (m) => {
        const after = pairsOf(model, m, set, scope);
        const at = after?.get(key);
        return !after || (at !== undefined && (at & excluded) === 0);
      });
      found.push({ step: { kind: "relate", level, constraints: set, globals: false, ruledOut: [], needs: [needs], before }, a, b, pairs: known & allowed });
    }
  }
  return found;
}


/** A sum of sums, each added or subtracted: per element its weights, and the bounds. */
interface Sum {
  terms: Map<number, number[]>;
  least: number;
  most: number;
}

function combine(model: ConstraintModel, sums: { constraint: number; sign: number }[]): Sum {
  const terms = new Map<number, number[]>();
  let least = 0;
  let most = 0;
  for (const { constraint, sign } of sums) {
    const c = model.linear![constraint];
    least += sign > 0 ? c.least : -c.most;
    most += sign > 0 ? c.most : -c.least;
    for (const { element, weights } of c.terms) {
      const w = terms.get(element) ?? new Array<number>(weights.length).fill(0);
      terms.set(element, w.map((x, v) => x + sign * weights[v]));
    }
  }
  return { terms, least, most };
}

function range(weights: number[], mask: number): [number, number] {
  let low = Infinity;
  let high = -Infinity;
  weights.forEach((w, v) => {
    if (!(mask & bit(v))) return;
    low = Math.min(low, w);
    high = Math.max(high, w);
  });
  return [low, high];
}

/** The values each element of the sum may take for the sum to stay within its bounds, or null if it cannot. */
function withinBounds(masks: Uint8Array, sum: Sum): Map<number, number> | null {
  let low = 0;
  let high = 0;
  const ranges = new Map<number, [number, number]>();
  for (const [e, weights] of sum.terms) {
    const r = range(weights, masks[e]);
    if (r[0] === Infinity) return null;
    ranges.set(e, r);
    low += r[0];
    high += r[1];
  }
  if (low > sum.most || high < sum.least) return null;
  const allowed = new Map<number, number>();
  for (const [e, weights] of sum.terms) {
    const [l, h] = ranges.get(e)!;
    let mask = 0;
    weights.forEach((w, v) => {
      if (masks[e] & bit(v) && w + low - l <= sum.most && w + high - h >= sum.least) mask |= bit(v);
    });
    allowed.set(e, mask);
  }
  return allowed;
}

/**
 * Pairs of elements of the sum, both undecided, that a local constraint over just the two lets
 * take less together than each at its most: the pieces a packing step splits the sum into.
 */
function piecesOf(model: ConstraintModel, masks: Uint8Array, sum: Sum): { pairs: [number, number][]; most: Map<string, [number, number[]]> } {
  const pairs: [number, number][] = [];
  const most = new Map<string, [number, number[]]>();
  for (const c of model.constraints) {
    if (c.scope.length !== 2) continue;
    const [a, b] = c.scope;
    if (!sum.terms.has(a) || !sum.terms.has(b) || popcount(masks[a]) < 2 || popcount(masks[b]) < 2) continue;
    const wa = sum.terms.get(a)!;
    const wb = sum.terms.get(b)!;
    let best = -Infinity;
    const at: number[] = [0, 0];
    for (let va = 0; va < wa.length; va++) {
      if (!(masks[a] & bit(va))) continue;
      for (let vb = 0; vb < wb.length; vb++) {
        if (!(masks[b] & bit(vb)) || !c.holds([model.values[va], model.values[vb]])) continue;
        const total = wa[va] + wb[vb];
        if (total > best) {
          best = total;
          at[0] = 0;
          at[1] = 0;
        }
        if (total === best) {
          at[0] |= bit(va);
          at[1] |= bit(vb);
        }
      }
    }
    if (best < range(wa, masks[a])[1] + range(wb, masks[b])[1]) {
      pairs.push([a, b]);
      most.set(`${a},${b}`, [best, at]);
    }
  }
  return { pairs, most };
}

/** A largest set of pairs sharing no element, by augmenting paths, as on a grid the pairs alternate between two colors. */
function matching(pairs: [number, number][], without = -1): Map<number, number> {
  const next = new Map<number, number[]>();
  for (const [a, b] of pairs) {
    if (a === without || b === without) continue;
    next.set(a, [...(next.get(a) ?? []), b]);
    next.set(b, [...(next.get(b) ?? []), a]);
  }
  const mate = new Map<number, number>();
  const augment = (v: number, seen: Set<number>): boolean => {
    for (const u of next.get(v) ?? []) {
      if (seen.has(u)) continue;
      seen.add(u);
      const m = mate.get(u);
      if (m === undefined || augment(m, seen)) {
        mate.set(u, v);
        mate.set(v, u);
        return true;
      }
    }
    return false;
  };
  for (const v of next.keys()) if (!mate.has(v)) augment(v, new Set([v]));
  return mate;
}

/**
 * The values a packing step leaves each element of the sum: when the pieces and the elements left
 * over, each at its most, only just reach the sum, each has to be at its most. An element left
 * over in some largest packing has to, and so has each pair of a packing.
 */
function packed(model: ConstraintModel, masks: Uint8Array, sum: Sum): Map<number, number> | null {
  const { pairs, most } = piecesOf(model, masks, sum);
  if (pairs.length === 0) return new Map();
  const highOf = (mate: Map<number, number>) => {
    let high = 0;
    for (const [e, weights] of sum.terms) {
      const m = mate.get(e);
      if (m === undefined) high += range(weights, masks[e])[1];
      else if (e < m) high += (most.get(`${e},${m}`) ?? most.get(`${m},${e}`)!)[0];
    }
    return high;
  };
  const mate = matching(pairs);
  const high = highOf(mate);
  if (high < sum.least) return null;
  if (high > sum.least) return new Map();
  const allowed = new Map<number, number>();
  const atMost = (e: number) => {
    const weights = sum.terms.get(e)!;
    const top = range(weights, masks[e])[1];
    let mask = 0;
    weights.forEach((w, v) => {
      if (masks[e] & bit(v) && w === top) mask |= bit(v);
    });
    return mask;
  };
  for (const [e] of sum.terms) {
    if (popcount(masks[e]) < 2) continue;
    const m = mate.get(e);
    let mask = m === undefined ? atMost(e) : masks[e];
    if (m !== undefined) {
      const [, at] = most.get(`${e},${m}`) ?? most.get(`${m},${e}`)!;
      mask &= most.has(`${e},${m}`) ? at[0] : at[1];
      if (highOf(matching(pairs, e)) === sum.least) mask &= atMost(e);
    }
    allowed.set(e, mask);
  }
  return allowed;
}

/**
 * A minimal set of the facts known before, among those on `elements`, that keep the value ruled
 * out by `rules`: each run of facts is given back at once, halving those that cannot be.
 */
function minimalFacts(model: ConstraintModel, masks: Uint8Array, elements: number[], target: Fact, rulesOut: (masks: Uint8Array) => boolean): Fact[] {
  const facts: Fact[] = [];
  for (const e of elements) {
    for (let v = 0; v < model.values.length; v++) {
      if (masks[e] & bit(v) || (e === target.element && v === target.value)) continue;
      facts.push({ element: e, value: v });
    }
  }
  const relaxed = masks.slice();
  const kept = facts.map(() => true);
  const leaveOut = (from: number, to: number) => {
    for (let i = from; i < to; i++) relaxed[facts[i].element] |= bit(facts[i].value);
    if (rulesOut(relaxed)) {
      kept.fill(false, from, to);
      return;
    }
    for (let i = from; i < to; i++) relaxed[facts[i].element] &= ~bit(facts[i].value);
    if (to - from > 1) {
      const middle = (from + to) >> 1;
      leaveOut(from, middle);
      leaveOut(middle, to);
    }
  };
  if (facts.length > 0) leaveOut(0, facts.length);
  return facts.filter((_, i) => kept[i]);
}

/** The sets of `size` sums joined through shared elements, each sorted. */
function joinedSums(model: ConstraintModel, size: number): number[][] {
  const linear = model.linear ?? [];
  const of = new Map<number, number[]>();
  linear.forEach((c, i) => c.terms.forEach(({ element }) => of.set(element, [...(of.get(element) ?? []), i])));
  let sets = linear.map((_, i) => [i]);
  for (let k = 2; k <= size; k++) {
    const seen = new Set<string>();
    const grown: number[][] = [];
    for (const set of sets) {
      for (const c of set) {
        for (const { element } of linear[c].terms) {
          for (const d of of.get(element) ?? []) {
            if (set.includes(d)) continue;
            const next = [...set, d].sort((a, b) => a - b);
            const key = next.join(",");
            if (seen.has(key)) continue;
            seen.add(key);
            grown.push(next);
          }
        }
      }
    }
    sets = grown;
  }
  return sets;
}

/**
 * Whether counting (or packing) with the sums, their bounds taken from `bounds` where given, rules
 * the value out on the board, or "broken" when the sums cannot be met at all.
 */
export function countRulesOut(model: ConstraintModel, masks: Uint8Array, sums: { constraint: number; sign: number }[], kind: "count" | "packing", fact: Fact, bounds?: Map<number, number>): boolean | "broken" {
  const linear = model.linear!.map((c, i) => (bounds?.has(i) ? { ...c, least: bounds.get(i)!, most: bounds.get(i)! } : c));
  const sum = combine({ ...model, linear }, sums);
  for (const [e, w] of sum.terms) if (w.every((x) => x === 0)) sum.terms.delete(e);
  const allowed = kind === "packing" ? packed(model, masks, sum) : withinBounds(masks, sum);
  if (!allowed) return "broken";
  return !((allowed.get(fact.element) ?? masks[fact.element]) & bit(fact.value));
}

/** Counting steps over `level` sums, or packing steps over one, on the board. */
function countingSteps(model: ConstraintModel, masks: Uint8Array, level: number, kind: "count" | "packing", sets: number[][]): Step[] | "broken" {
  const steps: Step[] = [];
  const taken = new Set<string>();
  const before = masks.slice();
  for (const set of sets) {
    const patterns = kind === "packing" ? [[1]] : Array.from({ length: 1 << (set.length - 1) }, (_, p) => [1, ...set.slice(1).map((_, i) => (p & (1 << i) ? -1 : 1))]);
    for (const signs of patterns) {
      const sums = set.map((constraint, i) => ({ constraint, sign: signs[i] }));
      const sum = combine(model, sums);
      for (const [e, w] of sum.terms) if (w.every((x) => x === 0)) sum.terms.delete(e);
      if (![...sum.terms.keys()].some((e) => popcount(masks[e]) > 1)) continue;
      const reason = kind === "packing" ? (m: Uint8Array) => packed(model, m, sum) : (m: Uint8Array) => withinBounds(m, sum);
      const allowed = reason(masks);
      if (!allowed) return "broken";
      const ruledOut: Fact[] = [];
      for (const [e, mask] of allowed) {
        for (let v = 0; v < model.values.length; v++) {
          if (masks[e] & bit(v) && !(mask & bit(v)) && !taken.has(`${e}:${v}`)) ruledOut.push({ element: e, value: v });
        }
      }
      if (ruledOut.length === 0) continue;
      for (const f of ruledOut) taken.add(`${f.element}:${f.value}`);
      const elements = [...sum.terms.keys()];
      const needs = ruledOut.map((f) =>
        minimalFacts(model, masks, elements, f, (m) => {
          const after = reason(m);
          return !after || !((after.get(f.element) ?? m[f.element]) & bit(f.value));
        }),
      );
      steps.push({ kind, level, constraints: [], sums, globals: false, ruledOut, needs, before });
    }
  }
  return steps;
}

/**
 * The ways the open elements of the constraint may take that it alone allows, as values aligned
 * with its open elements, or null when there are more than `most`.
 */
function waysOf(model: ConstraintModel, masks: Uint8Array, constraint: number, most: number): { open: number[]; ways: number[][] } | null {
  const c = model.constraints[constraint];
  const open = [...new Set(c.scope)].filter((e) => popcount(masks[e]) > 1);
  const position = new Map(open.map((e, i) => [e, i]));
  const values = new Array<number>(open.length).fill(-1);
  const valueOf = (e: number) => {
    const i = position.get(e);
    return i === undefined ? model.values[Math.log2(masks[e])] : values[i] < 0 ? -1 : model.values[values[i]];
  };
  const ways: number[][] = [];
  const walk = (i: number): boolean => {
    if (i === open.length) {
      if (!c.holds(c.scope.map(valueOf))) return true;
      ways.push(values.slice());
      return ways.length <= most;
    }
    for (let v = 0; v < model.values.length; v++) {
      if (!(masks[open[i]] & bit(v))) continue;
      values[i] = v;
      if (c.possible && !c.possible(c.scope.map(valueOf))) continue;
      if (!walk(i + 1)) return false;
    }
    values[i] = -1;
    return true;
  };
  return walk(0) ? { open, ways } : null;
}

/**
 * Takes the simplest steps on the masks until none applies: one local constraint at a time, and
 * the global rules for one element at a time. False when the board breaks a rule.
 */
function propagate(model: ConstraintModel, masks: Uint8Array, of: number[][], changed: number[], maxScope: number): boolean {
  const queued = new Uint8Array(model.constraints.length);
  const queue: number[] = [];
  const touch = (e: number) => {
    for (const c of of[e]) {
      if (queued[c]) continue;
      queued[c] = 1;
      queue.push(c);
    }
  };
  changed.forEach(touch);
  for (;;) {
    while (queue.length > 0) {
      const c = queue.pop()!;
      queued[c] = 0;
      const scope = scopeOf(model, [c]);
      if (openCount(model, masks, [c], scope) > maxScope) continue;
      const support = supported(model, masks, [c], scope, false);
      if (!support) return false;
      scope.forEach((e, k) => {
        if ((masks[e] & support[k]) === masks[e]) return;
        masks[e] &= support[k];
        touch(e);
      });
    }
    if (model.globals.length === 0) return true;
    for (let e = 0; e < model.elementCount; e++) {
      if (popcount(masks[e]) < 2) continue;
      const support = supported(model, masks, [], [e], true);
      if (!support) return false;
      if ((masks[e] & support[0]) === masks[e]) continue;
      masks[e] &= support[0];
      touch(e);
    }
    if (queue.length === 0) return true;
  }
}

/**
 * What holds whichever way the constraint takes, each followed by the simplest steps: the values
 * ruled out in every way that does not break a rule, and how many ways do. Null when the
 * constraint has more ways than `most`.
 */
function branchOut(model: ConstraintModel, masks: Uint8Array, of: number[][], constraint: number, most: number, maxScope: number): { common: Uint8Array; alive: number; ways: number } | null {
  const found = waysOf(model, masks, constraint, most);
  if (!found || found.ways.length < 2) return null;
  const common = new Uint8Array(model.elementCount);
  let alive = 0;
  for (const way of found.ways) {
    const work = masks.slice();
    found.open.forEach((e, i) => (work[e] = bit(way[i])));
    if (!propagate(model, work, of, found.open, maxScope)) continue;
    alive++;
    for (let e = 0; e < model.elementCount; e++) common[e] |= work[e];
  }
  return { common, alive, ways: found.ways.length };
}

/**
 * Branching steps: for each local constraint with exactly `most` ways left, follow each way with
 * the simplest steps, and rule out what no way that holds leaves.
 */
function branchingSteps(model: ConstraintModel, masks: Uint8Array, of: number[][], most: number, maxScope: number, eliminate: boolean): Step[] | "broken" {
  const steps: Step[] = [];
  const taken = new Set<string>();
  const before = masks.slice();
  for (let c = 0; c < model.constraints.length; c++) {
    const result = branchOut(model, masks, of, c, most, maxScope);
    // Constraints with fewer ways were followed on the rungs before.
    if (!result || result.ways < most) continue;
    if (result.alive === 0) return "broken";
    if (result.alive < result.ways && !eliminate) continue;
    // What follows by the simplest steps from the ways left of the constraint itself is left to
    // them, so that a way breaking a rule rules out only that way, as a player would note it.
    const source = model.constraints[c].scope;
    const narrowed = masks.slice();
    for (const e of source) narrowed[e] &= result.common[e];
    propagate(model, narrowed, of, source, maxScope);
    const ruledOut: Fact[] = [];
    for (let e = 0; e < model.elementCount; e++) {
      for (let v = 0; v < model.values.length; v++) {
        if (!(masks[e] & bit(v)) || result.common[e] & bit(v) || taken.has(`${e}:${v}`)) continue;
        if (source.includes(e) || narrowed[e] & bit(v)) ruledOut.push({ element: e, value: v });
      }
    }
    if (ruledOut.length === 0) continue;
    for (const f of ruledOut) taken.add(`${f.element}:${f.value}`);
    const elements = Array.from({ length: model.elementCount }, (_, e) => e);
    const needs = ruledOut.map((f) =>
      minimalFacts(model, masks, elements, f, (m) => {
        const after = branchOut(model, m, of, c, most, maxScope);
        return after !== null && (after.alive === 0 || !(after.common[f.element] & bit(f.value)));
      }),
    );
    steps.push({ kind: "branch", level: result.ways, constraints: [c], globals: model.globals.length > 0, ruledOut, needs, before, alive: result.alive });
  }
  return steps;
}

/** Solves the puzzle in the smallest steps available at each point, from `initial` masks. */
export function trace(model: ConstraintModel, initial: Uint8Array, options: TraceOptions = {}): Trace {
  const { maxLevel = 3, maxGlobalLevel = 2, maxScope = 12, maxGlobalScope = 8, maxCountLevel = 0, packing = false, maxBranch = 0, eliminate = false, maxRelateLevel = 0, until } = options;
  const constraints = model.constraints.slice();
  const work: ConstraintModel = { ...model, constraints };
  const retired = new Set<number>();
  const origins = new Map<number, Step[]>();
  const of: number[][] = Array.from({ length: model.elementCount }, () => []);
  constraints.forEach((c, i) => c.scope.forEach((e) => of[e].push(i)));
  const maxSetSize = Math.max(maxLevel, maxGlobalLevel, maxRelateLevel);
  const setsBySize: number[][][] = [[]];
  for (let k = 1; k <= maxSetSize; k++) setsBySize.push(joinedSets(work, k, of));
  // What was noted is taken with what else was noted anywhere, but with rule instances as given
  // only around it, within two elements through the given ones, as there are that many of them.
  let farPairs: number[][] = [];
  const near = model.constraints.map((c) => c.scope);
  const step = (elements: Set<number>) => new Set([...elements].flatMap((e) => of[e].filter((c) => c < near.length).flatMap((c) => near[c])));
  const around = (scope: number[]) => new Set([...step(step(new Set(scope)))].flatMap((e) => of[e].filter((c) => c < near.length)));
  const add = (d: number) => {
    for (const e of constraints[d].scope) of[e].push(d);
    for (let k = 1; k <= maxSetSize; k++) setsBySize[k].push(...grown(work, k, of, [[d]]));
    const given = around(constraints[d].scope);
    for (let c = 0; c < constraints.length; c++) {
      if (c === d || retired.has(c) || !(origins.has(c) || given.has(c)) || constraints[c].scope.some((e) => constraints[d].scope.includes(e))) continue;
      farPairs.push([Math.min(c, d), Math.max(c, d)]);
    }
  };
  const retire = (c: number) => {
    retired.add(c);
    for (const e of constraints[c].scope) of[e] = of[e].filter((d) => d !== c);
  };
  const dropRetired = () => {
    for (let k = 1; k <= maxSetSize; k++) setsBySize[k] = setsBySize[k].filter((set) => !set.some((c) => retired.has(c)));
    farPairs = farPairs.filter((set) => !set.some((c) => retired.has(c)));
  };
  // When each element was last narrowed and each constraint added, against when each rung last
  // looked, so that a rung looks again only at sets something has changed in or next to.
  let clock = 0;
  const changedAt = new Int32Array(model.elementCount);
  const bornAt: number[] = constraints.map(() => 0);
  const lastLooked = new Map<string, number>();
  const changedSets = (key: string, sets: number[][], near: boolean) => {
    const last = lastLooked.get(key) ?? -1;
    lastLooked.set(key, clock);
    if (last < 0) return sets;
    const changed = constraints.map((c, i) => bornAt[i] > last || c.scope.some((e) => changedAt[e] > last));
    const touched = near ? constraints.map((c, i) => changed[i] || c.scope.some((e) => of[e].some((d) => changed[d]))) : changed;
    return sets.filter((set) => set.some((c) => touched[c]));
  };
  // Chains by union-find: each element's parent, and its parity to the parent.
  const parent = new Map<number, number>();
  const parityTo = new Map<number, number>();
  const chainOf = new Map<number, number>();
  const find = (e: number): [number, number] => {
    const p = parent.get(e);
    if (p === undefined) return [e, 0];
    const [root, q] = find(p);
    parent.set(e, root);
    parityTo.set(e, parityTo.get(e)! ^ q);
    return [root, parityTo.get(e)!];
  };
  const relate = ({ step, a, b, pairs }: { step: Step; a: number; b: number; pairs: Pairs }) => {
    const parity = parityOf(work, pairs);
    const rests = (c: number | undefined) => (c === undefined ? [] : origins.get(c)!);
    if (parity === null) {
      for (const c of of[a]) if (constraints[c].kind === RELATION && of[b].includes(c)) retire(c);
      step.derived = constraints.length;
      constraints.push(relation(work, a, b, pairs));
      bornAt.push(clock);
      origins.set(step.derived, [step]);
      add(step.derived);
      return;
    }
    const [ra, pa] = find(a);
    const [rb, pb] = find(b);
    if (ra === rb) return;
    const old = [chainOf.get(ra), chainOf.get(rb)];
    parent.set(rb, ra);
    parityTo.set(rb, pa ^ pb ^ parity);
    const members = [...new Set([a, b, ...old.flatMap((c) => (c === undefined ? [] : constraints[c].scope))])].sort((x, y) => x - y);
    for (const c of old) if (c !== undefined) retire(c);
    step.derived = constraints.length;
    chainOf.set(ra, step.derived);
    constraints.push(chain(work, members, members.map((e) => find(e)[1])));
    bornAt.push(clock);
    origins.set(step.derived, [...new Set([...rests(old[0]), ...rests(old[1]), step])]);
    add(step.derived);
  };
  const counting = model.linear?.length ? maxCountLevel : 0;
  const sumsBySize: number[][][] = [[]];
  for (let k = 1; k <= counting; k++) sumsBySize.push(joinedSums(model, k));
  // The levels in the order they are tried: each number of local constraints alone, then with the
  // global rules, which take the whole board in, then relating as many, then counting with as many
  // sums; what was noted taken with what lies apart from it after what touches it, as a player
  // looks there first; branching last, with fewer ways first, as it follows each way over the
  // whole board.
  type Rung = { kind: "local"; level: number; globals: boolean; far?: boolean } | { kind: "count" | "packing" | "branch" | "relate"; level: number };
  const ladder: Rung[] = [];
  for (let k = 1; k <= Math.max(maxLevel, counting, maxRelateLevel); k++) {
    if (k <= maxLevel) ladder.push({ kind: "local", level: k, globals: false });
    if (k <= maxLevel && model.globals.length > 0 && k - 1 <= maxGlobalLevel) ladder.push({ kind: "local", level: k - 1, globals: true });
    if (k === 3 && maxRelateLevel > 0 && model.globals.length > 0 && maxGlobalLevel >= 2) ladder.push({ kind: "local", level: 2, globals: true, far: true });
    if (k >= 2 && k <= maxRelateLevel) ladder.push({ kind: "relate", level: k });
    if (k <= counting) ladder.push({ kind: "count", level: k });
    if (k === 2 && packing && counting > 0) ladder.push({ kind: "packing", level: 1 });
  }
  for (let k = 2; k <= maxBranch; k++) ladder.push({ kind: "branch", level: k });
  const masks = initial.slice();
  const steps: Step[] = [];
  const end = (broken: boolean): Trace => ({ steps, masks, solved: !broken && masks.every((m) => popcount(m) === 1), broken, model: work, origins });
  while (!until?.(masks)) {
    let progressed = false;
    for (const rung of ladder) {
      if (rung.kind === "relate") {
        const sets = changedSets(`relate ${rung.level}`, setsBySize[rung.level] ?? [], true);
        const related = relatingSteps(work, masks, rung.level, sets, of, maxScope, (a, b) => find(a)[0] === find(b)[0]);
        if (related.length === 0) continue;
        clock++;
        for (const r of related) {
          relate(r);
          if (r.step.derived !== undefined) steps.push(r.step);
        }
        dropRetired();
        if (!related.some((r) => r.step.derived !== undefined)) continue;
        progressed = true;
        break;
      }
      // The global rules take the whole board in, so a change anywhere may open a step of them.
      const localSets = (level: number) => changedSets(`local ${level}`, setsBySize[level] ?? [], false);
      const found =
        rung.kind === "local"
          ? stepsAt(work, masks, rung.level, rung.globals, rung.far ? farPairs : rung.globals ? (setsBySize[rung.level] ?? []) : localSets(rung.level), rung.globals ? maxGlobalScope : maxScope)
          : rung.kind === "branch"
            ? branchingSteps(work, masks, of, rung.level, maxScope, eliminate)
            : countingSteps(work, masks, rung.level, rung.kind, sumsBySize[rung.level]);
      if (found === "broken") return end(true);
      if (found.length === 0) continue;
      clock++;
      for (const step of found) {
        steps.push(step);
        for (const f of step.ruledOut) {
          masks[f.element] &= ~bit(f.value);
          changedAt[f.element] = clock;
        }
      }
      progressed = true;
      break;
    }
    if (!progressed) break;
  }
  return end(false);
}

/**
 * The values the element may take by the steps up to the level, local constraints alone and with
 * the global rules, from the masks: what a player can tell again of it from the board without
 * having noted it.
 */
export function rederivable(model: ConstraintModel, masks: Uint8Array, element: number, level: number): number {
  const of: number[][] = Array.from({ length: model.elementCount }, () => []);
  model.constraints.forEach((c, i) => c.scope.forEach((e) => of[e].push(i)));
  let allowed = masks[element];
  for (let k = 0; k <= level; k++) {
    const sets = k === 0 ? [[]] : joinedSets(model, k, of).filter((set) => set.some((c) => model.constraints[c].scope.includes(element)));
    for (const globals of k === 0 ? [true] : [false, true]) {
      if (globals && model.globals.length === 0) continue;
      for (const set of sets) {
        const scope = set.length === 0 ? [element] : scopeOf(model, set);
        const support = supported(model, masks, set, scope, globals);
        if (!support) return 0;
        allowed &= support[scope.indexOf(element)];
      }
    }
  }
  return allowed;
}

/**
 * The values each local constraint over the element allows it, one at a time, from the masks:
 * what a player sees at once. Constraints with more open elements than `maxScope` tell nothing.
 */
export function allowedByOne(model: ConstraintModel, masks: Uint8Array, element: number, maxScope: number): number {
  let allowed = masks[element];
  model.constraints.forEach((constraint, c) => {
    if (!constraint.scope.includes(element)) return;
    const scope = scopeOf(model, [c]);
    if (scope.filter((e) => popcount(masks[e]) > 1).length > maxScope) return;
    const support = supported(model, masks, [c], scope, false);
    allowed &= support ? support[scope.indexOf(element)] : 0;
  });
  return allowed;
}

/** The values a mask allows, as "{1,2}". */
export function maskName(model: ConstraintModel, mask: number): string {
  return `{${model.values.filter((_, i) => mask & bit(i)).join(",")}}`;
}

/** The masks the puzzle starts from. */
export function initialMasks(model: ConstraintModel): Uint8Array {
  return model.initial?.slice() ?? fullMasks(model);
}

/** The masks of the values all allowed. */
export function fullMasks(model: ConstraintModel): Uint8Array {
  return new Uint8Array(model.elementCount).fill(bit(model.values.length) - 1);
}

export { bit, popcount };

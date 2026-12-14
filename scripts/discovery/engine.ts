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
  kind: "local" | "count" | "packing" | "branch";
  /** The number of local constraints used, and the global rules if any, the number of sums, or the number of ways branched into. */
  level: number;
  /** For branching steps, the ways that hold after the simplest steps. */
  alive?: number;
  /** For counting and packing steps, the sums, each added (1) or subtracted (-1). */
  sums?: { constraint: number; sign: number }[];
  constraints: number[];
  globals: boolean;
  /** The values it rules out. */
  ruledOut: Fact[];
  /** Per value ruled out, a minimal set of facts known before that it needs. */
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
  const position = new Map(scope.map((e, i) => [e, i]));
  // Each constraint is checked once its last element is assigned, and before as far as it can be.
  const due: number[][] = scope.map(() => []);
  const early: number[][] = scope.map(() => []);
  for (const c of constraints) {
    const at = model.constraints[c].scope.map((e) => position.get(e)!);
    const last = Math.max(...at);
    due[last].push(c);
    if (model.constraints[c].possible) for (const i of new Set(at)) if (i < last) early[i].push(c);
  }
  const values = new Array<number>(scope.length).fill(-1);
  const support = new Array<number>(scope.length).fill(0);
  const work = globals ? masks.slice() : masks;
  let any = false;
  const walk = (i: number) => {
    if (i === scope.length) {
      if (globals) {
        for (let k = 0; k < scope.length; k++) work[scope[k]] = bit(values[k]);
        if (model.globals.some((g) => g.broken(work))) return;
      }
      any = true;
      for (let k = 0; k < scope.length; k++) support[k] |= bit(values[k]);
      return;
    }
    const mask = masks[scope[i]];
    for (let v = 0; v < model.values.length; v++) {
      if (!(mask & bit(v))) continue;
      values[i] = v;
      let ok = true;
      for (const c of due[i]) {
        const constraint = model.constraints[c];
        if (!constraint.holds(constraint.scope.map((e) => model.values[values[position.get(e)!]]))) {
          ok = false;
          break;
        }
      }
      for (const c of early[i]) {
        if (!ok) break;
        const constraint = model.constraints[c];
        ok = constraint.possible!(constraint.scope.map((e) => {
          const v = values[position.get(e)!];
          return v < 0 ? -1 : model.values[v];
        }));
      }
      if (ok) walk(i + 1);
    }
    values[i] = -1;
  };
  walk(0);
  return any ? support : null;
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
  const open = () => scope.filter((e) => popcount(relaxed[e]) > 1).length;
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

/** The sets of `size` local constraints joined through shared elements, each sorted. */
function joinedSets(model: ConstraintModel, size: number, of: number[][]): number[][] {
  if (size === 1) return model.constraints.map((_, i) => [i]);
  const smaller = joinedSets(model, size - 1, of);
  const seen = new Set<string>();
  const sets: number[][] = [];
  for (const set of smaller) {
    const near = new Set<number>();
    for (const c of set) for (const e of model.constraints[c].scope) for (const d of of[e]) if (!set.includes(d)) near.add(d);
    for (const d of near) {
      const grown = [...set, d].sort((a, b) => a - b);
      const key = grown.join(",");
      if (seen.has(key)) continue;
      seen.add(key);
      sets.push(grown);
    }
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
    const open = scope.filter((e) => popcount(masks[e]) > 1).length;
    if (open === 0 || open > maxScope) continue;
    if (consider(set, scope) === "broken") return "broken";
  }
  return steps;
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
      const open = scope.filter((e) => popcount(masks[e]) > 1).length;
      if (open > maxScope) continue;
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
  const { maxLevel = 3, maxGlobalLevel = 2, maxScope = 12, maxGlobalScope = 8, maxCountLevel = 0, packing = false, maxBranch = 0, eliminate = false, until } = options;
  const of: number[][] = Array.from({ length: model.elementCount }, () => []);
  model.constraints.forEach((c, i) => c.scope.forEach((e) => of[e].push(i)));
  const setsBySize: number[][][] = [[]];
  for (let k = 1; k <= Math.max(maxLevel, maxGlobalLevel); k++) setsBySize.push(joinedSets(model, k, of));
  const counting = model.linear?.length ? maxCountLevel : 0;
  const sumsBySize: number[][][] = [[]];
  for (let k = 1; k <= counting; k++) sumsBySize.push(joinedSums(model, k));
  // The levels in the order they are tried: each number of local constraints alone, then with the
  // global rules, which take the whole board in, then counting with as many sums; branching last,
  // with fewer ways first, as it follows each way over the whole board.
  type Rung = { kind: "local"; level: number; globals: boolean } | { kind: "count" | "packing" | "branch"; level: number };
  const ladder: Rung[] = [];
  for (let k = 1; k <= Math.max(maxLevel, counting); k++) {
    if (k <= maxLevel) ladder.push({ kind: "local", level: k, globals: false });
    if (k <= maxLevel && model.globals.length > 0 && k - 1 <= maxGlobalLevel) ladder.push({ kind: "local", level: k - 1, globals: true });
    if (k <= counting) ladder.push({ kind: "count", level: k });
    if (k === 2 && packing && counting > 0) ladder.push({ kind: "packing", level: 1 });
  }
  for (let k = 2; k <= maxBranch; k++) ladder.push({ kind: "branch", level: k });
  const masks = initial.slice();
  const steps: Step[] = [];
  while (!until?.(masks)) {
    let progressed = false;
    for (const rung of ladder) {
      const found =
        rung.kind === "local"
          ? stepsAt(model, masks, rung.level, rung.globals, setsBySize[rung.level] ?? [], rung.globals ? maxGlobalScope : maxScope)
          : rung.kind === "branch"
            ? branchingSteps(model, masks, of, rung.level, maxScope, eliminate)
            : countingSteps(model, masks, rung.level, rung.kind, sumsBySize[rung.level]);
      if (found === "broken") return { steps, masks, solved: false, broken: true };
      if (found.length === 0) continue;
      for (const step of found) {
        steps.push(step);
        for (const f of step.ruledOut) masks[f.element] &= ~bit(f.value);
      }
      progressed = true;
      break;
    }
    if (!progressed) break;
  }
  return { steps, masks, solved: masks.every((m) => popcount(m) === 1), broken: false };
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

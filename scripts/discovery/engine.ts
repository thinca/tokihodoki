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
  constraints: LocalConstraint[];
  globals: GlobalRule[];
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
  /** The number of local constraints used, and the global rules if any. */
  level: number;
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
}

const bit = (i: number) => 1 << i;

function popcount(x: number): number {
  let n = 0;
  for (; x; x &= x - 1) n++;
  return n;
}

/** The elements of the constraints, in order. */
function scopeOf(model: ConstraintModel, constraints: number[]): number[] {
  const set = new Set<number>();
  for (const c of constraints) for (const e of model.constraints[c].scope) set.add(e);
  return [...set].sort((a, b) => a - b);
}

/**
 * The values of the scope that some assignment allowed by the masks takes, as masks aligned with
 * the scope, satisfying the constraints and, when asked, not breaking the global rules; null when
 * there is no such assignment.
 */
function supported(model: ConstraintModel, masks: Uint8Array, constraints: number[], scope: number[], globals: boolean): number[] | null {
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
    steps.push({ level, constraints, globals, ruledOut, needs: ruledOut.map((f) => neededFacts(model, masks, constraints, scope, globals, f, maxScope)), before });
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

/** Solves the puzzle in the smallest steps available at each point, from `initial` masks. */
export function trace(model: ConstraintModel, initial: Uint8Array, options: TraceOptions = {}): Trace {
  const { maxLevel = 3, maxGlobalLevel = 2, maxScope = 12, maxGlobalScope = 8 } = options;
  const of: number[][] = Array.from({ length: model.elementCount }, () => []);
  model.constraints.forEach((c, i) => c.scope.forEach((e) => of[e].push(i)));
  const setsBySize: number[][][] = [[]];
  for (let k = 1; k <= Math.max(maxLevel, maxGlobalLevel); k++) setsBySize.push(joinedSets(model, k, of));
  // The levels in the order they are tried: each number of local constraints alone, then with the
  // global rules, which take the whole board in.
  const ladder: [number, boolean][] = [];
  for (let k = 1; k <= maxLevel; k++) {
    ladder.push([k, false]);
    if (model.globals.length > 0 && k - 1 <= maxGlobalLevel) ladder.push([k - 1, true]);
  }
  const masks = initial.slice();
  const steps: Step[] = [];
  for (;;) {
    let progressed = false;
    for (const [level, globals] of ladder) {
      const found = stepsAt(model, masks, level, globals, setsBySize[level] ?? [], globals ? maxGlobalScope : maxScope);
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

/** The masks of the values all allowed. */
export function fullMasks(model: ConstraintModel): Uint8Array {
  return new Uint8Array(model.elementCount).fill(bit(model.values.length) - 1);
}

export { bit, popcount };

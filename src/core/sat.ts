/**
 * A literal: variable v (from 0) true is 2v, false is 2v + 1.
 */
export type Literal = number;

export const positive = (v: number): Literal => 2 * v;
export const negative = (v: number): Literal => 2 * v + 1;
export const negate = (lit: Literal): Literal => lit ^ 1;

interface Clause {
  lits: Literal[];
  learned: boolean;
  /** Number of decision levels among the literals when learned: the fewer, the more useful. */
  lbd: number;
  deleted: boolean;
}

const RESTART_UNIT = 100;
const FIRST_REDUCE = 2000;
const REDUCE_STEP = 300;
const DEADLINE_CHECK_INTERVAL = 256;
/**
 * Decisions between asks to `check`: asking at every one makes easy problems several times
 * slower, as finding the groups of cells costs more than a few wrong decisions.
 */
const CHECK_INTERVAL = 4;

/** The Luby sequence 1 1 2 1 1 2 4 1 1 2 …, the restart intervals that suit most problems. */
function luby(i: number): number {
  let size = 1;
  let seq = 0;
  while (size < i + 1) {
    seq++;
    size = 2 * size + 1;
  }
  let x = i;
  while (size - 1 !== x) {
    size = (size - 1) >> 1;
    seq--;
    x %= size;
  }
  return 2 ** seq;
}

/**
 * A conflict-driven clause-learning SAT solver: it decides variables, propagates the clauses
 * that become unit, and on a conflict learns a clause that rules out its cause and jumps back.
 * Clauses can be added after a solve, to solve again with the clauses learned so far.
 */
export class SatSolver {
  private clauses: Clause[] = [];
  /** watches[lit]: clauses watching lit, visited when lit becomes false. */
  private watches: Clause[][] = [];
  /** Per variable: 1 true, -1 false, 0 unassigned. */
  private assigns: Int8Array = new Int8Array(0);
  private levels: Int32Array = new Int32Array(0);
  private reasons: (Clause | null)[] = [];
  private phases: Int8Array = new Int8Array(0);
  private activity: Float64Array = new Float64Array(0);
  private activityInc = 1;
  private heap: number[] = [];
  private heapIndex: Int32Array = new Int32Array(0);
  private seen: Uint8Array = new Uint8Array(0);
  private trail: Literal[] = [];
  private trailLimits: number[] = [];
  private head = 0;
  private learnedCount = 0;
  private reduceLimit = FIRST_REDUCE;
  private unsatisfiable = false;
  private count = 0;

  get variableCount(): number {
    return this.count;
  }

  newVariable(): number {
    const v = this.count++;
    if (v >= this.assigns.length) this.grow(Math.max(16, 2 * this.assigns.length));
    this.watches.push([], []);
    this.reasons.push(null);
    this.heapIndex[v] = -1;
    this.heapInsert(v);
    return v;
  }

  /** Adds a clause; false when the clauses can no longer be satisfied. */
  addClause(clause: readonly Literal[]): boolean {
    if (this.unsatisfiable) return false;
    this.backtrack(0);
    const lits: Literal[] = [];
    for (const lit of new Set(clause)) {
      if (clause.includes(negate(lit))) return true;
      const value = this.literalValue(lit);
      if (value > 0) return true;
      if (value === 0) lits.push(lit);
    }
    if (lits.length === 0) {
      this.unsatisfiable = true;
      return false;
    }
    if (lits.length === 1) {
      this.assign(lits[0], null);
      if (this.propagate()) this.unsatisfiable = true;
      return !this.unsatisfiable;
    }
    this.attach({ lits, learned: false, lbd: 0, deleted: false });
    return true;
  }

  /**
   * Looks for an assignment satisfying every clause: true when found, to be read by value, false
   * when there is none, null when the deadline passed first. `check` is asked, whenever nothing
   * more follows from the clauses, for clauses that the assignment so far breaks (each literal
   * false), such as for rules too large to be added up front; the search goes back as from any
   * other conflict.
   */
  solve(deadline = Infinity, check?: (value: (v: number) => number) => Literal[][]): boolean | null {
    if (this.unsatisfiable) return false;
    this.backtrack(0);
    if (this.propagate()) {
      this.unsatisfiable = true;
      return false;
    }
    let conflicts = 0;
    let checks = 0;
    let restarts = 0;
    let restartAt = luby(0) * RESTART_UNIT;
    for (;;) {
      let conflict = this.propagate();
      if (!conflict && check && ++checks % CHECK_INTERVAL === 0) conflict = this.broken(check);
      if (conflict) {
        conflicts++;
        if (this.trailLimits.length === 0) {
          this.unsatisfiable = true;
          return false;
        }
        const { learned, level } = this.analyze(conflict);
        this.backtrack(level);
        if (learned.length === 1) {
          this.assign(learned[0], null);
        } else {
          const clause = { lits: learned, learned: true, lbd: this.lbd(learned), deleted: false };
          this.attach(clause);
          this.learnedCount++;
          this.assign(learned[0], clause);
        }
        this.activityInc /= 0.95;
        if (conflicts % DEADLINE_CHECK_INTERVAL === 0 && performance.now() > deadline) {
          this.backtrack(0);
          return null;
        }
        continue;
      }
      if (conflicts >= restartAt) {
        restarts++;
        restartAt = conflicts + luby(restarts) * RESTART_UNIT;
        this.backtrack(0);
      }
      if (this.learnedCount >= this.reduceLimit) {
        this.reduce();
        this.reduceLimit += REDUCE_STEP;
      }
      const v = this.pickBranch();
      if (v < 0) return true;
      this.trailLimits.push(this.trail.length);
      this.assign(this.phases[v] > 0 ? positive(v) : negative(v), null);
    }
  }

  /**
   * The first clause from `check` that the assignment breaks, added as learned, with the search
   * taken back to the deepest level among its literals so that it reads as a conflict there.
   */
  private broken(check: (value: (v: number) => number) => Literal[][]): Clause | null {
    for (const found of check((v) => this.assigns[v])) {
      const lits = [...new Set(found)];
      if (lits.length === 0 || lits.some((lit) => this.literalValue(lit) >= 0)) continue;
      const level = Math.max(...lits.map((lit) => this.levels[lit >> 1]));
      if (level === 0) {
        this.backtrack(0);
        return { lits, learned: false, lbd: 0, deleted: false };
      }
      this.backtrack(level);
      lits.sort((x, y) => this.levels[y >> 1] - this.levels[x >> 1]);
      const clause = { lits, learned: lits.length > 1, lbd: this.lbd(lits), deleted: false };
      if (lits.length > 1) {
        this.attach(clause);
        this.learnedCount++;
      }
      return clause;
    }
    return null;
  }

  /** The value of the variable in the assignment the last solve found. */
  value(v: number): boolean {
    return this.phases[v] > 0;
  }

  private grow(size: number): void {
    const extend = <T extends Int8Array | Int32Array | Float64Array | Uint8Array>(old: T, make: (n: number) => T): T => {
      const next = make(size);
      next.set(old as never);
      return next;
    };
    this.assigns = extend(this.assigns, (n) => new Int8Array(n));
    this.levels = extend(this.levels, (n) => new Int32Array(n));
    this.phases = extend(this.phases, (n) => new Int8Array(n));
    this.activity = extend(this.activity, (n) => new Float64Array(n));
    this.heapIndex = extend(this.heapIndex, (n) => new Int32Array(n));
    this.seen = extend(this.seen, (n) => new Uint8Array(n));
  }

  private literalValue(lit: Literal): number {
    const value = this.assigns[lit >> 1];
    return lit & 1 ? -value : value;
  }

  private assign(lit: Literal, reason: Clause | null): void {
    const v = lit >> 1;
    this.assigns[v] = lit & 1 ? -1 : 1;
    this.phases[v] = this.assigns[v];
    this.levels[v] = this.trailLimits.length;
    this.reasons[v] = reason;
    this.trail.push(lit);
  }

  private attach(clause: Clause): void {
    this.clauses.push(clause);
    this.watches[clause.lits[0]].push(clause);
    this.watches[clause.lits[1]].push(clause);
  }

  /** Propagates the assignments on the trail; returns a clause made false, if any. */
  private propagate(): Clause | null {
    while (this.head < this.trail.length) {
      const falseLit = negate(this.trail[this.head++]);
      const watching = this.watches[falseLit];
      let kept = 0;
      let conflict: Clause | null = null;
      let i = 0;
      for (; i < watching.length; i++) {
        const clause = watching[i];
        if (clause.deleted) continue;
        const lits = clause.lits;
        if (lits[0] === falseLit) {
          lits[0] = lits[1];
          lits[1] = falseLit;
        }
        if (this.literalValue(lits[0]) > 0) {
          watching[kept++] = clause;
          continue;
        }
        let moved = false;
        for (let k = 2; k < lits.length; k++) {
          if (this.literalValue(lits[k]) >= 0) {
            lits[1] = lits[k];
            lits[k] = falseLit;
            this.watches[lits[1]].push(clause);
            moved = true;
            break;
          }
        }
        if (moved) continue;
        watching[kept++] = clause;
        if (this.literalValue(lits[0]) < 0) {
          conflict = clause;
          i++;
          break;
        }
        this.assign(lits[0], clause);
      }
      for (; i < watching.length; i++) watching[kept++] = watching[i];
      watching.length = kept;
      if (conflict) return conflict;
    }
    return null;
  }

  /**
   * Walks back from the conflict to the first literal of the current level that all its paths go
   * through, giving a clause with that literal negated first and the level to jump back to.
   */
  private analyze(conflict: Clause): { learned: Literal[]; level: number } {
    const level = this.trailLimits.length;
    const learned: Literal[] = [0];
    let pending = 0;
    let index = this.trail.length - 1;
    let clause: Clause | null = conflict;
    let lit = -1;
    do {
      for (const q of clause!.lits) {
        if (q === lit) continue;
        const v = q >> 1;
        if (this.seen[v] || this.levels[v] === 0) continue;
        this.seen[v] = 1;
        this.bump(v);
        if (this.levels[v] === level) pending++;
        else learned.push(q);
      }
      if (clause!.learned) clause!.lbd = Math.min(clause!.lbd, this.lbd(clause!.lits));
      while (!this.seen[this.trail[index] >> 1]) index--;
      lit = this.trail[index--];
      clause = this.reasons[lit >> 1];
      this.seen[lit >> 1] = 0;
      pending--;
    } while (pending > 0);
    learned[0] = negate(lit);
    let back = 0;
    let at = 1;
    for (let i = 1; i < learned.length; i++) {
      this.seen[learned[i] >> 1] = 0;
      if (this.levels[learned[i] >> 1] > back) {
        back = this.levels[learned[i] >> 1];
        at = i;
      }
    }
    if (learned.length > 1) [learned[1], learned[at]] = [learned[at], learned[1]];
    return { learned, level: back };
  }

  private lbd(lits: readonly Literal[]): number {
    return new Set(lits.map((lit) => this.levels[lit >> 1])).size;
  }

  private backtrack(level: number): void {
    if (this.trailLimits.length <= level) return;
    const limit = this.trailLimits[level];
    for (let i = this.trail.length - 1; i >= limit; i--) {
      const v = this.trail[i] >> 1;
      this.assigns[v] = 0;
      this.reasons[v] = null;
      if (this.heapIndex[v] < 0) this.heapInsert(v);
    }
    this.trail.length = limit;
    this.trailLimits.length = level;
    this.head = limit;
  }

  /** Forgets the less useful half of the learned clauses, which otherwise slow propagation down. */
  private reduce(): void {
    const locked = (c: Clause) => {
      const v = c.lits[0] >> 1;
      return this.reasons[v] === c && this.literalValue(c.lits[0]) > 0;
    };
    const candidates = this.clauses.filter((c) => c.learned && c.lbd > 2 && !locked(c)).sort((a, b) => b.lbd - a.lbd);
    for (const c of candidates.slice(0, candidates.length >> 1)) c.deleted = true;
    this.clauses = this.clauses.filter((c) => !c.deleted);
    this.learnedCount = this.clauses.filter((c) => c.learned).length;
  }

  private bump(v: number): void {
    if ((this.activity[v] += this.activityInc) > 1e100) {
      for (let i = 0; i < this.count; i++) this.activity[i] *= 1e-100;
      this.activityInc *= 1e-100;
    }
    if (this.heapIndex[v] >= 0) this.heapUp(this.heapIndex[v]);
  }

  private pickBranch(): number {
    while (this.heap.length > 0) {
      const v = this.heapPop();
      if (this.assigns[v] === 0) return v;
    }
    return -1;
  }

  private heapInsert(v: number): void {
    this.heapIndex[v] = this.heap.length;
    this.heap.push(v);
    this.heapUp(this.heap.length - 1);
  }

  private heapPop(): number {
    const top = this.heap[0];
    const last = this.heap.pop()!;
    this.heapIndex[top] = -1;
    if (this.heap.length > 0) {
      this.heap[0] = last;
      this.heapIndex[last] = 0;
      this.heapDown(0);
    }
    return top;
  }

  private heapUp(i: number): void {
    const { heap, activity, heapIndex } = this;
    const v = heap[i];
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (activity[heap[parent]] >= activity[v]) break;
      heap[i] = heap[parent];
      heapIndex[heap[i]] = i;
      i = parent;
    }
    heap[i] = v;
    heapIndex[v] = i;
  }

  private heapDown(i: number): void {
    const { heap, activity, heapIndex } = this;
    const v = heap[i];
    for (;;) {
      let child = 2 * i + 1;
      if (child >= heap.length) break;
      if (child + 1 < heap.length && activity[heap[child + 1]] > activity[heap[child]]) child++;
      if (activity[heap[child]] <= activity[v]) break;
      heap[i] = heap[child];
      heapIndex[heap[i]] = i;
      i = child;
    }
    heap[i] = v;
    heapIndex[v] = i;
  }
}

/**
 * Adds clauses making at least `least` and at most `most` of the literals true, through counters
 * "at least j of the first i are true" that follow both ways, so that propagation sees as much as
 * the count allows.
 */
export function addCount(solver: SatSolver, lits: readonly Literal[], least: number, most: number): boolean {
  const n = lits.length;
  least = Math.max(least, 0);
  most = Math.min(most, n);
  if (least > most) return solver.addClause([]);
  if (most === 0) return lits.every((lit) => solver.addClause([negate(lit)]));
  if (least === n) return lits.every((lit) => solver.addClause([lit]));
  const top = most < n ? most : least - 1;
  if (top < 0) return true;
  // counters[j]: at least j + 1 of lits[0..i] are true.
  let previous: number[] = [];
  let ok = true;
  for (let i = 0; i < n; i++) {
    const x = lits[i];
    const current = Array.from({ length: Math.min(i + 1, top + 1) }, () => solver.newVariable());
    current.forEach((r, j) => {
      const below = previous[j];
      const lower = j === 0 ? null : previous[j - 1];
      if (below !== undefined) ok &&= solver.addClause([negative(below), positive(r)]);
      ok &&= solver.addClause(lower === null ? [negate(x), positive(r)] : [negate(x), negative(lower), positive(r)]);
      const viaBelow = below === undefined ? [] : [positive(below)];
      ok &&= solver.addClause([negative(r), ...viaBelow, x]);
      if (lower !== null) ok &&= solver.addClause([negative(r), ...viaBelow, positive(lower)]);
    });
    previous = current;
  }
  if (least > 0) ok &&= solver.addClause([positive(previous[least - 1])]);
  if (most < n) ok &&= solver.addClause([negative(previous[most])]);
  return ok;
}

export interface UniqueSolveResult {
  status: "solved" | "multiple" | "contradiction" | "stuck";
  /** The values of the variables asked for, in the (first) solution found. */
  values: boolean[] | null;
  /** Those in another solution, when there is one. */
  other: boolean[] | null;
}

/**
 * Solves, then solves again without the solution found to tell whether it is the only one. Rules
 * too large to be added at first, such as connectivity, come from `cuts`: given a solution, it
 * returns clauses ruling it out where it breaks them, or none where it keeps them. `check` finds
 * the same while the search goes on, from the variables decided so far (1, -1, or 0 undecided),
 * which saves finding many solutions that break them.
 */
export function solveUniquely(
  solver: SatSolver,
  variables: readonly number[],
  cuts: (value: (v: number) => boolean) => Literal[][],
  deadline: number,
  check?: (value: (v: number) => number) => Literal[][],
): UniqueSolveResult {
  let first: boolean[] | null = null;
  for (;;) {
    const found = performance.now() > deadline ? null : solver.solve(deadline, check);
    if (found === null) return { status: "stuck", values: first, other: null };
    if (!found) return { status: first ? "solved" : "contradiction", values: first, other: null };
    const clauses = cuts((v) => solver.value(v));
    if (clauses.length > 0) {
      for (const clause of clauses) solver.addClause(clause);
      continue;
    }
    const values = variables.map((v) => solver.value(v));
    if (first) return { status: "multiple", values: first, other: values };
    first = values;
    solver.addClause(variables.map((v, i) => (values[i] ? negative(v) : positive(v))));
  }
}

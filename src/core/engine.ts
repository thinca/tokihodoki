import {
  cloneState,
  type BoardState,
  type Change,
  type Contradiction,
  type Deduction,
  type Highlight,
  type Problem,
  type PuzzleDefinition,
  type Technique,
} from "./types.ts";

export interface PropagationResult {
  state: BoardState;
  steps: Deduction[];
  contradiction: Contradiction | null;
}

export interface Hypothesis {
  assumption: Change;
  /** Deductions made after the assumption, in order. */
  steps: Deduction[];
  contradiction: Contradiction;
  /** State right before the contradiction was found. */
  hypotheticalState: BoardState;
  /** What can be concluded because the assumption failed. */
  conclusion: Change[];
}

export type Hint =
  | { type: "solved" }
  | { type: "contradiction"; contradiction: Contradiction }
  | {
      type: "deduction";
      deduction: Deduction;
      technique: Technique<Problem>;
      /** Whether the deduction became possible through the player's last move. */
      followsLastMove: boolean;
    }
  | { type: "hypothesis"; hypothesis: Hypothesis }
  | { type: "stuck" };

export function sortedTechniques<P extends Problem>(def: PuzzleDefinition<P>): Technique<P>[] {
  return def.techniques.slice().sort((a, b) => a.difficulty - b.difficulty);
}

function conflictOf(state: BoardState, change: Change): boolean {
  const current = state[change.layer][change.index];
  return current !== 0 && current !== change.value;
}


/**
 * Applies deductions until no technique finds anything.
 * Deductions of one technique are collected from the same snapshot before being applied,
 * so each of them is sound regardless of the application order.
 */
export function propagate<P extends Problem>(
  def: PuzzleDefinition<P>,
  problem: P,
  initial: BoardState,
  options: { maxSteps?: number; maxDifficulty?: number } = {},
): PropagationResult {
  const maxSteps = options.maxSteps ?? Infinity;
  const techniques = sortedTechniques(def).filter((t) => t.difficulty <= (options.maxDifficulty ?? Infinity));
  const state = cloneState(initial);
  const steps: Deduction[] = [];

  for (;;) {
    const contradiction = def.findContradiction(problem, state);
    if (contradiction) return { state, steps, contradiction };
    if (steps.length >= maxSteps) return { state, steps, contradiction: null };

    let progressed = false;
    for (const technique of techniques) {
      const found = [...technique.find(problem, state)];
      if (found.length === 0) continue;
      for (const deduction of found) {
        const effective = deduction.changes.filter((ch) => state[ch.layer][ch.index] !== ch.value);
        if (effective.length === 0) continue;
        const conflict = effective.find((ch) => conflictOf(state, ch));
        if (conflict) {
          return {
            state,
            steps,
            contradiction: {
              message: `${deduction.message}が、すでに別の状態に決まっています。`,
              highlights: [...deduction.reasons, ...highlightsOfChanges([conflict], "error")],
            },
          };
        }
        for (const ch of effective) state[ch.layer][ch.index] = ch.value;
        steps.push({ ...deduction, changes: effective });
        progressed = true;
        if (steps.length >= maxSteps) break;
      }
      if (progressed) break;
    }
    if (!progressed) return { state, steps, contradiction: null };
  }
}

/**
 * The first deduction of the easiest applicable technique. Among its deductions, one that
 * relies on `lastMove` is preferred, as players look around where they have just played.
 */
export function firstDeduction<P extends Problem>(
  def: PuzzleDefinition<P>,
  problem: P,
  state: BoardState,
  lastMove: readonly Change[] = [],
): { deduction: Deduction; technique: Technique<P>; followsLastMove: boolean } | null {
  const moved = new Set(lastMove.map((ch) => `${ch.layer === "cells" ? "cell" : "edge"}:${ch.index}`));
  const followsLastMove = (d: Deduction) => d.reasons.some((h) => moved.has(`${h.kind}:${h.index}`));
  for (const technique of sortedTechniques(def)) {
    let first: Deduction | null = null;
    for (const deduction of technique.find(problem, state)) {
      if (!deduction.changes.some((ch) => state[ch.layer][ch.index] === 0)) continue;
      if (followsLastMove(deduction)) return { deduction, technique, followsLastMove: true };
      first ??= deduction;
      if (moved.size === 0) break;
    }
    if (first) return { deduction: first, technique, followsLastMove: false };
  }
  return null;
}

export interface HypothesisOptions {
  /** Upper bound of deductions followed after an assumption. */
  maxSteps?: number;
  /** Stops searching once a hypothesis this short is found. */
  goodEnough?: number;
  timeLimitMs?: number;
}

/** Finds an assumption that quickly leads to a contradiction. */
export function findHypothesis<P extends Problem>(
  def: PuzzleDefinition<P>,
  problem: P,
  state: BoardState,
  options: HypothesisOptions = {},
): Hypothesis | null {
  const maxSteps = options.maxSteps ?? 300;
  const goodEnough = options.goodEnough ?? 4;
  const deadline = performance.now() + (options.timeLimitMs ?? 3000);
  let best: Hypothesis | null = null;

  for (const candidate of def.assumptionCandidates(problem, state)) {
    const failures: Hypothesis[] = [];
    for (const value of candidate.values) {
      const assumption: Change = { layer: candidate.layer, index: candidate.index, value };
      const assumed = cloneState(state);
      assumed[candidate.layer][candidate.index] = value;
      const limit = best ? Math.min(maxSteps, best.steps.length) : maxSteps;
      const result = propagate(def, problem, assumed, { maxSteps: limit });
      if (result.contradiction) {
        failures.push({
          assumption,
          steps: result.steps,
          contradiction: result.contradiction,
          hypotheticalState: result.state,
          conclusion: [],
        });
      }
    }
    const survivors = candidate.values.filter((v) => !failures.some((f) => f.assumption.value === v));
    if (survivors.length === 1 && failures.length > 0) {
      const shortest = failures.reduce((a, b) => (a.steps.length <= b.steps.length ? a : b));
      const conclusion: Change[] = [{ layer: candidate.layer, index: candidate.index, value: survivors[0] }];
      if (!best || shortest.steps.length < best.steps.length) {
        best = { ...shortest, conclusion };
        if (best.steps.length <= goodEnough) return best;
      }
    }
    if (performance.now() > deadline) break;
  }
  return best;
}

export function findHint<P extends Problem>(
  def: PuzzleDefinition<P>,
  problem: P,
  state: BoardState,
  options: HypothesisOptions & { lastMove?: readonly Change[] } = {},
): Hint {
  const contradiction = def.findContradiction(problem, state);
  if (contradiction) return { type: "contradiction", contradiction };
  if (def.check(problem, state).solved) return { type: "solved" };
  const found = firstDeduction(def, problem, state, options.lastMove);
  if (found) {
    return {
      type: "deduction",
      deduction: found.deduction,
      technique: found.technique as unknown as Technique<Problem>,
      followsLastMove: found.followsLastMove,
    };
  }
  const hypothesis = findHypothesis(def, problem, state, options);
  if (hypothesis) return { type: "hypothesis", hypothesis };
  return { type: "stuck" };
}

export interface SolveResult {
  status: "solved" | "contradiction" | "stuck";
  state: BoardState;
  /** Number of hypotheses needed (a rough difficulty indicator). */
  hypotheses: number;
}

/** Solves using only sound deductions, so a "solved" result is the unique solution. */
export function solve<P extends Problem>(
  def: PuzzleDefinition<P>,
  problem: P,
  initial: BoardState,
  options: { timeLimitMs?: number } = {},
): SolveResult {
  const deadline = performance.now() + (options.timeLimitMs ?? 10000);
  let state = cloneState(initial);
  let hypotheses = 0;
  for (;;) {
    const result = propagate(def, problem, state);
    state = result.state;
    if (result.contradiction) return { status: "contradiction", state, hypotheses };
    if (def.check(problem, state).solved) {
      return { status: "solved", state: def.completeSolution(problem, state), hypotheses };
    }
    const remaining = deadline - performance.now();
    if (remaining <= 0) return { status: "stuck", state, hypotheses };
    const hypothesis = findHypothesis(def, problem, state, { goodEnough: Infinity, maxSteps: 2000, timeLimitMs: remaining });
    if (!hypothesis) return { status: "stuck", state, hypotheses };
    hypotheses++;
    for (const ch of hypothesis.conclusion) state[ch.layer][ch.index] = ch.value;
  }
}

/** Elements the player decided differently from the solution. */
export function findMistakes(state: BoardState, solution: BoardState): Highlight[] {
  const mistakes: Highlight[] = [];
  state.cells.forEach((v, i) => {
    if (v !== 0 && v !== solution.cells[i]) mistakes.push({ kind: "cell", index: i, role: "error" });
  });
  state.edges.forEach((v, i) => {
    if (v !== 0 && v !== solution.edges[i]) mistakes.push({ kind: "edge", index: i, role: "error" });
  });
  return mistakes;
}

export function highlightsOfChanges(changes: Change[], role: Highlight["role"]): Highlight[] {
  return changes.map((ch) => ({ kind: ch.layer === "cells" ? "cell" : "edge", index: ch.index, role }));
}

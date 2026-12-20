import { propagate, propagateNested, type Assessment } from "../src/core/engine.ts";
import { cloneState, type AssumptionCandidate, type BoardState, type Problem, type PuzzleDefinition } from "../src/core/types.ts";

const GAIN_MAX_STEPS = 60;
const NESTED_MAX_STEPS = 30;

/**
 * The puzzle searched with its techniques here rather than in the compiled engine, which has them
 * all: for the tests of how an assumption is told on boards that techniques left out decide, and
 * to check that the compiled engine deduces as the techniques here.
 */
export function searchedHere<P extends Problem>(def: PuzzleDefinition<P>): PuzzleDefinition<P> {
  const here: PuzzleDefinition<P> = {
    ...def,
    native: {
      candidates: (problem, state) => def.assumptionCandidates(problem, state),
      tryAssumption: (problem, state, candidate, maxSteps, nested, maxDifficulty) => tryAssumption(here, problem, state, candidate, maxSteps, nested, maxDifficulty),
      nestedStep(problem, state) {
        const difficulties = [...new Set(here.techniques.map((t) => t.difficulty))].sort((a, b) => a - b);
        const maxDifficulty = difficulties[Math.floor((difficulties.length - 1) / 2)];
        let best: Assessment | null = null;
        for (const candidate of here.assumptionCandidates(problem, state)) {
          if (best?.steps === 0) break;
          best = tryAssumption(here, problem, state, candidate, best ? best.steps - 1 : NESTED_MAX_STEPS, false, maxDifficulty) ?? best;
        }
        return best;
      },
    },
  };
  return here;
}

function tryAssumption<P extends Problem>(
  def: PuzzleDefinition<P>,
  problem: P,
  state: BoardState,
  candidate: AssumptionCandidate,
  maxSteps: number,
  nested: boolean,
  maxDifficulty: number,
): Assessment | null {
  const failures: { value: number; steps: number }[] = [];
  for (const value of candidate.values) {
    const assumed = cloneState(state);
    assumed[candidate.layer][candidate.index] = value;
    const result = nested ? propagateNested(def, problem, assumed, maxSteps) : propagate(def, problem, assumed, { maxSteps, maxDifficulty });
    if (result.contradiction) failures.push({ value, steps: result.steps.length });
  }
  const survivors = candidate.values.filter((v) => !failures.some((f) => f.value === v));
  if (survivors.length !== 1 || failures.length === 0) return null;
  const shortest = failures.reduce((a, b) => (a.steps <= b.steps ? a : b));
  const conclusion = [{ layer: candidate.layer, index: candidate.index, value: survivors[0] }];
  const concluded = cloneState(state);
  for (const ch of conclusion) concluded[ch.layer][ch.index] = ch.value;
  const gain = propagate(def, problem, concluded, { maxSteps: GAIN_MAX_STEPS }).steps.reduce((n, step) => n + step.changes.length, 0);
  return { assumption: { layer: candidate.layer, index: candidate.index, value: shortest.value }, steps: shortest.steps, conclusion, nested, gain };
}

import init, { initSync } from "../native/tokihodoki_engine.js";
import type { AssumptionCandidate, BoardState, Change, Deduction, Layer, Problem, Technique } from "./types.ts";
import type { Assessment, NativeSearch } from "./engine.ts";

/**
 * Loads the engine compiled to WebAssembly (wasm/, built by `npm run wasm`), which the puzzles
 * find their deductions with. The page and the workers fetch it; Node is given its bytes
 * (`native-node.ts`).
 */
export async function loadNative(bytes?: BufferSource): Promise<void> {
  if (bytes) initSync({ module: bytes });
  else await init();
}

/** A change as the compiled engine passes it, with the layer as a number. */
interface NativeChange {
  layer: number;
  index: number;
  value: number;
}

/** A deduction as a compiled technique finds it: the numbers its explanation tells come as `facts`. */
export interface RawDeduction {
  changes: Change[];
  /** The elements it follows from, to tell a deduction following a move. */
  reasons: Change[];
  facts: number[][];
}

/** The methods every puzzle class of the compiled engine has. */
export interface NativePuzzle {
  find(technique: number, cells: Uint8Array, edges: Uint8Array): { changes: NativeChange[]; reasons: NativeChange[]; facts: number[][] }[];
  candidates(cells: Uint8Array, edges: Uint8Array): Uint32Array;
  tryAssumption(cells: Uint8Array, edges: Uint8Array, layer: number, index: number, values: Uint8Array, maxSteps: number, nested: boolean, maxDifficulty: number): NativeAssessment | undefined;
  nestedStep(cells: Uint8Array, edges: Uint8Array): NativeAssessment | undefined;
}

interface NativeAssessment {
  steps: number;
  within: number;
  failed: number;
  conclusion: NativeChange;
  gain: number;
}

const LAYERS: Layer[] = ["cells", "edges"];

function change({ layer, index, value }: NativeChange): Change {
  return { layer: LAYERS[layer], index, value };
}

export function boardOf(state: BoardState): [Uint8Array, Uint8Array] {
  return [Uint8Array.from(state.cells), Uint8Array.from(state.edges)];
}

/** What the technique of the compiled engine finds on the board. */
export function nativeFind(engine: NativePuzzle, technique: number, state: BoardState): RawDeduction[] {
  return engine.find(technique, ...boardOf(state)).map((raw) => ({ changes: raw.changes.map(change), reasons: raw.reasons.map(change), facts: raw.facts }));
}

/** The highlights a deduction follows from, for `Deduction.reasons` where the explanation has none. */
export function reasonsOf(raw: RawDeduction): Deduction["reasons"] {
  return raw.reasons.map(({ layer, index }) => ({ kind: layer === "edges" ? "edge" : "cell", index, role: "reason" }));
}

function assessment(found: NativeAssessment | undefined, { layer, index, values }: AssumptionCandidate, nested: boolean): Assessment | null {
  if (!found) return null;
  const { steps, within, failed, conclusion, gain } = found;
  const others = values.filter((v) => v !== failed && v !== conclusion.value);
  return { steps, within, assumption: { layer, index, value: failed }, ...(others.length > 0 ? { others } : {}), conclusion: [change(conclusion)], nested, gain };
}

/** The search of a puzzle in the compiled engine, for `PuzzleDefinition.native`. */
export function nativeSearch<P extends Problem>(engineOf: (problem: P) => NativePuzzle, values: (problem: P, state: BoardState, index: number, layer: Layer) => number[]): NativeSearch<P> {
  return {
    values: (problem, state, layer, index) => values(problem, state, index, layer),
    candidates(problem, state) {
      const pairs = engineOf(problem).candidates(...boardOf(state));
      const result: AssumptionCandidate[] = [];
      for (let i = 0; i < pairs.length; i += 2) result.push({ layer: LAYERS[pairs[i]], index: pairs[i + 1], values: values(problem, state, pairs[i + 1], LAYERS[pairs[i]]) });
      return result;
    },
    tryAssumption(problem, state, candidate, maxSteps, nested, maxDifficulty) {
      const layer = LAYERS.indexOf(candidate.layer);
      const found = engineOf(problem).tryAssumption(...boardOf(state), layer, candidate.index, Uint8Array.from(candidate.values), maxSteps, nested, maxDifficulty);
      return assessment(found, candidate, nested);
    },
    nestedStep(problem, state) {
      const found = engineOf(problem).nestedStep(...boardOf(state));
      if (!found) return null;
      const { layer, index } = change(found.conclusion);
      return assessment(found, { layer, index, values: values(problem, state, index, layer) }, false);
    },
  };
}

/**
 * A technique whose deductions the compiled engine finds, telling them with `explain` from the
 * numbers it gives along (`facts`, laid out as each finder there documents).
 */
export function compiledTechnique<P extends Problem>(
  engineOf: (problem: P) => NativePuzzle,
  ids: () => string[],
  technique: Omit<Technique<P>, "find">,
  explain: (problem: P, raw: RawDeduction, lookFor: string, state: BoardState) => Omit<Deduction, "techniqueId" | "changes">,
): Technique<P> {
  // Looked up when first used, as the techniques are defined before the engine has loaded.
  let index = -1;
  return {
    ...technique,
    *find(problem, state) {
      if (index < 0) index = ids().indexOf(technique.id);
      if (index < 0) throw new Error(`The compiled engine has no technique ${technique.id}.`);
      for (const raw of nativeFind(engineOf(problem), index, state)) {
        yield { techniqueId: technique.id, changes: raw.changes, ...explain(problem, raw, technique.lookFor, state) };
      }
    },
  };
}

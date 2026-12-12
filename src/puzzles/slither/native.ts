import { compiledTechnique, type RawDeduction } from "../../core/native.ts";
import type { BoardState, Deduction, Technique } from "../../core/types.ts";
import { SlitherEngine } from "../../native/tokihodoki_engine.js";
import type { SlitherProblem } from "./model.ts";

/**
 * The variants of each clue pattern, laid out as the compiled engine takes them: per variant, the
 * height and width, the clues, the sides on the border and the edges it decides (`shapes.ts`).
 */
const shapes = new Map<string, number[]>();

/** Gives the compiled engine the variants of the pattern, derived on this side. */
export function registerShape(id: string, variants: number[]): void {
  shapes.set(id, variants);
}

const engines = new WeakMap<SlitherProblem, SlitherEngine>();

/** The compiled engine for the problem, made once. */
export function engineOf(problem: SlitherProblem): SlitherEngine {
  let engine = engines.get(problem);
  if (!engine) {
    const data = SlitherEngine.shapeIds().flatMap((id) => {
      const variants = shapes.get(id);
      if (!variants) throw new Error(`The pattern ${id} is not registered.`);
      return variants;
    });
    engine = new SlitherEngine(problem.grid.cols, problem.grid.rows, Int32Array.from(problem.clues), Int32Array.from(data));
    engines.set(problem, engine);
  }
  return engine;
}

/** A technique whose deductions wasm/src/slither.rs finds. */
export function compiled(
  technique: Omit<Technique<SlitherProblem>, "find">,
  explain: (problem: SlitherProblem, raw: RawDeduction, lookFor: string, state: BoardState) => Omit<Deduction, "techniqueId" | "changes">,
): Technique<SlitherProblem> {
  return compiledTechnique(engineOf, () => SlitherEngine.techniqueIds(), technique, explain);
}

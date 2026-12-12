import { describe, expect, it } from "vitest";
import { assessAssumption, findHint } from "../src/core/engine.ts";
import { cloneState, type BoardState, type Problem, type PuzzleDefinition } from "../src/core/types.ts";
import { puzzles } from "../src/puzzles/registry.ts";
import { samples } from "../src/samples.ts";
import { loadBoard } from "./hint-views.ts";

/** Boards along the hints of the samples, where assumptions get tried. */
function boardsOf(def: PuzzleDefinition<Problem>, problem: Problem, start: BoardState): BoardState[] {
  const boards: BoardState[] = [];
  const state = cloneState(start);
  for (let i = 0; i < 200; i++) {
    boards.push(cloneState(state));
    const hint = findHint(def, problem, state);
    const changes = hint.type === "deduction" ? hint.deduction.changes : hint.type === "hypothesis" ? hint.hypothesis.conclusion : null;
    if (!changes) break;
    for (const ch of changes) state[ch.layer][ch.index] = ch.value;
  }
  return boards;
}

describe.each(puzzles.filter((def) => def.native))("$name in the compiled engine", (def) => {
  const loose: PuzzleDefinition<Problem> = { ...def, native: undefined };

  it.each(samples.filter((s) => def.pzprIds.includes(s.url.split("/")[0])).map((s) => [s.name, s.url]))(
    "assesses assumptions on %s as the engine here would",
    (_, url) => {
      const { problem, state } = loadBoard("", url);
      const boards = boardsOf(def, problem, state);
      for (const board of boards.filter((_, i) => i % Math.ceil(boards.length / 8) === 0)) {
        for (const candidate of def.assumptionCandidates(problem, board)) {
          for (const nested of [false, true]) {
            expect(def.native!.tryAssumption(problem, board, candidate, 40, nested, Infinity)).toEqual(assessAssumption(loose, problem, board, candidate, 40, nested));
          }
        }
      }
    },
    120000,
  );
});

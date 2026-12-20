import { expect, it } from "vitest";
import { assessAssumption, followAssessment } from "../src/core/engine.ts";
import { type BoardState, type Deduction, type Problem, type PuzzleDefinition } from "../src/core/types.ts";
import { searchedHere } from "./search-here.ts";

it("follows an assumption that ends at a deduction against an element decided already", () => {
  const deduction = (value: number): Deduction => ({ techniqueId: "t", reasons: [], changes: [{ layer: "cells", index: 1, value }], guide: "", message: "A" });
  const def = searchedHere({
    techniques: [
      {
        id: "t",
        difficulty: 1,
        *find(_problem: Problem, state: BoardState) {
          if (state.cells[0] === 1 && state.cells[1] === 0) yield* [deduction(1), deduction(2)];
        },
      },
    ],
    findContradiction: () => null,
  } as unknown as PuzzleDefinition<Problem>);
  const state: BoardState = { cells: [0, 0], edges: [], notes: [] };
  const assessment = assessAssumption(def, {} as Problem, state, { layer: "cells", index: 0, values: [1, 2] }, 40)!;
  expect(assessment).toMatchObject({ steps: 1, assumption: { value: 1 }, conclusion: [{ index: 0, value: 2 }] });
  const hypothesis = followAssessment(def, {} as Problem, state, assessment);
  expect(hypothesis.steps).toHaveLength(1);
  expect(hypothesis.contradiction.message).toBe("Aが、すでに別の状態に決まっています。");
});

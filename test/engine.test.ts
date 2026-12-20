import { expect, it } from "vitest";
import { NESTED_TECHNIQUE_ID, assessAssumption, followAssessment } from "../src/core/engine.ts";
import { presentHint } from "../src/core/hint-presenter.ts";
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

it("letters the place a contradiction of a value assumed further marks itself, as ! marks where the assumption ends", () => {
  const def = { techniques: [], describeValue: (_layer: string, value: number) => (value === 1 ? "黒マス" : "白マス") } as unknown as PuzzleDefinition<Problem>;
  const state: BoardState = { cells: [0, 0, 0, 0], edges: [], notes: [] };
  const further: Deduction = {
    techniqueId: NESTED_TECHNIQUE_ID,
    reasons: [],
    changes: [{ layer: "cells", index: 1, value: 2 }],
    assumed: { layer: "cells", index: 1, value: 1 },
    refuted: { techniqueIds: [], contradiction: { message: "! の部屋に黒マスを置けません。", highlights: [{ kind: "cell", index: 2, role: "error", label: "!" }] } },
    guide: "",
    message: "? をさらに「黒マス」と仮定すると、すぐに矛盾が見つかるので、? は「白マス」に決まります",
  };
  const hypothesis = { assumption: { layer: "cells" as const, index: 0, value: 1 }, steps: [further, further], contradiction: { message: "", highlights: [] }, hypotheticalState: state, conclusion: [{ layer: "cells" as const, index: 0, value: 2 }] };
  const { paragraphs, highlights } = presentHint(def, {} as Problem, state, { type: "hypothesis", hypothesis }, 3, 1);
  expect(paragraphs[1]).toEqual(["1 手目", ": A をさらに「黒マス」と仮定すると、すぐに矛盾が見つかるので、A は「白マス」に決まります。", "A が「黒マス」のときの矛盾: B の部屋に黒マスを置けません。"]);
  expect(highlights.flatMap((h) => (h.label ? [[h.label, h.index, h.role]] : []))).toEqual([
    ["B", 2, "reason"],
    ["A", 1, "target"],
    ["仮", 0, "assume"],
  ]);
});

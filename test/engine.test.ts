import { describe, expect, it } from "vitest";
import { NESTED_TECHNIQUE_ID, assessAssumption, chooseDeduction, findHint, followAssessment, hintFromHypothesis, type Hint } from "../src/core/engine.ts";
import { hintSteps, presentHint } from "../src/core/hint-presenter.ts";
import { type BoardState, type Deduction, type Problem, type PuzzleDefinition } from "../src/core/types.ts";
import { plainText } from "./hint-views.ts";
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

describe("a deduction telling part of its reason by nothing a player can check", () => {
  const told = (index: number, unchecked?: number): Deduction => ({ techniqueId: "t", reasons: [], changes: [{ layer: "cells", index, value: 1 }], guide: "", message: "", ...(unchecked ? { unchecked } : {}) });
  const def = (deductions: Deduction[][], isKeyChange?: () => boolean) =>
    ({ techniques: deductions.map((found, difficulty) => ({ id: `t${difficulty}`, difficulty, find: () => found })), ...(isKeyChange ? { isKeyChange } : {}), findContradiction: () => null }) as unknown as PuzzleDefinition<Problem>;
  const state: BoardState = { cells: [0, 0, 0], edges: [], notes: [] };
  const chosen = (puzzle: PuzzleDefinition<Problem>) => chooseDeduction(puzzle, {} as Problem, state)?.deduction.changes[0].index;

  it("gives way to one told in full, though that be of a harder technique", () => {
    expect(chosen(def([[told(0, 2), told(1)], [told(2)]]))).toBe(1);
    expect(chosen(def([[told(0, 1)], [told(2)]]))).toBe(2);
    expect(chosen(def([[told(0, 1)], [told(2)]], () => true))).toBe(2);
  });

  it("is given where no deduction is told in full", () => {
    expect(chosen(def([[told(0, 1)], [told(2, 3)]]))).toBe(0);
    expect(chosen(def([[told(0, 1)], [told(2, 3)]], () => true))).toBe(0);
  });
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

it("letters the places a case names on its own apart from those of its step, and calls the assumed place by its own label", () => {
  const def = { techniques: [], describeValue: (_layer: string, value: number) => (value === 1 ? "黒マス" : "白マス") } as unknown as PuzzleDefinition<Problem>;
  const state: BoardState = { cells: [0, 0, 0, 0, 0, 0], edges: [], notes: [] };
  const step: Deduction = {
    techniqueId: "t",
    reasons: [{ kind: "cell", index: 1, role: "reason", label: "A" }],
    changes: [{ layer: "cells", index: 2, value: 1 }],
    guide: "",
    message: "A を見ると、? は「黒マス」に決まります",
    reasonCases: [
      { changes: [], message: "A は B と並びます", highlights: [{ kind: "cell", index: 3, role: "reason", label: "B" }] },
      { changes: [], message: "A は D と並びます", highlights: [{ kind: "cell", index: 0, role: "reason", label: "D" }] },
    ],
  };
  const hypothesis = { assumption: { layer: "cells" as const, index: 0, value: 1 }, steps: [step], contradiction: { message: "", highlights: [] }, hypotheticalState: state, conclusion: [{ layer: "cells" as const, index: 0, value: 2 }] };
  const shown = (at: number) => {
    const { paragraphs, highlights } = presentHint(def, {} as Problem, state, { type: "hypothesis", hypothesis }, 3, at);
    return { text: plainText(def, paragraphs[1]), labels: highlights.flatMap((h) => (h.label ? [`${h.label}${h.index}`] : [])) };
  };
  // What the step decides takes the letter after those of its cases.
  expect(shown(1)).toEqual({ text: "A は B と並びます。", labels: ["A1", "B3", "仮0"] });
  expect(shown(2)).toEqual({ text: "A は 仮 と並びます。", labels: ["A1", "仮0"] });
  expect(shown(3)).toEqual({ text: "1 手目: A を見ると、C は「黒マス」に決まります。", labels: ["A1", "C2", "仮0"] });
});

it("tells a step after its cases by what they lead to, with what it decides and only the places that names", () => {
  const def = { techniques: [], describeValue: (_layer: string, value: number) => (value === 1 ? "黒マス" : "白マス") } as unknown as PuzzleDefinition<Problem>;
  const state: BoardState = { cells: [0, 0, 0, 0], edges: [], notes: [] };
  const step: Deduction = {
    techniqueId: "t",
    reasons: [1, 3].map((index, i) => ({ kind: "cell" as const, index, role: "reason" as const, label: "AB"[i] })),
    changes: [{ layer: "cells", index: 2, value: 1 }],
    guide: "",
    message: "A は B と並べないので、? を通ります",
    reasonCases: [{ changes: [], message: "A は B と並びます", highlights: [] }],
    afterCases: "ケース 1 のようにはできないので、A は ? を通ります",
  };
  const contradiction = {
    message: "! は A と離れていて、どう置いてもつながりません。",
    highlights: [
      { kind: "cell" as const, index: 3, role: "error" as const, label: "!" },
      { kind: "cell" as const, index: 1, role: "reason" as const, label: "A" },
    ],
    reasonCases: [{ changes: [], message: "! から A へ進みます", highlights: [] }],
    reasonCasesIntro: "! と A をつなぐ方法を確かめます",
    afterCases: "ケース 1 のようにはつなげません。",
  };
  const hypothesis = { assumption: { layer: "cells" as const, index: 0, value: 1 }, steps: [step], contradiction, hypotheticalState: state, conclusion: [{ layer: "cells" as const, index: 0, value: 2 }] };
  const hint = { type: "hypothesis" as const, hypothesis };
  const shown = (at: number) => {
    const { paragraphs, highlights } = presentHint(def, {} as Problem, state, hint, 3, at);
    return { text: plainText(def, paragraphs[1]), labels: highlights.flatMap((h) => (h.label ? [`${h.label}${h.index}`] : [])) };
  };
  expect(hintSteps(hint, 3)).toBe(5);
  expect(shown(2)).toEqual({ text: "1 手目: ケース 1 のようにはできないので、A は C を通ります。C は「黒マス」に決まります。", labels: ["A1", "C2", "仮0"] });
  expect(shown(5)).toEqual({ text: "矛盾（盤面の !）: ケース 1 のようにはつなげません。", labels: ["仮0", "!3"] });
});

it("calls the assumed place by its own label where a contradiction names it among places the step names", () => {
  const def = { techniques: [], describeValue: (_layer: string, value: number) => (value === 1 ? "黒マス" : "白マス") } as unknown as PuzzleDefinition<Problem>;
  const state: BoardState = { cells: [0, 0, 0, 0], edges: [], notes: [] };
  const step: Deduction = { techniqueId: "t", reasons: [], changes: [{ layer: "cells", index: 3, value: 1 }], guide: "", message: "? は「黒マス」に決まります", tellsValue: true };
  const contradiction = { message: "A の黒マスが隣り合っています", highlights: [0, 3].map((index) => ({ kind: "cell" as const, index, role: "error" as const, label: "A" })) };
  const hypothesis = { assumption: { layer: "cells" as const, index: 0, value: 1 }, steps: [step], contradiction, hypotheticalState: state, conclusion: [{ layer: "cells" as const, index: 0, value: 2 }] };
  const { paragraphs, highlights } = presentHint(def, {} as Problem, state, { type: "hypothesis", hypothesis }, 3, 1);
  expect(plainText(def, paragraphs[2])).toBe("矛盾（盤面の !）: 仮 と A の黒マスが隣り合っています");
  expect(highlights.flatMap((h) => (h.label ? [`${h.label}${h.index}`] : []))).toEqual(["A3", "仮0", "!0"]);
});

it("letters a block that holds the assumed place among its cells, apart from that place", () => {
  const def = { techniques: [], describeValue: (_layer: string, value: number) => (value === 1 ? "□" : "・") } as unknown as PuzzleDefinition<Problem>;
  const state: BoardState = { cells: [0, 0, 0, 0], edges: [], notes: [] };
  const step: Deduction = { techniqueId: "t", reasons: [], changes: [{ layer: "cells", index: 2, value: 1 }], guide: "", message: "? は「□」に決まります", tellsValue: true };
  const error = (index: number, label?: string, rest?: number[]) => ({ kind: "cell" as const, index, role: "error" as const, ...(label ? { label } : {}), ...(rest ? { rest } : {}) });
  const contradiction = { message: "ブロック A をブロック B に □ を 1 つ加えた形にできません", highlights: [error(0, "A", [1]), error(1), error(3, "B")] };
  const hypothesis = { assumption: { layer: "cells" as const, index: 0, value: 1 }, steps: [step], contradiction, hypotheticalState: state, conclusion: [{ layer: "cells" as const, index: 0, value: 2 }] };
  const { paragraphs, highlights } = presentHint(def, {} as Problem, state, { type: "hypothesis", hypothesis }, 3, 1);
  expect(plainText(def, paragraphs[2])).toBe("矛盾: ブロック B をブロック C に □ を 1 つ加えた形にできません");
  expect(highlights.flatMap((h) => (h.label ? [`${h.label}${h.index}`] : []))).toEqual(["A2", "仮0", "B1", "C3"]);
});

it("tells a contradiction that fills cells after a last step that fills cells, not with it", () => {
  const def = { techniques: [], describeValue: (_layer: string, value: number) => (value === 1 ? "□" : "・") } as unknown as PuzzleDefinition<Problem>;
  const state: BoardState = { cells: [0, 0, 0, 0], edges: [], notes: [] };
  const cell = (index: number, role: "room" | "shape" | "error" | "reason", label?: string) => ({ kind: "cell" as const, index, role, ...(label ? { label } : {}) });
  const step: Deduction = { techniqueId: "t", reasons: [cell(2, "reason", "A"), cell(2, "room"), cell(3, "shape")], changes: [{ layer: "cells", index: 1, value: 1 }], guide: "", message: "A を見ると、? は「□」に決まります", tellsValue: true };
  const contradiction = { message: "A の形は水色のマスに収まりません。", highlights: [cell(1, "error", "A"), cell(1, "shape"), cell(2, "room")] };
  const hypothesis = { assumption: { layer: "cells" as const, index: 0, value: 1 }, steps: [step], contradiction, hypotheticalState: state, conclusion: [{ layer: "cells" as const, index: 0, value: 2 }] };
  const hint = { type: "hypothesis" as const, hypothesis };
  expect(hintSteps(hint, 3)).toBe(2);
  const shown = (at: number) => {
    const { paragraphs, highlights } = presentHint(def, {} as Problem, state, hint, 3, at);
    return { texts: paragraphs.slice(1).map((p) => plainText(def, p)), drawn: highlights.map((h) => `${h.role}${h.label ?? ""}${h.index}`) };
  };
  expect(shown(1)).toEqual({ texts: ["1 手目: A を見ると、B は「□」に決まります。"], drawn: ["reasonA2", "room2", "shape3", "targetB1", "assume仮0"] });
  expect(shown(2)).toEqual({
    texts: ["矛盾: A の形は水色のマスに収まりません。", "したがって、仮 は「・」に決まります。"],
    drawn: ["assume仮0", "errorA1", "shape1", "room2"],
  });
});

it("tells in one step what two steps reasoning alike decide, though their messages tell what differs from board to board", () => {
  const def = (alike: boolean) =>
    ({
      techniques: [
        {
          id: "t",
          difficulty: 1,
          *find(_problem: Problem, state: BoardState) {
            const left = [1, 2].filter((index) => state.cells[index] === 0);
            if (state.cells[0] !== 1) return;
            for (const index of left) yield { techniqueId: "t", reasons: [], changes: [{ layer: "cells", index, value: 1 }], guide: "", message: `残り ${left.length} マス`, ...(alike ? { alike: "残りのマス" } : {}) };
          },
        },
      ],
      findContradiction: (_problem: Problem, state: BoardState) => (state.cells[1] === 1 && state.cells[2] === 1 ? { message: "", highlights: [] } : null),
    }) as unknown as PuzzleDefinition<Problem>;
  const state: BoardState = { cells: [0, 0, 0], edges: [], notes: [] };
  const steps = (def: PuzzleDefinition<Problem>) => {
    const first = [...def.techniques[0].find({} as Problem, { ...state, cells: [1, 0, 0] })][0];
    const second = [...def.techniques[0].find({} as Problem, { ...state, cells: [1, 1, 0] })][0];
    const hypothesis = { assumption: { layer: "cells" as const, index: 0, value: 1 }, steps: [first, second], contradiction: { message: "", highlights: [] }, hypotheticalState: { ...state, cells: [1, 1, 1] }, conclusion: [{ layer: "cells" as const, index: 0, value: 2 }] };
    const told = hintFromHypothesis(def, {} as Problem, state, hypothesis) as Hint & { type: "hypothesis" };
    return told.hypothesis.steps.map((step) => step.changes.map((ch) => ch.index));
  };
  expect(steps(def(true))).toEqual([[1, 2]]);
  expect(steps(def(false))).toEqual([[1], [2]]);
});

describe("an assumption near the last move", () => {
  /**
   * Cell 0, near the last move, breaks by a chain of `length` deductions that all count; cell 1,
   * which comes before it, breaks in three, of which the contradiction needs the last alone.
   */
  const puzzle = (length: number) => {
    const sets = (index: number): Deduction => ({ techniqueId: "", reasons: [], changes: [{ layer: "cells", index, value: 1 }], guide: "", message: `cell ${index}` });
    const technique = (id: string, difficulty: number, found: (cells: number[]) => number[]) => ({
      id,
      difficulty,
      *find(_problem: Problem, state: BoardState) {
        for (const index of found(state.cells)) if (state.cells[index] === 0) yield { ...sets(index), techniqueId: id };
      },
    });
    const chain = Array.from({ length }, (_, k) => 4 + k);
    return searchedHere({
      techniques: [
        technique("chain", 1, (cells) => chain.filter((index, k) => cells[index] === 0 && cells[k === 0 ? 0 : index - 1] === 1)),
        technique("aside", 2, (cells) => (cells[1] === 1 ? [2, 3] : [])),
        technique("needed", 3, (cells) => (cells[1] === 1 ? [chain.length + 4] : [])),
      ],
      findContradiction: (_problem: Problem, state: BoardState) => (state.cells[chain.length + 3] === 1 || state.cells[chain.length + 4] === 1 ? { message: "", highlights: [] } : null),
      check: () => ({ solved: false, errors: [] }),
      assumptionCandidates: () => [
        { layer: "cells", index: 1, values: [1, 2] },
        { layer: "cells", index: 0, values: [1, 2], near: 0 },
      ],
    } as unknown as PuzzleDefinition<Problem>);
  };
  const assumed = (length: number) => {
    const hint = findHint(puzzle(length), {} as Problem, { cells: new Array(length + 5).fill(0), edges: [], notes: [] });
    return hint.type === "hypothesis" ? { index: hint.hypothesis.assumption.index, steps: hint.hypothesis.steps.length } : null;
  };

  it("is taken while its hint tells at most two steps more than the hint of the one chosen otherwise", () => {
    expect(assumed(3)).toEqual({ index: 0, steps: 3 });
  });

  it("gives way where its hint tells more steps than that, though the search followed about as many of both", () => {
    expect(assumed(4)).toEqual({ index: 1, steps: 1 });
  });
});

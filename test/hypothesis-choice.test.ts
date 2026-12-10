import { describe, expect, it } from "vitest";
import { HypothesisChoice, type Hypothesis } from "../src/core/engine.ts";

function hypothesis(steps: number): Hypothesis {
  return {
    assumption: { layer: "cells", index: steps, value: 1 },
    steps: Array.from({ length: steps }, () => ({ techniqueId: "t", reasons: [], changes: [], guide: "", message: "" })),
    contradiction: { message: "", highlights: [] },
    hypotheticalState: { cells: [], edges: [], notes: [] },
    conclusion: [],
  };
}

function choose(lengths: (number | null)[], order: number[]) {
  const choice = new HypothesisChoice({ goodEnough: 8 });
  const tried = lengths.map((n) => (n === null ? null : hypothesis(n)));
  for (const i of order) {
    if (choice.settled) break;
    choice.add(i, tried[i]);
  }
  return { best: choice.best && tried.indexOf(choice.best), settled: choice.settled };
}

describe("HypothesisChoice", () => {
  it("chooses the shortest, the earliest of equally short ones", () => {
    expect(choose([12, null, 10, 10, 11], [0, 1, 2, 3, 4]).best).toBe(2);
    expect(choose([12, null, 10, 10, 11], [4, 3, 2, 1, 0]).best).toBe(2);
  });

  it("settles on one short enough, though a shorter one comes later", () => {
    expect(choose([12, 8, 3], [0, 1, 2])).toEqual({ best: 1, settled: true });
    expect(choose([12, 8, 3], [2, 1, 0])).toEqual({ best: 1, settled: true });
  });

  it("does not settle on one short enough until those before it are tried", () => {
    expect(choose([12, 8, 3], [2, 1])).toEqual({ best: 2, settled: false });
  });

  it("follows deductions as far as one short enough coming earlier could take", () => {
    const choice = new HypothesisChoice({ goodEnough: 8, maxSteps: 300 });
    expect(choice.maxSteps).toBe(300);
    choice.add(3, hypothesis(5));
    expect(choice.maxSteps).toBe(8);
    choice.add(4, hypothesis(20));
    expect(choice.maxSteps).toBe(8);
  });
});

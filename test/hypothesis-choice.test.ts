import { describe, expect, it } from "vitest";
import { HypothesisChoice, type Assessment } from "../src/core/engine.ts";

function hypothesis(steps: number, gain = 0): Assessment {
  return { assumption: { layer: "cells", index: steps, value: 1 }, steps, conclusion: [], nested: false, gain };
}

function choose(lengths: (number | null)[], order: number[]) {
  const choice = new HypothesisChoice({ slack: 2 });
  const tried = lengths.map((n) => (n === null ? null : hypothesis(n)));
  for (const i of order) {
    if (choice.settled) break;
    choice.add(i, tried[i]);
  }
  return { best: choice.best && tried.indexOf(choice.best), settled: choice.settled };
}

describe("HypothesisChoice", () => {
  it("chooses the earliest of those at most the slack longer than the shortest", () => {
    expect(choose([12, null, 10, 9, 11], [0, 1, 2, 3, 4]).best).toBe(2);
    expect(choose([12, null, 10, 9, 11], [4, 3, 2, 1, 0]).best).toBe(2);
  });

  it("chooses a later one much shorter than the earlier", () => {
    expect(choose([12, 8, 3], [0, 1, 2])).toEqual({ best: 2, settled: false });
  });

  it("settles once the one chosen among those tried in order is within the slack of any length", () => {
    expect(choose([2, 12, 1], [0, 1, 2])).toEqual({ best: 0, settled: true });
    expect(choose([12, 2, 1], [0, 1, 2])).toEqual({ best: 1, settled: true });
    expect(choose([4, 12, 1], [0, 1])).toEqual({ best: 0, settled: false });
    expect(choose([4, 12, 1], [0, 1, 2])).toEqual({ best: 2, settled: true });
  });

  it("does not settle until those before are tried", () => {
    expect(choose([12, 2], [1])).toEqual({ best: 1, settled: false });
  });

  it("chooses the one whose conclusion leads furthest among those about as short as the shortest", () => {
    const choice = new HypothesisChoice({ slack: 2 });
    [hypothesis(5, 1), hypothesis(7, 9), hypothesis(6, 4), hypothesis(8, 30), hypothesis(6, 9)].forEach((h, i) => choice.add(i, h));
    expect(choice.best).toMatchObject({ steps: 7, gain: 9 });
  });

  it("leaves what was tried after the candidate it settled on out of the choice", () => {
    const choice = new HypothesisChoice({ slack: 2 });
    choice.add(2, hypothesis(1, 50));
    choice.add(0, hypothesis(2, 3));
    expect(choice.settled).toBe(true);
    expect(choice.best).toMatchObject({ steps: 2, gain: 3 });
  });

  it("chooses the earliest of the assumptions read one level deeper, whatever their lengths", () => {
    const choice = new HypothesisChoice({ slack: 2 }, true);
    choice.add(1, hypothesis(40));
    expect(choice.settled).toBe(false);
    choice.add(0, null);
    expect(choice.settled).toBe(true);
    choice.add(2, hypothesis(3));
    expect(choice.best?.steps).toBe(40);
  });

  it("follows deductions only as far as one still chosen could take", () => {
    const choice = new HypothesisChoice({ slack: 2, maxSteps: 300 });
    expect(choice.maxSteps).toBe(300);
    choice.add(3, hypothesis(5));
    expect(choice.maxSteps).toBe(7);
    choice.add(4, hypothesis(20));
    expect(choice.maxSteps).toBe(7);
    choice.add(1, hypothesis(3));
    expect(choice.maxSteps).toBe(5);
  });
});

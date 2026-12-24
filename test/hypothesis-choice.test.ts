import { describe, expect, it } from "vitest";
import { HypothesisChoice, hintInTurn, type Assessment } from "../src/core/engine.ts";

function hypothesis(steps: number, gain = 0): Assessment {
  return { assumption: { layer: "cells", index: steps, value: 1 }, steps, within: steps, conclusion: [], nested: false, gain };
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

  describe("with candidates near the last move", () => {
    /** The choice made by trying the candidates in order, leaving out those it skips, with the candidates tried. */
    function chooseNear(lengths: (number | null)[], near: (number | undefined)[], nested = false) {
      const candidates = near.map((n, index) => ({ layer: "cells" as const, index, values: [1, 2], near: n }));
      const choice = new HypothesisChoice({ slack: 2 }, nested, candidates);
      const tried: number[] = [];
      for (let i = 0; i < lengths.length && !choice.settled; i++) {
        if (choice.skips(i)) {
          choice.add(i, null);
          continue;
        }
        tried.push(i);
        const steps = lengths[i];
        choice.add(i, steps === null || steps > choice.maxSteps ? null : hypothesis(steps, i));
      }
      return { best: choice.best?.steps, tried };
    }

    it("chooses the nearest of those about as short as the shortest, whatever their conclusions lead to", () => {
      expect(chooseNear([5, 6, 7, 4], [undefined, 1, 0, undefined]).best).toBe(6);
      expect(chooseNear([5, 6, 7, 4], [undefined, 1, 0, 0]).best).toBe(4);
    });

    it("tries on only the nearer candidates once one is taken at once, and takes one of them only if it breaks as soon", () => {
      expect(chooseNear([1, 0, 2, 0, 0], [undefined, undefined, 1, undefined, 0])).toEqual({ best: 0, tried: [0, 2, 4] });
      expect(chooseNear([1, 0, 3, 0], [undefined, undefined, 0, undefined])).toEqual({ best: 1, tried: [0, 2] });
    });

    it("takes the first breaking at once when it is the nearest", () => {
      expect(chooseNear([2, 0, 0], [0, 0, undefined])).toEqual({ best: 2, tried: [0] });
    });

    it("looks for no nearer one before anything breaks, so that nothing is tried twice", () => {
      expect(chooseNear([null, null, 9, null], [undefined, 0, undefined, 0])).toEqual({ best: 9, tried: [0, 1, 2, 3] });
    });

    it("gives those nearer than the one chosen whatever lies near in turn before it, the nearest first", () => {
      const candidates = [undefined, 1, 0, 1, undefined].map((near, index) => ({ layer: "cells" as const, index, values: [1, 2], near }));
      const choice = new HypothesisChoice({ slack: 2 }, false, candidates);
      [hypothesis(5, 9), hypothesis(6, 1), hypothesis(7, 0), hypothesis(5, 4), hypothesis(8, 30)].forEach((h, i) => choice.add(i, h));
      expect(choice.inTurn.map((h) => h.gain)).toEqual([0, 4, 1, 9]);
      expect(choice.best?.gain).toBe(0);
    });

    it("takes the earliest of the assumptions read one level deeper all the same", () => {
      expect(chooseNear([null, 40, 3], [undefined, undefined, 0], true)).toEqual({ best: 40, tried: [0, 1] });
    });
  });

  it("chooses the same whatever order the candidates are told in, as several workers tell them", () => {
    const told: (Assessment | null)[] = [null, hypothesis(1, 5), hypothesis(2, 9), hypothesis(3, 7), hypothesis(6, 8), { ...hypothesis(0, 9), within: 4 }];
    const orders = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
    const lists = <T>(values: T[]) => values.flatMap((a) => values.flatMap((b) => values.map((c) => [a, b, c])));
    const chosen = (near: (number | undefined)[], assessments: (Assessment | null)[], order: number[], follow: (choice: HypothesisChoice, index: number) => Assessment | null) => {
      const choice = new HypothesisChoice({ slack: 2 }, false, near.map((n, index) => ({ layer: "cells", index, values: [1, 2], near: n })));
      for (const i of order) {
        if (choice.settled) break;
        choice.add(i, follow(choice, i));
      }
      return choice.inTurn.map((h) => assessments.indexOf(h));
    };
    const differing: unknown[] = [];
    for (const near of lists([undefined, 0, 1])) {
      for (const list of lists(told)) {
        const assessments = list.map((h) => h && { ...h });
        const inOrder = chosen(near, assessments, orders[0], (choice, i) => (!choice.skips(i) && (assessments[i]?.within ?? Infinity) <= choice.maxSteps ? assessments[i] : null));
        for (const order of orders) {
          const other = chosen(near, assessments, order, (_, i) => assessments[i]);
          if (other.join() !== inOrder.join()) differing.push({ near, list, order, inOrder, other });
        }
      }
    }
    expect(differing).toEqual([]);
  });

  describe("hintInTurn", () => {
    const told = (steps: number) => ({ type: "hypothesis", hypothesis: { steps: new Array(steps).fill(null) } });
    const chosen = (lengths: number[]) => hintInTurn(lengths.map(told), 2).hypothesis.steps.length;

    it("gives the first of the hints in turn that tells at most the slack more steps than the last", () => {
      expect(chosen([5, 3])).toBe(5);
      expect(chosen([6, 4, 3])).toBe(4);
      expect(chosen([1, 9])).toBe(1);
    });

    it("gives the last where every hint before it tells more steps than that, however few the search followed", () => {
      expect(chosen([6, 7, 3])).toBe(3);
      expect(chosen([3])).toBe(3);
    });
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

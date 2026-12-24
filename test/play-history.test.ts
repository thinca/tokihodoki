import { describe, expect, it } from "vitest";
import { PlayHistory } from "../src/core/play-history.ts";

const set = (index: number, value: number) => [{ layer: "cells" as const, index, value }];

function create() {
  return new PlayHistory({ cells: [0, 0, 0, 0], edges: [], notes: [] });
}

describe("PlayHistory", () => {
  it("undoes and redoes steps", () => {
    const h = create();
    h.apply(set(0, 1), true);
    h.apply(set(1, 1), false);
    h.apply(set(2, 1), true);
    h.undo();
    expect(h.state.cells).toEqual([1, 1, 0, 0]);
    h.undo();
    expect(h.state.cells).toEqual([0, 0, 0, 0]);
    expect(h.canUndo).toBe(false);
    h.redo();
    expect(h.state.cells).toEqual([1, 1, 0, 0]);
  });

  it("starts over on the board as it is without an undo step, forgetting the record", () => {
    const h = create();
    h.apply(set(0, 1), true);
    h.undo();
    h.showHint(1, 2);
    h.restart({ cells: [0, 0, 0, 0], edges: [], notes: [] });
    expect(h.record.moves).toEqual([]);
    expect(h.canUndo).toBe(false);
    expect(h.canRedo).toBe(false);
  });

  it("brings back the board the record starts from with the moves when starting over is undone", () => {
    const h = new PlayHistory({ cells: [0, 2, 0, 0], edges: [], notes: [] });
    h.apply(set(0, 1), true);
    h.restart({ cells: [0, 0, 0, 0], edges: [], notes: [] });
    expect(h.record.origin.cells).toEqual([0, 0, 0, 0]);
    h.undo();
    expect(h.record.origin.cells).toEqual([0, 2, 0, 0]);
    expect(h.record.moves).toHaveLength(1);
    h.redo();
    expect(h.record).toEqual({ origin: { cells: [0, 0, 0, 0], edges: [], notes: [] }, moves: [] });
  });

  it("takes back a step as if it never was, keeping what could be redone before it", () => {
    const h = create();
    h.apply(set(0, 1), true);
    h.apply(set(1, 1), true);
    h.undo();
    h.apply(set(3, 1), true);
    expect(h.takeBack()).toBe(true);
    expect(h.state.cells).toEqual([1, 0, 0, 0]);
    expect(h.redo()).toBe(true);
    expect(h.state.cells).toEqual([1, 1, 0, 0]);
    expect(h.canRedo).toBe(false);
  });

  it("marks values entered during a trial and remembers the first one", () => {
    const h = create();
    h.apply(set(0, 1), true);
    h.enterTrial();
    h.apply(set(2, 1), true);
    h.apply(set(3, 2), true);
    expect([0, 1, 2, 3].map((i) => h.isTrial("cells", i))).toEqual([false, false, true, true]);
    expect(h.trials[0].start).toEqual({ layer: "cells", index: 2, value: 1 });
  });

  it("does not undo past the start of the current stage", () => {
    const h = create();
    h.apply(set(0, 1), true);
    h.enterTrial();
    h.apply(set(1, 1), true);
    expect(h.undo()).toBe(true);
    expect(h.canUndo).toBe(false);
    expect(h.state.cells).toEqual([1, 0, 0, 0]);
  });

  it("requires a change before entering a further stage", () => {
    const h = create();
    h.enterTrial();
    expect(h.canEnterTrial).toBe(false);
    h.apply(set(0, 1), true);
    expect(h.enterTrial()).toBe(true);
    expect(h.trialDepth).toBe(2);
  });

  it("rejects only the current stage", () => {
    const h = create();
    h.enterTrial();
    h.apply(set(0, 1), true);
    h.enterTrial();
    h.apply(set(1, 1), true);
    h.rejectTrial();
    expect(h.trialDepth).toBe(1);
    expect(h.state.cells).toEqual([1, 0, 0, 0]);
    h.rejectTrial();
    expect(h.trialDepth).toBe(0);
    expect(h.state.cells).toEqual([0, 0, 0, 0]);
  });

  it("accepts all stages", () => {
    const h = create();
    h.enterTrial();
    h.apply(set(0, 1), true);
    h.enterTrial();
    h.apply(set(1, 1), true);
    h.acceptTrial();
    expect(h.trialDepth).toBe(0);
    expect(h.isTrial("cells", 0)).toBe(false);
    expect(h.state.cells).toEqual([1, 1, 0, 0]);
    h.undo();
    expect(h.trialDepth).toBe(0);
    expect(h.state.cells).toEqual([1, 0, 0, 0]);
  });

  it("restores saved trials", () => {
    const h = create();
    h.enterTrial();
    h.apply(set(0, 1), true);
    const restored = PlayHistory.restore(JSON.parse(JSON.stringify(h.save())));
    expect(restored.isTrial("cells", 0)).toBe(true);
    restored.rejectTrial();
    expect(restored.state.cells).toEqual([0, 0, 0, 0]);
  });
});

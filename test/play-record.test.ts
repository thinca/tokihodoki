import { describe, expect, it } from "vitest";
import { propagate } from "../src/core/engine.ts";
import { PlayHistory } from "../src/core/play-history.ts";
import { TIME_PRECISIONS, decodeRecord, encodeRecord, replay } from "../src/core/play-record.ts";
import { parsePzprUrl } from "../src/core/pzpr-url.ts";
import { statesEqual, type Problem, type PuzzleDefinition } from "../src/core/types.ts";
import { findPuzzleByPzprId } from "../src/puzzles/registry.ts";
import { samples } from "../src/samples.ts";

function load(url: string): { def: PuzzleDefinition<Problem>; problem: Problem } {
  const parsed = parsePzprUrl(url)!;
  const def = findPuzzleByPzprId(parsed.pid)!;
  return { def, problem: def.decode(parsed) };
}

/** Plays the hints' way, with a rejected and an accepted trial and hints shown on the way. */
function play(def: PuzzleDefinition<Problem>, problem: Problem): PlayHistory {
  const history = new PlayHistory(def.createState(problem));
  let time = 0;
  history.clock = () => (time += 1234);
  const steps = propagate(def, problem, def.createState(problem)).steps;
  steps.forEach((step, i) => {
    if (i === 2) {
      history.enterTrial();
      history.apply(steps[3].changes, true);
      history.rejectTrial();
    }
    if (i === 4) history.enterTrial();
    history.apply(step.changes, true, def.impliedChanges?.(problem, history.state, step.changes) ?? []);
    if (i === 6) history.acceptTrial();
    if (i === 1) history.showHint(1, 3);
    if (i === 3) history.showHint(2, 2);
  });
  return history;
}

describe.each(samples)("$name", ({ url }) => {
  const { def, problem } = load(url);
  const history = play(def, problem);

  it("replays the record to the board", () => {
    const replayed = replay(def, problem, history.record);
    expect(statesEqual(replayed.state, history.state)).toBe(true);
    expect(replayed.trialDepth).toBe(history.trialDepth);
  });

  it.each(TIME_PRECISIONS)("restores the record shared with the time in %s precision", (precision) => {
    const decoded = decodeRecord(def, problem, encodeRecord(def, problem, history.record, precision))!;
    expect(decoded.precision).toBe(precision);
    expect(decoded.record.moves.map(({ time: _, ...m }) => m)).toEqual(history.record.moves.map(({ time: _, ...m }) => m));
    const times = decoded.record.moves.map((m) => m.time);
    if (precision === "millisecond") expect(times).toEqual(history.record.moves.map((m) => m.time));
    if (precision === "second") times.forEach((t, i) => expect(Math.abs(t - history.record.moves[i].time)).toBeLessThanOrEqual(500));
  });
});

describe("play record", () => {
  const { def, problem } = load("nurikabe/8/8/h2s1j3j7i1h3s4u5");

  it("forgets undone moves", () => {
    const history = new PlayHistory(def.createState(problem));
    history.apply([{ layer: "cells", index: 0, value: 1 }], true);
    history.apply([{ layer: "cells", index: 1, value: 1 }], true);
    history.undo();
    history.apply([{ layer: "cells", index: 3, value: 2 }], true);
    expect(history.record.moves.flatMap((m) => (m.kind === "changes" ? m.changes.map((ch) => ch.index) : []))).toEqual([0, 3]);
    history.undo();
    history.redo();
    expect(history.record.moves).toHaveLength(2);
  });

  it("keeps the highest level of the hint shown last, and records a hint after a move apart", () => {
    const history = new PlayHistory(def.createState(problem));
    const hint = history.showHint(1, 3);
    history.showHint(2, 3, hint);
    history.showHint(1, 3, hint);
    history.apply([{ layer: "cells", index: 0, value: 1 }], true);
    history.showHint(3, 3, hint);
    expect(history.record.moves.filter((m) => m.kind === "hint").map((m) => m.kind === "hint" && m.level)).toEqual([2, 3]);
  });

  it("keeps hints shown when undoing the moves before them", () => {
    const history = new PlayHistory(def.createState(problem));
    history.apply([{ layer: "cells", index: 0, value: 1 }], true);
    history.showHint(1, 2);
    history.apply([{ layer: "cells", index: 1, value: 1 }], true);
    history.undo();
    history.undo();
    expect(history.record.moves.map((m) => m.kind)).toEqual(["hint"]);
    history.redo();
    expect(history.record.moves.map((m) => m.kind)).toEqual(["changes", "hint"]);
    expect(decodeRecord(def, problem, encodeRecord(def, problem, history.record, "none"))!.record.moves.map((m) => m.kind)).toEqual(["changes", "hint"]);
  });

  it("keeps a trial accepted when undoing after it", () => {
    const history = new PlayHistory(def.createState(problem));
    history.enterTrial();
    history.apply([{ layer: "cells", index: 0, value: 1 }], true);
    history.apply([{ layer: "cells", index: 1, value: 1 }], true);
    history.acceptTrial();
    history.undo();
    const replayed = replay(def, problem, history.record);
    expect(replayed.trialDepth).toBe(0);
    expect(statesEqual(replayed.state, history.state)).toBe(true);
  });

  it("turns a cell cycled through shaded to unshaded into one step, and drops it when cleared", () => {
    const history = new PlayHistory(def.createState(problem));
    const tap = (index: number, value: number) => {
      history.apply([{ layer: "cells", index, value }], true);
      history.endGesture();
    };
    tap(5, 1);
    tap(0, 1);
    tap(0, 2);
    expect(history.record.moves.map((m) => (m.kind === "changes" ? m.changes : []))).toEqual([
      [{ layer: "cells", index: 5, value: 1 }],
      [{ layer: "cells", index: 0, value: 2 }],
    ]);
    history.undo();
    expect(history.state.cells[0]).toBe(0);
    history.redo();
    tap(0, 0);
    expect(history.record.moves).toHaveLength(1);
    expect(history.canUndo).toBe(true);
    history.undo();
    expect(history.canUndo).toBe(false);
  });

  const drag = (history: PlayHistory, cells: number[], value: number) => {
    cells.forEach((index, i) => history.apply([{ layer: "cells", index, value }], i === 0));
    return history.endGesture();
  };

  it("merges a drag repeated along the same cells, one more or one fewer", () => {
    const history = new PlayHistory(def.createState(problem));
    drag(history, [8, 9, 10], 1);
    expect(drag(history, [8, 9, 10, 11], 2)).toBe(true);
    expect(history.record.moves).toHaveLength(1);
    expect(drag(history, [9, 10], 0)).toBe(true);
    expect(history.record.moves.map((m) => (m.kind === "changes" ? m.changes.map((ch) => [ch.index, ch.value]) : []))).toEqual([
      [
        [8, 2],
        [11, 2],
      ],
    ]);
    expect(statesEqual(replay(def, problem, history.record).state, history.state)).toBe(true);
  });

  it("keeps steps apart when they only cross", () => {
    const history = new PlayHistory(def.createState(problem));
    drag(history, [8, 9], 1);
    expect(drag(history, [9, 17], 2)).toBe(false);
    expect(history.record.moves).toHaveLength(2);
  });

  it("rejects moves that cannot be played", () => {
    const history = new PlayHistory(def.createState(problem));
    history.acceptTrial();
    history.apply([{ layer: "cells", index: 0, value: 1 }], true);
    const text = encodeRecord(def, problem, { ...history.record, moves: [{ kind: "accept", time: 0 }, ...history.record.moves] }, "none");
    expect(decodeRecord(def, problem, text)).toBeNull();
  });
});

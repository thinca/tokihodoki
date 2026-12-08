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

/** Plays the hints' way, with a rejected and an accepted trial on the way. */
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

  it("rejects moves that cannot be played", () => {
    const history = new PlayHistory(def.createState(problem));
    history.acceptTrial();
    history.apply([{ layer: "cells", index: 0, value: 1 }], true);
    const text = encodeRecord(def, problem, { ...history.record, moves: [{ kind: "accept", time: 0 }, ...history.record.moves] }, "none");
    expect(decodeRecord(def, problem, text)).toBeNull();
  });
});

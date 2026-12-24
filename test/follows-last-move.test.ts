import { expect, it } from "vitest";
import { findHint } from "../src/core/engine.ts";
import { cloneState, type Change } from "../src/core/types.ts";
import { loadBoard } from "./hint-views.ts";

const { def, problem, state, lastMove } = loadBoard("gen", "hashikake/10/10/1h1h2g3q3g3h3h3j1l3r2g4h2g4g3g1s1h1i4i22h1l#1xH6sUqii");

it("does not credit the last move with a hint its technique finds without it", () => {
  const hint = findHint(def, problem, state, { lastMove });
  if (hint.type !== "deduction") throw new Error(hint.type);
  const moved = new Set(lastMove.map((ch) => ch.index));
  expect(hint.deduction.reasons.some((h) => h.kind === "edge" && moved.has(h.index))).toBe(true);
  expect(hint.followsLastMove).toBe(false);
});

it("does not credit the last move with a hint another technique reaches without it", () => {
  const board = loadBoard("gen", "hashikake/10/10/g2i3h3r3g1w3i5h5g2k2j1g1r4g4g4h4g3g1j1g2g2g2g#1tu5Pt7wQPTH3BlEK");
  const hint = findHint(board.def, board.problem, board.state, { lastMove: board.lastMove });
  if (hint.type !== "deduction") throw new Error(hint.type);
  const technique = board.def.techniques.find((t) => t.id === hint.deduction.techniqueId)!;
  const before = cloneState(board.state);
  for (const ch of board.lastMove) before[ch.layer][ch.index] = 0;
  expect([...technique.find(board.problem, before)].some((d) => hint.deduction.changes.every((ch) => d.changes.some((c) => c.index === ch.index && c.layer === ch.layer)))).toBe(false);
  expect(hint.followsLastMove).toBe(false);
});

it("goes on from the line just drawn, though its techniques reason from the cells it joins", () => {
  const board = loadBoard("gen", "numlin/6/6/i3g3g6h52o1g241l4g65#10dyoOksV4gXOQ2");
  const { edgeCells } = board.problem.grid;
  const joined = board.lastMove.flatMap((ch) => edgeCells[ch.index]);
  const hint = findHint(board.def, board.problem, board.state, { lastMove: board.lastMove });
  if (hint.type !== "deduction") throw new Error(hint.type);
  expect(hint.deduction.changes.flatMap((ch) => edgeCells[ch.index]).some((cell) => joined.includes(cell))).toBe(true);
});

it("credits the last move with a hint its technique finds only after it", () => {
  const board = cloneState(state);
  let move: Change[] = lastMove;
  const credited = [];
  for (let i = 0; i < 30; i++) {
    const hint = findHint(def, problem, board, { lastMove: move });
    if (hint.type !== "deduction") break;
    if (hint.followsLastMove) {
      const before = cloneState(board);
      for (const ch of move) before[ch.layer][ch.index] = 0;
      const technique = def.techniques.find((t) => t.id === hint.deduction.techniqueId)!;
      const decided = hint.deduction.changes.map((ch) => `${ch.layer}:${ch.index}`);
      const again = [...technique.find(problem, before)].some((d) => decided.every((k) => d.changes.some((ch) => `${ch.layer}:${ch.index}` === k)));
      expect(again).toBe(false);
      credited.push(hint);
    }
    for (const ch of hint.deduction.changes) board[ch.layer][ch.index] = ch.value;
    move = hint.deduction.changes;
  }
  expect(credited.length).toBeGreaterThan(0);
});

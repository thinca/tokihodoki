import { Grid } from "../../core/grid.ts";
import type { AssumptionCandidate, BoardState, Change, CheckResult, Highlight, Contradiction, PuzzleDefinition } from "../../core/types.ts";
import { answerClass, cellHighlights, createCellToggleInput, drawGridLines } from "../common.ts";
import {
  BLACK,
  UNKNOWN,
  WHITE,
  countIn,
  decodeHeyawake,
  whiteRun,
  whitesConnected,
  type HeyawakeProblem,
} from "./model.ts";
import { heyawakeTechniques } from "./techniques.ts";

function adjacentBlacks(problem: HeyawakeProblem, state: BoardState): number[] | null {
  const { grid } = problem;
  for (let c = 0; c < grid.cellCount; c++) {
    if (state.cells[c] !== BLACK) continue;
    const n = grid.cellNeighbors[c].find((x) => x > c && state.cells[x] === BLACK);
    if (n !== undefined) return [c, n];
  }
  return null;
}

function longRun(problem: HeyawakeProblem, state: BoardState): number[] | null {
  for (let c = 0; c < problem.grid.cellCount; c++) {
    if (state.cells[c] !== WHITE) continue;
    for (const horizontal of [true, false]) {
      const run = whiteRun(problem, state, c, horizontal);
      if (run.borders >= 2) return run.cells;
    }
  }
  return null;
}

function findContradiction(problem: HeyawakeProblem, state: BoardState): Contradiction | null {
  const pair = adjacentBlacks(problem, state);
  if (pair) return { message: "黒マスが隣り合っています。", highlights: cellHighlights(pair, "error") };
  for (const room of problem.rooms) {
    if (room.clue < 0) continue;
    const blacks = countIn(state, room.cells, BLACK);
    const unknown = countIn(state, room.cells, UNKNOWN);
    if (blacks > room.clue) return { message: "部屋の黒マスが数字より多くなっています。", highlights: cellHighlights(room.cells, "error") };
    if (blacks + unknown < room.clue) return { message: "部屋に数字の数だけ黒マスを置けません。", highlights: cellHighlights(room.cells, "error") };
  }
  const run = longRun(problem, state);
  if (run) return { message: "白マスがまっすぐ 3 つの部屋にまたがっています。", highlights: cellHighlights(run, "error") };
  if (!whitesConnected(problem, state)) {
    const whites = state.cells.flatMap((v, i) => (v === WHITE ? [i] : []));
    return { message: "白マスが分断されています。", highlights: cellHighlights(whites, "error") };
  }
  return null;
}

function check(problem: HeyawakeProblem, state: BoardState): CheckResult {
  const errors: Contradiction[] = [];
  const filled: BoardState = { cells: state.cells.map((v) => (v === BLACK ? BLACK : WHITE)), edges: [] };
  const pair = adjacentBlacks(problem, filled);
  if (pair) errors.push({ message: "黒マスが隣り合っています。", highlights: cellHighlights(pair, "error") });
  for (const room of problem.rooms) {
    if (room.clue >= 0 && countIn(filled, room.cells, BLACK) !== room.clue) {
      errors.push({ message: "部屋の黒マスの数が数字と違います。", highlights: cellHighlights(room.cells, "error") });
    }
  }
  const run = longRun(problem, filled);
  if (run) errors.push({ message: "白マスがまっすぐ 3 つの部屋にまたがっています。", highlights: cellHighlights(run, "error") });
  if (!whitesConnected(problem, filled)) errors.push({ message: "白マスがひとつながりになっていません。", highlights: [] });
  return { solved: errors.length === 0, errors };
}

function assumptionCandidates(problem: HeyawakeProblem, state: BoardState): AssumptionCandidate[] {
  const { grid } = problem;
  const scored: { cell: number; score: number }[] = [];
  for (let c = 0; c < grid.cellCount; c++) {
    if (state.cells[c] !== UNKNOWN) continue;
    let score = problem.rooms[problem.roomOf[c]].clue >= 0 ? 1 : 0;
    for (const n of grid.cellNeighbors[c]) if (state.cells[n] !== UNKNOWN) score += 1;
    scored.push({ cell: c, score });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.map(({ cell }) => ({ layer: "cells", index: cell, values: [BLACK, WHITE] }));
}

function describeAssumption(problem: HeyawakeProblem, state: BoardState, assumption: Change): { message: string; highlights: Highlight[] } | null {
  const { grid } = problem;
  const room = problem.rooms[problem.roomOf[assumption.index]];
  if (room.clue > 0) {
    const need = room.clue - countIn(state, room.cells, BLACK);
    const open = countIn(state, room.cells, UNKNOWN);
    if (need > 0) {
      return {
        message: `このマスの部屋は、未確定の ${open} マスに黒マスをあと ${need} 個置く必要があります。置き方の選択肢が少ない部屋は、仮定を試しやすい場所です。`,
        highlights: cellHighlights(room.cells, "reason"),
      };
    }
  }
  const decided = grid.cellNeighbors[assumption.index].filter((n) => state.cells[n] !== UNKNOWN).length;
  if (decided >= 2) {
    return {
      message: `まわりの ${decided} マスがすでに決まっています。黒か白かで、白マスのつながり方が大きく変わる場所です。`,
      highlights: [],
    };
  }
  return null;
}

export const heyawake: PuzzleDefinition<HeyawakeProblem> = {
  id: "heyawake",
  name: "へやわけ",
  pzprIds: ["heyawake"],
  rules: [
    "いくつかのマスを黒くぬります。",
    "数字はその部屋に入る黒マスの数を表します。",
    "黒マスは縦横に隣り合いません。",
    "白マスはすべてひとつながりになります。",
    "白マスが縦または横にまっすぐ並んで、3 つ以上の部屋にまたがってはいけません。",
  ],
  inputHelp: ["白マスは薄い緑で表示されます。", "ドラッグすると、最初のマスと同じものを続けて塗れます。"],

  decode(url) {
    return decodeHeyawake(new Grid(url.cols, url.rows), url.body);
  },
  createState({ grid }) {
    return { cells: new Array(grid.cellCount).fill(UNKNOWN), edges: [] };
  },
  isEditable(_problem, layer) {
    return layer === "cells";
  },
  describeValue(_layer, value) {
    return value === BLACK ? "黒マス" : value === WHITE ? "白マス" : "未確定";
  },

  techniques: heyawakeTechniques,
  findContradiction,
  check,
  assumptionCandidates,
  describeAssumption,
  completeSolution(_problem, state) {
    return { cells: state.cells.map((v) => (v === UNKNOWN ? WHITE : v)), edges: state.edges.slice() };
  },

  draw(svg, view) {
    const { problem, state } = view;
    const { grid, rooms } = problem;
    svg.group("cells", () => {
      for (let c = 0; c < grid.cellCount; c++) {
        const { r, c: col } = grid.cellPosition(c);
        if (state.cells[c] === BLACK) svg.rect(col, r, 1, 1, { class: answerClass("shaded", view, "cells", c) });
        else if (state.cells[c] === WHITE) svg.rect(col, r, 1, 1, { class: answerClass("white-cell", view, "cells", c) });
      }
    });
    drawGridLines(svg, grid);
    svg.group("room-borders", () => {
      for (const e of problem.borderEdges) {
        const { r, c, horizontal } = grid.edgePosition(e);
        if (horizontal) svg.line(c, r, c + 1, r, { class: "room-border" });
        else svg.line(c, r, c, r + 1, { class: "room-border" });
      }
    });
    svg.group("clues", () => {
      for (const room of rooms) {
        if (room.clue === -1) continue;
        const { r, c } = grid.cellPosition(room.top);
        svg.text(c + 0.5, r + 0.5, room.clue === -2 ? "?" : String(room.clue), {
          class: state.cells[room.top] === BLACK ? "clue on-shaded" : "clue",
        });
      }
    });
  },
  input: createCellToggleInput<HeyawakeProblem>(BLACK, WHITE, () => true, { primary: "黒マス", secondary: "白マス" }),
};

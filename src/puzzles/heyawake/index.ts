import { Grid } from "../../core/grid.ts";
import type { AssumptionCandidate, BoardState, Change, CheckResult, Highlight, Contradiction, PuzzleDefinition } from "../../core/types.ts";
import { answerClass, cellHighlights, createCellToggleInput, drawGridLines, labeled, sortByKey } from "../common.ts";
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
import { solveHeyawake } from "./solver.ts";
import { blackPairs, failedPlacements, heyawakeTechniques, placements, wallOfPairs } from "./techniques.ts";
import type { SvgBuilder } from "../../ui/svg.ts";

/** Ways to place black cells in a room that a hint goes through to show none of them holds. */
const MAX_CHECKED_PLACEMENTS = 3;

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
  const wall = wallOfPairs(problem, state, blackPairs(problem, state), "error");
  if (wall) return { message: `${wall.why}。組のどちらが黒マスでも、黒マスが斜めにつながって白マスが分断されます。`, highlights: wall.highlights };
  // A room may be left no placement while each rule alone still holds, as when its black cells
  // would have to touch or to cut the white cells apart. Only a few ways can be checked by hand.
  for (const room of problem.rooms) {
    if (room.clue <= 0 || countIn(state, room.cells, UNKNOWN) === 0) continue;
    const cases = failedPlacements(problem, state, room, MAX_CHECKED_PLACEMENTS);
    if (!cases) continue;
    return {
      message:
        cases.length === 0
          ? "この部屋には、黒マスを隣り合わせずに置く場所がありません。"
          : cases.length === 1
            ? "この部屋に黒マスを隣り合わせずに置く方法は 1 通りだけですが、その置き方はルールに反します。"
            : `この部屋に黒マスを隣り合わせずに置く方法は ${cases.length} 通りですが、どれもルールに反します。`,
      highlights: cellHighlights(room.cells, "error"),
      cases,
    };
  }
  return null;
}

function check(problem: HeyawakeProblem, state: BoardState): CheckResult {
  const errors: Contradiction[] = [];
  const filled: BoardState = { cells: state.cells.map((v) => (v === BLACK ? BLACK : WHITE)), edges: [], notes: [] };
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

interface AssumptionInfo {
  /** Smaller comes first. */
  key: number[];
  reason: { message: string; highlights: Highlight[] } | null;
}

/** How promising a cell is to assume, as a player would see it: rooms with few placements first. */
function assumptionInfo(problem: HeyawakeProblem, state: BoardState, cell: number, placementCount = roomPlacementCount(problem, state)): AssumptionInfo {
  const { grid } = problem;
  const room = problem.rooms[problem.roomOf[cell]];
  const need = room.clue - countIn(state, room.cells, BLACK);
  if (room.clue > 0 && need > 0) {
    const count = placementCount(problem.roomOf[cell]);
    const highlights = labeled("A", cellHighlights(room.cells, "reason"));
    if (count !== undefined) {
      return {
        key: [0, count],
        reason: {
          message: `仮 のマスを含む A の部屋に、黒マスを隣り合わせずにあと ${need} 個置く方法は ${count} 通りです。置き方の少ない部屋は、仮定を試しやすい場所です。`,
          highlights,
        },
      };
    }
    return {
      key: [0, Infinity],
      reason: {
        message: `仮 のマスを含む A の部屋は、未確定の ${countIn(state, room.cells, UNKNOWN)} マスに黒マスをあと ${need} 個置く必要があります。`,
        highlights,
      },
    };
  }
  const decided = grid.cellNeighbors[cell].filter((n) => state.cells[n] !== UNKNOWN).length;
  return {
    key: [1, -decided],
    reason:
      decided >= 2
        ? { message: `仮 のまわりの ${decided} マスがすでに決まっています。黒マスか白マスかで、白マスのつながり方が大きく変わる場所です。`, highlights: [] }
        : null,
  };
}

/** Number of placements in a room by its index, counted once per room. */
function roomPlacementCount(problem: HeyawakeProblem, state: BoardState): (room: number) => number | undefined {
  const counts = new Map<number, number | undefined>();
  return (room) => {
    if (!counts.has(room)) counts.set(room, placements(problem, state, problem.rooms[room])?.count);
    return counts.get(room);
  };
}

function assumptionCandidates(problem: HeyawakeProblem, state: BoardState): AssumptionCandidate[] {
  const placementCount = roomPlacementCount(problem, state);
  return sortByKey(
    Array.from({ length: problem.grid.cellCount }, (_, c) => c).filter((c) => state.cells[c] === UNKNOWN),
    (c) => assumptionInfo(problem, state, c, placementCount).key,
  ).map((cell) => ({ layer: "cells", index: cell, values: [BLACK, WHITE] }));
}

function describeAssumption(problem: HeyawakeProblem, state: BoardState, assumption: Change) {
  return assumptionInfo(problem, state, assumption.index).reason;
}

/** Inset of the white line along a border, in cells: just inside the half of the border line. */
const MARGIN_OFFSET = 0.0625;

/**
 * A thin white line inside shaded cells along borders, as puzz.link draws: without it a shaded
 * cell merges with the border beside it, and thick borders are hard to tell from thin ones.
 * Along thin lines shaded cells stay joined.
 */
function drawShadedMargins(svg: SvgBuilder, problem: HeyawakeProblem, state: BoardState): void {
  const { grid, borderEdges } = problem;
  const bordered = (edge: number) => grid.edgeCells[edge].length < 2 || borderEdges.has(edge);
  svg.group("shaded-margins", () => {
    for (let cell = 0; cell < grid.cellCount; cell++) {
      if (state.cells[cell] !== BLACK) continue;
      const { r, c } = grid.cellPosition(cell);
      const [top, bottom, left, right] = grid.cellEdges[cell].map(bordered);
      const m = MARGIN_OFFSET;
      const attrs = { stroke: "#fff", "stroke-width": 1 };
      if (top) svg.line(c + (left ? m : 0), r + m, c + 1 - (right ? m : 0), r + m, attrs);
      if (bottom) svg.line(c + (left ? m : 0), r + 1 - m, c + 1 - (right ? m : 0), r + 1 - m, attrs);
      if (left) svg.line(c + m, r + (top ? m : 0), c + m, r + 1 - (bottom ? m : 0), attrs);
      if (right) svg.line(c + 1 - m, r + (top ? m : 0), c + 1 - m, r + 1 - (bottom ? m : 0), attrs);
    }
  });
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
    return { cells: new Array(grid.cellCount).fill(UNKNOWN), edges: [], notes: [] };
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
  solveAnswer: solveHeyawake,
  completeSolution(_problem, state) {
    return { cells: state.cells.map((v) => (v === UNKNOWN ? WHITE : v)), edges: state.edges.slice(), notes: state.notes.slice() };
  },

  draw(svg, view) {
    const { problem, state } = view;
    const { grid, rooms } = problem;
    svg.root.classList.add("with-rooms");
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
    drawShadedMargins(svg, problem, state);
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

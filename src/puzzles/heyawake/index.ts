import { Grid } from "../../core/grid.ts";
import { nativeSearch } from "../../core/native.ts";
import type { BoardState, Change, CheckResult, Highlight, Contradiction, PuzzleDefinition } from "../../core/types.ts";
import { FEW_WAYS, answerClass, cellHighlights, createCellToggleInput, drawGridLines, labeled } from "../common.ts";
import { BLACK, UNKNOWN, WHITE, countIn, decodeHeyawake, engineOf, whiteRun, whitesConnected, type HeyawakeProblem } from "./model.ts";
import { solveHeyawake } from "./solver.ts";
import { brokenCases, brokenRule, brokenWhere, heyawakeTechniques, wallContradiction } from "./techniques.ts";
import type { SvgBuilder } from "../../ui/svg.ts";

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

/** The rule the board breaks, as the compiled engine finds it, with its facts laid out as there. */
function findContradiction(problem: HeyawakeProblem, state: BoardState): Contradiction | null {
  const found: number[][] | undefined = engineOf(problem).brokenBy(Uint8Array.from(state.cells));
  if (!found) return null;
  const [[rule, ...numbers], ...facts] = found;
  const roomCells = () => cellHighlights(problem.rooms[numbers[0]].cells, "error");
  // One label names the room, where one on each of its cells would cover it.
  const namedRoom = () => roomCells().map((h, i) => (i === 0 ? { ...h, label: "!" } : h));
  switch (rule) {
    case 0:
      return { message: "黒マスが隣り合っています。", highlights: cellHighlights(numbers, "error") };
    case 1:
      return { message: "! の部屋の黒マスが数字より多くなっています。", highlights: namedRoom() };
    case 2:
      return { message: "! の部屋に数字の数だけ黒マスを置けません。", highlights: namedRoom() };
    case 3:
      return { message: "白マスがまっすぐ 3 つの部屋にまたがっています。", highlights: cellHighlights(facts[0], "error") };
    case 4:
      return { message: "白マスが分断されています。", highlights: cellHighlights(facts[0], "error") };
    case 5:
      return wallContradiction(problem.grid, state, facts[0], facts[1]);
    case 7:
      return { message: "盤面に黒マスが 1 つもありません。", highlights: [] };
    case 9: {
      const [all, whites, held] = numbers;
      return {
        message:
          `盤面には隣り合う 2 マスの組が ${all} 組あります。黒マスを含む組は、黒マスが隅にあると 2 組、端にあると 3 組、内側にあると 4 組で、残りの黒マスをできるだけ隅や端に置いても ${held} 組以上になります。` +
          `白マスどうしの組は ${all - held} 組以下しか残らず、白マス ${whites} 個がひとつながりになるのに必要な ${whites - 1} 組に足りません。`,
        highlights: [],
      };
    }
    case 8: {
      const [, cell] = numbers;
      const [[black], wall, [white], run] = facts;
      return {
        message: "枠で囲んだ部屋の A は、黒マスにしても白マスにしてもルールに反します。",
        highlights: roomCells().map((h) => (h.index === cell ? { ...h, label: "A" } : h)),
        cases: [
          { changes: [{ layer: "cells", index: cell, value: BLACK }], message: `A を黒マスにすると、${brokenRule(black)}`, highlights: brokenWhere(black, wall).map((h) => (h.index === cell ? { ...h, label: undefined } : h)) },
          { changes: [{ layer: "cells", index: cell, value: WHITE }], message: `A を白マスにすると、${brokenRule(white)}`, highlights: brokenWhere(white, run) },
        ],
      };
    }
  }
  // A room may be left no placement while each rule alone still holds, as when its black cells
  // would have to touch or to cut the white cells apart. Only a few ways can be checked by hand.
  const cases = brokenCases(facts);
  const casesAre = "枠で囲んだ部屋に黒マスを隣り合わせずに置く";
  return {
    message:
      cases.length === 0
        ? "枠で囲んだ部屋には、黒マスを隣り合わせずに置く場所がありません。"
        : cases.length === 1
          ? `${casesAre}方法は 1 通りだけですが、その置き方はルールに反します。`
          : `${casesAre}方法は ${cases.length} 通りありますが、${cases.length === 2 ? "どちら" : "どれ"}もルールに反します。`,
    highlights: roomCells(),
    cases,
    casesAre,
  };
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
  if (!filled.cells.includes(BLACK)) errors.push({ message: "盤面に黒マスが 1 つもありません。", highlights: [] });
  return { solved: errors.length === 0, errors };
}

/** How many ways `need` black cells fit apart in the undecided cells of the room, counted up to `limit` and one more. */
function apartWays(problem: HeyawakeProblem, state: BoardState, room: number, need: number, limit: number): number {
  const { grid } = problem;
  const open = problem.rooms[room].cells.filter((c) => state.cells[c] === UNKNOWN && !grid.cellNeighbors[c].some((n) => state.cells[n] === BLACK));
  const chosen: number[] = [];
  let count = 0;
  const walk = (from: number) => {
    if (count > limit) return;
    if (chosen.length === need) {
      count++;
      return;
    }
    for (let i = from; i <= open.length - (need - chosen.length); i++) {
      if (chosen.some((x) => grid.cellNeighbors[open[i]].includes(x))) continue;
      chosen.push(open[i]);
      walk(i + 1);
      chosen.pop();
    }
  };
  walk(0);
  return count;
}

/**
 * Why the cell is worth assuming, from what the compiled engine ordered the candidates by: rooms
 * with few placements first, then cells with many decided around them.
 */
function describeAssumption(problem: HeyawakeProblem, state: BoardState, assumption: Change): { message: string; highlights: Highlight[] } | null {
  const [decided, room, need] = engineOf(problem).candidateInfo(Uint8Array.from(state.cells), assumption.index);
  // Not the engine's count, which also leaves out the placements cutting the white cells apart or
  // running across three rooms, which the text does not tell.
  const count = room >= 0 ? apartWays(problem, state, room, need, FEW_WAYS) : -1;
  if (count >= 0 && count <= FEW_WAYS) {
    return {
      message: `仮 のマスを含む A の部屋に、黒マスを隣り合わせずにあと ${need} 個置く方法は ${count} 通りしかありません。置き方の少ない部屋は、仮定を試しやすい場所です。`,
      highlights: labeled("A", cellHighlights(problem.rooms[room].cells, "reason")),
    };
  }
  if (decided >= 2) {
    return { message: `仮 のまわりの ${decided} マスがすでに決まっています。黒マスか白マスかで、白マスのつながり方が大きく変わる場所です。`, highlights: [] };
  }
  return null;
}

const search = nativeSearch<HeyawakeProblem>(engineOf, () => [BLACK, WHITE]);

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
  // The black cells solve the board, as the cells left undecided count as white.
  isKeyChange: (change) => change.layer === "cells" && change.value === BLACK,
  keyChangeLead: 2,
  findContradiction,
  check,
  assumptionCandidates: search.candidates,
  describeAssumption,
  native: search,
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

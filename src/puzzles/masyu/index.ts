import { Grid } from "../../core/grid.ts";
import { nativeSearch } from "../../core/native.ts";
import type { BoardState, CheckResult, Contradiction, Highlight, PuzzleDefinition } from "../../core/types.ts";
import { crossesAroundPassed } from "../center-lines.ts";
import { answerClass, cellHighlights, createEdgeInput, drawGridLines } from "../common.ts";
import { BLACK, CROSS, LINE, UNKNOWN, WHITE, decodeCircles, engineOf, isLink, linkSegment, type MasyuProblem } from "./model.ts";
import { finishedErrors } from "./rules.ts";
import { solveMasyu } from "./solver.ts";
import { masyuTechniques } from "./techniques.ts";

const CONTRADICTION_MESSAGES = [
  "線が枝分かれしています。",
  "線が行き止まりになっています。",
  "丸を線が通れません。",
  "白丸を、前後のどちらかで曲がるようにまっすぐ通れません。",
  "黒丸で曲がり、その先 2 マスまっすぐ進むことができません。",
  "輪っかが閉じていますが、ほかにも線や丸が残っています。",
];

/** The rule closing the loop too early, which tells the links of the loop rather than cells. */
const CLOSED_EARLY = 5;

function findContradiction(problem: MasyuProblem, state: BoardState): Contradiction | null {
  const [rule, ...at] = engineOf(problem).brokenBy(Uint8Array.from(state.edges));
  if (rule === undefined) return null;
  const highlights = rule === CLOSED_EARLY ? at.map((index): Highlight => ({ kind: "edge", index, role: "error" })) : cellHighlights(at, "error");
  return { message: CONTRADICTION_MESSAGES[rule], highlights };
}

function check(problem: MasyuProblem, state: BoardState): CheckResult {
  const errors = finishedErrors(problem, state);
  return { solved: errors.length === 0, errors };
}

const search = nativeSearch<MasyuProblem>(engineOf, () => [LINE, CROSS]);

export const masyu: PuzzleDefinition<MasyuProblem> = {
  id: "masyu",
  name: "ましゅ",
  pzprIds: ["mashu", "masyu", "pearl"],
  rules: [
    "盤面のいくつかのマスの中心を縦横に線で結んで、1 つの輪っか（ループ）を作ります。",
    "線は交差したり枝分かれしたりしません。すべての丸を線が通ります。",
    "白丸では線がまっすぐ通り抜け、その前後のマスの少なくとも一方で曲がります。",
    "黒丸では線が直角に曲がり、その前後のマスではどちらもまっすぐ進みます。",
  ],
  inputHelp: [
    "マスからマスへドラッグすると線を引きます。右ドラッグでは、線を引かない印の × を付けます。",
    "マスの境目をタップ（クリック）すると、線や × を置きます。",
  ],

  decode(url) {
    const grid = new Grid(url.cols, url.rows);
    return { grid, pearls: decodeCircles(url.body, grid.cellCount) };
  },
  createState({ grid }) {
    return { cells: new Array(grid.cellCount).fill(0), edges: Array.from({ length: grid.edgeCount }, (_, e) => (isLink(grid, e) ? UNKNOWN : CROSS)), notes: [] };
  },
  isEditable(problem, layer, index) {
    return layer === "edges" && isLink(problem.grid, index);
  },
  describeValue(_layer, value) {
    return value === LINE ? "線" : value === CROSS ? "×（線なし）" : "未確定";
  },

  techniques: masyuTechniques,
  isKeyChange: (change) => change.layer === "edges" && change.value === LINE,
  findContradiction,
  check,
  assumptionCandidates: search.candidates,
  native: search,
  solveAnswer: solveMasyu,
  evidentMarks: ({ grid }, state) => crossesAroundPassed(grid, state),
  completeSolution(_problem, state) {
    return { cells: state.cells.slice(), edges: state.edges.map((v) => (v === UNKNOWN ? CROSS : v)), notes: state.notes.slice() };
  },

  draw(svg, view) {
    const { problem, state } = view;
    const { grid, pearls } = problem;
    drawGridLines(svg, grid);
    svg.group("pearls", () => {
      for (let c = 0; c < grid.cellCount; c++) {
        if (pearls[c] !== WHITE && pearls[c] !== BLACK) continue;
        const { r, c: col } = grid.cellPosition(c);
        svg.circle(col + 0.5, r + 0.5, 0.36, { class: pearls[c] === WHITE ? "pearl white" : "pearl black" });
      }
    });
    svg.group("edges", () => {
      for (let e = 0; e < grid.edgeCount; e++) {
        if (!isLink(grid, e)) continue;
        const [x1, y1, x2, y2] = linkSegment(grid, e);
        if (state.edges[e] === LINE) svg.line(x1, y1, x2, y2, { class: answerClass("line", view, "edges", e) });
        else if (state.edges[e] === CROSS) svg.cross((x1 + x2) / 2, (y1 + y2) / 2, 0.1, { class: answerClass("cross", view, "edges", e) });
      }
    });
  },
  edgeSegment: (problem, index) => linkSegment(problem.grid, index),
  input: createEdgeInput<MasyuProblem>({ primary: "線", secondary: "×" }, { acrossCells: true }),
};

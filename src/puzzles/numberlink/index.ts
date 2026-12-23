import { Grid } from "../../core/grid.ts";
import { decodeNumber16 } from "../../core/pzpr-url.ts";
import { nativeSearch } from "../../core/native.ts";
import type { BoardState, CheckResult, Contradiction, Highlight, PuzzleDefinition } from "../../core/types.ts";
import { CROSS, LINE, UNKNOWN, crossesAroundPassed, isLink, linkSegment } from "../center-lines.ts";
import { answerClass, cellHighlights, createEdgeInput, drawGridLines, labeled, letter } from "../common.ts";
import { crossesBetweenApart, endsApart, engineOf, joiningApart, type NumberlinkProblem } from "./model.ts";
import { finishedErrors } from "./rules.ts";
import { solveNumberlink } from "./solver.ts";
import { numberlinkTechniques } from "./techniques.ts";

const CONTRADICTION_MESSAGES = [
  "線が枝分かれしています。",
  "数字のマスから線が 2 本以上出ています。",
  "数字につながらない輪っかができています。",
  "違う数字が線でつながっています。",
  "線が行き止まりになっています。",
  "同じ数字まで線を延ばせません。",
];

/** The rule of a loop, which tells its links rather than cells. */
const LOOP = 2;
const DEAD_END = 4;

function findContradiction(problem: NumberlinkProblem, state: BoardState): Contradiction | null {
  const [rule, ...at] = engineOf(problem).brokenBy(Uint8Array.from(state.edges));
  if (rule === undefined) return null;
  const highlights = rule === LOOP ? at.map((index): Highlight => ({ kind: "edge", index, role: "error" })) : cellHighlights(at, "error");
  const apart = rule === DEAD_END ? endsApart(problem, state, at[0]) : [];
  if (apart.length > 0) {
    return {
      message: `${CONTRADICTION_MESSAGES[rule]}! から ${joiningApart(apart, letter)}つながってしまいます。`,
      highlights: [...labeled("!", highlights), ...apart.flatMap(({ cell }, i) => labeled(letter(i), cellHighlights([cell], "error")))],
    };
  }
  return { message: CONTRADICTION_MESSAGES[rule], highlights };
}

function check(problem: NumberlinkProblem, state: BoardState): CheckResult {
  const errors = finishedErrors(problem, state);
  return { solved: errors.length === 0, errors };
}

const search = nativeSearch<NumberlinkProblem>(engineOf, () => [LINE, CROSS]);

export const numberlink: PuzzleDefinition<NumberlinkProblem> = {
  id: "numberlink",
  name: "ナンバーリンク",
  pzprIds: ["numlin", "numberlink"],
  rules: [
    "同じ数字どうしを、マスの中心を縦横に結ぶ線でつなぎます。",
    "線は交差したり枝分かれしたりしません。1 つのマスを通る線は 1 本だけです。",
    "線の通らないマスがあってもかまいません。",
  ],
  inputHelp: [
    "マスからマスへドラッグすると線を引きます。右ドラッグでは、線を引かない印の × を付けます。",
    "マスの境目をタップ（クリック）すると、線や × を置きます。",
  ],

  decode(url) {
    const grid = new Grid(url.cols, url.rows);
    return { grid, numbers: decodeNumber16(url.body, grid.cellCount) };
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

  techniques: numberlinkTechniques,
  isKeyChange: (change) => change.layer === "edges" && change.value === LINE,
  findContradiction,
  check,
  assumptionCandidates: search.candidates,
  native: search,
  solveAnswer: solveNumberlink,
  evidentMarks: (problem, state) => [...crossesAroundPassed(problem.grid, state, (c) => (problem.numbers[c] === -1 ? 2 : 1)), ...crossesBetweenApart(problem, state)],
  completeSolution(_problem, state) {
    return { cells: state.cells.slice(), edges: state.edges.map((v) => (v === UNKNOWN ? CROSS : v)), notes: state.notes.slice() };
  },

  draw(svg, view) {
    const { problem, state } = view;
    const { grid, numbers } = problem;
    drawGridLines(svg, grid);
    svg.group("edges", () => {
      for (let e = 0; e < grid.edgeCount; e++) {
        if (!isLink(grid, e)) continue;
        const [x1, y1, x2, y2] = linkSegment(grid, e);
        if (state.edges[e] === LINE) svg.line(x1, y1, x2, y2, { class: answerClass("line", view, "edges", e) });
        else if (state.edges[e] === CROSS) svg.cross((x1 + x2) / 2, (y1 + y2) / 2, 0.1, { class: answerClass("cross", view, "edges", e) });
      }
    });
    svg.group("clues", () => {
      for (let c = 0; c < grid.cellCount; c++) {
        if (numbers[c] === -1) continue;
        const { r, c: col } = grid.cellPosition(c);
        svg.circle(col + 0.5, r + 0.5, 0.36, { class: "number-disc" });
        svg.text(col + 0.5, r + 0.5, numbers[c] === -2 ? "?" : String(numbers[c]), { class: "clue" });
      }
    });
  },
  edgeSegment: (problem, index) => linkSegment(problem.grid, index),
  input: createEdgeInput<NumberlinkProblem>({ primary: "線", secondary: "×" }, { acrossCells: true }),
};

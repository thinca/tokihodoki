import { Grid } from "../../core/grid.ts";
import { decodeNumber16 } from "../../core/pzpr-url.ts";
import type { AssumptionCandidate, BoardState, CheckResult, PuzzleDefinition } from "../../core/types.ts";
import { CROSS, LINE, UNKNOWN, isLink, linkSegment, pathsOf } from "../center-lines.ts";
import { answerClass, createEdgeInput, drawGridLines } from "../common.ts";
import type { NumberlinkProblem } from "./model.ts";
import { brokenRule, finishedErrors } from "./rules.ts";
import { solveNumberlink } from "./solver.ts";
import { numberlinkTechniques } from "./techniques.ts";

function check(problem: NumberlinkProblem, state: BoardState): CheckResult {
  const errors = finishedErrors(problem, state);
  return { solved: errors.length === 0, errors };
}

/** The links at the ends of lines and at numbers without a line first, as they have few ways on. */
function assumptionCandidates(problem: NumberlinkProblem, state: BoardState): AssumptionCandidate[] {
  const { grid, numbers } = problem;
  const { degree } = pathsOf(grid, state);
  const rank = (e: number) => (grid.edgeCells[e].some((c) => (numbers[c] === -1 ? degree[c] === 1 : degree[c] === 0)) ? 0 : 1);
  return Array.from({ length: grid.edgeCount }, (_, e) => e)
    .filter((e) => isLink(grid, e) && state.edges[e] === UNKNOWN)
    .sort((a, b) => rank(a) - rank(b) || a - b)
    .map((index) => ({ layer: "edges", index, values: [LINE, CROSS] }));
}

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
  findContradiction: brokenRule,
  check,
  assumptionCandidates,
  solveAnswer: solveNumberlink,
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

import { Grid } from "../../core/grid.ts";
import type { AssumptionCandidate, BoardState, CheckResult, Contradiction, PuzzleDefinition } from "../../core/types.ts";
import { answerClass, cellHighlights, createCellToggleInput, drawGridLines } from "../common.ts";
import { EMPTY, SQUARE, UNKNOWN, decodeEvolmino, masksOf, type EvolminoProblem } from "./model.ts";
import { brokenArrow, brokenRule, finishedErrors, type BrokenRule } from "./rules.ts";
import { solveEvolmino } from "./solver.ts";
import { evolminoTechniques } from "./techniques.ts";

const BROKEN_MESSAGES: Record<BrokenRule["rule"], string> = {
  "two-anchors": "1 つのブロックが矢印のマスを 2 つ以上含んでいます。",
  "no-anchor": "どの矢印のマスにも届かないブロックがあります。",
  "few-blocks": "この矢印の上には、ブロックを 2 つ置けません。",
  sizes: "矢印に沿って、ブロックを 1 マスずつ大きくできません。",
  shapes: "矢印の上で、前のブロックに ■ を 1 つ加えた形にできません。",
  alone: "矢印の上のブロックのすぐ前にもすぐ後にも、大きさと形の合うブロックを置けません。",
  "no-pair": "この矢印の上には、大きさと形の合うブロックを 2 つ置けません。",
  chain: "この矢印の上に、前のブロックに ■ を 1 つ加えた形で続くブロックを並べられません。",
  "no-fit": "どの矢印のマスまで広げても、矢印の上のほかのブロックと大きさや形が合わなくなるブロックがあります。",
};

function findContradiction(problem: EvolminoProblem, state: BoardState): Contradiction | null {
  const masks = masksOf(problem, state);
  const broken = brokenRule(problem, masks) ?? brokenArrow(problem, masks);
  return broken && { message: BROKEN_MESSAGES[broken.rule], highlights: cellHighlights(broken.cells, "error") };
}

function check(problem: EvolminoProblem, state: BoardState): CheckResult {
  const errors = finishedErrors(
    problem,
    state.cells.map((v, c) => v === SQUARE || problem.given[c]),
  ).map(({ message, cells }) => ({ message, highlights: cellHighlights(cells, "error") }));
  return { solved: errors.length === 0, errors };
}

/** The cells on arrows first, as the blocks are told by them, then those beside squares. */
function assumptionCandidates(problem: EvolminoProblem, state: BoardState): AssumptionCandidate[] {
  const { grid, arrowOf } = problem;
  const rank = (c: number) => (arrowOf[c] >= 0 ? 0 : grid.cellNeighbors[c].some((m) => state.cells[m] === SQUARE) ? 1 : 2);
  return Array.from({ length: grid.cellCount }, (_, c) => c)
    .filter((c) => state.cells[c] === UNKNOWN)
    .sort((a, b) => rank(a) - rank(b) || a - b)
    .map((index) => ({ layer: "cells", index, values: [SQUARE, EMPTY] }));
}

const editable = (problem: EvolminoProblem, cell: number) => !problem.shaded[cell] && !problem.given[cell];

export const evolmino: PuzzleDefinition<EvolminoProblem> = {
  id: "evolmino",
  name: "シンカミノ",
  pzprIds: ["evolmino"],
  rules: [
    "盤面のいくつかのマスに ■ を置きます。タテヨコにつながった ■ のかたまりをブロックと呼びます。",
    "灰色のマスには ■ を置けません。",
    "どのブロックも、矢印が通るマスをちょうど 1 つ含みます。",
    "どの矢印の上にも、ブロックが 2 つ以上あります。",
    "矢印の上のブロックは、矢印の根元から先へ順に、1 つ前のブロックに ■ を 1 つ加えた形になります。回転や裏返しはしません。",
  ],
  inputHelp: ["■ を置かないマスには ・ を付けられます。", "ドラッグすると、最初のマスと同じものを続けて置けます。"],

  decode(url) {
    return decodeEvolmino(new Grid(url.cols, url.rows), url.body);
  },
  createState(problem) {
    return { cells: problem.shaded.map((s, c) => (s ? EMPTY : problem.given[c] ? SQUARE : UNKNOWN)), edges: [], notes: [] };
  },
  isEditable(problem, layer, index) {
    return layer === "cells" && editable(problem, index);
  },
  describeValue(_layer, value) {
    return value === SQUARE ? "■" : value === EMPTY ? "・（■ なし）" : "未確定";
  },

  techniques: evolminoTechniques,
  // The squares solve the board, as the cells left undecided count as empty.
  isKeyChange: (change) => change.layer === "cells" && change.value === SQUARE,
  findContradiction,
  check,
  assumptionCandidates,
  solveAnswer: solveEvolmino,
  completeSolution(_problem, state) {
    return { cells: state.cells.map((v) => (v === UNKNOWN ? EMPTY : v)), edges: state.edges.slice(), notes: state.notes.slice() };
  },

  draw(svg, view) {
    const { problem, state } = view;
    const { grid, shaded, given, arrows } = problem;
    svg.group("cells", () => {
      for (let c = 0; c < grid.cellCount; c++) {
        if (!shaded[c]) continue;
        const { r, c: col } = grid.cellPosition(c);
        svg.rect(col, r, 1, 1, { class: "blocked" });
      }
    });
    drawGridLines(svg, grid);
    svg.group("marks", () => {
      for (let c = 0; c < grid.cellCount; c++) {
        const { r, c: col } = grid.cellPosition(c);
        if (given[c]) svg.rect(col + 0.12, r + 0.12, 0.76, 0.76, { class: "square given" });
        else if (state.cells[c] === SQUARE) svg.rect(col + 0.12, r + 0.12, 0.76, 0.76, { class: answerClass("square", view, "cells", c) });
        else if (state.cells[c] === EMPTY && !shaded[c]) svg.circle(col + 0.5, r + 0.5, 0.08, { class: answerClass("dot", view, "cells", c) });
      }
    });
    svg.group("arrows", () => {
      for (const cells of arrows) {
        const points = cells.map((c) => grid.cellPosition(c));
        for (let k = 0; k + 1 < points.length; k++) {
          svg.line(points[k].c + 0.5, points[k].r + 0.5, points[k + 1].c + 0.5, points[k + 1].r + 0.5, { class: "arrow" });
        }
        const end = points[points.length - 1];
        const before = points[points.length - 2];
        const [dx, dy] = [end.c - before.c, end.r - before.r];
        const [tx, ty] = [end.c + 0.5 + dx * 0.3, end.r + 0.5 + dy * 0.3];
        for (const side of [1, -1]) {
          svg.line(tx, ty, tx - dx * 0.2 + dy * 0.15 * side, ty - dy * 0.2 - dx * 0.15 * side, { class: "arrow" });
        }
        svg.line(end.c + 0.5, end.r + 0.5, tx, ty, { class: "arrow" });
      }
    });
  },
  input: createCellToggleInput<EvolminoProblem>(SQUARE, EMPTY, editable, { primary: "■", secondary: "・" }),
};

import { Grid } from "../../core/grid.ts";
import type { AssumptionCandidate, BoardState, Change, CheckResult, InputHandler, PuzzleDefinition } from "../../core/types.ts";
import { CROSS, LINE, UNKNOWN as OPEN, isLink, linkSegment, pathsOf } from "../center-lines.ts";
import { answerClass, createEdgeInput, drawGridLines, nextMarkValue } from "../common.ts";
import { BLACK, UNKNOWN, WHITE, decodeArrowNumbers, type YajilinProblem } from "./model.ts";
import { brokenRule, finishedErrors } from "./rules.ts";
import { solveYajilin } from "./solver.ts";
import { yajilinTechniques } from "./techniques.ts";

function check(problem: YajilinProblem, state: BoardState): CheckResult {
  const errors = finishedErrors(problem, state);
  return { solved: errors.length === 0, errors };
}

/** The cells the clues see first, then the links at the ends of lines, then the rest. */
function assumptionCandidates(problem: YajilinProblem, state: BoardState): AssumptionCandidate[] {
  const { grid, clues } = problem;
  const { degree } = pathsOf(grid, state);
  const candidates: { candidate: AssumptionCandidate; rank: number }[] = [];
  for (let c = 0; c < grid.cellCount; c++) {
    if (clues[c] !== null || state.cells[c] !== UNKNOWN || degree[c] > 0) continue;
    const near = grid.cellNeighbors[c].some((n) => state.cells[n] === BLACK || clues[n] !== null);
    candidates.push({ candidate: { layer: "cells", index: c, values: [BLACK, WHITE] }, rank: near ? 1 : 3 });
  }
  for (let e = 0; e < grid.edgeCount; e++) {
    if (!isLink(grid, e) || state.edges[e] !== OPEN || grid.edgeCells[e].some((c) => clues[c] !== null || state.cells[c] === BLACK)) continue;
    const atEnd = grid.edgeCells[e].some((c) => degree[c] === 1);
    candidates.push({ candidate: { layer: "edges", index: e, values: [LINE, CROSS] }, rank: atEnd ? 0 : 2 });
  }
  return candidates.sort((a, b) => a.rank - b.rank).map(({ candidate }) => candidate);
}

/** Tapping a cell shades it or marks it white; dragging from cell to cell draws lines. */
function createYajilinInput(): InputHandler<YajilinProblem> {
  const modes = { primary: "黒マス・線", secondary: "白マス・×" };
  const lines = createEdgeInput<YajilinProblem>(modes, { acrossCells: true });
  let press: { cell: number; moved: boolean; action: Parameters<InputHandler<YajilinProblem>["pointerDown"]>[1]["action"] } | null = null;
  return {
    modes,
    pointerDown(ctx, pointer) {
      press = { cell: ctx.problem.grid.cellAt(pointer.x, pointer.y), moved: false, action: pointer.action };
      lines.pointerDown(ctx, pointer);
    },
    pointerMove(ctx, pointer) {
      if (!press) return;
      if (ctx.problem.grid.cellAt(pointer.x, pointer.y) !== press.cell) press.moved = true;
      lines.pointerMove!(ctx, pointer);
    },
    pointerUp(ctx) {
      if (press && !press.moved && press.cell >= 0 && ctx.problem.clues[press.cell] === null) {
        ctx.apply([{ layer: "cells", index: press.cell, value: nextMarkValue(press.action, ctx.state.cells[press.cell], BLACK, WHITE) }]);
      } else if (press) lines.pointerUp!(ctx);
      press = null;
    },
  };
}

const ARROWS = ["↑", "↓", "←", "→"];

export const yajilin: PuzzleDefinition<YajilinProblem> = {
  id: "yajilin",
  name: "ヤジリン",
  pzprIds: ["yajilin", "yajirin"],
  rules: [
    "数字のないマスのいくつかを黒くぬり、残りのマスすべてを通る 1 つの輪っか（ループ）を、マスの中心を縦横に結んで作ります。",
    "線は交差したり枝分かれしたりしません。黒マスどうしは縦横に隣り合いません。",
    "数字は、矢印の向きにある黒マスの数を表します。数字のマスは黒くぬらず、線も通りません。",
  ],
  inputHelp: [
    "マスをタップ（クリック）すると、黒マスや、黒マスにしない印の白マスを置きます。",
    "マスからマスへドラッグすると線を引きます。右ドラッグでは、線を引かない印の × を付けます。",
  ],

  decode(url) {
    const grid = new Grid(url.cols, url.rows);
    return { grid, clues: decodeArrowNumbers(url.body, grid.cellCount) };
  },
  createState({ grid, clues }) {
    return {
      cells: new Array(grid.cellCount).fill(UNKNOWN),
      edges: Array.from({ length: grid.edgeCount }, (_, e) => (isLink(grid, e) && grid.edgeCells[e].every((c) => clues[c] === null) ? OPEN : CROSS)),
      notes: [],
    };
  },
  isEditable(problem, layer, index) {
    if (layer === "cells") return problem.clues[index] === null;
    return layer === "edges" && isLink(problem.grid, index) && problem.grid.edgeCells[index].every((c) => problem.clues[c] === null);
  },
  describeValue(layer, value) {
    if (layer === "cells") return value === BLACK ? "黒マス" : value === WHITE ? "白マス" : "未確定";
    return value === LINE ? "線" : value === CROSS ? "×（線なし）" : "未確定";
  },

  techniques: yajilinTechniques,
  isKeyChange: (change) => (change.layer === "edges" && change.value === LINE) || (change.layer === "cells" && change.value === BLACK),
  findContradiction: brokenRule,
  check,
  assumptionCandidates,
  solveAnswer: solveYajilin,
  impliedChanges(problem, state, changes) {
    const { grid } = problem;
    return changes
      .filter((ch) => ch.layer === "cells" && ch.value === BLACK)
      .flatMap((ch) => grid.cellEdges[ch.index].filter((e) => isLink(grid, e) && state.edges[e] === OPEN).map((index): Change => ({ layer: "edges", index, value: CROSS })));
  },
  completeSolution(problem, state) {
    const { degree } = pathsOf(problem.grid, state);
    return {
      cells: state.cells.map((v, c) => (problem.clues[c] !== null ? v : degree[c] === 0 ? BLACK : WHITE)),
      edges: state.edges.map((v) => (v === OPEN ? CROSS : v)),
      notes: state.notes.slice(),
    };
  },

  draw(svg, view) {
    const { problem, state } = view;
    const { grid, clues } = problem;
    svg.group("cells", () => {
      for (let c = 0; c < grid.cellCount; c++) {
        const { r, c: col } = grid.cellPosition(c);
        if (state.cells[c] === BLACK) svg.rect(col, r, 1, 1, { class: answerClass("shaded", view, "cells", c) });
        else if (state.cells[c] === WHITE) svg.circle(col + 0.5, r + 0.5, 0.08, { class: answerClass("dot", view, "cells", c) });
      }
    });
    drawGridLines(svg, grid);
    svg.group("clues", () => {
      for (let c = 0; c < grid.cellCount; c++) {
        const clue = clues[c];
        if (!clue) continue;
        const { r, c: col } = grid.cellPosition(c);
        if (clue.count === -2) continue;
        const text = `${clue.direction >= 0 ? ARROWS[clue.direction] : ""}${clue.count < 0 ? "?" : clue.count}`;
        svg.text(col + 0.5, r + 0.5, text, { class: "clue arrow-clue" });
      }
    });
    svg.group("edges", () => {
      for (let e = 0; e < grid.edgeCount; e++) {
        if (!isLink(grid, e) || grid.edgeCells[e].some((c) => clues[c] !== null || state.cells[c] === BLACK)) continue;
        const [x1, y1, x2, y2] = linkSegment(grid, e);
        if (state.edges[e] === LINE) svg.line(x1, y1, x2, y2, { class: answerClass("line", view, "edges", e) });
        else if (state.edges[e] === CROSS) svg.cross((x1 + x2) / 2, (y1 + y2) / 2, 0.1, { class: answerClass("cross", view, "edges", e) });
      }
    });
  },
  edgeSegment: (problem, index) => linkSegment(problem.grid, index),
  input: createYajilinInput(),
};

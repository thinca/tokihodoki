import { Grid } from "../../core/grid.ts";
import { decode4Cell } from "../../core/pzpr-url.ts";
import { nativeSearch } from "../../core/native.ts";
import type { BoardState, Change, CheckResult, Contradiction, Highlight, PuzzleDefinition } from "../../core/types.ts";
import { FEW_WAYS, answerClass, cellHighlights, createCellToggleInput, drawGridLines, labeled } from "../common.ts";
import { LIGHT, NONE, UNKNOWN, around, createLightUpProblem, engineOf, isLit, isWall, type LightUpProblem } from "./model.ts";
import { solveLightUp } from "./solver.ts";
import { BROKEN_RULES, lightUpTechniques, type BrokenRule } from "./techniques.ts";

const CONTRADICTION_MESSAGES: Record<BrokenRule, string> = {
  "lit-each-other": "電球どうしが照らし合っています。",
  "too-many": "数字より多くの電球が置かれています。",
  "too-few": "数字のまわりに電球を置ける場所が足りません。",
  dark: "どこからも照らせないマスがあります。",
};

function findContradiction(problem: LightUpProblem, state: BoardState): Contradiction | null {
  const [rule, ...cells] = engineOf(problem).brokenBy(Uint8Array.from(state.cells));
  return rule === undefined ? null : { message: CONTRADICTION_MESSAGES[BROKEN_RULES[rule]], highlights: cellHighlights(cells, "error") };
}

function check(problem: LightUpProblem, state: BoardState): CheckResult {
  const errors: Contradiction[] = [];
  const { grid, clues, sight } = problem;
  for (let c = 0; c < grid.cellCount; c++) {
    if (state.cells[c] === LIGHT && sight[c].some((s) => state.cells[s] === LIGHT)) {
      errors.push({ message: "電球どうしが照らし合っています。", highlights: cellHighlights([c], "error") });
      break;
    }
  }
  for (let c = 0; c < grid.cellCount; c++) {
    if (clues[c] >= 0 && around(problem, c).filter((n) => state.cells[n] === LIGHT).length !== clues[c]) {
      errors.push({ message: "数字のまわりの電球の数が数字と違います。", highlights: cellHighlights([c], "error") });
    }
  }
  const dark = Array.from({ length: grid.cellCount }, (_, c) => c).filter((c) => !isWall(problem, c) && !isLit(problem, state, c));
  if (dark.length > 0) errors.push({ message: "照らされていないマスがあります。", highlights: cellHighlights(dark, "error") });
  return { solved: errors.length === 0, errors };
}

/** Why the cell is worth assuming, from the reason the compiled engine ordered the candidates by. */
function describeAssumption(problem: LightUpProblem, state: BoardState, assumption: Change): { message: string; highlights: Highlight[] } | null {
  const [kind, cell, count] = engineOf(problem).candidateInfo(Uint8Array.from(state.cells), assumption.index);
  if (kind === 0 && count <= FEW_WAYS) {
    return {
      message: `仮 は A の ${problem.clues[cell]} のまわりのマスで、電球の置き方は ${count} 通りしかありません。置き方の少ない数字のまわりは、仮定を試しやすい場所です。`,
      highlights: labeled("A", cellHighlights([cell], "reason")),
    };
  }
  if (kind === 1 && count <= FEW_WAYS && cell !== assumption.index) {
    return {
      message: `A のマスを照らせる電球の置き場所は、仮 を含めて ${count} か所しかありません。照らし方の少ないマスのまわりは、仮定を試しやすい場所です。`,
      highlights: labeled("A", cellHighlights([cell], "reason")),
    };
  }
  return null;
}

const search = nativeSearch<LightUpProblem>(engineOf, () => [LIGHT, NONE]);

export const lightUp: PuzzleDefinition<LightUpProblem> = {
  id: "lightup",
  name: "美術館",
  pzprIds: ["akari", "lightup", "bijutsukan"],
  rulesUrl: "https://www.nikoli.co.jp/ja/puzzles/akari/",
  inputHelp: ["照らされている白マスは薄い緑で表示されます。", "電球を置けないマスには ・ を付けられます。", "・ は、ドラッグすると続けて付けられます。", "数字をタップ（クリック）すると、薄くできます。"],

  decode(url) {
    const grid = new Grid(url.cols, url.rows);
    return createLightUpProblem(grid, decode4Cell(url.body, grid.cellCount));
  },
  createState(problem) {
    return { cells: new Array(problem.grid.cellCount).fill(UNKNOWN), edges: [], notes: new Array(problem.grid.cellCount).fill(0) };
  },
  isEditable(problem, layer, index) {
    return layer === "notes" ? problem.clues[index] >= 0 : layer === "cells" && !isWall(problem, index);
  },
  describeValue(layer, value) {
    if (layer === "notes") return value ? "済んだ数字" : "済んでいない数字";
    return value === LIGHT ? "電球" : value === NONE ? "・（電球なし）" : "未確定";
  },

  techniques: lightUpTechniques,
  findContradiction,
  check,
  assumptionCandidates: search.candidates,
  describeAssumption,
  native: search,
  solveAnswer: solveLightUp,
  evidentMarks: ({ sight }, state) =>
    sight.flatMap((seen, index) => (state.cells[index] === UNKNOWN && seen.some((c) => state.cells[c] === LIGHT) ? [{ layer: "cells" as const, index, value: NONE }] : [])),
  completeSolution(problem, state) {
    return { cells: state.cells.map((v, c) => (v === UNKNOWN && !isWall(problem, c) ? NONE : v)), edges: state.edges.slice(), notes: state.notes.slice() };
  },

  draw(svg, view) {
    const { problem, state } = view;
    const { grid, clues } = problem;
    svg.group("cells", () => {
      for (let c = 0; c < grid.cellCount; c++) {
        const { r, c: col } = grid.cellPosition(c);
        if (isWall(problem, c)) svg.rect(col, r, 1, 1, { class: "wall" });
        else if (isLit(problem, state, c)) svg.rect(col, r, 1, 1, { class: "lit" });
      }
    });
    drawGridLines(svg, grid);
    svg.group("marks", () => {
      for (let c = 0; c < grid.cellCount; c++) {
        const { r, c: col } = grid.cellPosition(c);
        if (state.cells[c] === LIGHT) svg.circle(col + 0.5, r + 0.5, 0.4, { class: answerClass("bulb", view, "cells", c) });
        else if (state.cells[c] === NONE) svg.circle(col + 0.5, r + 0.5, 0.06, { class: answerClass("dot answered", view, "cells", c) });
      }
    });
    svg.group("clues", () => {
      for (let c = 0; c < grid.cellCount; c++) {
        if (clues[c] < 0) continue;
        const { r, c: col } = grid.cellPosition(c);
        svg.text(col + 0.5, r + 0.5, String(clues[c]), { class: state.notes[c] ? "clue on-shaded satisfied" : "clue on-shaded" });
      }
    });
  },
  input: createCellToggleInput<LightUpProblem>(LIGHT, NONE, (problem, cell) => !isWall(problem, cell), { primary: "電球", secondary: "・" }, {
    single: true,
    cycleFromFixed: "secondary",
    tapFixed: (ctx, cell) => ctx.apply([{ layer: "notes", index: cell, value: ctx.state.notes[cell] ? 0 : 1 }]),
  }),
};

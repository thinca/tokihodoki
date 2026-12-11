import { Grid } from "../../core/grid.ts";
import { decode4Cell } from "../../core/pzpr-url.ts";
import type { AssumptionCandidate, BoardState, Change, CheckResult, Contradiction, Highlight, PuzzleDefinition } from "../../core/types.ts";
import { FEW_WAYS, answerClass, cellHighlights, createCellToggleInput, drawGridLines, labeled, sortByKey } from "../common.ts";
import { LIGHT, NONE, UNKNOWN, around, createLightUpProblem, isLit, isWall, lightersOf, open, type LightUpProblem } from "./model.ts";
import { solveLightUp } from "./solver.ts";
import { lightUpTechniques } from "./techniques.ts";

function findContradiction(problem: LightUpProblem, state: BoardState): Contradiction | null {
  const { grid, clues, sight } = problem;
  for (let c = 0; c < grid.cellCount; c++) {
    if (state.cells[c] !== LIGHT) continue;
    const other = sight[c].find((s) => state.cells[s] === LIGHT);
    if (other !== undefined) return { message: "電球どうしが照らし合っています。", highlights: cellHighlights([c, other], "error") };
  }
  for (let c = 0; c < grid.cellCount; c++) {
    if (clues[c] < 0) continue;
    const cells = around(problem, c);
    const lights = cells.filter((n) => state.cells[n] === LIGHT).length;
    if (lights > clues[c]) return { message: "数字より多くの電球が置かれています。", highlights: cellHighlights([c], "error") };
    if (lights + cells.filter((n) => open(problem, state, n)).length < clues[c]) {
      return { message: "数字のまわりに電球を置ける場所が足りません。", highlights: cellHighlights([c], "error") };
    }
  }
  for (let c = 0; c < grid.cellCount; c++) {
    if (isWall(problem, c) || isLit(problem, state, c)) continue;
    if (lightersOf(problem, state, c).length === 0) return { message: "どこからも照らせないマスがあります。", highlights: cellHighlights([c], "error") };
  }
  return null;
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

function choose(n: number, k: number): number {
  let result = 1;
  for (let i = 1; i <= k; i++) result = (result * (n - k + i)) / i;
  return result;
}

interface AssumptionInfo {
  /** Smaller comes first. */
  key: number[];
  reason: { message: string; highlights: Highlight[] } | null;
}

/** How promising a cell is to assume: next to a number with few ways to place its lights, or lighting a cell few can light. */
function assumptionInfo(problem: LightUpProblem, state: BoardState, cell: number): AssumptionInfo {
  const numbers = problem.grid.cellNeighbors[cell]
    .filter((n) => problem.clues[n] > 0)
    .map((n) => {
      const cells = around(problem, n);
      const need = problem.clues[n] - cells.filter((c) => state.cells[c] === LIGHT).length;
      const places = cells.filter((c) => open(problem, state, c)).length;
      return { n, need, ways: choose(places, need) };
    })
    .filter(({ need }) => need > 0)
    .sort((a, b) => a.ways - b.ways);
  const number = numbers[0];
  if (number) {
    return {
      key: [0, number.ways],
      reason:
        number.ways <= FEW_WAYS
          ? {
              message: `仮 は A の ${problem.clues[number.n]} のまわりのマスで、電球の置き方は ${number.ways} 通りしかありません。置き方の少ない数字のまわりは、仮定を試しやすい場所です。`,
              highlights: labeled("A", cellHighlights([number.n], "reason")),
            }
          : null,
    };
  }
  const lit = [cell, ...problem.sight[cell]]
    .filter((c) => !isLit(problem, state, c))
    .map((c) => ({ c, lighters: lightersOf(problem, state, c).length }))
    .sort((a, b) => a.lighters - b.lighters)[0];
  if (!lit) return { key: [2], reason: null };
  return {
    key: [1, lit.lighters],
    reason:
      lit.lighters <= FEW_WAYS && lit.c !== cell
        ? {
            message: `A のマスを照らせる電球の置き場所は、仮 を含めて ${lit.lighters} か所しかありません。照らし方の少ないマスのまわりは、仮定を試しやすい場所です。`,
            highlights: labeled("A", cellHighlights([lit.c], "reason")),
          }
        : null,
  };
}

function assumptionCandidates(problem: LightUpProblem, state: BoardState): AssumptionCandidate[] {
  return sortByKey(
    Array.from({ length: problem.grid.cellCount }, (_, c) => c).filter((c) => open(problem, state, c)),
    (c) => assumptionInfo(problem, state, c).key,
  ).map((cell) => ({ layer: "cells", index: cell, values: [LIGHT, NONE] }));
}

function describeAssumption(problem: LightUpProblem, state: BoardState, assumption: Change) {
  return assumptionInfo(problem, state, assumption.index).reason;
}

export const lightUp: PuzzleDefinition<LightUpProblem> = {
  id: "lightup",
  name: "美術館",
  pzprIds: ["akari", "lightup", "bijutsukan"],
  rules: [
    "白マスのいくつかに電球を置きます。",
    "電球は、黒マスか盤面の端にぶつかるまで、縦と横にまっすぐ光を放ちます。",
    "すべての白マスが照らされるようにします。電球どうしが照らし合ってはいけません。",
    "黒マスの数字は、上下左右に接するマスに置く電球の数を表します。",
  ],
  inputHelp: ["照らされている白マスは薄い黄色で表示されます。", "電球を置けないマスには × を付けられます。", "ドラッグすると、最初のマスと同じものを続けて置けます。"],

  decode(url) {
    const grid = new Grid(url.cols, url.rows);
    return createLightUpProblem(grid, decode4Cell(url.body, grid.cellCount));
  },
  createState(problem) {
    return { cells: new Array(problem.grid.cellCount).fill(UNKNOWN), edges: [], notes: [] };
  },
  isEditable(problem, layer, index) {
    return layer === "cells" && !isWall(problem, index);
  },
  describeValue(_layer, value) {
    return value === LIGHT ? "電球" : value === NONE ? "×（電球なし）" : "未確定";
  },

  techniques: lightUpTechniques,
  findContradiction,
  check,
  assumptionCandidates,
  describeAssumption,
  solveAnswer: solveLightUp,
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
        if (state.cells[c] === LIGHT) svg.circle(col + 0.5, r + 0.5, 0.3, { class: answerClass("bulb", view, "cells", c) });
        else if (state.cells[c] === NONE) svg.cross(col + 0.5, r + 0.5, 0.12, { class: answerClass("no-light", view, "cells", c) });
      }
    });
    svg.group("clues", () => {
      for (let c = 0; c < grid.cellCount; c++) {
        if (clues[c] < 0) continue;
        const { r, c: col } = grid.cellPosition(c);
        svg.text(col + 0.5, r + 0.5, String(clues[c]), { class: "clue on-shaded" });
      }
    });
  },
  input: createCellToggleInput<LightUpProblem>(LIGHT, NONE, (problem, cell) => !isWall(problem, cell), { primary: "電球", secondary: "×" }),
};

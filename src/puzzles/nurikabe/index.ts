import { Grid } from "../../core/grid.ts";
import { nativeSearch } from "../../core/native.ts";
import { decodeNumber16 } from "../../core/pzpr-url.ts";
import type { BoardState, Change, CheckResult, Highlight, Contradiction, PuzzleDefinition } from "../../core/types.ts";
import { FEW_WAYS, answerClass, cellHighlights, createCellToggleInput, drawGridLines, labeled } from "../common.ts";
import { BLACK, UNKNOWN, WHITE, blocks2x2, engineOf, findRegions, hasClue, requiredSize, type NurikabeProblem } from "./model.ts";
import { nurikabeTechniques } from "./techniques.ts";
import { solveNurikabe } from "./solver.ts";

/** In the order the compiled engine numbers the rules it finds broken. */
const CONTRADICTION_MESSAGES = [
  "黒マスが 2×2 のかたまりになっています。",
  "1 つのシマに数字が 2 つ以上あります。",
  "シマが数字より大きくなっています。",
  "数字のないシマが閉じ込められています。",
  "シマが数字の大きさまで広がれません。",
  "黒マスが分断されています。",
  "! の白マスにはどのシマも届きません。",
];

function findContradiction(problem: NurikabeProblem, state: BoardState): Contradiction | null {
  const [rule, ...cells] = engineOf(problem).brokenBy(Uint8Array.from(state.cells));
  if (rule === undefined) return null;
  const message = CONTRADICTION_MESSAGES[rule];
  const highlights = cellHighlights(cells, "error");
  return { message, highlights: message.startsWith("!") ? labeled("!", highlights) : highlights };
}

function check(problem: NurikabeProblem, state: BoardState): CheckResult {
  const errors: Contradiction[] = [];
  const filled: BoardState = { cells: state.cells.map((v) => (v === BLACK ? BLACK : WHITE)), edges: [], notes: [] };
  for (const block of blocks2x2(problem)) {
    if (block.every((c) => filled.cells[c] === BLACK)) {
      errors.push({ message: "黒マスが 2×2 のかたまりになっています。", highlights: cellHighlights(block, "error") });
    }
  }
  for (const region of findRegions(problem, filled, WHITE).list) {
    if (region.clues.length === 0) {
      errors.push({ message: "数字を含まないシマがあります。", highlights: cellHighlights(region.cells, "error") });
    } else if (region.clues.length > 1) {
      errors.push({ message: "1 つのシマに数字が 2 つ以上あります。", highlights: cellHighlights(region.cells, "error") });
    } else {
      const size = requiredSize(problem, region);
      if (size !== null && size !== region.cells.length) {
        errors.push({ message: "シマの大きさが数字と違います。", highlights: cellHighlights(region.cells, "error") });
      }
    }
  }
  const blacks = findRegions(problem, filled, BLACK).list;
  if (blacks.length > 1) {
    errors.push({ message: "黒マスがひとつながりになっていません。", highlights: cellHighlights(blacks.flatMap((r) => r.cells), "error") });
  }
  return { solved: errors.length === 0, errors };
}

/**
 * Why the cell is worth assuming, from what the compiled engine ordered the candidates by: the
 * island it may grow with (its need, exits and cells), the white cells without a number next to
 * it, and how many black cells it touches.
 */
function describeAssumption(problem: NurikabeProblem, state: BoardState, assumption: Change): { message: string; highlights: Highlight[] } | null {
  const info = [...engineOf(problem).candidateInfo(Uint8Array.from(state.cells), assumption.index)];
  const [need, exits, count] = info;
  const island = info.slice(3, 3 + count);
  const strayCount = info[3 + count];
  const stray = info.slice(4 + count, 4 + count + strayCount);
  const blacks = info[4 + count + strayCount];
  if (count > 0 && exits <= FEW_WAYS) {
    return {
      message: `隣のシマ A はあと ${need} マス必要で、広がれる先は ${exits} か所しかありません。シマの広がり方が限られている場所は、仮定を試しやすい場所です。`,
      highlights: labeled("A", cellHighlights(island, "reason")),
    };
  }
  if (strayCount > 0) {
    return {
      message: "数字につながっていない白マス A に隣り合っています。A がどのシマとつながるかが決め手になる場所です。",
      highlights: labeled("A", cellHighlights(stray, "reason")),
    };
  }
  if (blacks > 0) return { message: "黒マスのかたまりに接しています。黒マスのつながり方や 2×2 のかたまりに関わる場所です。", highlights: [] };
  return null;
}

const search = nativeSearch<NurikabeProblem>(engineOf, () => [BLACK, WHITE]);

export const nurikabe: PuzzleDefinition<NurikabeProblem> = {
  id: "nurikabe",
  name: "ぬりかべ",
  pzprIds: ["nurikabe"],
  rulesUrl: "https://www.nikoli.co.jp/ja/puzzles/nurikabe/",
  inputHelp: ["白マスは ・ で表示されます。", "ドラッグすると、最初のマスと同じものを続けて塗れます。"],

  decode(url) {
    const grid = new Grid(url.cols, url.rows);
    return { grid, clues: decodeNumber16(url.body, grid.cellCount) };
  },
  createState(problem) {
    return {
      cells: problem.clues.map((clue) => (clue === -1 ? UNKNOWN : WHITE)),
      edges: [],
      notes: [],
    };
  },
  isEditable(problem, layer, index) {
    return layer === "cells" && !hasClue(problem, index);
  },
  describeValue(_layer, value) {
    return value === BLACK ? "黒マス" : value === WHITE ? "白マス" : "未確定";
  },

  techniques: nurikabeTechniques,
  findContradiction,
  check,
  assumptionCandidates: search.candidates,
  describeAssumption,
  native: search,
  solveAnswer: solveNurikabe,
  completeSolution(_problem, state) {
    return { cells: state.cells.map((v) => (v === UNKNOWN ? WHITE : v)), edges: state.edges.slice(), notes: state.notes.slice() };
  },

  draw(svg, view) {
    const { problem, state } = view;
    const { grid, clues } = problem;
    svg.group("cells", () => {
      for (let c = 0; c < grid.cellCount; c++) {
        const { r, c: col } = grid.cellPosition(c);
        if (state.cells[c] === BLACK) svg.rect(col, r, 1, 1, { class: answerClass("shaded", view, "cells", c) });
        else if (state.cells[c] === WHITE && !hasClue(problem, c)) svg.circle(col + 0.5, r + 0.5, 0.06, { class: answerClass("dot", view, "cells", c) });
      }
    });
    drawGridLines(svg, grid);
    svg.group("clues", () => {
      for (let c = 0; c < grid.cellCount; c++) {
        if (clues[c] === -1) continue;
        const { r, c: col } = grid.cellPosition(c);
        svg.text(col + 0.5, r + 0.5, clues[c] === -2 ? "?" : String(clues[c]), { class: "clue" });
      }
    });
  },
  input: createCellToggleInput<NurikabeProblem>(BLACK, WHITE, (problem, cell) => !hasClue(problem, cell), { primary: "黒マス", secondary: "白マス" }, { cycleFromFixed: "secondary" }),
};

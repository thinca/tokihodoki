import { Grid } from "../../core/grid.ts";
import { decodeNumber16 } from "../../core/pzpr-url.ts";
import type { AssumptionCandidate, BoardState, Change, CheckResult, Highlight, Contradiction, PuzzleDefinition } from "../../core/types.ts";
import { answerClass, cellHighlights, createCellToggleInput, drawGridLines } from "../common.ts";
import {
  BLACK,
  UNKNOWN,
  WHITE,
  blocks2x2,
  findRegions,
  hasClue,
  reachableCells,
  requiredSize,
  type NurikabeProblem,
} from "./model.ts";
import { nurikabeTechniques } from "./techniques.ts";

function findContradiction(problem: NurikabeProblem, state: BoardState): Contradiction | null {
  for (const block of blocks2x2(problem)) {
    if (block.every((c) => state.cells[c] === BLACK)) {
      return { message: "黒マスが 2×2 のかたまりになっています。", highlights: cellHighlights(block, "error") };
    }
  }
  const whites = findRegions(problem, state, WHITE);
  for (const region of whites.list) {
    if (region.clues.length > 1) {
      return { message: "1 つの島に数字が 2 つ以上あります。", highlights: cellHighlights(region.cells, "error") };
    }
    const size = requiredSize(problem, region);
    if (size !== null && region.cells.length > size) {
      return { message: "島が数字より大きくなっています。", highlights: cellHighlights(region.cells, "error") };
    }
    if (region.exits.length === 0) {
      if (region.clues.length === 0) {
        return { message: "数字のない島が閉じ込められています。", highlights: cellHighlights(region.cells, "error") };
      }
      if (size !== null && region.cells.length < size) {
        return { message: "島が数字の大きさまで広がれません。", highlights: cellHighlights(region.cells, "error") };
      }
    }
  }
  const blacks = findRegions(problem, state, BLACK);
  if (blacks.list.length > 1) {
    const isolated = blacks.list.find((r) => r.exits.length === 0);
    if (isolated) {
      return { message: "黒マスが分断されています。", highlights: cellHighlights(isolated.cells, "error") };
    }
  }
  const reachable = reachableCells(problem, state, whites);
  for (const region of whites.list) {
    if (region.clues.length === 0 && !region.cells.some((c) => reachable[c])) {
      return { message: "この白マスにはどの島も届きません。", highlights: cellHighlights(region.cells, "error") };
    }
  }
  return null;
}

function check(problem: NurikabeProblem, state: BoardState): CheckResult {
  const errors: Contradiction[] = [];
  const filled: BoardState = { cells: state.cells.map((v) => (v === BLACK ? BLACK : WHITE)), edges: [] };
  for (const block of blocks2x2(problem)) {
    if (block.every((c) => filled.cells[c] === BLACK)) {
      errors.push({ message: "黒マスが 2×2 のかたまりになっています。", highlights: cellHighlights(block, "error") });
    }
  }
  for (const region of findRegions(problem, filled, WHITE).list) {
    if (region.clues.length === 0) {
      errors.push({ message: "数字を含まない島があります。", highlights: cellHighlights(region.cells, "error") });
    } else if (region.clues.length > 1) {
      errors.push({ message: "1 つの島に数字が 2 つ以上あります。", highlights: cellHighlights(region.cells, "error") });
    } else {
      const size = requiredSize(problem, region);
      if (size !== null && size !== region.cells.length) {
        errors.push({ message: "島の大きさが数字と違います。", highlights: cellHighlights(region.cells, "error") });
      }
    }
  }
  const blacks = findRegions(problem, filled, BLACK).list;
  if (blacks.length > 1) {
    errors.push({ message: "黒マスがひとつながりになっていません。", highlights: cellHighlights(blacks.flatMap((r) => r.cells), "error") });
  }
  return { solved: errors.length === 0, errors };
}

function assumptionCandidates(problem: NurikabeProblem, state: BoardState): AssumptionCandidate[] {
  const { grid } = problem;
  const scored: { cell: number; score: number }[] = [];
  for (let c = 0; c < grid.cellCount; c++) {
    if (state.cells[c] !== UNKNOWN) continue;
    let score = 0;
    for (const n of grid.cellNeighbors[c]) {
      if (state.cells[n] === WHITE) score += 2;
      else if (state.cells[n] === BLACK) score += 1;
    }
    scored.push({ cell: c, score });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.map(({ cell }) => ({ layer: "cells", index: cell, values: [BLACK, WHITE] }));
}

function describeAssumption(problem: NurikabeProblem, state: BoardState, assumption: Change): { message: string; highlights: Highlight[] } | null {
  const { grid } = problem;
  const whites = findRegions(problem, state, WHITE);
  const adjacent = [...new Set(grid.cellNeighbors[assumption.index].map((n) => whites.of[n]).filter((id) => id >= 0))].map((id) => whites.list[id]);
  for (const region of adjacent) {
    const size = requiredSize(problem, region);
    if (size !== null && size > region.cells.length) {
      return {
        message: `隣の島はあと ${size - region.cells.length} マス必要で、広がれる先は ${region.exits.length} か所です。島の広がり方が限られている場所は、仮定を試しやすい場所です。`,
        highlights: cellHighlights(region.cells, "reason"),
      };
    }
  }
  const stray = adjacent.find((region) => region.clues.length === 0);
  if (stray) {
    return {
      message: "数字につながっていない白マスに隣り合っています。この白マスがどの島とつながるかが決め手になる場所です。",
      highlights: cellHighlights(stray.cells, "reason"),
    };
  }
  if (grid.cellNeighbors[assumption.index].some((n) => state.cells[n] === BLACK)) {
    return { message: "黒マスのかたまりに接しています。黒マスのつながり方や 2×2 のかたまりに関わる場所です。", highlights: [] };
  }
  return null;
}

export const nurikabe: PuzzleDefinition<NurikabeProblem> = {
  id: "nurikabe",
  name: "ぬりかべ",
  pzprIds: ["nurikabe"],
  rules: [
    "いくつかのマスを黒くぬります。",
    "数字のマスは白マスで、数字はそのマスを含む白マスのかたまり（島）の大きさを表します。",
    "どの島にも数字はちょうど 1 つ入ります。",
    "黒マスはすべてひとつながりになり、2×2 のかたまりを作りません。",
  ],
  inputHelp: ["白マスは薄い緑で表示されます。", "ドラッグすると、最初のマスと同じものを続けて塗れます。"],

  decode(url) {
    const grid = new Grid(url.cols, url.rows);
    return { grid, clues: decodeNumber16(url.body, grid.cellCount) };
  },
  createState(problem) {
    return {
      cells: problem.clues.map((clue) => (clue === -1 ? UNKNOWN : WHITE)),
      edges: [],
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
  assumptionCandidates,
  describeAssumption,
  completeSolution(_problem, state) {
    return { cells: state.cells.map((v) => (v === UNKNOWN ? WHITE : v)), edges: state.edges.slice() };
  },

  draw(svg, view) {
    const { problem, state } = view;
    const { grid, clues } = problem;
    svg.group("cells", () => {
      for (let c = 0; c < grid.cellCount; c++) {
        const { r, c: col } = grid.cellPosition(c);
        if (state.cells[c] === BLACK) svg.rect(col, r, 1, 1, { class: answerClass("shaded", view, "cells", c) });
        else if (state.cells[c] === WHITE && !hasClue(problem, c)) svg.rect(col, r, 1, 1, { class: answerClass("white-cell", view, "cells", c) });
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
  input: createCellToggleInput<NurikabeProblem>(BLACK, WHITE, (problem, cell) => !hasClue(problem, cell), { primary: "黒マス", secondary: "白マス" }),
};

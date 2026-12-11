import { Grid } from "../../core/grid.ts";
import { decodeNumber16 } from "../../core/pzpr-url.ts";
import type { AssumptionCandidate, BoardState, Change, CheckResult, Contradiction, Highlight, PuzzleDefinition } from "../../core/types.ts";
import { FEW_WAYS, answerClass, cellHighlights, createEdgeInput, drawGridLines, labeled, sortByKey } from "../common.ts";
import { BORDER, OPEN, UNKNOWN, allRects, clueCells, coverers, isInner, rectsOf, regions, type ShikakuProblem } from "./model.ts";
import { solveShikaku } from "./solver.ts";
import { shikakuTechniques } from "./techniques.ts";

function findContradiction(problem: ShikakuProblem, state: BoardState): Contradiction | null {
  const rects = new Map(clueCells(problem).map((k) => [k, rectsOf(problem, state, k)]));
  for (const [k, list] of rects) {
    if (list.length === 0) return { message: "数字を含む長方形を作れません。", highlights: cellHighlights([k], "error") };
  }
  const owners = coverers(problem, rects);
  const orphan = owners.findIndex((o) => o.length === 0);
  if (orphan >= 0) return { message: "どの数字の長方形にも入れないマスがあります。", highlights: cellHighlights([orphan], "error") };
  return null;
}

/** Regions the borders make, each needing to be a rectangle of its single clue's size. */
function check(problem: ShikakuProblem, state: BoardState): CheckResult {
  const { grid, clues } = problem;
  const errors: Contradiction[] = [];
  const areas = regions(problem, state);
  const regionOf = new Array<number>(grid.cellCount);
  areas.forEach((cells, i) => cells.forEach((c) => (regionOf[c] = i)));
  for (const cells of areas) {
    const numbers = cells.filter((c) => clues[c] !== -1);
    const rows = cells.map((c) => grid.cellPosition(c).r);
    const cols = cells.map((c) => grid.cellPosition(c).c);
    const box = (Math.max(...rows) - Math.min(...rows) + 1) * (Math.max(...cols) - Math.min(...cols) + 1);
    if (numbers.length !== 1) errors.push({ message: numbers.length === 0 ? "数字のない部分があります。" : "1 つの長方形に数字が 2 つ以上あります。", highlights: cellHighlights(cells, "error") });
    else if (box !== cells.length) errors.push({ message: "長方形になっていない部分があります。", highlights: cellHighlights(cells, "error") });
    else if (clues[numbers[0]] >= 0 && clues[numbers[0]] !== cells.length) errors.push({ message: "長方形の大きさが数字と違います。", highlights: cellHighlights(cells, "error") });
  }
  for (let e = 0; e < grid.edgeCount; e++) {
    if (state.edges[e] === BORDER && isInner(grid, e) && regionOf[grid.edgeCells[e][0]] === regionOf[grid.edgeCells[e][1]]) {
      errors.push({ message: "長方形を区切っていない境界線があります。", highlights: [{ kind: "edge", index: e, role: "error" }] });
      break;
    }
  }
  return { solved: errors.length === 0, errors };
}

interface AssumptionInfo {
  key: number[];
  reason: { message: string; highlights: Highlight[] } | null;
}

/** How promising an edge is to assume: between cells of a clue with few rectangles first. */
function assumptionInfo(problem: ShikakuProblem, rects: Map<number, ReturnType<typeof rectsOf>>, owners: number[][], edge: number): AssumptionInfo {
  const near = [...new Set(problem.grid.edgeCells[edge].flatMap((c) => owners[c]))]
    .map((k) => ({ k, ways: rects.get(k)!.length }))
    .sort((a, b) => a.ways - b.ways)[0];
  if (!near) return { key: [Infinity], reason: null };
  const size = problem.clues[near.k];
  return {
    key: [near.ways],
    reason:
      near.ways <= FEW_WAYS
        ? {
            message: `仮 は A の ${size} の長方形が届く辺で、A の長方形の作り方は ${near.ways} 通りしかありません。作り方の少ない数字のまわりは、仮定を試しやすい場所です。`,
            highlights: labeled("A", cellHighlights([near.k], "reason")),
          }
        : null,
  };
}

function assumptionCandidates(problem: ShikakuProblem, state: BoardState): AssumptionCandidate[] {
  const rects = allRects(problem, state);
  const owners = coverers(problem, rects);
  const edges = Array.from({ length: problem.grid.edgeCount }, (_, e) => e).filter((e) => isInner(problem.grid, e) && state.edges[e] === UNKNOWN);
  return sortByKey(edges, (e) => assumptionInfo(problem, rects, owners, e).key).map((edge) => ({ layer: "edges", index: edge, values: [BORDER, OPEN] }));
}

function describeAssumption(problem: ShikakuProblem, state: BoardState, assumption: Change) {
  const rects = allRects(problem, state);
  return assumptionInfo(problem, rects, coverers(problem, rects), assumption.index).reason;
}

export const shikaku: PuzzleDefinition<ShikakuProblem> = {
  id: "shikaku",
  name: "四角に切れ",
  pzprIds: ["shikaku"],
  rules: [
    "盤面を、マスの辺に沿っていくつかの長方形（正方形を含む）に区切ります。",
    "どの長方形にも数字がちょうど 1 つ入ります。",
    "数字は、それを含む長方形のマスの数を表します。",
  ],
  inputHelp: [
    "点から点へドラッグすると境界線を引きます。",
    "右ドラッグでは、マスからマスへ補助線を引きます。補助線は、同じ長方形に入るマスどうしを結ぶ印です。",
    "辺をタップ（クリック）すると、境界線や補助線を置きます。",
  ],

  decode(url) {
    const grid = new Grid(url.cols, url.rows);
    return { grid, clues: decodeNumber16(url.body, grid.cellCount) };
  },
  createState(problem) {
    return { cells: new Array(problem.grid.cellCount).fill(0), edges: new Array(problem.grid.edgeCount).fill(UNKNOWN), notes: [] };
  },
  isEditable(problem, layer, index) {
    return layer === "edges" && isInner(problem.grid, index);
  },
  describeValue(_layer, value) {
    return value === BORDER ? "境界線" : value === OPEN ? "補助線（境界線なし）" : "未確定";
  },

  techniques: shikakuTechniques,
  isKeyChange: (change) => change.layer === "edges" && change.value === BORDER,
  findContradiction,
  check,
  assumptionCandidates,
  describeAssumption,
  solveAnswer: solveShikaku,
  completeSolution(problem, state) {
    return { cells: state.cells.slice(), edges: state.edges.map((v, e) => (v === UNKNOWN && isInner(problem.grid, e) ? OPEN : v)), notes: state.notes.slice() };
  },

  draw(svg, view) {
    const { problem, state } = view;
    const { grid, clues } = problem;
    drawGridLines(svg, grid);
    svg.group("edges", () => {
      for (let e = 0; e < grid.edgeCount; e++) {
        const { r, c, horizontal } = grid.edgePosition(e);
        const value = state.edges[e];
        if (value === BORDER) {
          const cls = answerClass("line", view, "edges", e);
          if (horizontal) svg.line(c, r, c + 1, r, { class: cls });
          else svg.line(c, r, c, r + 1, { class: cls });
        } else if (value === OPEN) {
          const cls = answerClass("aux-line", view, "edges", e);
          if (horizontal) svg.line(c + 0.5, r - 0.5, c + 0.5, r + 0.5, { class: cls });
          else svg.line(c - 0.5, r + 0.5, c + 0.5, r + 0.5, { class: cls });
        }
      }
    });
    svg.group("clues", () => {
      for (let c = 0; c < grid.cellCount; c++) {
        if (clues[c] === -1) continue;
        const { r, c: col } = grid.cellPosition(c);
        svg.text(col + 0.5, r + 0.5, clues[c] === -2 ? "?" : String(clues[c]), { class: "clue" });
      }
    });
  },
  input: createEdgeInput<ShikakuProblem>({ primary: "境界線", secondary: "補助線" }, { secondaryAcrossCells: true }),
};

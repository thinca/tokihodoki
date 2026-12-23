import { Grid } from "../../core/grid.ts";
import { decode4Cell } from "../../core/pzpr-url.ts";
import { nativeSearch } from "../../core/native.ts";
import type { BoardState, Change, CheckResult, Highlight, Contradiction, PuzzleDefinition } from "../../core/types.ts";
import {
  CROSS,
  LINE,
  LineComponents,
  UNKNOWN,
  cellHighlight,
  countEdges,
  edgeHighlights,
  edgesWith,
  vertexHighlight,
  type SlitherProblem,
} from "./model.ts";
import { FEW_WAYS, answerClass, createEdgeInput, labeled } from "../common.ts";
import { engineOf } from "./native.ts";
import { slitherTechniques } from "./techniques.ts";
import { solveSlither } from "./solver.ts";

function findContradiction(problem: SlitherProblem, state: BoardState): Contradiction | null {
  const { grid } = problem;
  const [rule, ...rest] = engineOf(problem).brokenBy(Uint8Array.from(state.edges));
  if (rule === undefined) return null;
  if (rule <= 1) {
    const [v] = rest;
    return {
      message: rule === 0 ? "線が枝分かれしています。" : "線が行き止まりになっています。",
      highlights: [vertexHighlight(v, "error"), ...edgeHighlights(edgesWith(state, grid.vertexEdges[v], LINE), "error")],
    };
  }
  if (rule <= 3) return { message: rule === 2 ? "数字より多くの線が引かれています。" : "数字の本数だけ線を引けません。", highlights: [cellHighlight(rest[0], "error")] };
  if (rule === 4) return { message: "輪っかが閉じていますが、ほかにも線があります。", highlights: edgeHighlights(rest, "error") };
  const [c, ...edges] = rest;
  return { message: "輪っかが閉じていますが、満たされていない数字があります。", highlights: [cellHighlight(c, "error"), ...edgeHighlights(edges, "error")] };
}

function check({ grid, clues }: SlitherProblem, state: BoardState): CheckResult {
  const errors: Contradiction[] = [];
  const components = new LineComponents(grid, state);
  for (let v = 0; v < grid.vertexCount; v++) {
    const d = components.degree[v];
    if (d === 1 || d > 2) {
      errors.push({
        message: d === 1 ? "線が途切れています。" : "線が枝分かれしています。",
        highlights: [vertexHighlight(v, "error")],
      });
    }
  }
  for (let c = 0; c < grid.cellCount; c++) {
    if (clues[c] < 0) continue;
    if (countEdges(state, grid.cellEdges[c]).lines !== clues[c]) {
      errors.push({ message: "数字と線の本数が違います。", highlights: [cellHighlight(c, "error")] });
    }
  }
  const groups = components.groups(grid, state);
  if (groups.length === 0) errors.push({ message: "線が引かれていません。", highlights: [] });
  if (groups.length > 1) {
    errors.push({ message: "輪っかが 1 つではありません。", highlights: groups.flatMap((g) => edgeHighlights(g.edges, "error")) });
  }
  return { solved: errors.length === 0, errors };
}

const search = nativeSearch<SlitherProblem>(engineOf, () => [LINE, CROSS]);

/** Why the edge is worth assuming, from what the compiled engine ordered the candidates by. */
function describeAssumption(problem: SlitherProblem, state: BoardState, assumption: Change): { message: string; highlights: Highlight[] } | null {
  const [kind, at, ways, unknowns, need] = engineOf(problem).candidateInfo(Uint8Array.from(state.edges), assumption.index);
  if (kind === 0) {
    return {
      message: `線の端 A につながる辺です。A から進める方向は ${ways} つしかないので、行き先を仮定すると矛盾が見つかりやすくなります。`,
      highlights: labeled("A", [vertexHighlight(at)]),
    };
  }
  if (kind === 1 && ways <= FEW_WAYS) {
    return {
      message: `A の ${problem.clues[at]} は、未確定の ${unknowns} 辺から線をあと ${need} 本選ぶ必要があり、選び方は ${ways} 通りしかありません。選び方が少ない数字のまわりは、仮定を試しやすい場所です。`,
      highlights: labeled("A", [cellHighlight(at)]),
    };
  }
  return null;
}

export const slither: PuzzleDefinition<SlitherProblem> = {
  id: "slither",
  name: "スリザーリンク",
  pzprIds: ["slither", "slitherlink"],
  rules: [
    "盤面の点を縦横に結んで、1 つの輪っか（ループ）を作ります。",
    "線は交差したり枝分かれしたりしません。",
    "数字はそのマスのまわりに引かれる線の本数を表します。",
  ],
  inputHelp: [
    "点から点へドラッグすると線を引きます。右ドラッグでは × を付けます。",
    "辺をタップ（クリック）すると、線や × を置きます。",
  ],

  decode(url) {
    const grid = new Grid(url.cols, url.rows);
    return { grid, clues: decode4Cell(url.body, grid.cellCount) };
  },
  createState({ grid }) {
    return { cells: new Array(grid.cellCount).fill(0), edges: new Array(grid.edgeCount).fill(UNKNOWN), notes: [] };
  },
  isEditable(_problem, layer) {
    return layer === "edges";
  },
  describeValue(_layer, value) {
    return value === LINE ? "線" : value === CROSS ? "×（線なし）" : "未確定";
  },

  techniques: slitherTechniques,
  isKeyChange: (change) => change.layer === "edges" && change.value === LINE,
  findContradiction,
  check,
  assumptionCandidates: search.candidates,
  describeAssumption,
  native: search,
  solveAnswer: solveSlither,
  evidentMarks({ grid }, state) {
    const passed = grid.vertexEdges.filter((edges) => edgesWith(state, edges, LINE).length >= 2);
    return [...new Set(passed.flatMap((edges) => edgesWith(state, edges, UNKNOWN)))].map((index) => ({ layer: "edges", index, value: CROSS }));
  },
  completeSolution(_problem, state) {
    return { cells: state.cells.slice(), edges: state.edges.map((v) => (v === UNKNOWN ? CROSS : v)), notes: state.notes.slice() };
  },

  draw(svg, view) {
    const { problem, state } = view;
    const { grid, clues } = problem;
    svg.group("clues", () => {
      for (let c = 0; c < grid.cellCount; c++) {
        if (clues[c] === -1) continue;
        const { r, c: col } = grid.cellPosition(c);
        const counts = countEdges(state, grid.cellEdges[c]);
        const satisfied = clues[c] >= 0 && counts.unknowns === 0 && counts.lines === clues[c];
        svg.text(col + 0.5, r + 0.5, clues[c] === -2 ? "?" : String(clues[c]), {
          class: satisfied ? "clue satisfied" : "clue",
        });
      }
    });
    svg.group("edges", () => {
      for (let e = 0; e < grid.edgeCount; e++) {
        const { r, c, horizontal } = grid.edgePosition(e);
        const value = state.edges[e];
        if (value === LINE) {
          const cls = answerClass("line", view, "edges", e);
          if (horizontal) svg.line(c, r, c + 1, r, { class: cls });
          else svg.line(c, r, c, r + 1, { class: cls });
        } else if (value === CROSS) {
          const [x, y] = horizontal ? [c + 0.5, r] : [c, r + 0.5];
          svg.cross(x, y, 0.1, { class: answerClass("cross", view, "edges", e) });
        }
      }
    });
    svg.group("dots", () => {
      for (let v = 0; v < grid.vertexCount; v++) {
        const { r, c } = grid.vertexPosition(v);
        svg.circle(c, r, 0.05, { class: "dot" });
      }
    });
  },
  input: createEdgeInput<SlitherProblem>({ primary: "線", secondary: "×" }),
};

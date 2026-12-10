import { Grid } from "../../core/grid.ts";
import { decode4Cell } from "../../core/pzpr-url.ts";
import type { AssumptionCandidate, BoardState, Change, CheckResult, Highlight, Contradiction, InputAction, InputHandler, PuzzleDefinition } from "../../core/types.ts";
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
import { FEW_WAYS, answerClass, nextMarkValue, labeled, sortByKey } from "../common.ts";
import { slitherTechniques } from "./techniques.ts";
import { solveSlither } from "./solver.ts";

function findContradiction({ grid, clues }: SlitherProblem, state: BoardState): Contradiction | null {
  for (let v = 0; v < grid.vertexCount; v++) {
    const edges = grid.vertexEdges[v];
    const { lines, unknowns } = countEdges(state, edges);
    if (lines > 2) {
      return { message: "線が枝分かれしています。", highlights: [vertexHighlight(v, "error"), ...edgeHighlights(edgesWith(state, edges, LINE), "error")] };
    }
    if (lines === 1 && unknowns === 0) {
      return { message: "線が行き止まりになっています。", highlights: [vertexHighlight(v, "error"), ...edgeHighlights(edgesWith(state, edges, LINE), "error")] };
    }
  }
  for (let c = 0; c < grid.cellCount; c++) {
    if (clues[c] < 0) continue;
    const { lines, unknowns } = countEdges(state, grid.cellEdges[c]);
    if (lines > clues[c]) return { message: "数字より多くの線が引かれています。", highlights: [cellHighlight(c, "error")] };
    if (lines + unknowns < clues[c]) return { message: "数字の本数だけ線を引けません。", highlights: [cellHighlight(c, "error")] };
  }
  const components = new LineComponents(grid, state);
  const groups = components.groups(grid, state);
  const closed = groups.find((g) => g.closed);
  if (closed) {
    if (groups.length > 1) {
      return { message: "輪っかが閉じていますが、ほかにも線があります。", highlights: edgeHighlights(closed.edges, "error") };
    }
    for (let c = 0; c < grid.cellCount; c++) {
      if (clues[c] < 0) continue;
      const { lines } = countEdges(state, grid.cellEdges[c]);
      if (lines !== clues[c]) {
        return { message: "輪っかが閉じていますが、満たされていない数字があります。", highlights: [cellHighlight(c, "error"), ...edgeHighlights(closed.edges, "error")] };
      }
    }
  }
  return null;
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

interface AssumptionInfo {
  /** Smaller comes first. */
  key: number[];
  reason: { message: string; highlights: Highlight[] } | null;
}

/** Ways to choose `k` of `n` items. */
function choose(n: number, k: number): number {
  let result = 1;
  for (let i = 1; i <= k; i++) result = (result * (n - k + i)) / i;
  return result;
}

/** How promising an edge is to assume, as a player would see it: line ends with few ways to go on first. */
function assumptionInfo({ grid, clues }: SlitherProblem, state: BoardState, components: LineComponents, edge: number): AssumptionInfo {
  const ends = grid.edgeVertices[edge]
    .filter((v) => components.degree[v] === 1)
    .map((v) => ({ v, ways: grid.vertexEdges[v].filter((e) => state.edges[e] === UNKNOWN).length }))
    .sort((a, b) => a.ways - b.ways);
  if (ends.length > 0) {
    const { v, ways } = ends[0];
    return {
      key: [0, ways],
      reason: {
        message: `線の端 A につながる辺です。A から進める方向は ${ways} つしかないので、行き先を仮定すると矛盾が見つかりやすくなります。`,
        highlights: labeled("A", [vertexHighlight(v)]),
      },
    };
  }
  const numbered = grid.edgeCells[edge]
    .filter((c) => clues[c] > 0)
    .map((c) => {
      const { lines, unknowns } = countEdges(state, grid.cellEdges[c]);
      return { c, need: clues[c] - lines, unknowns, ways: choose(unknowns, clues[c] - lines) };
    })
    .filter(({ need }) => need > 0)
    .sort((a, b) => a.ways - b.ways)[0];
  if (numbered) {
    const { c, need, unknowns, ways } = numbered;
    return {
      key: [1, ways],
      reason:
        ways <= FEW_WAYS
          ? {
              message: `A の ${clues[c]} は、未確定の ${unknowns} 辺から線をあと ${need} 本選ぶ必要があり、選び方は ${ways} 通りしかありません。選び方が少ない数字のまわりは、仮定を試しやすい場所です。`,
              highlights: labeled("A", [cellHighlight(c)]),
            }
          : null,
    };
  }
  return { key: [2], reason: null };
}

function assumptionCandidates(problem: SlitherProblem, state: BoardState): AssumptionCandidate[] {
  const components = new LineComponents(problem.grid, state);
  const edges = Array.from({ length: problem.grid.edgeCount }, (_, e) => e).filter((e) => state.edges[e] === UNKNOWN);
  return sortByKey(edges, (e) => assumptionInfo(problem, state, components, e).key).map((edge) => ({
    layer: "edges",
    index: edge,
    values: [LINE, CROSS],
  }));
}

function describeAssumption(problem: SlitherProblem, state: BoardState, assumption: Change) {
  return assumptionInfo(problem, state, new LineComponents(problem.grid, state), assumption.index).reason;
}

function createInput(): InputHandler<SlitherProblem> {
  let drag: { vertex: number; mode: "line" | "erase" | null; action: InputAction; moved: boolean; startEdge: number } | null = null;

  return {
    modes: { primary: "線", secondary: "×" },
    pointerDown(ctx, pointer) {
      const { grid } = ctx.problem;
      drag = {
        vertex: grid.nearestVertex(pointer.x, pointer.y).vertex,
        mode: null,
        action: pointer.action,
        moved: false,
        startEdge: grid.nearestEdge(pointer.x, pointer.y).edge,
      };
    },
    pointerMove(ctx, pointer) {
      if (!drag) return;
      const { grid } = ctx.problem;
      if (drag.action === "secondary" || drag.action === "cycleBack") {
        const { edge, distance } = grid.nearestEdge(pointer.x, pointer.y);
        if (edge < 0 || distance > 0.3 || edge === drag.startEdge) return;
        drag.moved = true;
        drag.mode ??= ctx.state.edges[edge] === CROSS ? "erase" : "line";
        ctx.apply([{ layer: "edges", index: edge, value: drag.mode === "erase" ? UNKNOWN : CROSS }]);
        drag.startEdge = edge;
        return;
      }
      const { vertex, distance } = grid.nearestVertex(pointer.x, pointer.y);
      if (vertex < 0 || vertex === drag.vertex || distance > 0.35) return;
      const edge = grid.vertexEdges[vertex].find((e) => grid.edgeVertices[e].includes(drag!.vertex));
      drag.vertex = vertex;
      if (edge === undefined) return;
      drag.moved = true;
      drag.mode ??= ctx.state.edges[edge] === LINE ? "erase" : "line";
      ctx.apply([{ layer: "edges", index: edge, value: drag.mode === "erase" ? UNKNOWN : LINE }]);
    },
    pointerUp(ctx) {
      if (drag && !drag.moved && drag.startEdge >= 0) {
        const current = ctx.state.edges[drag.startEdge];
        ctx.apply([{ layer: "edges", index: drag.startEdge, value: nextMarkValue(drag.action, current, LINE, CROSS) }]);
      }
      drag = null;
    },
  };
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
  assumptionCandidates,
  describeAssumption,
  solveAnswer: solveSlither,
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
  input: createInput(),
};

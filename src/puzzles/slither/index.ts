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
import { answerClass, nextMarkValue } from "../common.ts";
import { slitherTechniques } from "./techniques.ts";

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
      return { message: "ループが閉じていますが、ほかにも線があります。", highlights: edgeHighlights(closed.edges, "error") };
    }
    for (let c = 0; c < grid.cellCount; c++) {
      if (clues[c] < 0) continue;
      const { lines } = countEdges(state, grid.cellEdges[c]);
      if (lines !== clues[c]) {
        return { message: "ループが閉じていますが、満たされていない数字があります。", highlights: [cellHighlight(c, "error"), ...edgeHighlights(closed.edges, "error")] };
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
    errors.push({ message: "ループが 1 つではありません。", highlights: groups.flatMap((g) => edgeHighlights(g.edges, "error")) });
  }
  return { solved: errors.length === 0, errors };
}

function assumptionCandidates({ grid, clues }: SlitherProblem, state: BoardState): AssumptionCandidate[] {
  const scored: { edge: number; score: number }[] = [];
  const components = new LineComponents(grid, state);
  for (let e = 0; e < grid.edgeCount; e++) {
    if (state.edges[e] !== UNKNOWN) continue;
    let score = 0;
    for (const v of grid.edgeVertices[e]) if (components.degree[v] === 1) score += 3;
    for (const c of grid.edgeCells[e]) if (clues[c] >= 0) score += 1;
    scored.push({ edge: e, score });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.map(({ edge }) => ({ layer: "edges", index: edge, values: [LINE, CROSS] }));
}

function describeAssumption({ grid, clues }: SlitherProblem, state: BoardState, assumption: Change): { message: string; highlights: Highlight[] } | null {
  const components = new LineComponents(grid, state);
  const end = grid.edgeVertices[assumption.index].find((v) => components.degree[v] === 1);
  if (end !== undefined) {
    return {
      message: "線の端につながる辺です。線の端はどこかへ伸びるしかないので、行き先を仮定すると矛盾が見つかりやすくなります。",
      highlights: [vertexHighlight(end)],
    };
  }
  for (const c of grid.edgeCells[assumption.index]) {
    if (clues[c] < 0) continue;
    const { lines, unknowns } = countEdges(state, grid.cellEdges[c]);
    return {
      message: `この ${clues[c]} は、未確定の ${unknowns} 辺から線をあと ${clues[c] - lines} 本選ぶ必要があります。選び方が少ない数字のまわりは、仮定を試しやすい場所です。`,
      highlights: [cellHighlight(c)],
    };
  }
  return null;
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
    return { cells: new Array(grid.cellCount).fill(0), edges: new Array(grid.edgeCount).fill(UNKNOWN) };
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
  completeSolution(_problem, state) {
    return { cells: state.cells.slice(), edges: state.edges.map((v) => (v === UNKNOWN ? CROSS : v)) };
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

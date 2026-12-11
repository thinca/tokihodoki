import { Grid } from "../../core/grid.ts";
import type { BoardState, Change, Side, Technique, TechniqueExample, TechniqueSource } from "../../core/types.ts";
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
import { cellHighlights, labeled, pointTo } from "../common.ts";
import { shapeTechnique } from "./shapes.ts";

type SlitherTechnique = Technique<SlitherProblem>;

const NIKOLI_SLITHER: TechniqueSource = {
  title: "ニコリ「スリザーリンクの遊び方」",
  url: "https://www.nikoli.co.jp/ja/wp-content/uploads/2023/10/omsl002-009.pdf",
};

/** An example board from rows of clues ("." for none), with edges set by `setup`. */
export function slitherExample(rows: string[], open: Side[], setup?: (grid: Grid, state: BoardState) => void): TechniqueExample<SlitherProblem> {
  const grid = new Grid(rows[0].length, rows.length);
  const clues = rows.flatMap((row) => [...row].map((ch) => (ch === "." ? -1 : Number(ch))));
  const state: BoardState = { cells: new Array(grid.cellCount).fill(0), edges: new Array(grid.edgeCount).fill(UNKNOWN), notes: [] };
  setup?.(grid, state);
  return { problem: { grid, clues }, state, open };
}

const ALL_SIDES: Side[] = ["top", "bottom", "left", "right"];

function setAll(edges: number[], value: number): Change[] {
  return edges.map((index) => ({ layer: "edges", index, value }));
}

const zero: SlitherTechnique = {
  id: "slither.zero",
  name: "0 のまわり",
  kind: "pattern",
  lookFor: "0 が書かれたマスを探してみましょう。",
  description: "0 のマスのまわりの 4 辺には線が引けません。すべて × を付けましょう。",
  example: () => slitherExample(["...", ".0.", "..."], ALL_SIDES),
  source: NIKOLI_SLITHER,
  difficulty: 1,
  *find({ grid, clues }, state) {
    for (let c = 0; c < grid.cellCount; c++) {
      if (clues[c] !== 0) continue;
      const unknown = edgesWith(state, grid.cellEdges[c], UNKNOWN);
      if (unknown.length === 0) continue;
      yield {
        techniqueId: this.id,
        pointers: pointTo(this.lookFor, [cellHighlight(c)], "枠で囲んだ 0 のまわりの辺を見てみましょう。"),
        reasons: labeled("A", [cellHighlight(c)]),
        changes: setAll(unknown, CROSS),
        guide: "A の 0 のまわりの辺 ? に線を引けるか考えてみましょう",
        message: "A の 0 のまわりの辺 ? には線を引けません",
      };
    }
  },
};

const cellSatisfied: SlitherTechnique = {
  id: "slither.cell-satisfied",
  name: "数字を満たしたら残りは ×",
  kind: "rule",
  lookFor: "線の本数が、もう数字と同じになっているマスを探してみましょう。",
  description: "数字の本数だけ線が引かれたマスでは、残りの辺はすべて × になります。",
  source: NIKOLI_SLITHER,
  difficulty: 2,
  *find({ grid, clues }, state) {
    for (let c = 0; c < grid.cellCount; c++) {
      if (clues[c] < 0) continue;
      const edges = grid.cellEdges[c];
      const { lines, unknowns } = countEdges(state, edges);
      if (unknowns === 0 || lines !== clues[c]) continue;
      yield {
        techniqueId: this.id,
        pointers: pointTo(this.lookFor, [cellHighlight(c)], "枠で囲んだ数字のまわりの線を数えてみましょう。"),
        reasons: [...labeled("A", [cellHighlight(c)]), ...edgeHighlights(edgesWith(state, edges, LINE), "reason")],
        changes: setAll(edgesWith(state, edges, UNKNOWN), CROSS),
        guide: `A の ${clues[c]} のまわりの線を数えて、残りの辺 ? に線を引けるか考えてみましょう`,
        message: `A の ${clues[c]} のまわりにはすでに線が ${lines} 本あるので、残りの辺 ? には線を引けません`,
      };
    }
  },
};

const cellNeedsAll: SlitherTechnique = {
  id: "slither.cell-needs-all",
  name: "残りの辺すべてが線",
  kind: "rule",
  lookFor: "× が付いて、線を引ける辺が数字と同じ数しか残っていないマスを探してみましょう。",
  description: "数字に足りない線の本数と、未確定の辺の数が等しければ、未確定の辺はすべて線になります。",
  source: NIKOLI_SLITHER,
  difficulty: 2,
  *find({ grid, clues }, state) {
    for (let c = 0; c < grid.cellCount; c++) {
      if (clues[c] <= 0) continue;
      const edges = grid.cellEdges[c];
      const { lines, unknowns } = countEdges(state, edges);
      if (unknowns === 0 || lines + unknowns !== clues[c]) continue;
      yield {
        techniqueId: this.id,
        pointers: pointTo(this.lookFor, [cellHighlight(c)], "枠で囲んだ数字のまわりで、線を引ける辺を数えてみましょう。"),
        reasons: [...labeled("A", [cellHighlight(c)]), ...edgeHighlights(edgesWith(state, edges, CROSS), "reason")],
        changes: setAll(edgesWith(state, edges, UNKNOWN), LINE),
        guide: `A の ${clues[c]} に足りない線の本数と、線を引ける辺 ? の数を比べてみましょう`,
        message: `A の ${clues[c]} にはあと ${clues[c] - lines} 本の線が必要で、線を引ける辺 ? もちょうど ${unknowns} 本です`,
      };
    }
  },
};

const vertexFull: SlitherTechnique = {
  id: "slither.vertex-full",
  name: "枝分かれしない",
  kind: "rule",
  lookFor: "線が 2 本集まっている交点を探してみましょう。",
  description: "線は枝分かれしないので、2 本の線が集まった点からはもう線を出せません。",
  source: NIKOLI_SLITHER,
  difficulty: 3,
  *find({ grid }, state) {
    for (let v = 0; v < grid.vertexCount; v++) {
      const edges = grid.vertexEdges[v];
      const { lines, unknowns } = countEdges(state, edges);
      if (lines !== 2 || unknowns === 0) continue;
      yield {
        techniqueId: this.id,
        pointers: pointTo(this.lookFor, [vertexHighlight(v)], "枠で囲んだ点に集まっている線を見てみましょう。"),
        reasons: [...labeled("A", [vertexHighlight(v)]), ...edgeHighlights(edgesWith(state, edges, LINE), "reason")],
        changes: setAll(edgesWith(state, edges, UNKNOWN), CROSS),
        guide: "点 A に集まっている線を数えて、ほかの方向 ? に線を出せるか考えてみましょう",
        message: "点 A にはすでに線が 2 本来ているので、ほかの方向 ? には線を出せません",
      };
    }
  },
};

const deadEnd: SlitherTechnique = {
  id: "slither.dead-end",
  name: "行き止まりには線を引かない",
  kind: "rule",
  lookFor: "× に囲まれて、線を通せる辺が 1 本しか残っていない交点を探してみましょう。",
  description: "線を引ける方向が 1 つしか残っていない点は、そこに線を引くと行き止まりになります。その辺は × です。",
  source: NIKOLI_SLITHER,
  difficulty: 3,
  *find({ grid }, state) {
    for (let v = 0; v < grid.vertexCount; v++) {
      const edges = grid.vertexEdges[v];
      const { lines, unknowns } = countEdges(state, edges);
      if (lines !== 0 || unknowns !== 1) continue;
      yield {
        techniqueId: this.id,
        pointers: pointTo(this.lookFor, [vertexHighlight(v)], "枠で囲んだ点から、線を通せる方向を数えてみましょう。"),
        reasons: [...labeled("A", [vertexHighlight(v)]), ...edgeHighlights(edgesWith(state, edges, CROSS), "reason")],
        changes: setAll(edgesWith(state, edges, UNKNOWN), CROSS),
        guide: "点 A から出られる方向を数えて、? に線を引いたらどうなるか考えてみましょう",
        message: "点 A から出られる方向は ? の 1 つだけなので、? に線を引くと行き止まりになります",
      };
    }
  },
};

const extend: SlitherTechnique = {
  id: "slither.extend",
  name: "線の延長",
  kind: "rule",
  lookFor: "線の端で、続けられる方向が 1 つしかないところを探してみましょう。",
  description: "線の端は必ずどこかに続きます。進める方向が 1 つしかなければ、そちらに線を延ばしましょう。",
  source: NIKOLI_SLITHER,
  difficulty: 3,
  *find({ grid }, state) {
    for (let v = 0; v < grid.vertexCount; v++) {
      const edges = grid.vertexEdges[v];
      const { lines, unknowns } = countEdges(state, edges);
      if (lines !== 1 || unknowns !== 1) continue;
      yield {
        techniqueId: this.id,
        pointers: pointTo(this.lookFor, [vertexHighlight(v)], "枠で囲んだ線の端から、進める方向を探してみましょう。"),
        reasons: [...labeled("A", [vertexHighlight(v)]), ...edgeHighlights(edges.filter((e) => state.edges[e] !== UNKNOWN), "reason")],
        changes: setAll(edgesWith(state, edges, UNKNOWN), LINE),
        guide: "線の端 A から進める方向を数えて、? に線を延ばせるか考えてみましょう",
        message: "線の端 A から進める方向は ? の 1 つしかありません",
      };
    }
  },
};

/**
 * If the only usable edges at a vertex are the two edges of a single cell,
 * those two edges are either both lines or both crosses.
 */
function cornerFor(clue: 1 | 3): SlitherTechnique {
  return {
    id: `slither.corner-${clue}`,
    name: `角の ${clue}`,
    kind: "pattern",
    lookFor: `盤面の隅や、0 とナナメに隣り合うところなど、× で囲まれた角にある ${clue} を探してみましょう。`,
    description:
      "マスの角で、線を通せる辺がそのマスの 2 辺だけになっている場合、その 2 辺は「両方とも線」か「両方とも ×」のどちらかです。" +
      (clue === 1
        ? "1 では両方とも線にできないので、両方とも × になります。盤面の四隅にある 1 や、0 とナナメに隣り合う 1 が代表例です。"
        : "3 では両方とも × にすると 3 本引けないので、両方とも線になります。盤面の四隅にある 3 や、0 とナナメに隣り合う 3 が代表例です。"),
    example: () => slitherExample([`${clue}.`, ".."], ["bottom", "right"]),
    source: NIKOLI_SLITHER,
    difficulty: 4,
    *find({ grid, clues }, state) {
      for (let c = 0; c < grid.cellCount; c++) {
        if (clues[c] !== clue) continue;
        for (const { vertex, edges } of cornersOf(grid, c)) {
          const [a, b] = edges;
          if (state.edges[a] !== UNKNOWN || state.edges[b] !== UNKNOWN) continue;
          const others = grid.vertexEdges[vertex].filter((e) => e !== a && e !== b);
          if (others.some((e) => state.edges[e] !== CROSS)) continue;
          yield {
            techniqueId: this.id,
            pointers: pointTo(this.lookFor, [cellHighlight(c)], `枠で囲んだ ${clue} の角で、線を通せる辺を見てみましょう。`),
            reasons: [...labeled("A", [cellHighlight(c)]), ...labeled("B", [vertexHighlight(vertex)]), ...edgeHighlights(others, "reason")],
            changes: setAll([a, b], clue === 1 ? CROSS : LINE),
            guide: clue === 1
                ? "角 B を線が通るとしたら、A の 1 の 2 辺 ? をどう使うか考えてみましょう"
                : "角 B の 2 辺 ? をどちらも × にしたら、A の 3 に線を引けるか考えてみましょう",
            message:
              clue === 1
                ? "角 B を線が通ると、A の 1 の 2 辺 ? を両方使ってしまうので、どちらにも線を引けません"
                : "角 B の 2 辺 ? は両方とも線か両方とも × のどちらかで、両方とも × では A の 3 に 3 本の線を引けません",
          };
        }
      }
    },
  };
}

const adjacentThrees: SlitherTechnique = {
  id: "slither.adjacent-33",
  name: "隣り合う 3",
  kind: "pattern",
  lookFor: "縦か横に隣り合っている 3 を探してみましょう。",
  description:
    "3 が縦か横に隣り合っていると、その間の辺と、両側の外側の辺（間の辺と平行な辺）はすべて線になります。" +
    "間の辺をまっすぐ延ばした 2 辺は × になります。",
  example: () => slitherExample(["....", ".33.", "...."], ALL_SIDES),
  source: NIKOLI_SLITHER,
  difficulty: 5,
  *find({ grid, clues }, state) {
    for (let a = 0; a < grid.cellCount; a++) {
      if (clues[a] !== 3) continue;
      const { r, c } = grid.cellPosition(a);
      for (const b of [grid.cell(r, c + 1), grid.cell(r + 1, c)]) {
        if (b < 0 || clues[b] !== 3) continue;
        const horizontal = b === a + 1;
        const shared = grid.edgeBetween(a, b);
        const outerA = horizontal ? grid.cellEdges[a][2] : grid.cellEdges[a][0];
        const outerB = horizontal ? grid.cellEdges[b][3] : grid.cellEdges[b][1];
        const targets = [outerA, outerB];
        if (hasClueOutside(grid, clues, a, b)) targets.push(shared);
        const lines = targets.filter((e) => state.edges[e] === UNKNOWN);
        const crosses = extensionsOf(grid, shared).filter((e) => state.edges[e] === UNKNOWN);
        if (lines.length + crosses.length === 0) continue;
        yield {
          techniqueId: this.id,
          pointers: pointTo(this.lookFor, [cellHighlight(a), cellHighlight(b)], "枠で囲んだ隣り合う 3 を見てみましょう。"),
          reasons: labeled("A", [cellHighlight(a), cellHighlight(b)]),
          changes: [...setAll(lines, LINE), ...setAll(crosses, CROSS)],
          guide: "A の 2 つの 3 に線を引く方法を並べて、どの引き方でも同じになる辺 ? を探してみましょう",
          message: "A のように 3 が隣り合っていると、? のうち、間の辺と外側の平行な辺は線、間の辺をまっすぐ延ばした辺は × になります",
        };
      }
    }
  },
};

/** Edges continuing the edge straight on at both ends. */
function extensionsOf(grid: SlitherProblem["grid"], edge: number): number[] {
  const { horizontal } = grid.edgePosition(edge);
  return grid.edgeVertices[edge].flatMap((v) => grid.vertexEdges[v].filter((e) => e !== edge && grid.edgePosition(e).horizontal === horizontal));
}

/**
 * The shared edge of adjacent 3s is a line only because the loop cannot be just the 2x1 rectangle.
 * That needs another clue that the rectangle cannot satisfy.
 */
function hasClueOutside(grid: SlitherProblem["grid"], clues: number[], a: number, b: number): boolean {
  const rectEdges = new Set([...grid.cellEdges[a], ...grid.cellEdges[b]]);
  for (let c = 0; c < grid.cellCount; c++) {
    if (c === a || c === b || clues[c] <= 0) continue;
    if (grid.cellEdges[c].every((e) => !rectEdges.has(e))) return true;
  }
  return false;
}

const diagonalThrees: SlitherTechnique = {
  id: "slither.diagonal-33",
  name: "ナナメに隣り合う 3",
  kind: "pattern",
  lookFor: "ナナメに隣り合っている 3 を探してみましょう。",
  description:
    "3 がナナメに隣り合っていると、それぞれの 3 の外側の角の 2 辺（向かい合う角から遠い 2 辺）は線になります。" +
    "その角から外へ出る辺は × です。",
  example: () => slitherExample(["....", ".3..", "..3.", "...."], ALL_SIDES),
  source: NIKOLI_SLITHER,
  difficulty: 5,
  *find({ grid, clues }, state) {
    for (let a = 0; a < grid.cellCount; a++) {
      if (clues[a] !== 3) continue;
      const { r, c } = grid.cellPosition(a);
      for (const dc of [1, -1]) {
        const b = grid.cell(r + 1, c + dc);
        if (b < 0 || clues[b] !== 3) continue;
        const [aTop, , aLeft, aRight] = grid.cellEdges[a];
        const [, bBottom, bLeft, bRight] = grid.cellEdges[b];
        const corners = dc === 1 ? [[aTop, aLeft], [bBottom, bRight]] : [[aTop, aRight], [bBottom, bLeft]];
        const lines = corners.flat().filter((e) => state.edges[e] === UNKNOWN);
        const crosses = corners.flatMap((corner) => outwardOf(grid, corner)).filter((e) => state.edges[e] === UNKNOWN);
        if (lines.length + crosses.length === 0) continue;
        yield {
          techniqueId: this.id,
          pointers: pointTo(this.lookFor, [cellHighlight(a), cellHighlight(b)], "枠で囲んだナナメに隣り合う 3 の、外側の角を見てみましょう。"),
          reasons: [...labeled("A", [cellHighlight(a)]), ...labeled("B", [cellHighlight(b)])],
          changes: [...setAll(lines, LINE), ...setAll(crosses, CROSS)],
          guide: "A と B の 3 に線を引く方法を並べて、外側の角の辺 ? がどうなるか比べてみましょう",
          message: "A と B のように 3 がナナメに隣り合っていると、? のうち、外側の角の 2 辺は線、その角から外へ出る辺は × になります",
        };
      }
    }
  },
};

/** Edges leaving the corner where the two edges meet. */
function outwardOf(grid: SlitherProblem["grid"], [a, b]: number[]): number[] {
  const vertex = grid.edgeVertices[a].find((v) => grid.edgeVertices[b].includes(v))!;
  return grid.vertexEdges[vertex].filter((e) => e !== a && e !== b);
}

const avoidSmallLoop: SlitherTechnique = {
  id: "slither.avoid-small-loop",
  name: "小さな輪っかを作らない",
  kind: "rule",
  lookFor: "同じ線の両端どうしが近づいているところを探してみましょう。",
  description:
    "輪っかは 1 つだけです。同じ線の両端をつなぐと輪っかが閉じてしまうので、ほかに線や満たされていない数字が残っているなら、その辺は × です。",
  source: NIKOLI_SLITHER,
  difficulty: 6,
  *find({ grid, clues }, state) {
    const components = new LineComponents(grid, state);
    const groups = components.groups(grid, state);
    for (let e = 0; e < grid.edgeCount; e++) {
      if (state.edges[e] !== UNKNOWN) continue;
      const [u, v] = grid.edgeVertices[e];
      if (components.degree[u] !== 1 || components.degree[v] !== 1) continue;
      if (components.find(u) !== components.find(v)) continue;
      const root = components.find(u);
      const group = groups.find((g) => components.find(grid.edgeVertices[g.edges[0]][0]) === root)!;
      const otherLines = groups.length > 1;
      if (!otherLines && wouldSatisfyAllClues(clues, state, grid, e)) continue;
      yield {
        techniqueId: this.id,
        pointers: pointTo(this.lookFor, edgeHighlights(group.edges, "focus"), "枠で囲んだ線の両端がどこで近づいているか見てみましょう。"),
        reasons: [...labeled("A", edgeHighlights([group.edges[0]], "reason")), ...edgeHighlights(group.edges.slice(1), "reason")],
        changes: setAll([e], CROSS),
        guide: "? をつなぐと A の線がどうなるか考えてみましょう",
        message: otherLines
          ? "? をつなぐと A の線が輪になって閉じ、ほかの線が取り残されてしまいます"
          : "? をつなぐと A の線が輪になって閉じますが、まだ満たされていない数字が残っています",
      };
    }
  },
};

function wouldSatisfyAllClues(clues: number[], state: BoardState, grid: SlitherProblem["grid"], extra: number): boolean {
  for (let c = 0; c < grid.cellCount; c++) {
    if (clues[c] < 0) continue;
    let lines = 0;
    for (const e of grid.cellEdges[c]) if (state.edges[e] === LINE || e === extra) lines++;
    if (lines !== clues[c]) return false;
  }
  return true;
}

/**
 * When exactly one line reaches a corner of a cell from outside and nothing else can, the line
 * must go on along exactly one of the two edges of the cell at that corner.
 */
function cornerEntryFor(clue: 1 | 3): SlitherTechnique {
  return {
    id: `slither.corner-entry-${clue}`,
    name: `角から入る線と ${clue}`,
    kind: "pattern",
    lookFor: `${clue} の角に、外から線が 1 本だけ入ってきているところを探してみましょう。`,
    description:
      "マスの角に外から線が 1 本だけ来ていて、ほかの方向がすべて × なら、線はそのマスの角の 2 辺のどちらか 1 本へ進みます。" +
      (clue === 3
        ? "3 では残りの 2 本が角の反対側の 2 辺になるので、そこが線になります。"
        : "1 ではその 1 本で数字を満たすので、角の反対側の 2 辺は × になります。"),
    example: () =>
      slitherExample(["...", `.${clue}.`, "..."], ALL_SIDES, (grid, state) => {
        state.edges[grid.hEdge(1, 0)] = LINE;
        state.edges[grid.vEdge(0, 1)] = CROSS;
      }),
    difficulty: 4,
    *find({ grid, clues }, state) {
      for (let c = 0; c < grid.cellCount; c++) {
        if (clues[c] !== clue) continue;
        const [top, bottom, left, right] = grid.cellEdges[c];
        const far = [
          [bottom, right],
          [bottom, left],
          [top, right],
          [top, left],
        ];
        for (const [i, { vertex, edges }] of cornersOf(grid, c).entries()) {
          const [a, b] = edges;
          if (state.edges[a] !== UNKNOWN || state.edges[b] !== UNKNOWN) continue;
          const outside = grid.vertexEdges[vertex].filter((e) => e !== a && e !== b);
          const { lines, unknowns } = countEdges(state, outside);
          if (lines !== 1 || unknowns !== 0) continue;
          const targets = far[i].filter((e) => state.edges[e] === UNKNOWN);
          if (targets.length === 0) continue;
          yield {
            techniqueId: this.id,
            pointers: pointTo(this.lookFor, [cellHighlight(c), vertexHighlight(vertex)], `枠で囲んだ ${clue} の角に、外から入ってくる線を見てみましょう。`),
            reasons: [...labeled("A", [cellHighlight(c)]), ...labeled("B", [vertexHighlight(vertex)]), ...edgeHighlights(outside, "reason")],
            changes: setAll(targets, clue === 3 ? LINE : CROSS),
            guide: `角 B から入ってきた線が、A の ${clue} の角の 2 辺をどう使うかから、反対側の 2 辺 ? がどうなるか考えてみましょう`,
            message:
              clue === 3
                ? "角 B から入った線は A の 3 の角の 2 辺のどちらか 1 本だけを使うので、残りの 2 本は反対側の 2 辺 ? に引くしかありません"
                : "角 B から入った線が A の 1 の角の 2 辺のどちらかを使うので、反対側の 2 辺 ? には線を引けません",
          };
        }
      }
    },
  };
}

type CornerRelation = "same" | "diff";

interface Corner {
  vertex: number;
  edges: [number, number];
}

function cornersOf(grid: SlitherProblem["grid"], cell: number): Corner[] {
  const [top, bottom, left, right] = grid.cellEdges[cell];
  const [tl, tr, bl, br] = grid.cellVertices[cell];
  return [
    { vertex: tl, edges: [top, left] },
    { vertex: tr, edges: [top, right] },
    { vertex: bl, edges: [bottom, left] },
    { vertex: br, edges: [bottom, right] },
  ];
}

/** Whether the two edges of the cell at the corner are both lines or both not ("same"), or exactly one is a line ("diff"). */
function cornerRelation(grid: SlitherProblem["grid"], state: BoardState, corner: Corner): { relation: CornerRelation; reasons: number[] } | null {
  const [a, b] = corner.edges;
  if (state.edges[a] !== UNKNOWN && state.edges[b] !== UNKNOWN) {
    return { relation: state.edges[a] === state.edges[b] ? "same" : "diff", reasons: [a, b] };
  }
  const outside = grid.vertexEdges[corner.vertex].filter((e) => e !== a && e !== b);
  const { lines, unknowns } = countEdges(state, outside);
  if (unknowns > 0 || lines > 1) return null;
  return { relation: lines === 0 ? "same" : "diff", reasons: outside };
}

/** Changes around a corner whose relation is known. */
function cornerConsequences(grid: SlitherProblem["grid"], state: BoardState, corner: Corner, relation: CornerRelation): Change[] {
  const [a, b] = corner.edges;
  const changes: Change[] = [];
  const flip = (v: number) => (v === LINE ? CROSS : LINE);
  if (state.edges[a] !== UNKNOWN && state.edges[b] === UNKNOWN) {
    changes.push(...setAll([b], relation === "same" ? state.edges[a] : flip(state.edges[a])));
  } else if (state.edges[b] !== UNKNOWN && state.edges[a] === UNKNOWN) {
    changes.push(...setAll([a], relation === "same" ? state.edges[b] : flip(state.edges[b])));
  }
  const outside = grid.vertexEdges[corner.vertex].filter((e) => e !== a && e !== b);
  const { lines, unknowns } = countEdges(state, outside);
  const open = edgesWith(state, outside, UNKNOWN);
  if (relation === "diff") {
    if (lines === 0 && unknowns === 1) changes.push(...setAll(open, LINE));
    if (lines === 1 && unknowns > 0) changes.push(...setAll(open, CROSS));
  } else if (lines === 1) {
    changes.push(...setAll(edgesWith(state, [a, b], UNKNOWN), CROSS));
    if (unknowns === 1) changes.push(...setAll(open, LINE));
  }
  return changes;
}

/**
 * In a 2, the two corners on a diagonal share their relation, and the two corners on a side
 * have opposite relations when one of them is "same".
 */
const twoCorners: SlitherTechnique = {
  id: "slither.two-corners",
  name: "2 の角の連動",
  kind: "pattern",
  lookFor: "2 の角のうち、線の通り方がわかっている角を探してみましょう。盤面の隅の 2 も対象です。",
  description:
    "2 のマスの角では、2 辺が「両方とも線か両方とも ×」か「どちらか 1 本だけが線」のどちらかです。" +
    "ある角が「両方とも線か両方とも ×」なら、となりの角は「どちらか 1 本だけ」に、対角の角は同じく「両方とも線か両方とも ×」になります。" +
    "ある角が「どちらか 1 本だけ」なら、対角の角も「どちらか 1 本だけ」です。「どちらか 1 本だけ」の角では、交点から外へ出る線もちょうど 1 本になります。" +
    "盤面の隅の 2 では、隅から伸びる外周の 2 辺が線になります。",
  example: () => slitherExample(["2.", ".."], ["bottom", "right"]),
  difficulty: 5,
  *find({ grid, clues }, state) {
    const opposite = [3, 2, 1, 0];
    const sides = [
      [1, 2],
      [0, 3],
      [0, 3],
      [1, 2],
    ];
    for (let c = 0; c < grid.cellCount; c++) {
      if (clues[c] !== 2) continue;
      const corners = cornersOf(grid, c);
      for (let i = 0; i < 4; i++) {
        const known = cornerRelation(grid, state, corners[i]);
        if (!known) continue;
        const targets: [number, CornerRelation][] = [[opposite[i], known.relation]];
        if (known.relation === "same") targets.push(...sides[i].map((j): [number, CornerRelation] => [j, "diff"]));
        for (const [j, relation] of targets) {
          const changes = cornerConsequences(grid, state, corners[j], relation);
          if (changes.length === 0) continue;
          yield {
            techniqueId: this.id,
            pointers: pointTo(this.lookFor, [cellHighlight(c)], "枠で囲んだ 2 の角で、線の通り方がわかっているところを探してみましょう。"),
            reasons: [
              ...labeled("A", [cellHighlight(c)]),
              ...labeled("B", [vertexHighlight(corners[i].vertex)]),
              ...edgeHighlights(known.reasons, "reason"),
              ...labeled("C", [vertexHighlight(corners[j].vertex)]),
            ],
            changes,
            guide: "A の 2 の角 B での線の通り方から、反対側の角 C で 2 の辺がどうなるかを確かめ、そこから C を通る線 ? を考えてみましょう",
            message:
              relation === "diff"
                ? "A の 2 の角 B の線の通り方から、反対側の角 C では 2 の辺のうち 1 本だけが線になります。そこから C を通る線 ? がわかります"
                : "A の 2 の角 B の線の通り方から、反対側の角 C では 2 の辺が両方とも線か両方とも × になります。そこから C を通る線 ? がわかります",
          };
        }
      }
    }
  },
};

const zeroThree = shapeTechnique({
  id: "slither.shape-03",
  name: "0 と隣り合う 3",
  lookFor: "0 と 3 が縦か横に隣り合っているところを探してみましょう。",
  description:
    "0 と 3 が隣り合っていると、3 の残りの 3 辺が線になります。" +
    "0 と 3 の境目をまっすぐ延ばした 2 辺も線になり、3 の 0 から遠い側の 2 つの角からは外へ線が出ません。",
  source: NIKOLI_SLITHER,
  difficulty: 2,
  clues: ["03"],
});

const diagonalZeroThree = shapeTechnique({
  id: "slither.shape-diagonal-03",
  name: "ナナメに隣り合う 3 と 0",
  lookFor: "0 とナナメに隣り合っている 3 を探してみましょう。",
  description:
    "0 と 3 がナナメに隣り合っていると、3 のうち 0 に近い角に集まる 2 辺が線になります。" +
    "その角には 0 の側から線が来られないので、線が角を通るなら 3 の 2 辺を続けて通るしかなく、" +
    "通らないなら 3 は残りの 2 辺しか使えず 3 本になりません。",
  source: { title: "Conceptis「Slitherlink techniques」", url: "https://www.conceptispuzzles.com/index.aspx?uri=puzzle/slitherlink/techniques" },
  difficulty: 2,
  clues: ["3.", ".0"],
});

const edgeZeroTwo = shapeTechnique({
  id: "slither.shape-edge-02",
  name: "辺の 2 と 0",
  lookFor: "盤面の辺に沿って 2 と 0 が並んでいるところを探してみましょう。",
  description:
    "盤面の辺に沿って 2 と 0 が並んでいると、2 の外周側の辺は × になり、2 の残りの 2 辺が線になります。" +
    "線は外周に沿って 2 の先へ伸び、0 と 2 の境目の内側の端からも盤面の内側へ伸びます。",
  source: NIKOLI_SLITHER,
  difficulty: 3,
  clues: ["02"],
  border: ["top"],
});

const edgeOneOne = shapeTechnique({
  id: "slither.shape-edge-11",
  name: "辺の 1 と 1",
  lookFor: "盤面の辺に沿って 1 が 2 つ並んでいるところを探してみましょう。",
  description:
    "盤面の辺に沿って 1 が 2 つ並んでいると、2 つの 1 の間の辺は × になります。" +
    "間の辺を線にすると、その線は外周の点で左右どちらかに曲がるしかなく、曲がった先の 1 に 2 本目の線が引かれてしまうためです。",
  difficulty: 4,
  clues: ["11"],
  border: ["top"],
});

const cornerThreeZero = shapeTechnique({
  id: "slither.shape-corner-30",
  name: "隅の 3 と 0",
  lookFor: "盤面の隅のマスをはさんで、0 と 3 が並んでいるところを探してみましょう。",
  description:
    "盤面の隅のマスの隣に 0、もう一方の隣に 3 があると、隅のマスの外周の 2 辺は × になります。" +
    "隅に線を通すと 0 のところで行き止まりになるためです。3 は残りの 3 辺が線になり、隅のマス側の辺は × になります。",
  source: NIKOLI_SLITHER,
  difficulty: 3,
  clues: [".0", "3."],
  border: ["top", "left"],
});

const cornerOneZero = shapeTechnique({
  id: "slither.shape-corner-10",
  name: "隅の 1 と 0",
  lookFor: "盤面の隅にある 1 の隣に、0 があるところを探してみましょう。",
  description:
    "盤面の隅の 1 の隣に 0 があると、1 の外周の 2 辺は × になります。隅に線を通すと 0 のところで行き止まりになるためです。" +
    "1 の残りの辺が線になり、その両端から線が伸びます。",
  source: NIKOLI_SLITHER,
  difficulty: 3,
  clues: ["10"],
  border: ["top", "left"],
});

const RELATION_WORDS: Record<CornerRelation, string> = { same: "線が 0 本か 2 本", diff: "線が 1 本だけ" };

/**
 * Corners pass on whether an odd number of lines goes through them: a corner of a cell and the
 * corner of the cell diagonal to it at the same point share it, as a point takes 0 or 2 lines,
 * and the opposite corners of a 2 share it while those of a 1 or 3 have it the other way round.
 */
function cornerChains(grid: SlitherProblem["grid"], clues: number[], from: { cell: number; corner: number }, relation: CornerRelation) {
  const opposite = [3, 2, 1, 0];
  const key = (cell: number, corner: number) => cell * 4 + corner;
  const flip = (r: CornerRelation): CornerRelation => (r === "same" ? "diff" : "same");
  const found = new Map<number, { relation: CornerRelation; previous: number | null }>([[key(from.cell, from.corner), { relation, previous: null }]]);
  const queue = [key(from.cell, from.corner)];
  for (let head = 0; head < queue.length; head++) {
    const at = queue[head];
    const cell = Math.floor(at / 4);
    const corner = at % 4;
    const { relation: here } = found.get(at)!;
    const next: [number, CornerRelation][] = [];
    const clue = clues[cell];
    if (clue >= 1 && clue <= 3) next.push([key(cell, opposite[corner]), clue === 2 ? here : flip(here)]);
    const vertex = cornersOf(grid, cell)[corner].vertex;
    const diagonal = grid.vertexCells[vertex].find((d) => d !== cell && !grid.cellNeighbors[cell].includes(d));
    if (diagonal !== undefined) next.push([key(diagonal, opposite[corner]), here]);
    for (const [k, r] of next) {
      if (found.has(k)) continue;
      found.set(k, { relation: r, previous: at });
      queue.push(k);
    }
  }
  return { found, key };
}

const diagonalCorners: SlitherTechnique = {
  id: "slither.diagonal-corners",
  name: "ナナメに伝わる角",
  kind: "pattern",
  lookFor: "ナナメに並んだ数字の端の角で、線の通り方がわかっているところを探してみましょう。",
  description:
    "マスの角を通る線が 1 本だけか、0 本か 2 本かは、ナナメに並んだ数字を伝わっていきます。" +
    "1 つの点には線が 0 本か 2 本しか来ないので、ある角とナナメ隣のマスの同じ点の角は、どちらも 1 本だけか、どちらも 0 本か 2 本です。" +
    "2 のマスの向かい合う角は同じになり、1 と 3 のマスでは逆になります。" +
    "例えば 1 の外側の角が 0 本なら、ナナメ隣の 3 の外側の角は 2 本、つまり両方とも線です。" +
    "3 と 3 の間に 2 がナナメに並ぶ形や、ナナメに隣り合う 1 と 3、1 と 1 などがこの考え方で解けます。",
  source: { title: "HandWiki「Slitherlink」Diagonals of 3s and 2s", url: "https://handwiki.org/wiki/Slitherlink" },
  example: () =>
    slitherExample(["1.", ".3"], ["bottom", "right"], (grid, state) => {
      const [top, , left] = grid.cellEdges[0];
      state.edges[top] = CROSS;
      state.edges[left] = CROSS;
    }),
  difficulty: 6,
  *find({ grid, clues }, state) {
    for (let cell = 0; cell < grid.cellCount; cell++) {
      if (clues[cell] < 1 || clues[cell] > 3) continue;
      const corners = cornersOf(grid, cell);
      for (let corner = 0; corner < 4; corner++) {
        const known = cornerRelation(grid, state, corners[corner]);
        if (!known) continue;
        const { found } = cornerChains(grid, clues, { cell, corner }, known.relation);
        for (const [at, { relation }] of found) {
          const target = Math.floor(at / 4);
          const targetCorner = cornersOf(grid, target)[at % 4];
          const chain: number[] = [];
          for (let k: number | null = at; k !== null; k = found.get(k)!.previous) if (chain.at(-1) !== Math.floor(k / 4)) chain.push(Math.floor(k / 4));
          const cells = chain.reverse().filter((c) => clues[c] >= 1);
          if (cells.length < 2) continue;
          const clue = clues[target];
          const changes = cornerConsequences(grid, state, targetCorner, relation);
          if (relation === "same" && (clue === 1 || clue === 3)) {
            for (const e of edgesWith(state, targetCorner.edges, UNKNOWN)) if (!changes.some((c) => c.index === e)) changes.push(...setAll([e], clue === 1 ? CROSS : LINE));
          }
          if (changes.length === 0) continue;
          yield {
            techniqueId: this.id,
            pointers: pointTo(this.lookFor, cells.map((c) => cellHighlight(c, "focus")), "枠で囲んだナナメに並んだ数字の、端の角を見てみましょう。"),
            reasons: [
              ...labeled("A", cells.map((c) => cellHighlight(c))),
              ...labeled("B", [vertexHighlight(corners[corner].vertex)]),
              ...edgeHighlights(known.reasons, "reason"),
              ...labeled("C", [vertexHighlight(targetCorner.vertex)]),
            ],
            changes,
            guide: "角 B を通る線が 1 本だけか、0 本か 2 本かを、A の数字にナナメに伝えていき、角 C のまわりの ? がどうなるか考えてみましょう",
            message:
              `角 B ではマスの辺に${RELATION_WORDS[known.relation]}通ります。` +
              `A の数字にナナメに伝えていくと、角 C ではマスの辺に${RELATION_WORDS[relation]}通ることになります。` +
              (relation === "same" && clue === 3
                ? "3 のマスの角は 0 本にはできないので、? には 2 本とも線が通ります"
                : relation === "same" && clue === 1
                  ? "1 のマスの角は 2 本にはできないので、? にはどちらも線を引けません"
                  : "そこから ? がわかります"),
          };
        }
      }
    }
  },
};

/**
 * The shortest way from a cell to another across decided edges, with whether it crosses an odd
 * number of lines, so that the two lie on different sides of the loop. `outside` stands for the
 * outside of the board, which lies outside the loop.
 */
function sideWay({ grid }: SlitherProblem, state: BoardState, from: number, to: number): { cells: number[]; edges: number[]; flipped: boolean } | null {
  const outside = grid.cellCount;
  const across = (cell: number): [number, number][] =>
    cell === outside
      ? grid.edgeCells.flatMap((cells, e) => (cells.length === 1 && state.edges[e] !== UNKNOWN ? [[e, cells[0]] as [number, number]] : []))
      : grid.cellEdges[cell].filter((e) => state.edges[e] !== UNKNOWN).map((e) => [e, grid.edgeCells[e].find((c) => c !== cell) ?? outside]);
  const previous = new Map<number, [number, number] | null>([[from, null]]);
  const queue = [from];
  for (let head = 0; head < queue.length && !previous.has(to); head++) {
    for (const [edge, next] of across(queue[head])) {
      if (previous.has(next)) continue;
      previous.set(next, [queue[head], edge]);
      queue.push(next);
    }
  }
  if (!previous.has(to)) return null;
  const cells: number[] = [];
  const edges: number[] = [];
  for (let at = to; ; ) {
    cells.push(at);
    const step = previous.get(at);
    if (!step) break;
    edges.push(step[1]);
    at = step[0];
  }
  return { cells: cells.reverse(), edges, flipped: edges.filter((e) => state.edges[e] === LINE).length % 2 === 1 };
}

const insideOutside: SlitherTechnique = {
  id: "slither.inside-outside",
  name: "内側と外側",
  kind: "rule",
  lookFor: "線と × をたどって、ループの内側か外側かがわかるマスを探してみましょう。",
  description:
    "ループは盤面を内側と外側に分けます。盤面の外は外側です。" +
    "線をはさんで隣り合うマスは内側と外側に分かれ、× をはさんで隣り合うマスは同じ側にあります。" +
    "2 つのマスの間をたどって、またいだ線を数えると、偶数回なら同じ側、奇数回なら違う側です。" +
    "同じ側のマスの間の辺は × に、違う側のマスの間の辺は線になります。",
  source: { title: "HandWiki「Slitherlink」Jordan curve theorem", url: "https://handwiki.org/wiki/Slitherlink" },
  difficulty: 7,
  *find(problem, state) {
    const { grid } = problem;
    const outside = grid.cellCount;
    for (let e = 0; e < grid.edgeCount; e++) {
      if (state.edges[e] !== UNKNOWN) continue;
      const [a, b = outside] = grid.edgeCells[e];
      const way = sideWay(problem, state, a, b);
      if (!way) continue;
      const cells = way.cells.filter((c) => c !== outside);
      const route = way.cells.includes(outside) ? "A のマスと盤面の外（ループの外側）を通って" : "A のマスを";
      const crossed = way.edges.filter((edge) => state.edges[edge] === LINE).reverse();
      const lines = crossed.length;
      const numbered = lines === 1 ? "1 の線" : `${[...crossed.keys()].map((i) => i + 1).join("、")} の線`;
      const crossing = lines === 0 ? "線を 1 回もまたがないので" : `${numbered}を順にまたいで ${lines} 回、${way.flipped ? "奇数" : "偶数"}回なので`;
      yield {
        techniqueId: this.id,
        pointers: pointTo(this.lookFor, cellHighlights(cells, "focus"), "枠で囲んだマスを、線と × をまたぎながらたどってみましょう。"),
        reasons: [
          ...labeled("A", cellHighlights(cells, "reason")),
          ...edgeHighlights(way.edges, "reason").map((h) => (crossed.includes(h.index) ? { ...h, label: String(crossed.indexOf(h.index) + 1) } : h)),
        ],
        changes: [{ layer: "edges", index: e, value: way.flipped ? LINE : CROSS }],
        guide: `${route} ? の片側からもう片側までたどって、${lines === 0 ? "線をまたぐか" : `${numbered}をまたぐ回数を数えて、内側か外側か`}考えてみましょう`,
        message: way.flipped
          ? `${route} ? の片側からもう片側までたどると、${crossing}、? の両側はループの内側と外側に分かれ、間には線が通ります`
          : `${route} ? の片側からもう片側までたどると、${crossing}、? の両側はループの同じ側にあり、間には線を引けません`,
      };
    }
  },
};

export const slitherTechniques: SlitherTechnique[] = [
  zero,
  zeroThree,
  diagonalZeroThree,
  edgeZeroTwo,
  cornerThreeZero,
  cornerOneZero,
  edgeOneOne,
  cellSatisfied,
  cellNeedsAll,
  vertexFull,
  deadEnd,
  extend,
  cornerFor(1),
  cornerFor(3),
  cornerEntryFor(1),
  cornerEntryFor(3),
  twoCorners,
  adjacentThrees,
  diagonalThrees,
  diagonalCorners,
  avoidSmallLoop,
  insideOutside,
];

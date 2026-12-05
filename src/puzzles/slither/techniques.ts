import type { BoardState, Change, Technique } from "../../core/types.ts";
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

type SlitherTechnique = Technique<SlitherProblem>;

function setAll(edges: number[], value: number): Change[] {
  return edges.map((index) => ({ layer: "edges", index, value }));
}

const zero: SlitherTechnique = {
  id: "slither.zero",
  name: "0 のまわり",
  kind: "pattern",
  lookFor: "0 が書かれたマスを探してみましょう。",
  description: "0 のマスのまわりの 4 辺には線が引けません。すべて × を付けましょう。",
  difficulty: 1,
  *find({ grid, clues }, state) {
    for (let c = 0; c < grid.cellCount; c++) {
      if (clues[c] !== 0) continue;
      const unknown = edgesWith(state, grid.cellEdges[c], UNKNOWN);
      if (unknown.length === 0) continue;
      yield {
        techniqueId: this.id,
        reasons: [cellHighlight(c)],
        changes: setAll(unknown, CROSS),
        message: "0 のまわりには線を引けません",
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
  difficulty: 2,
  *find({ grid, clues }, state) {
    for (let c = 0; c < grid.cellCount; c++) {
      if (clues[c] < 0) continue;
      const edges = grid.cellEdges[c];
      const { lines, unknowns } = countEdges(state, edges);
      if (unknowns === 0 || lines !== clues[c]) continue;
      yield {
        techniqueId: this.id,
        reasons: [cellHighlight(c), ...edgeHighlights(edgesWith(state, edges, LINE), "reason")],
        changes: setAll(edgesWith(state, edges, UNKNOWN), CROSS),
        message: `この ${clues[c]} のまわりにはすでに線が ${lines} 本あるので、残りの辺は ×`,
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
  difficulty: 2,
  *find({ grid, clues }, state) {
    for (let c = 0; c < grid.cellCount; c++) {
      if (clues[c] <= 0) continue;
      const edges = grid.cellEdges[c];
      const { lines, unknowns } = countEdges(state, edges);
      if (unknowns === 0 || lines + unknowns !== clues[c]) continue;
      yield {
        techniqueId: this.id,
        reasons: [cellHighlight(c), ...edgeHighlights(edgesWith(state, edges, CROSS), "reason")],
        changes: setAll(edgesWith(state, edges, UNKNOWN), LINE),
        message: `この ${clues[c]} にはあと ${clues[c] - lines} 本の線が必要で、引ける辺もちょうど ${unknowns} 本`,
      };
    }
  },
};

const vertexFull: SlitherTechnique = {
  id: "slither.vertex-full",
  name: "交点に線は 2 本まで",
  kind: "rule",
  lookFor: "線が 2 本集まっている交点を探してみましょう。",
  description: "線は枝分かれしないので、2 本の線が集まった点からはもう線を出せません。",
  difficulty: 3,
  *find({ grid }, state) {
    for (let v = 0; v < grid.vertexCount; v++) {
      const edges = grid.vertexEdges[v];
      const { lines, unknowns } = countEdges(state, edges);
      if (lines !== 2 || unknowns === 0) continue;
      yield {
        techniqueId: this.id,
        reasons: [vertexHighlight(v), ...edgeHighlights(edgesWith(state, edges, LINE), "reason")],
        changes: setAll(edgesWith(state, edges, UNKNOWN), CROSS),
        message: "この点にはすでに線が 2 本来ているので、ほかの方向には線を出せません",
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
  difficulty: 3,
  *find({ grid }, state) {
    for (let v = 0; v < grid.vertexCount; v++) {
      const edges = grid.vertexEdges[v];
      const { lines, unknowns } = countEdges(state, edges);
      if (lines !== 0 || unknowns !== 1) continue;
      yield {
        techniqueId: this.id,
        reasons: [vertexHighlight(v), ...edgeHighlights(edgesWith(state, edges, CROSS), "reason")],
        changes: setAll(edgesWith(state, edges, UNKNOWN), CROSS),
        message: "この点から出られる方向は 1 つだけなので、ここに線を引くと行き止まりになります",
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
  difficulty: 3,
  *find({ grid }, state) {
    for (let v = 0; v < grid.vertexCount; v++) {
      const edges = grid.vertexEdges[v];
      const { lines, unknowns } = countEdges(state, edges);
      if (lines !== 1 || unknowns !== 1) continue;
      yield {
        techniqueId: this.id,
        reasons: [vertexHighlight(v), ...edgeHighlights(edges.filter((e) => state.edges[e] !== UNKNOWN), "reason")],
        changes: setAll(edgesWith(state, edges, UNKNOWN), LINE),
        message: "線の端から進める方向は 1 つしかありません",
      };
    }
  },
};

/**
 * If the only usable edges at a vertex are the two edges of a single cell,
 * those two edges are either both lines or both crosses.
 */
const corner: SlitherTechnique = {
  id: "slither.corner",
  name: "角の 1 と 3",
  kind: "pattern",
  lookFor: "盤面の隅や、× で囲まれた角にある 1 や 3 を探してみましょう。",
  description:
    "マスの角で、線を通せる辺がそのマスの 2 辺だけになっている場合、その 2 辺は「両方とも線」か「両方とも ×」のどちらかです。" +
    "1 なら両方 ×、3 なら両方とも線になります。盤面の四隅にある 1 や 3 が代表例です。",
  difficulty: 4,
  *find({ grid, clues }, state) {
    for (let c = 0; c < grid.cellCount; c++) {
      const clue = clues[c];
      if (clue !== 1 && clue !== 3) continue;
      const [top, bottom, left, right] = grid.cellEdges[c];
      const [tl, tr, bl, br] = grid.cellVertices[c];
      const corners: [number, number, number][] = [
        [tl, top, left],
        [tr, top, right],
        [bl, bottom, left],
        [br, bottom, right],
      ];
      for (const [v, a, b] of corners) {
        if (state.edges[a] !== UNKNOWN || state.edges[b] !== UNKNOWN) continue;
        const others = grid.vertexEdges[v].filter((e) => e !== a && e !== b);
        if (others.some((e) => state.edges[e] !== CROSS)) continue;
        const value = clue === 1 ? CROSS : LINE;
        yield {
          techniqueId: this.id,
          reasons: [cellHighlight(c), vertexHighlight(v), ...edgeHighlights(others, "reason")],
          changes: setAll([a, b], value),
          message:
            clue === 1
              ? "この角を通る線は 1 の 2 辺を両方使ってしまうので、この 2 辺は ×"
              : "この角の 2 辺がどちらも × だと 3 本引けないので、2 辺とも線",
        };
      }
    }
  },
};

const adjacentThrees: SlitherTechnique = {
  id: "slither.adjacent-33",
  name: "隣り合う 3",
  kind: "pattern",
  lookFor: "縦か横に隣り合っている 3 を探してみましょう。",
  description:
    "3 が縦か横に隣り合っていると、その間の辺と、両側の外側の辺（間の辺と平行な辺）はすべて線になります。",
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
        const unknown = targets.filter((e) => state.edges[e] === UNKNOWN);
        if (unknown.length === 0) continue;
        yield {
          techniqueId: this.id,
          reasons: [cellHighlight(a), cellHighlight(b)],
          changes: setAll(unknown, LINE),
          message: "隣り合う 3 の間の辺と、外側の平行な辺は線になります",
        };
      }
    }
  },
};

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
  name: "斜めに並ぶ 3",
  kind: "pattern",
  lookFor: "斜めに並んでいる 3 を探してみましょう。",
  description: "3 が斜めに隣り合っていると、それぞれの 3 の外側の角の 2 辺（向かい合う角から遠い 2 辺）は線になります。",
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
        const targets = dc === 1 ? [aTop, aLeft, bBottom, bRight] : [aTop, aRight, bBottom, bLeft];
        const unknown = targets.filter((e) => state.edges[e] === UNKNOWN);
        if (unknown.length === 0) continue;
        yield {
          techniqueId: this.id,
          reasons: [cellHighlight(a), cellHighlight(b)],
          changes: setAll(unknown, LINE),
          message: "斜めに並ぶ 3 の外側の角は、2 辺とも線になります",
        };
      }
    }
  },
};

const avoidSmallLoop: SlitherTechnique = {
  id: "slither.avoid-small-loop",
  name: "小さなループを作らない",
  kind: "rule",
  lookFor: "同じ線の両端どうしが近づいているところを探してみましょう。",
  description:
    "ループは 1 つだけです。同じ線の両端をつなぐと輪が閉じてしまうので、ほかに線や満たされていない数字が残っているなら、その辺は × です。",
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
        reasons: edgeHighlights(group.edges, "reason"),
        changes: setAll([e], CROSS),
        message: otherLines
          ? "ここをつなぐと輪が閉じ、ほかの線が取り残されます"
          : "ここをつなぐと輪が閉じますが、まだ満たされていない数字があります",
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

export const slitherTechniques: SlitherTechnique[] = [
  zero,
  cellSatisfied,
  cellNeedsAll,
  vertexFull,
  deadEnd,
  extend,
  corner,
  adjacentThrees,
  diagonalThrees,
  avoidSmallLoop,
];

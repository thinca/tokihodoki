import { Grid } from "../../core/grid.ts";
import type { BoardState, Change, Deduction, Side, Technique, TechniqueExample, TechniqueSource } from "../../core/types.ts";
import { CROSS, LINE, UNKNOWN, cellHighlight, countEdges, edgeHighlights, edgesWith, vertexHighlight, type SlitherProblem } from "./model.ts";
import { cellHighlights, labeled, listed, pointTo } from "../common.ts";
import { explainPocket, pocketTechnique } from "../pockets.ts";
import { compiled } from "./native.ts";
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


const zero = compiled(
  {
  id: "slither.zero",
  name: "0 のまわり",
  kind: "pattern",
  lookFor: "0 が書かれたマスを探してみましょう。",
  description: "0 のマスのまわりの 4 辺には線が引けません。すべて × を付けましょう。",
  example: () => slitherExample(["...", ".0.", "..."], ALL_SIDES),
  source: NIKOLI_SLITHER,
  difficulty: 1,
  },
  (_problem, { facts: [[c]] }, lookFor) => ({
    pointers: pointTo(lookFor, [cellHighlight(c)], "枠で囲んだ 0 のまわりの辺を見てみましょう。"),
    reasons: labeled("A", [cellHighlight(c)]),
    guide: "A の 0 のまわりの辺 ? に線を引けるか考えてみましょう",
    message: "A の 0 のまわりの辺 ? には線を引けません",
  }),
);

const cellSatisfied = compiled(
  {
  id: "slither.cell-satisfied",
  name: "数字を満たしたら残りは ×",
  kind: "rule",
  lookFor: "線の本数が、もう数字と同じになっているマスを探してみましょう。",
  description: "数字の本数だけ線が引かれたマスでは、残りの辺はすべて × になります。",
  source: NIKOLI_SLITHER,
  difficulty: 2,
  },
  ({ grid, clues }, { facts: [[c]] }, lookFor, state) => {
    const edges = grid.cellEdges[c];
    const { lines } = countEdges(state, edges);
    return {
      pointers: pointTo(lookFor, [cellHighlight(c)], "枠で囲んだ数字のまわりの線を数えてみましょう。"),
      reasons: [...labeled("A", [cellHighlight(c)]), ...edgeHighlights(edgesWith(state, edges, LINE), "reason")],
      guide: `A の ${clues[c]} のまわりの線を数えて、残りの辺 ? に線を引けるか考えてみましょう`,
      message: `A の ${clues[c]} のまわりにはすでに線が ${lines} 本あるので、残りの辺 ? には線を引けません`,
    };
  },
);

const cellNeedsAll = compiled(
  {
  id: "slither.cell-needs-all",
  name: "残りの辺すべてが線",
  kind: "rule",
  lookFor: "× が付いて、線を引ける辺が数字と同じ数しか残っていないマスを探してみましょう。",
  description: "数字に足りない線の本数と、未確定の辺の数が等しければ、未確定の辺はすべて線になります。",
  source: NIKOLI_SLITHER,
  difficulty: 2,
  },
  ({ grid, clues }, { facts: [[c]] }, lookFor, state) => {
    const edges = grid.cellEdges[c];
    const { lines, unknowns } = countEdges(state, edges);
    return {
      pointers: pointTo(lookFor, [cellHighlight(c)], "枠で囲んだ数字のまわりで、線を引ける辺を数えてみましょう。"),
      reasons: [...labeled("A", [cellHighlight(c)]), ...edgeHighlights(edgesWith(state, edges, CROSS), "reason")],
      guide: `A の ${clues[c]} に足りない線の本数と、線を引ける辺 ? の数を比べてみましょう`,
      message: `A の ${clues[c]} にはあと ${clues[c] - lines} 本の線が必要で、線を引ける辺 ? もちょうど ${unknowns} 本です`,
    };
  },
);

const vertexFull = compiled(
  {
  id: "slither.vertex-full",
  name: "枝分かれしない",
  kind: "rule",
  lookFor: "線が 2 本集まっている交点を探してみましょう。",
  description: "線は枝分かれしないので、2 本の線が集まった点からはもう線を出せません。",
  source: NIKOLI_SLITHER,
  difficulty: 3,
  },
  ({ grid }, { facts: [[v]] }, lookFor, state) => ({
    pointers: pointTo(lookFor, [vertexHighlight(v)], "枠で囲んだ点に集まっている線を見てみましょう。"),
    reasons: [...labeled("A", [vertexHighlight(v)]), ...edgeHighlights(edgesWith(state, grid.vertexEdges[v], LINE), "reason")],
    guide: "点 A に集まっている線を数えて、ほかの方向 ? に線を出せるか考えてみましょう",
    message: "点 A にはすでに線が 2 本来ているので、ほかの方向 ? には線を出せません",
  }),
);

const deadEnd = compiled(
  {
  id: "slither.dead-end",
  name: "行き止まりには線を引かない",
  kind: "rule",
  lookFor: "× に囲まれて、線を通せる辺が 1 本しか残っていない交点を探してみましょう。",
  description: "線を引ける方向が 1 つしか残っていない点は、そこに線を引くと行き止まりになります。その辺は × です。",
  source: NIKOLI_SLITHER,
  difficulty: 3,
  onlyTowardKeyChange: true,
  },
  ({ grid }, { facts: [[v]] }, lookFor, state) => ({
    pointers: pointTo(lookFor, [vertexHighlight(v)], "枠で囲んだ点から、線を通せる方向を数えてみましょう。"),
    reasons: [...labeled("A", [vertexHighlight(v)]), ...edgeHighlights(edgesWith(state, grid.vertexEdges[v], CROSS), "reason")],
    guide: "点 A から出られる方向を数えて、? に線を引いたらどうなるか考えてみましょう",
    message: "点 A から出られる方向は ? の 1 つだけなので、? に線を引くと行き止まりになります",
  }),
);

const extend = compiled(
  {
  id: "slither.extend",
  name: "線の延長",
  kind: "rule",
  lookFor: "線の端で、続けられる方向が 1 つしかないところを探してみましょう。",
  description: "線の端は必ずどこかに続きます。進める方向が 1 つしかなければ、そちらに線を延ばしましょう。",
  source: NIKOLI_SLITHER,
  difficulty: 3,
  },
  ({ grid }, { facts: [[v]] }, lookFor, state) => ({
    pointers: pointTo(lookFor, [vertexHighlight(v)], "枠で囲んだ線の端から、進める方向を探してみましょう。"),
    reasons: [...labeled("A", [vertexHighlight(v)]), ...edgeHighlights(grid.vertexEdges[v].filter((e) => state.edges[e] !== UNKNOWN), "reason")],
    guide: "線の端 A から進める方向を数えて、? に線を延ばせるか考えてみましょう",
    message: "線の端 A から進める方向は ? の 1 つしかありません",
  }),
);

/**
 * If the only usable edges at a vertex are the two edges of a single cell,
 * those two edges are either both lines or both crosses.
 */
function cornerFor(clue: 1 | 3): SlitherTechnique {
  return compiled(
    {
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
    },
    ({ grid }, { facts: [[c, vertex]] }, lookFor) => {
      const [a, b] = cornersOf(grid, c).find((corner) => corner.vertex === vertex)!.edges;
      const others = grid.vertexEdges[vertex].filter((e) => e !== a && e !== b);
      return {
        pointers: pointTo(lookFor, [cellHighlight(c)], `枠で囲んだ ${clue} の角で、線を通せる辺を見てみましょう。`),
        reasons: [...labeled("A", [cellHighlight(c)]), ...labeled("B", [vertexHighlight(vertex)]), ...edgeHighlights(others, "reason")],
        guide:
          clue === 1
            ? "角 B を線が通るとしたら、A の 1 の 2 辺 ? をどう使うか考えてみましょう"
            : "角 B の 2 辺 ? をどちらも × にしたら、A の 3 に線を引けるか考えてみましょう",
        message:
          clue === 1
            ? "角 B を線が通ると、A の 1 の 2 辺 ? を両方使ってしまうので、どちらにも線を引けません"
            : "角 B の 2 辺 ? は両方とも線か両方とも × のどちらかで、両方とも × では A の 3 に 3 本の線を引けません",
      };
    },
  );
}

/** What a pattern makes of the edges still open there, told of `?` by what is among them. */
function tellPattern(changes: Change[], given: string, lines: string, crosses: string): Pick<Deduction, "message" | "tellsValue"> {
  const [drawn, crossed] = [LINE, CROSS].map((value) => changes.some((ch) => ch.value === value));
  const told = drawn && crossed ? `? のうち、${lines}は線、${crosses}は × になります` : drawn ? `${lines} ? は線になります` : `${crosses} ? は × になります`;
  return { message: `${given}${told}`, tellsValue: true };
}

const adjacentThrees = compiled(
  {
  id: "slither.adjacent-33",
  name: "隣り合う 3",
  kind: "pattern",
  lookFor: "縦か横に隣り合っている 3 を探してみましょう。",
  description:
    "3 が縦か横に隣り合っているとき、間の辺を × にすると、残りの辺がすべて線になって、2 つの 3 を囲む小さな輪っかが閉じ、ほかの数字に線が届かなくなります。そのため、間の辺は線です。" +
    "間の辺と平行な外側の辺を × にすると、その 3 の残りの 3 辺が線になります。すると間の辺の両端に線が 2 本ずつ来て、隣の 3 に 3 本の線を引けなくなります。そのため、外側の 2 辺も線です。" +
    "間の辺をまっすぐ延ばして線を引くと、どちらの 3 もその端で間の辺につながる辺を使えず、反対の端に 3 本の線が集まってしまいます。そのため、延ばした 2 辺は × です。",
  example: () => slitherExample([".....", ".33.2", "....."], ALL_SIDES),
  source: NIKOLI_SLITHER,
  difficulty: 5,
  },
  (_problem, { facts: [[a, b]], changes }, lookFor) => ({
    pointers: pointTo(lookFor, [cellHighlight(a), cellHighlight(b)], "枠で囲んだ隣り合う 3 を見てみましょう。"),
    reasons: labeled("A", [cellHighlight(a), cellHighlight(b)]),
    guide: "A の 2 つの 3 に線を引く方法を並べて、どの引き方でも同じになる辺 ? を探してみましょう",
    ...tellPattern(changes, "A のように 3 が隣り合っていると、", "間の辺と外側の平行な辺", "間の辺をまっすぐ延ばした辺"),
  }),
);

const diagonalThrees = compiled(
  {
  id: "slither.diagonal-33",
  name: "ナナメに隣り合う 3",
  kind: "pattern",
  lookFor: "ナナメに隣り合っている 3 を探してみましょう。",
  description:
    "3 のまわりで × になる辺は 1 本だけなので、3 のどの角でも、その角の 2 辺のうち少なくとも 1 本は線です。" +
    "3 がナナメに隣り合っていると、2 つの 3 が接する点に、両方の 3 から線が来ます。1 つの点に来る線は 2 本までなので、どちらの 3 からもちょうど 1 本ずつです。" +
    "そのため、それぞれの 3 の残りの 2 本は、接する点から遠い外側の角の 2 辺に引くことになり、その角から外へ出る辺は × です。",
  example: () => slitherExample(["....", ".3..", "..3.", "...."], ALL_SIDES),
  source: NIKOLI_SLITHER,
  difficulty: 5,
  },
  (_problem, { facts: [[a, b]], changes }, lookFor) => ({
    pointers: pointTo(lookFor, [cellHighlight(a), cellHighlight(b)], "枠で囲んだナナメに隣り合う 3 の、外側の角を見てみましょう。"),
    reasons: [...labeled("A", [cellHighlight(a)]), ...labeled("B", [cellHighlight(b)])],
    guide: "A と B の 3 に線を引く方法を並べて、外側の角の辺 ? がどうなるか比べてみましょう",
    ...tellPattern(changes, "A と B のように 3 がナナメに隣り合っていると、", "外側の角の 2 辺", "外側の角から外へ出る辺"),
  }),
);

const avoidSmallLoop = compiled(
  {
  id: "slither.avoid-small-loop",
  name: "小さな輪っかを作らない",
  kind: "rule",
  lookFor: "同じ線の両端どうしが近づいているところを探してみましょう。",
  description:
    "輪っかは 1 つだけです。同じ線の両端をつなぐと輪っかが閉じてしまうので、ほかに線や満たされていない数字が残っているなら、その辺は × です。",
  source: NIKOLI_SLITHER,
  difficulty: 6,
  },
  (_problem, { facts: [[otherLines], edges] }, lookFor) => ({
    pointers: pointTo(lookFor, edgeHighlights(edges, "focus"), "枠で囲んだ線の両端がどこで近づいているか見てみましょう。"),
    reasons: [...labeled("A", edgeHighlights([edges[0]], "reason")), ...edgeHighlights(edges.slice(1), "reason")],
    guide: "? をつなぐと A の線がどうなるか考えてみましょう",
    message: otherLines
      ? "? をつなぐと A の線が輪になって閉じ、ほかの線が取り残されてしまいます"
      : "? をつなぐと A の線が輪になって閉じますが、まだ満たされていない数字が残っています",
  }),
);

/**
 * A line reaching a corner of a cell from outside goes on along exactly one of the two edges of
 * the cell there: at a 1 when no other way is left, at a 3 always, as some line of it is there.
 */
function cornerEntryFor(clue: 1 | 3): SlitherTechnique {
  return compiled(
    {
      id: `slither.corner-entry-${clue}`,
      name: `角から入る線と ${clue}`,
      kind: "pattern",
      lookFor: `${clue} の角に、外から線が 1 本${clue === 3 ? "" : "だけ"}入ってきているところを探してみましょう。`,
      description:
        clue === 3
          ? "3 は 4 辺のうち 3 本が線なので、どの角でも 2 辺のうち 1 本以上が線です。" +
            "角に外から線が 1 本来ると、1 つの点を通る線は 2 本までなので、角の 2 辺で線になるのは 1 本だけです。" +
            "残りの 2 本は角の反対側の 2 辺になり、角から外へ出るもう一方の辺は × になります。"
          : "マスの角に外から線が 1 本だけ来ていて、ほかの方向がすべて × なら、線はそのマスの角の 2 辺のどちらか 1 本へ進みます。" +
            "1 ではその 1 本で数字を満たすので、角の反対側の 2 辺は × になります。",
      example: () =>
        slitherExample(["...", `.${clue}.`, "..."], ALL_SIDES, (grid, state) => {
          state.edges[grid.hEdge(1, 0)] = LINE;
          if (clue === 1) state.edges[grid.vEdge(0, 1)] = CROSS;
        }),
      difficulty: 4,
    },
    ({ grid }, { facts: [[c, vertex]], changes }, lookFor, state) => {
      const outside = outsideOf(grid, c, vertex);
      const rest = changes.some((ch) => ch.value === LINE) ? "3 本引くにはあと 2 本が必要なので、" : "";
      const given = `A の 3 では、角 B の 2 辺のうち 1 本以上が線になります。1 つの点を通る線は 2 本までなので、外から来た線と合わせて、線になるのは 1 本だけです。${rest}`;
      return {
        pointers: pointTo(lookFor, [cellHighlight(c), vertexHighlight(vertex)], `枠で囲んだ ${clue} の角に、外から入ってくる線を見てみましょう。`),
        reasons: [...labeled("A", [cellHighlight(c)]), ...labeled("B", [vertexHighlight(vertex)]), ...edgeHighlights(outside.filter((e) => state.edges[e] !== UNKNOWN), "reason")],
        guide:
          clue === 3
            ? "角 B に来た線が、A の 3 の角の 2 辺をどう使うかから、? がどうなるか考えてみましょう"
            : "角 B から入ってきた線が、A の 1 の角の 2 辺をどう使うかから、反対側の 2 辺 ? がどうなるか考えてみましょう",
        ...(clue === 3
          ? tellPattern(changes, given, "反対側の 2 辺", "B から外へ出るもう一方の辺")
          : { message: "角 B から入った線が A の 1 の角の 2 辺のどちらかを使うので、反対側の 2 辺 ? には線を引けません" }),
      };
    },
  );
}

const lastLineCorner = compiled(
  {
    id: "slither.last-line-corner",
    name: "角に残った 1 本",
    kind: "pattern",
    lookFor: "引く線があと 1 本で、まだ決まっていない 2 辺が角でつながっている数字を探してみましょう。",
    description:
      "数字のマスに引く線があと 1 本で、残った 2 辺が角でつながっているなら、その角にはマスの辺から線がちょうど 1 本来ます。" +
      "線は行き止まりにも枝分かれにもならないので、角から外へ出る線もちょうど 1 本です。" +
      "外へ出られる辺が 1 つだけならそこが線になり、すでに外から線が来ているなら、もう一方の外へ出る辺は × になります。",
    example: () =>
      slitherExample(["...", ".1.", "..."], ALL_SIDES, (grid, state) => {
        const [top, , left] = grid.cellEdges[grid.cell(1, 1)];
        for (const e of [top, left, grid.hEdge(2, 2)]) state.edges[e] = CROSS;
      }),
    difficulty: 4,
  },
  ({ grid, clues }, { facts: [[c, vertex]], changes }, lookFor, state) => ({
    pointers: pointTo(lookFor, [cellHighlight(c)], `枠で囲んだ ${clues[c]} の、まだ決まっていない 2 辺を見てみましょう。`),
    reasons: [
      ...labeled("A", [cellHighlight(c)]),
      ...labeled("B", [vertexHighlight(vertex)]),
      ...edgeHighlights([...grid.cellEdges[c], ...outsideOf(grid, c, vertex)].filter((e) => state.edges[e] !== UNKNOWN), "reason"),
    ],
    guide: `A の ${clues[c]} に引く線はあと 1 本です。角 B の 2 辺のどちらに引いても、B から外へ出る ? がどうなるか考えてみましょう`,
    message:
      `A の ${clues[c]} に引く線はあと 1 本で、角 B の 2 辺のどちらかに入ります。` +
      (changes[0].value === LINE ? "どちらに引いても、その線が B から先へ進める辺は ? だけです" : "どちらに引いても、外から B に来ている線とつながるので、? には線を引けません"),
  }),
);

/** The edges at a corner of a cell that are not the cell's own. */
function outsideOf(grid: Grid, cell: number, vertex: number): number[] {
  return grid.vertexEdges[vertex].filter((e) => !grid.edgeCells[e].includes(cell));
}

/**
 * Whether what is decided is the one way left out of a point where a cell takes no line or two,
 * with both edges of the cell still open.
 */
function decidesOnlyWayOut(grid: Grid, state: BoardState, vertex: number, changes: Change[]): boolean {
  const { lines, unknowns } = countEdges(state, grid.vertexEdges[vertex]);
  return lines === 0 && unknowns === 3 && changes.length === 1 && changes[0].value === CROSS;
}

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

/**
 * In a 2, the two corners on a diagonal share their relation, and the two corners on a side
 * have opposite relations when one of them is "same".
 */
const twoCorners = compiled(
  {
  id: "slither.two-corners",
  name: "2 の角の連動",
  kind: "pattern",
  lookFor: "2 の角のうち、線の通り方がわかっている角を探してみましょう。盤面の隅の 2 も対象です。",
  description:
    "2 のマスの角では、2 辺が「両方とも線か両方とも ×」か「どちらか 1 本だけが線」のどちらかです。" +
    "ある角が「両方とも線か両方とも ×」なら、となりの角は「どちらか 1 本だけ」に、対角の角は同じく「両方とも線か両方とも ×」になります。" +
    "ある角が「どちらか 1 本だけ」なら、対角の角も「どちらか 1 本だけ」です。「どちらか 1 本だけ」の角では、交点から外へ出る線もちょうど 1 本になります。" +
    "「両方とも線か両方とも ×」の角では、外へ出る線が 1 本だけになることはないので、外へ出られる辺が 1 つしか残っていなければ、そこは × になります。" +
    "盤面の隅の 2 では、隅から伸びる外周の 2 辺が線になります。",
  example: () => slitherExample(["2.", ".."], ["bottom", "right"]),
  difficulty: 5,
  },
  ({ grid }, { facts: [[c, known, target, relation], reasons], changes }, lookFor, state) => {
    const beside = grid.vertexEdges[known].some((e) => grid.edgeVertices[e].includes(target));
    const other = `${beside ? "となり" : "対角"}の角 C`;
    return {
      pointers: pointTo(lookFor, [cellHighlight(c)], "枠で囲んだ 2 の角で、線の通り方がわかっているところを探してみましょう。"),
      reasons: [
        ...labeled("A", [cellHighlight(c)]),
        ...labeled("B", [vertexHighlight(known)]),
        ...edgeHighlights(reasons, "reason"),
        ...labeled("C", [vertexHighlight(target)]),
      ],
      guide: `A の 2 の角 B での線の通り方から、${other} で 2 の辺がどうなるかを確かめ、そこから C を通る線 ? を考えてみましょう`,
      message:
        relation === DIFF
          ? `A の 2 の角 B の線の通り方から、${other} では 2 の辺のうち 1 本だけが線になります。そこから C を通る線 ? がわかります`
          : `A の 2 の角 B の線の通り方から、${other} では 2 の辺が両方とも線か両方とも × になります。` +
            (decidesOnlyWayOut(grid, state, target, changes) ? "どちらの場合も、C から外へ出る線が 1 本だけになることはないので、1 つだけ残った辺 ? には線を引けません" : "そこから C を通る線 ? がわかります"),
    };
  },
);

const zeroThree = shapeTechnique({
  id: "slither.shape-03",
  name: "0 と隣り合う 3",
  lookFor: "0 と 3 が縦か横に隣り合っているところを探してみましょう。",
  description:
    "0 と 3 が隣り合っていると、間の辺は × なので、3 の残りの 3 辺が線になります。" +
    "間の辺の両端まで来た線は、0 のまわりには進めないので、間の辺をまっすぐ延ばした 2 辺へ続きます。" +
    "3 の 0 から遠い側の 2 つの角には線が 2 本そろうので、そこから外へは線が出ません。",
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
    "盤面の辺に沿って 2 と 0 が並んでいると、2 の外周側の辺は × です。線を引くと、0 との境目の外周の点で行き止まりになってしまうためです。" +
    "0 との間の辺も × なので、2 の残りの 2 辺が線になります。" +
    "線は途切れないので、外周に沿って 2 の先へ続き、0 と 2 の境目の内側の端からも盤面の内側へ続きます。",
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
    "隅に線を通すと 0 のところで行き止まりになるためです。" +
    "すると 3 の隅のマス側の角にはほかから線が来ないので、3 は隅のマス側の辺とその両隣の辺が線になり、反対側の辺は × になります。",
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

/** How the compiled engine tells a corner's relation: both edges alike, or exactly one a line. */
const DIFF = 1;

/** What passes along corners, by the relation as the compiled engine numbers it. */
const RELATION_WORDS = ["線が 0 本か 2 本", "線が 1 本だけ"];

/**
 * What the corner at the end of a diagonal makes of `?`, where its cell rules out one of no lines
 * and two. Where a line goes on through the corner, the crosses beside it are evident, not told.
 */
function tellEndCorner(clue: number, relation: number, changes: Change[], corner = "C"): Pick<Deduction, "message" | "tellsValue"> {
  const drawn = changes.some((ch) => ch.value === LINE);
  if (relation !== DIFF && clue === 3 && drawn) return { message: "3 のマスの角は 0 本にはできないので 2 本になり、? は線になります", tellsValue: true };
  if (relation !== DIFF && clue === 1) return { message: `1 のマスの角は 2 本にはできないので 0 本になり、${drawn ? `外から ${corner} に来た線は ? へ続くしかありません` : "? には線を引けません"}` };
  return { message: "そこから ? がわかります" };
}

const tellOnlyWayOut = (corner: string) => ({ message: `どちらの場合も、${corner} から外へ出る線が 1 本だけになることはないので、1 つだけ残った辺 ? には線を引けません` });

const diagonalCorners = compiled(
  {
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
  },
  ({ grid }, { facts: [[from, to, known, relation, clue], cells, reasons], changes }, lookFor, state) => {
    const onlyWayOut = relation !== DIFF && decidesOnlyWayOut(grid, state, to, changes);
    const pointers = pointTo(lookFor, cells.map((c) => cellHighlight(c, "focus")), "枠で囲んだナナメに並んだ数字の、端の角を見てみましょう。");
    if (from === to) {
      const end = onlyWayOut ? tellOnlyWayOut("B") : tellEndCorner(clue, relation, changes, "B");
      return {
        pointers,
        reasons: [...labeled("A", [cellHighlight(cells[0])]), ...labeled("B", [vertexHighlight(from)]), ...edgeHighlights(reasons, "reason"), ...labeled("C", [cellHighlight(cells[1])])],
        guide: "A のマスの角 B を通る線が 1 本だけか、0 本か 2 本かを考えて、B でナナメに向かい合う C のマスの ? がどうなるか考えてみましょう",
        ...end,
        message:
          `A のマスの角 B では、マスの辺に${RELATION_WORDS[known]}通ります。` +
          `1 つの点に来る線は 0 本か 2 本なので、B でナナメに向かい合う C のマスの辺にも、${RELATION_WORDS[relation]}通ることになります。` +
          end.message,
      };
    }
    const end = onlyWayOut ? tellOnlyWayOut("C") : tellEndCorner(clue, relation, changes);
    return {
      pointers,
      reasons: [
        ...labeled("A", cells.map((c) => cellHighlight(c))),
        ...labeled("B", [vertexHighlight(from)]),
        ...edgeHighlights(reasons, "reason"),
        ...labeled("C", [vertexHighlight(to)]),
      ],
      guide: "角 B を通る線が 1 本だけか、0 本か 2 本かを、A の数字にナナメに伝えていき、角 C のまわりの ? がどうなるか考えてみましょう",
      ...end,
      message:
        `角 B ではマスの辺に${RELATION_WORDS[known]}通ります。` +
        `A の数字にナナメに伝えていくと、角 C ではマスの辺に${RELATION_WORDS[relation]}通ることになります。` +
        end.message,
    };
  },
);

const pocket = compiled(pocketTechnique("slither.pocket", 6), explainPocket("vertex"));

const insideOutside = compiled(
  {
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
  },
  (_problem, { facts: [[flipped, viaOutside], cells, edges] }, lookFor, state) => {
    const crossed = edges.filter((edge) => state.edges[edge] === LINE).reverse();
    const route = viaOutside ? "A のマスと盤面の外（ループの外側）を通って" : "A のマスを";
    const lines = crossed.length;
    const numbered = lines === 1 ? "1 の線" : `${listed([...crossed.keys()].map((i) => String(i + 1)))} の線`;
    const crossing = lines === 0 ? "線を 1 回もまたがないので" : `${numbered}を順にまたいで ${lines} 回、${flipped ? "奇数" : "偶数"}回なので`;
    return {
      pointers: pointTo(lookFor, cellHighlights(cells, "focus"), "枠で囲んだマスを、線と、線の通らない辺をまたぎながらたどってみましょう。"),
      reasons: [
        ...labeled("A", cellHighlights(cells, "reason")),
        ...edgeHighlights(edges, "reason").map((h) => (crossed.includes(h.index) ? { ...h, label: String(crossed.indexOf(h.index) + 1) } : h)),
      ],
      guide: `${route} ? の片側からもう片側までたどって、${lines === 0 ? "線をまたぐか" : `${numbered}をまたぐ回数を数えて、内側か外側か`}考えてみましょう`,
      message: flipped
        ? `${route} ? の片側からもう片側までたどると、${crossing}、? の両側はループの内側と外側に分かれ、間には線が通ります`
        : `${route} ? の片側からもう片側までたどると、${crossing}、? の両側はループの同じ側にあり、間には線を引けません`,
      tellsValue: flipped === 1,
    };
  },
);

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
  lastLineCorner,
  twoCorners,
  adjacentThrees,
  diagonalThrees,
  diagonalCorners,
  avoidSmallLoop,
  pocket,
  insideOutside,
];

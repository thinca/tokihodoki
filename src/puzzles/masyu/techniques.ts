import { Grid } from "../../core/grid.ts";
import { compiledTechnique, type RawDeduction } from "../../core/native.ts";
import { MasyuEngine } from "../../native/tokihodoki_engine.js";
import type { BoardState, Deduction, Highlight, Side, Technique, TechniqueExample } from "../../core/types.ts";
import { brokenWays, waysLeft } from "../center-lines.ts";
import { cellHighlights, labeled, pointTo } from "../common.ts";
import { explainPocket, pocketTechnique } from "../pockets.ts";
import { BLACK, CROSS, DIRECTION_NAMES, LINE, UNKNOWN, WHITE, engineOf, isLink, type MasyuProblem } from "./model.ts";

type MasyuTechnique = Technique<MasyuProblem>;

/**
 * An example board from rows of cells ("." none, "o" white pearl, "*" black pearl) and lines
 * already drawn, each between two cells given as [row, column].
 */
export function masyuExample(rows: string[], lines: [[number, number], [number, number]][], open: Side[], crosses: [[number, number], [number, number]][] = []): TechniqueExample<MasyuProblem> {
  const grid = new Grid(rows[0].length, rows.length);
  const pearls = rows.flatMap((row) => [...row].map((ch) => (ch === "o" ? WHITE : ch === "*" ? BLACK : 0)));
  const state: BoardState = { cells: new Array(grid.cellCount).fill(0), edges: new Array(grid.edgeCount).fill(UNKNOWN), notes: [] };
  for (let e = 0; e < grid.edgeCount; e++) if (!isLink(grid, e)) state.edges[e] = CROSS;
  const between = ([a, b]: [[number, number], [number, number]]) => grid.edgeBetween(grid.cell(...a), grid.cell(...b));
  for (const pair of lines) state.edges[between(pair)] = LINE;
  for (const pair of crosses) state.edges[between(pair)] = CROSS;
  return { problem: { grid, pearls }, state, open };
}

function edgeHighlights(edges: Iterable<number>, role: Highlight["role"]): Highlight[] {
  return [...edges].map((index) => ({ kind: "edge", index, role }));
}

/** A technique whose deductions wasm/src/masyu.rs finds. */
function compiled(
  technique: Omit<MasyuTechnique, "find">,
  explain: (problem: MasyuProblem, raw: RawDeduction, lookFor: string) => Omit<Deduction, "techniqueId" | "changes">,
): MasyuTechnique {
  return compiledTechnique(engineOf, () => MasyuEngine.techniqueIds(), technique, explain);
}

const fullCell = compiled(
  {
    id: "masyu.full-cell",
    name: "線が 2 本通ったマス",
    kind: "rule",
    lookFor: "線がすでに 2 本通っているのに、まだ × の付いていない向きがあるマスを探してみましょう。",
    description: "線は枝分かれしません。1 つのマスを通る線は 2 本だけなので、2 本通ったマスのほかの向きには線を引けません。",
    difficulty: 1,
    mergesAfterMove: true,
    madeAtOnce: true,
  },
  (_problem, { facts: [[c]] }, lookFor) => ({
    pointers: pointTo(lookFor, cellHighlights([c], "focus"), "枠で囲んだマスを通る線の本数を見てみましょう。"),
    reasons: labeled("A", cellHighlights([c], "reason")),
    guide: "A を通る線の本数を数えて、? に線を引けるか考えてみましょう",
    message: "A にはすでに線が 2 本通っているので、? に線を引くと枝分かれしてしまいます",
  }),
);

const deadEnd = compiled(
  {
    id: "masyu.dead-end",
    name: "行き止まり",
    kind: "rule",
    lookFor: "線の端で、進める向きが 1 つしか残っていないマスを探してみましょう。",
    description:
      "線は途切れず、1 つの輪っかになります。線の端のマスから進める向きが 1 つしかなければ、そこへ線を延ばします。線の通らないマスから出られる向きが 1 つしかなければ、そこを線は通れません。",
    difficulty: 1,
    mergesAfterMove: true,
    onlyTowardKeyChange: true,
  },
  (_problem, { facts: [[c]], changes: [{ value }] }, lookFor) =>
    value === LINE
      ? {
          pointers: pointTo(lookFor, cellHighlights([c], "focus"), "枠で囲んだ線の端から、進める向きを数えてみましょう。"),
          reasons: labeled("A", cellHighlights([c], "reason")),
          guide: "線の端 A から進める向きを数えて、? がどうなるか考えてみましょう",
          message: "線は途切れないので、A から先へ延ばさなければなりません。進める向きは ? しか残っていません",
        }
      : {
          pointers: pointTo(lookFor, cellHighlights([c], "focus"), "枠で囲んだマスから、線が出られる向きを数えてみましょう。"),
          reasons: labeled("A", cellHighlights([c], "reason")),
          guide: "A に線が入ったとき、出られる向きがあるか考えて、? がどうなるか考えてみましょう",
          message: "A に ? から線が入っても、ほかに出られる向きがないので行き止まりになります",
        },
);

const noSmallLoop = compiled(
  {
    id: "masyu.no-small-loop",
    name: "小さな輪っかを作らない",
    kind: "rule",
    lookFor: "線の両端が隣り合っていて、つなぐと輪っかが閉じてしまう場所を探してみましょう。",
    description: "線は 1 つの輪っかになります。ほかに線や丸が残っているのに線の両端をつなぐと、それだけで輪っかが閉じてしまうので、つなげません。",
    difficulty: 2,
  },
  (_problem, { facts: [cells, links] }, lookFor) => ({
    pointers: pointTo(lookFor, cellHighlights(cells, "focus"), "枠で囲んだ線の両端を見てみましょう。"),
    reasons: labeled("A", edgeHighlights(links, "reason")),
    guide: "A の線の両端をつなぐ ? に線を引くとどうなるか考えてみましょう",
    message: "? に線を引くと A の線が輪っかになって閉じますが、ほかにも線や丸が残っているので、1 つの輪っかになりません",
  }),
);

const AXIS_NAMES = ["上下", "左右"];

const whitePearl = compiled(
  {
    id: "masyu.white",
    name: "白丸はまっすぐ通る",
    kind: "rule",
    lookFor: "線の通る向きが決まる白丸を探してみましょう。",
    description:
      "白丸では線がまっすぐ通り抜け、その前後のマスの少なくとも一方で曲がります。上下と左右のうち、通れない向きがあれば、もう一方の向きに通ります。",
    difficulty: 1,
  },
  (_problem, { facts: [[c, blocked, why, entered]] }, lookFor) => {
    const name = AXIS_NAMES[blocked];
    return {
      pointers: pointTo(lookFor, cellHighlights([c], "focus"), "枠で囲んだ白丸を、線がどの向きに通れるか見てみましょう。"),
      reasons: labeled("A", cellHighlights([c], "reason")),
      guide: `A の白丸を線が${name}に通れるか考えて、? がどうなるか考えてみましょう`,
      message: `A の白丸は線がまっすぐ通り抜けます。${whyNotThrough(why, entered, name)}ので、${AXIS_NAMES[1 - blocked]}に通ります`,
    };
  },
);

/** Why a white pearl cannot be passed along the axis, as wasm/src/masyu.rs tells it. */
function whyNotThrough(why: number, entered: number, name: string): string {
  if (why === 0) return `線が${DIRECTION_NAMES[entered]}から入っている`;
  if (why === 1) return `${name}の片側が盤面の端な`;
  if (why === 2) return `${name}の片側には線を引けない`;
  return `${name}に通ると、前後のどちらでも線が曲がれない`;
}

const whiteTurn = compiled(
  {
    id: "masyu.white-turn",
    name: "白丸の前後で曲がる",
    kind: "rule",
    lookFor: "線が通り抜けた白丸で、前後の片側がまっすぐ続いているものを探してみましょう。",
    description: "白丸を通り抜けた線は、前後のマスの少なくとも一方で曲がります。片側でまっすぐ続いていれば、反対側のマスで曲がります。",
    difficulty: 2,
  },
  (_problem, { facts: [[c, ahead]] }, lookFor) => ({
    pointers: pointTo(lookFor, cellHighlights([c], "focus"), "枠で囲んだ白丸の前後で、線がどう進むか見てみましょう。"),
    reasons: [...labeled("A", cellHighlights([c], "reason")), ...labeled("B", cellHighlights([ahead], "reason"))],
    guide: "B での線の進み方を見て、A の白丸の前後で線が曲がるのはどちらか、? がどうなるか考えてみましょう",
    message: "A の白丸を通る線は、前後の少なくとも一方で曲がります。B ではまっすぐ進んでいるので、反対側で曲がり、? へはまっすぐ進めません",
  }),
);

const blackPearl = compiled(
  {
    id: "masyu.black",
    name: "黒丸で曲がり 2 マス進む",
    kind: "rule",
    lookFor: "線の出る向きが決まる黒丸を探してみましょう。",
    description:
      "黒丸では線が直角に曲がり、出ていく 2 本の線はどちらも隣のマスまでまっすぐ進みます。ある向きに 2 マスまっすぐ進めなければ、線はその反対の向きに出ます。線が出た向きでは、隣のマスでもまっすぐ進みます。",
    difficulty: 2,
  },
  (_problem, { facts: [[c], told] }, lookFor) => {
    const why = told.length > 0 ? `${told.map((s) => DIRECTION_NAMES[s]).join("と")}へは 2 マスまっすぐ進めないので、その反対へ線が出ます。` : "";
    return {
      pointers: pointTo(lookFor, cellHighlights([c], "focus"), "枠で囲んだ黒丸から、線がどの向きに出られるか見てみましょう。"),
      reasons: labeled("A", cellHighlights([c], "reason")),
      guide: "A の黒丸から 2 マスまっすぐ進める向きを探して、? がどうなるか考えてみましょう",
      message: `A の黒丸では線が曲がり、出た線は 2 マスまっすぐ進みます。${why}`.replace(/。$/, ""),
    };
  },
);

const threeWhites = compiled(
  {
    id: "masyu.three-whites",
    name: "白丸が 3 つ並ぶ",
    kind: "pattern",
    lookFor: "白丸が縦か横に 3 つ以上並んでいるところを探してみましょう。",
    description:
      "白丸が 3 つ以上まっすぐ並んでいると、並びに沿って線を通すことはできません。真ん中の白丸の前後がどちらもまっすぐになってしまうからです。どの白丸も、並びと直角の向きに線が通ります。",
    example: () => masyuExample([".....", ".....", ".ooo.", ".....", "....."], [], ["top", "bottom", "left", "right"]),
    source: { title: "ニコリ「ましゅ」の解き方", url: "https://www.nikoli.co.jp/ja/puzzles/masyu/" },
    difficulty: 2,
  },
  (_problem, { facts: [[axis], run] }, lookFor) => {
    const name = AXIS_NAMES[axis];
    const crossName = AXIS_NAMES[1 - axis];
    return {
      pointers: pointTo(lookFor, cellHighlights(run, "focus"), "枠で囲んだ白丸の並びを見てみましょう。"),
      reasons: labeled("A", cellHighlights(run, "reason")),
      guide: `${name}に並んだ白丸 A を、並びに沿って線が通れるか考えて、? がどうなるか考えてみましょう`,
      message: `${name}に並んだ白丸 A に並びに沿って線を通すと、真ん中の白丸の前後がどちらもまっすぐになってしまいます。どの白丸も、線は${crossName}に通り抜けます`,
    };
  },
);

const twoBlacks = compiled(
  {
    id: "masyu.two-blacks",
    name: "黒丸が隣り合う",
    kind: "pattern",
    lookFor: "黒丸が縦か横に隣り合っているところを探してみましょう。",
    description:
      "黒丸から出た線は隣のマスでまっすぐ進むので、隣の黒丸へ向かって線を出すと、その黒丸を曲がらずに通ってしまいます。隣り合う黒丸からは、互いに反対の向きへ 2 マスずつ線が出ます。",
    example: () => masyuExample([".....", ".....", "..**.", ".....", ".....", "....."], [], ["top", "bottom", "left", "right"]),
    source: { title: "ニコリ「ましゅ」の解き方", url: "https://www.nikoli.co.jp/ja/puzzles/masyu/" },
    difficulty: 2,
  },
  (_problem, { facts: [pair] }, lookFor) => ({
    pointers: pointTo(lookFor, cellHighlights(pair, "focus"), "枠で囲んだ 2 つの黒丸を見てみましょう。"),
    reasons: labeled("A", cellHighlights(pair, "reason")),
    guide: "隣り合う黒丸 A から、互いの方へ線を出せるか考えて、? がどうなるか考えてみましょう",
    message: "A の黒丸の一方から他方へ線を出すと、出た線が隣の黒丸を曲がらずに通ってしまいます。どちらの黒丸からも、互いに反対の向きへ 2 マス線が出ます",
  }),
);

const pocket = compiled(pocketTechnique("masyu.pocket", 3), explainPocket("cell"));

/** What a way through a pearl makes happen, told in a case, in the order of the rules numbered by the compiled engine. */
const WAY_MESSAGES = [
  "線が枝分かれしてしまいます",
  "線が行き止まりになってしまいます",
  "線が通れない丸ができてしまいます",
  "白丸をまっすぐ通って前後のどちらかで曲がることが、できなくなります",
  "黒丸で曲がって 2 マスずつまっすぐ進むことが、できなくなります",
  "輪っかが閉じて、ほかの線や丸が外れてしまいます",
];

/** The rule closing the loop too early, which tells the links of the loop rather than cells. */
const CLOSED_EARLY = 5;

const pearlWays = compiled(
  {
    id: "masyu.pearl-ways",
    name: "丸の通り方を比べる",
    kind: "rule",
    lookFor: "ほかの丸や線の近くにある丸を探して、線の通り方ごとに盤面がどうなるか比べてみましょう。",
    description:
      "丸を通る線の通り方を挙げて、ルールに反するものを除きます。白丸は上下と左右の 2 通り、黒丸は曲がる向きで多くても 4 通りです。" +
      "近くの丸を通れなくしたり、線を行き止まりにしたりする通り方は使えません。残る通り方のどれでも線が通るところには、線を引けます。",
    difficulty: 4,
  },
  (problem, { facts: [[c, ways], ...broken] }, lookFor) => {
    const noun = "通り方";
    const counted = `A の${problem.pearls[c] === WHITE ? "白丸" : "黒丸"}を通る線の${noun}は ${ways} 通り`;
    return {
      pointers: pointTo(lookFor, cellHighlights([c], "focus"), "枠で囲んだ丸で、線がどう通れるか考えてみましょう。"),
      reasons: labeled("A", cellHighlights([c], "reason")),
      cases: brokenWays(broken, WAY_MESSAGES, CLOSED_EARLY),
      waysNoun: noun,
      guide: `${counted}です。それぞれルールに反しないか確かめて、? がどうなるか考えてみましょう`,
      message: `${counted}ですが、${waysLeft(ways, broken.length, noun)}`,
    };
  },
);

export const masyuTechniques: MasyuTechnique[] = [fullCell, deadEnd, whitePearl, noSmallLoop, whiteTurn, blackPearl, threeWhites, twoBlacks, pocket, pearlWays];

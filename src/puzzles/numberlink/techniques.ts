import { Grid } from "../../core/grid.ts";
import { compiledTechnique, type RawDeduction } from "../../core/native.ts";
import { NumberlinkEngine } from "../../native/tokihodoki_engine.js";
import type { BoardState, Deduction, Highlight, Side, Technique, TechniqueExample } from "../../core/types.ts";
import { CROSS, LINE, UNKNOWN, isLink } from "../center-lines.ts";
import { cellHighlights, labeled, letter, listed, pointTo } from "../common.ts";
import { endsApart, engineOf, joiningApart, type NumberlinkProblem } from "./model.ts";

type NumberlinkTechnique = Technique<NumberlinkProblem>;

/** An example board from rows of cells, "." for none or a number, with lines between cells given as [row, column]. */
export function numberlinkExample(rows: string[][], open: Side[], lines: [[number, number], [number, number]][] = []): TechniqueExample<NumberlinkProblem> {
  const grid = new Grid(rows[0].length, rows.length);
  const numbers = rows.flat().map((s) => (s === "." ? -1 : Number(s)));
  const state: BoardState = { cells: new Array(grid.cellCount).fill(0), edges: Array.from({ length: grid.edgeCount }, (_, e) => (isLink(grid, e) ? UNKNOWN : CROSS)), notes: [] };
  for (const [a, b] of lines) state.edges[grid.edgeBetween(grid.cell(...a), grid.cell(...b))] = LINE;
  return { problem: { grid, numbers }, state, open };
}

function edgeHighlights(edges: Iterable<number>, role: Highlight["role"]): Highlight[] {
  return [...edges].map((index) => ({ kind: "edge", index, role }));
}

/** A technique whose deductions wasm/src/numberlink.rs finds. */
function compiled(
  technique: Omit<NumberlinkTechnique, "find">,
  explain: (problem: NumberlinkProblem, raw: RawDeduction, lookFor: string, state: BoardState) => Omit<Deduction, "techniqueId" | "changes">,
): NumberlinkTechnique {
  return compiledTechnique(engineOf, () => NumberlinkEngine.techniqueIds(), technique, explain);
}

const fullCell = compiled(
  {
    id: "numberlink.full-cell",
    name: "線の本数が足りたマス",
    kind: "rule",
    lookFor: "線の本数がもう足りているのに、まだ × の付いていない向きがあるマスを探してみましょう。",
    description: "数字のマスからは線が 1 本、数字のないマスには線が 0 本か 2 本です。もう足りているマスのほかの向きには線を引けません。",
    difficulty: 1,
    mergesAfterMove: true,
    madeAtOnce: true,
  },
  (problem, { facts: [[c]] }, lookFor) => ({
    pointers: pointTo(lookFor, cellHighlights([c], "focus"), "枠で囲んだマスの線の本数を見てみましょう。"),
    reasons: labeled("A", cellHighlights([c], "reason")),
    guide: "A の線の本数を数えて、? に線を引けるか考えてみましょう",
    message: problem.numbers[c] !== -1 ? "A の数字からはもう線が 1 本出ているので、? には線を引けません" : "A にはもう線が 2 本通っているので、? に線を引くと枝分かれしてしまいます",
  }),
);

const oneWay = compiled(
  {
    id: "numberlink.one-way",
    name: "進める向きが 1 つ",
    kind: "rule",
    lookFor: "線の端や、線のまだ出ていない数字で、進める向きが 1 つしかないものを探してみましょう。",
    description: "線は途切れず、数字からは必ず線が出ます。線の端や線のまだ出ていない数字から進める向きが 1 つしかなければ、そこへ線を延ばします。違う数字につながる線のほうへは進めません。",
    difficulty: 1,
  },
  (problem, { facts: [[end]] }, lookFor, state) => {
    const numbered = problem.numbers[end] !== -1;
    const apart = endsApart(problem, state, end);
    const label = (i: number) => letter(i + 1);
    const joined = apart.length > 0 ? `${joiningApart(apart, label)}つながってしまうので、` : "";
    return {
      pointers: pointTo(lookFor, cellHighlights([end], "focus"), "枠で囲んだマスから、線が進める向きを数えてみましょう。"),
      reasons: [...labeled("A", cellHighlights([end], "reason")), ...apart.flatMap(({ cell }, i) => labeled(label(i), cellHighlights([cell], "reason")))],
      guide: `${apart.length > 0 ? `${listed(apart.map((_, i) => label(i)))} へ進めるかも確かめながら、` : ""}${numbered ? "数字 A" : "線の端 A"} から進める向きを数えて、? がどうなるか考えてみましょう`,
      message: numbered ? `A の数字から${joined === "" ? "" : ` ${joined}`}線を出せる向きは ? しかありません` : `線は途切れないので、A から先へ延ばさなければなりません。${joined}進める向きは ? しか残っていません`,
    };
  },
);

const unused = compiled(
  {
    id: "numberlink.unused",
    name: "線が通れないマス",
    kind: "rule",
    lookFor: "線を出し入れできる向きが 1 つ以下しかない、数字のないマスを探してみましょう。",
    description: "数字のないマスを通る線は、2 方向へ出ていきます。出し入れできる向きが 1 つ以下しかないマスには線が通れないので、そのマスへの線は引けません。",
    difficulty: 1,
  },
  (_problem, { facts: [[c]] }, lookFor) => ({
    pointers: pointTo(lookFor, cellHighlights([c], "focus"), "枠で囲んだマスに、線を出し入れできる向きを数えてみましょう。"),
    reasons: labeled("A", cellHighlights([c], "reason")),
    guide: "A に線を通すとき、出し入れできる向きがいくつあるか考えて、? がどうなるか考えてみましょう",
    message: "A には線を出し入れできる向きが 1 つ以下しかないので、線が通れません。? には線を引けません",
  }),
);

const differentNumbers = compiled(
  {
    id: "numberlink.different-numbers",
    name: "違う数字をつながない",
    kind: "rule",
    lookFor: "違う数字につながる線の端どうしが隣り合っているところを探してみましょう。",
    description: "線は同じ数字どうしを結びます。違う数字につながる線の端どうしをつなぐと、違う数字が結ばれてしまうので、つなげません。",
    difficulty: 2,
  },
  (_problem, { facts: [ends, own, other] }, lookFor) => ({
    pointers: pointTo(lookFor, cellHighlights(ends, "focus"), "枠で囲んだ 2 つの線の端が、どの数字につながっているか見てみましょう。"),
    reasons: [...labeled("A", cellHighlights(own, "reason")), ...labeled("B", cellHighlights(other, "reason"))],
    guide: "? でつながる 2 本の線が、それぞれ A と B のどちらの数字につながっているか考えてみましょう",
    message: "? に線を引くと、A の数字と B の数字が結ばれてしまいます",
  }),
);

const noLoop = compiled(
  {
    id: "numberlink.no-loop",
    name: "輪っかを作らない",
    kind: "rule",
    lookFor: "線の両端が隣り合っていて、つなぐと輪っかになってしまう場所を探してみましょう。",
    description: "線は数字どうしを結ぶもので、輪っかにはなりません。線の両端をつなぐと輪っかになるので、つなげません。",
    difficulty: 2,
  },
  (_problem, { facts: [cells, links] }, lookFor) => ({
    pointers: pointTo(lookFor, cellHighlights(cells, "focus"), "枠で囲んだ線の両端を見てみましょう。"),
    reasons: labeled("A", edgeHighlights(links, "reason")),
    guide: "A の線の両端をつなぐ ? に線を引くとどうなるか考えてみましょう",
    message: "? に線を引くと、A の線が数字につながらない輪っかになってしまいます",
  }),
);

const keepWay = compiled(
  {
    id: "numberlink.keep-way",
    name: "同じ数字への道を残す",
    kind: "rule",
    lookFor: "同じ数字へ向かう道が狭くなっているところを探してみましょう。",
    description:
      "同じ数字どうしは必ず線で結ばれるので、その間の道をふさぐ線は引けません。逆に、そこを通らなければ同じ数字へ行けない場所には、必ず線が通ります。",
    difficulty: 3,
    onlyTowardKeyChange: true,
  },
  (problem, { facts: [own, partners, room], changes: [{ value }] }, lookFor) => {
    const [from, to] = [own, partners].map((cells) => problem.numbers[cells[0]]);
    const told = (number: number) => (number < 0 ? "数字" : ` ${number} `);
    const reached = [...cellHighlights(room, "room"), ...labeled("A", cellHighlights(own, "reason")), ...labeled("B", cellHighlights(partners, "reason"))];
    return {
      pointers: pointTo(lookFor, cellHighlights([...own, ...partners], "focus"), `枠で囲んだ${from === to ? told(from) : "数字"}どうしを結ぶ道を考えてみましょう。`),
      reasons: reached,
      guide: `${value === LINE ? "? を通らずに " : "? に線を引いても、"}A から B まで線を延ばせるか考えてみましょう`,
      message: `${value === LINE ? "? を通らないと" : "? に線を引くと"}、A の${told(from)}から線を延ばせるのは水色のマスまでになり、B の${told(to)}に届きません`,
    };
  },
);

export const numberlinkTechniques: NumberlinkTechnique[] = [fullCell, oneWay, unused, differentNumbers, noLoop, keepWay];

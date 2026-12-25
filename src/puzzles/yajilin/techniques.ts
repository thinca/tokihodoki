import { Grid } from "../../core/grid.ts";
import { compiledTechnique, type RawDeduction } from "../../core/native.ts";
import { YajilinEngine } from "../../native/tokihodoki_engine.js";
import type { BoardState, Deduction, Highlight, Side, Technique, TechniqueExample } from "../../core/types.ts";
import { CROSS, LINE, UNKNOWN as OPEN, brokenWays, isLink, waysLeft } from "../center-lines.ts";
import { cellHighlights, labeled, pointTo } from "../common.ts";
import { explainPocket, pocketTechnique } from "../pockets.ts";
import { BLACK, UNKNOWN, WHITE, engineOf, type Clue, type YajilinProblem } from "./model.ts";

type YajilinTechnique = Technique<YajilinProblem>;

const ARROWS = ["↑", "↓", "←", "→"];

/**
 * An example board from rows of cells: "." open, "#" black, "o" marked white, and a clue as its
 * arrow ("^", "v", "<", ">") followed by its count, as "^1".
 */
export function yajilinExample(rows: string[][], open: Side[], lines: [[number, number], [number, number]][] = []): TechniqueExample<YajilinProblem> {
  const grid = new Grid(rows[0].length, rows.length);
  const flat = rows.flat();
  const clues = flat.map((s): Clue | null => (/^[\^v<>]\d$/.test(s) ? { direction: "^v<>".indexOf(s[0]), count: Number(s[1]) } : null));
  const state: BoardState = {
    cells: flat.map((s) => (s === "#" ? BLACK : s === "o" ? WHITE : UNKNOWN)),
    edges: Array.from({ length: grid.edgeCount }, (_, e) => (!isLink(grid, e) || grid.edgeCells[e].some((c) => clues[c] !== null) ? CROSS : OPEN)),
    notes: [],
  };
  for (const [a, b] of lines) state.edges[grid.edgeBetween(grid.cell(...a), grid.cell(...b))] = LINE;
  return { problem: { grid, clues }, state, open };
}

function edgeHighlights(edges: Iterable<number>, role: Highlight["role"]): Highlight[] {
  return [...edges].map((index) => ({ kind: "edge", index, role }));
}

/** A technique whose deductions wasm/src/yajilin.rs finds. */
function compiled(
  technique: Omit<YajilinTechnique, "find">,
  explain: (problem: YajilinProblem, raw: RawDeduction, lookFor: string) => Omit<Deduction, "techniqueId" | "changes">,
): YajilinTechnique {
  return compiledTechnique(engineOf, () => YajilinEngine.techniqueIds(), technique, explain);
}

const blackAround = compiled(
  {
    id: "yajilin.black-around",
    name: "黒マスの隣",
    kind: "rule",
    lookFor: "黒マスの隣で、まだ決まっていないマスを探してみましょう。",
    description: "黒マスは隣り合いません。黒マスの隣のマスは黒マスでないので、線が通ります。",
    difficulty: 1,
    mergesAfterMove: true,
    madeAtOnce: true,
  },
  (_problem, { facts: [[c]] }, lookFor) => ({
    pointers: pointTo(lookFor, cellHighlights([c], "focus"), "枠で囲んだ黒マスの隣を見てみましょう。"),
    reasons: labeled("A", cellHighlights([c], "reason")),
    guide: "黒マス A の隣の ? が黒マスになれるか考えてみましょう",
    message: "A は黒マスなので、隣の ? は黒マスにできず、線が通ります",
    tellsValue: true,
  }),
);

const fullCell = compiled(
  {
    id: "yajilin.full-cell",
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

const twoWays = compiled(
  {
    id: "yajilin.two-ways",
    name: "線の通り道",
    kind: "rule",
    lookFor: "線が通るマスで、線を延ばせる向きが残り少ないものを探してみましょう。",
    description:
      "黒マスでも数字でもないマスには、線が通ります。線が通るマスで線を出し入れできる向きが 2 つしかなければ、その 2 つに線を引きます。",
    difficulty: 1,
    mergesAfterMove: true,
  },
  (_problem, { facts: [[c, degree]] }, lookFor) => ({
    pointers: pointTo(lookFor, cellHighlights([c], "focus"), "枠で囲んだマスから、線を延ばせる向きを数えてみましょう。"),
    reasons: labeled("A", cellHighlights([c], "reason")),
    guide: "線が通る A から、線を出し入れできる向きを数えて、? がどうなるか考えてみましょう",
    message: degree === 1 ? "A から延びる線は、? へ進むしかありません" : "A には線が通りますが、線を出し入れできる向きは 2 つしかないので、? に線が通ります",
    tellsValue: true,
  }),
);

const noRoom = compiled(
  {
    id: "yajilin.no-room",
    name: "線が通れないマスは黒",
    kind: "rule",
    lookFor: "線を出し入れできる向きが 1 つ以下しかないマスを探してみましょう。",
    description: "黒マスでも数字でもないマスには線が通り、線は 2 方向へ出ていきます。出し入れできる向きが 1 つ以下しかないマスには線が通れないので、黒マスになります。",
    difficulty: 1,
  },
  (_problem, { facts: [[c, open]] }, lookFor) => ({
    pointers: pointTo(lookFor, cellHighlights([c], "focus"), "枠で囲んだマスに、線を出し入れできる向きを数えてみましょう。"),
    reasons: [],
    guide: "? に線を通すとき、出し入れできる向きがいくつあるか考えてみましょう",
    message: open === 0 ? "? には線を出し入れできる向きがないので、線が通れません" : "? には線を出し入れできる向きが 1 つしかないので、線が通れません",
  }),
);

const arrowCount = compiled(
  {
    id: "yajilin.arrow",
    name: "矢印の数字",
    kind: "rule",
    lookFor: "矢印の先の黒マスの数が決まりそうな数字を探してみましょう。",
    description:
      "数字は、矢印の向きにある黒マスの数です。矢印の先にもう数字の数だけ黒マスがあれば、残りのマスは黒マスではありません。黒マスは隣り合わないので、置ける場所が足りなければ置き場所が決まります。",
    difficulty: 2,
  },
  (problem, { facts: [[c]], changes: [{ value }] }, lookFor) => {
    const clue = problem.clues[c]!;
    const label = `${ARROWS[clue.direction]}${clue.count}`;
    const pointers = pointTo(lookFor, cellHighlights([c], "focus"), `枠で囲んだ ${label} の矢印の先を見てみましょう。`);
    const reasons = labeled("A", cellHighlights([c], "reason"));
    if (value === WHITE) {
      return {
        pointers,
        reasons,
        guide: `A の ${label} の矢印の先にある黒マスを数えて、? が黒マスになれるか考えてみましょう`,
        message: clue.count === 0 ? "A の数字は 0 なので、矢印の先の ? は黒マスではありません" : `A の矢印の先にはもう黒マスが ${clue.count} 個あるので、? は黒マスではありません`,
      };
    }
    return {
      pointers,
      reasons,
      guide: `A の ${label} の矢印の先に、隣り合わないように黒マスを ${clue.count} 個置ける場所を探して、? がどうなるか考えてみましょう`,
      message: `A の矢印の先に、隣り合わないように黒マスを ${clue.count} 個置くには、? を黒マスにするしかありません`,
      tellsValue: true,
    };
  },
);

const noSmallLoop = compiled(
  {
    id: "yajilin.no-small-loop",
    name: "小さな輪っかを作らない",
    kind: "rule",
    lookFor: "線の両端が隣り合っていて、つなぐと輪っかが閉じてしまう場所を探してみましょう。",
    description: "線は 1 つの輪っかになります。ほかにも線の通るマスが残っているのに線の両端をつなぐと、それだけで輪っかが閉じてしまうので、つなげません。",
    difficulty: 2,
  },
  (_problem, { facts: [cells, links, others] }, lookFor) => ({
    pointers: pointTo(lookFor, cellHighlights(cells, "focus"), "枠で囲んだ線の両端を見てみましょう。"),
    reasons: [...labeled("A", edgeHighlights(links, "reason")), ...labeled("B", cellHighlights(others, "reason"))],
    guide: "A の線の両端をつなぐ ? に線を引くとどうなるか、B を見ながら考えてみましょう",
    message: "? に線を引くと A の線が輪っかになって閉じ、線の通る B が輪っかから外れてしまいます",
  }),
);

const blackBlocks = compiled(
  {
    id: "yajilin.black-blocks",
    name: "黒マスにすると隣が行き止まり",
    kind: "rule",
    lookFor: "数字や黒マスに囲まれて、線を出し入れできる向きが少ないマスの隣を見てみましょう。",
    description:
      "黒マスは隣り合わないので、あるマスを黒マスにすると、その隣のマスには線が通ります。そのとき隣のマスで線を出し入れできる向きが 2 つ残らないなら、もとのマスは黒マスにできません。",
    difficulty: 2,
  },
  (_problem, { facts: [[, beside, ways]] }, lookFor) => ({
    pointers: pointTo(lookFor, cellHighlights([beside], "focus"), "枠で囲んだマスに線を通すとき、出し入れできる向きを数えてみましょう。"),
    reasons: labeled("A", cellHighlights([beside], "reason")),
    guide: "? を黒マスにしたとき、隣の A に線を通せるか考えてみましょう",
    message: `? を黒マスにすると、隣の A は黒マスにできないので線が通りますが、線を出し入れできる向きが${ways === 0 ? "なくなって" : " 1 つだけになって"}しまいます`,
  }),
);

const arrowLink = compiled(
  {
    id: "yajilin.arrow-link",
    name: "矢印の先の 2 マスのどちらかが黒",
    kind: "rule",
    lookFor: "矢印の先に黒マスを置く余裕があまりない数字を探してみましょう。",
    description:
      "矢印の先で隣り合う 2 マスがどちらも黒マスでないと、数字の数だけ黒マスを置けなくなることがあります。そのときは 2 マスのどちらかが黒マスになるので、2 マスの間に線は引けません。",
    difficulty: 3,
  },
  (problem, { facts: [[c]], changes }, lookFor) => {
    const clue = problem.clues[c]!;
    const label = `${ARROWS[clue.direction]}${clue.count}`;
    const drawn = changes.length === 1 ? "? に線を引くと" : `? の${changes.length === 2 ? "どちら" : "どれ"}に線を引いても`;
    return {
      pointers: pointTo(lookFor, cellHighlights([c], "focus"), `枠で囲んだ ${label} の矢印の先を見てみましょう。`),
      reasons: labeled("A", cellHighlights([c], "reason")),
      guide: `? に線を引いたとき、A の ${label} の矢印の先に、隣り合わないように黒マスを ${clue.count} 個置けるか考えてみましょう`,
      message: `${drawn}、その両側の 2 マスはどちらも黒マスにできず、A の矢印の先に黒マスを ${clue.count} 個置けなくなってしまいます`,
    };
  },
);

const pocket = compiled(pocketTechnique("yajilin.pocket", 3), explainPocket("cell"));

/** What a way through a cell makes happen, told in a case, in the order of the rules numbered by the compiled engine. */
const WAY_MESSAGES = [
  "黒マスが隣り合ってしまいます",
  "矢印の先の黒マスが数字より多くなってしまいます",
  "矢印の先に、数字の数だけ黒マスを置けなくなります",
  "線が枝分かれしてしまいます",
  "線が通るはずのマスで、線が行き止まりになってしまいます",
  "線も通らず、黒マスにもできないマスができてしまいます",
  "輪っかが閉じて、線の通るほかのマスが外れてしまいます",
];

/** The rule closing the loop too early, which tells the links of the loop rather than cells. */
const CLOSED_EARLY = 6;

const passingWays = compiled(
  {
    id: "yajilin.passing-ways",
    name: "線の進み方を比べる",
    kind: "rule",
    lookFor: "線が通ると決まっていて、進み方が 2〜3 通りに絞られているマスを探して、進み方ごとに盤面がどうなるか比べてみましょう。",
    description:
      "線が通るマスでの線の進み方を挙げて、ルールに反するものを除きます。" +
      "隣のマスが行き止まりになる進み方や、矢印の先に置ける黒マスが足りなくなる進み方は使えません。" +
      "残る進み方のどれでも線が通るところには、線を引けます。",
    difficulty: 4,
  },
  (_problem, { facts: [[c, degree, ways], ...broken] }, lookFor) => {
    const noun = "進み方";
    const counted = degree === 1 ? `A まで来た線の${noun}は ${ways} 通り` : `A には線が通り、その${noun}は ${ways} 通り`;
    return {
      pointers: pointTo(lookFor, cellHighlights([c], "focus"), "枠で囲んだマスで、線がどう進めるか考えてみましょう。"),
      reasons: labeled("A", cellHighlights([c], "reason")),
      cases: brokenWays(broken, WAY_MESSAGES, CLOSED_EARLY),
      waysNoun: noun,
      guide: `${counted}です。それぞれルールに反しないか確かめて、? がどうなるか考えてみましょう`,
      message: `${counted}ですが、${waysLeft(ways, broken.length, noun)}`,
    };
  },
);

export const yajilinTechniques: YajilinTechnique[] = [blackAround, fullCell, twoWays, noRoom, arrowCount, noSmallLoop, blackBlocks, arrowLink, pocket, passingWays];

import { Grid } from "../../core/grid.ts";
import { compiledTechnique, type RawDeduction } from "../../core/native.ts";
import type { Change, Deduction, Side, Technique, TechniqueExample, TechniqueSource } from "../../core/types.ts";
import { NurikabeEngine } from "../../native/tokihodoki_engine.js";
import { cellHighlights, labeled, listed, pointTo } from "../common.ts";
import { BLACK, UNKNOWN, WHITE, engineOf, type NurikabeProblem } from "./model.ts";

type NurikabeTechnique = Technique<NurikabeProblem>;

const NIKOLI_NURIKABE: TechniqueSource = {
  title: "ニコリ「ぬりかべ」旧公式ページ",
  url: "https://web.archive.org/web/20120526192447/http://nikoli.co.jp/ja/puzzles/nurikabe.html",
};

const HAMSTER_NURIKABE: TechniqueSource = {
  title: "ハムスター「ニコリの数独＋2 第一集」ぬりかべのコツ",
  url: "https://www.hamster.co.jp/nikoli/first_collection/puzzle_nurikabe.htm",
};

const WIKI_NURIKABE: TechniqueSource = {
  title: "ペンシルパズル Wiki「解き方(ぬりかべ)」",
  url: "https://seesaawiki.jp/pencilpuzzle/d/%B2%F2%A4%AD%CA%FD%28%A4%CC%A4%EA%A4%AB%A4%D9%29",
};

/** An example board from rows of clues ("." for none). */
function nurikabeExample(rows: string[], open: Side[]): TechniqueExample<NurikabeProblem> {
  const grid = new Grid(rows[0].length, rows.length);
  const clues = rows.flatMap((row) => [...row].map((ch) => (ch === "." ? -1 : Number(ch))));
  return { problem: { grid, clues }, state: { cells: clues.map((clue) => (clue === -1 ? UNKNOWN : WHITE)), edges: [], notes: [] }, open };
}

function setAll(cells: Iterable<number>, value: number): Change[] {
  return [...cells].map((index) => ({ layer: "cells", index, value }));
}

/** A technique whose deductions wasm/src/nurikabe.rs finds. */
function compiled(
  technique: Omit<NurikabeTechnique, "find">,
  explain: (problem: NurikabeProblem, raw: RawDeduction, lookFor: string) => Omit<Deduction, "techniqueId" | "changes">,
): NurikabeTechnique {
  return compiledTechnique(engineOf, () => NurikabeEngine.techniqueIds(), technique, explain);
}

const one = compiled(
  {
    id: "nurikabe.one",
    name: "1 のまわり",
    kind: "pattern",
    lookFor: "1 が書かれたマスを探してみましょう。",
    description: "最初に探したい定石です。1 のシマはそのマスだけで完成しています。上下左右のマスはすべて黒マスになります。",
    example: () => nurikabeExample(["...", ".1.", "..."], ["top", "bottom", "left", "right"]),
    source: NIKOLI_NURIKABE,
    difficulty: 1,
  },
  (_problem, { facts: [[c]] }, lookFor) => ({
    pointers: pointTo(lookFor, cellHighlights([c], "focus"), "枠で囲んだ 1 のまわりを見てみましょう。"),
    reasons: labeled("A", cellHighlights([c], "reason")),
    guide: "A の 1 のシマが、まわりの ? まで広がれるか考えてみましょう",
    message: "A の 1 のシマは A の 1 マスだけで完成しているので、まわりの ? は白マスにできません",
  }),
);

const letters = (n: number) => listed(Array.from({ length: n }, (_, i) => String.fromCharCode(65 + i)));

const separate = compiled(
  {
    id: "nurikabe.separate",
    name: "違うシマとシマのあいだ",
    kind: "rule",
    lookFor: "違う数字のシマどうしが、1 マスをはさんで近づいているところを探してみましょう。",
    description: "数字を含む 2 つのシマの両方に接しているマスを白マスにすると、シマがつながってしまいます。そのマスは黒マスです。",
    source: HAMSTER_NURIKABE,
    difficulty: 2,
  },
  (_problem, { facts: islands, changes: [cell] }, lookFor) => ({
    pointers: pointTo(lookFor, cellHighlights([cell.index], "focus"), "枠で囲んだマスが、どのシマに接しているか見てみましょう。"),
    reasons: islands.flatMap((cells, i) => labeled(String.fromCharCode(65 + i), cellHighlights(cells, "reason"))),
    guide: `? を白マスにすると、${letters(islands.length)} のシマがどうなるか考えてみましょう`,
    message: `? は ${letters(islands.length)} のシマの${islands.length === 2 ? "両方に" : "どれにも"}接しているので、白マスにすると ${islands.length} つのシマがつながってしまいます`,
  }),
);

/** Two clues placed so that some cells touch both of them. */
function cluePair(id: string, name: string, lookFor: string, description: string, example: string[]): NurikabeTechnique {
  return compiled(
    { id, name, kind: "pattern", lookFor, description, example: () => nurikabeExample(example, ["top", "bottom", "left", "right"]), source: WIKI_NURIKABE, difficulty: 1 },
    (_problem, { facts: [[a, b]] }, look) => ({
      pointers: pointTo(look, cellHighlights([a, b], "focus"), "枠で囲んだ 2 つの数字の間のマスを見てみましょう。"),
      reasons: labeled("A", cellHighlights([a, b], "reason")),
      guide: "? を白マスにすると、A の 2 つの数字のシマがどうなるか考えてみましょう",
      message: "? は A の 2 つの数字の両方に接しているので、白マスにすると 2 つのシマがつながってしまいます",
    }),
  );
}

const diagonalClues = cluePair(
  "nurikabe.diagonal-clues",
  "ナナメに隣り合う数字",
  "ナナメに隣り合っている 2 つの数字を探してみましょう。",
  "数字がナナメに隣り合っていると、両方の数字に接する 2 マスは黒マスです。白マスにすると 2 つのシマがつながってしまいます。",
  ["....", ".2..", "..3.", "...."],
);

const skippedClues = cluePair(
  "nurikabe.skipped-clues",
  "1 マス飛ばしの数字",
  "1 マスあけて縦か横に並んでいる 2 つの数字を探してみましょう。",
  "縦か横に 1 マスあけて数字が並んでいると、間のマスは黒マスです。白マスにすると 2 つのシマがつながってしまいます。",
  [".....", ".2.3.", "....."],
);

const islandComplete = compiled(
  {
    id: "nurikabe.island-complete",
    name: "完成したシマを囲む",
    kind: "rule",
    lookFor: "数字と同じ大きさになったシマを探してみましょう。",
    description: "数字と同じ大きさになったシマはもう広がりません。まわりのマスはすべて黒マスです。",
    difficulty: 2,
  },
  (_problem, { facts: [[size], cells] }, lookFor) => ({
    pointers: pointTo(lookFor, cellHighlights(cells, "focus"), "枠で囲んだシマの大きさを、数字と比べてみましょう。"),
    reasons: labeled("A", cellHighlights(cells, "reason")),
    guide: `A のシマの大きさを ${size} と比べて、まわりの ? を白マスにできるか考えてみましょう`,
    message: `A のシマは ${size} マスで完成しているので、まわりの ? は白マスにできません`,
  }),
);

const pool = compiled(
  {
    id: "nurikabe.pool",
    name: "2×2 の黒を避ける",
    kind: "rule",
    lookFor: "黒マスが 2×2 のかたまりになりかけているところを探してみましょう。",
    description: "黒マスは 2×2 のかたまりになりません。L 字に 3 マスが黒マスなら、残りの 1 マスは白マスです。",
    source: HAMSTER_NURIKABE,
    difficulty: 3,
  },
  (_problem, { facts: [blacks] }, lookFor) => ({
    pointers: pointTo(lookFor, cellHighlights(blacks, "focus"), "枠で囲んだ黒マスのかたまりを見てみましょう。"),
    reasons: labeled("A", cellHighlights(blacks, "reason")),
    guide: "? を黒マスにすると、A の黒マスと合わせてどんな形になるか考えてみましょう",
    message: "? を黒マスにすると、A と合わせて 2×2 の黒マスのかたまりができてしまいます",
  }),
);

const islandExit = compiled(
  {
    id: "nurikabe.island-exit",
    name: "シマの出口が 1 つ",
    kind: "rule",
    lookFor: "まだ大きさが足りないのに、広がれる方向が限られているシマを探してみましょう。",
    description:
      "まだ大きさが足りないシマ（または数字につながっていない白マス）の広がる先が 1 マスしかなければ、そのマスは白マスです。",
    difficulty: 4,
  },
  (_problem, { facts: [[orphan, need], cells] }, lookFor) => ({
    pointers: pointTo(lookFor, cellHighlights(cells, "focus"), "枠で囲んだ白マスが広がれる方向を探してみましょう。"),
    reasons: labeled("A", cellHighlights(cells, "reason")),
    guide: orphan
      ? "A の白マスがどこかのシマにつながるには、? のほかに広がれる先があるか考えてみましょう"
      : `A のシマはあと ${need} マス必要です。A が ? のほかに広がれる先があるか考えてみましょう`,
    message: orphan ? "A の白マスは数字のあるシマにつながる必要があり、行き先は ? しかありません" : `A のシマはあと ${need} マス必要で、広がれるのは ? だけです`,
  }),
);

const wallExit = compiled(
  {
    id: "nurikabe.wall-exit",
    name: "黒マスの出口が 1 つ",
    kind: "rule",
    lookFor: "ほかの黒マスへつながる道が限られている、黒マスのかたまりを探してみましょう。",
    description: "黒マスはすべてつながります。ほかの黒マスとつながるための出口が 1 マスしかなければ、そのマスは黒マスです。",
    difficulty: 4,
  },
  (_problem, { facts: [, cells] }, lookFor) => ({
    pointers: pointTo(lookFor, cellHighlights(cells, "focus"), "枠で囲んだ黒マスのかたまりが、ほかの黒マスへつながる道を探してみましょう。"),
    reasons: labeled("A", cellHighlights(cells, "reason")),
    guide: "A の黒マスのかたまりが、ほかの黒マスとつながるための出口が ? のほかにあるか考えてみましょう",
    message: "A の黒マスのかたまりがほかの黒マスとつながるには、? を通るしかありません",
  }),
);

const unreachable = compiled(
  {
    id: "nurikabe.unreachable",
    name: "どのシマも届かないマス",
    kind: "rule",
    lookFor: "どの数字からも遠く離れたマスを探してみましょう。",
    description:
      "どの数字のシマからも、大きさの範囲内でたどり着けないマスは白マスになれないので、黒マスです。" +
      "ほかの数字のシマに接するマスは、通ると 2 つのシマがつながってしまうので、道の途中には使えません。",
    difficulty: 5,
  },
  (_problem, { facts: [[kind, budget, distance], cells], changes: [cell] }, lookFor) => {
    const pointers = pointTo(lookFor, cellHighlights([cell.index], "focus"), "枠で囲んだマスに、届くシマがあるか考えてみましょう。");
    if (kind === 0) {
      return {
        pointers,
        reasons: labeled("A", cellHighlights(cells, "reason")),
        guide: "A のシマから ? までの道が、ほかの数字のシマに接しないで通れるか考えてみましょう",
        message: "A のシマは距離では届きますが、途中でほかの数字のシマに接してしまうので届きません。ほかのシマも ? には届きません",
      };
    }
    if (kind === 2) return { pointers, reasons: [], guide: "? に届くシマがあるか考えてみましょう", message: "? へ通じる道がどのシマにもありません" };
    return {
      pointers,
      reasons: labeled("A", cellHighlights(cells, "reason")),
      guide: "A のシマがあと何マス広げられるかと、? まで何マスかかるかを比べてみましょう",
      message: `A のシマはあと ${budget} マスしか広げられませんが、? まで届くには ${distance} マス必要です。ほかのシマも ? には届きません`,
    };
  },
);

const lastCell = compiled(
  {
    id: "nurikabe.last-cell",
    name: "あと 1 マスのシマ",
    kind: "pattern",
    lookFor: "あと 1 マスで完成するシマを探してみましょう。2 の数字のナナメのマスが代表例です。",
    description:
      "あと 1 マス広がれば完成するシマでは、広がる先の候補のどれとも隣り合うマスは黒マスです。" +
      "シマがどちらに広がっても、そのマスは完成したシマに接するためです。2 のナナメのマスが代表例です。",
    example: () => nurikabeExample(["2..", "...", "..."], ["bottom", "right"]),
    difficulty: 3,
  },
  (_problem, { facts: [, cells, exits] }, lookFor) => {
    const any = exits.length === 2 ? "どちら" : "どれ";
    return {
      pointers: pointTo(lookFor, cellHighlights(cells, "focus"), "枠で囲んだシマが、あと 1 マスでどこに広がれるか見てみましょう。"),
      reasons: [...labeled("A", cellHighlights(cells, "reason")), ...labeled("B", cellHighlights(exits, "reason"))],
      guide: `A のシマはあと 1 マスで完成します。B の${any}に広がった場合も、? がどうなるか考えてみましょう`,
      message: `A のシマはあと 1 マスで完成します。B の${any}に広がっても、? は完成したシマに接してしまいます`,
    };
  },
);

const onlyRoute = compiled(
  {
    id: "nurikabe.only-route",
    name: "白マスへ届く唯一の道",
    kind: "rule",
    lookFor: "数字につながっていない白マスで、シマから届く道が限られているものを探してみましょう。",
    description:
      "数字につながっていない白マスは、いずれどこかのシマの一部になります。" +
      "シマからその白マスへ届く道がすべて通るマスは、黒マスにすると届かなくなるので白マスです。",
    difficulty: 6,
  },
  (_problem, { facts: [, cells] }, lookFor) => ({
    pointers: pointTo(lookFor, cellHighlights(cells, "focus"), "枠で囲んだ白マスに、シマが届く道を探してみましょう。"),
    reasons: labeled("A", cellHighlights(cells, "reason")),
    guide: "? を黒マスにすると、A の白マスにシマが届くか考えてみましょう",
    message: "? を黒マスにすると、A の白マスにどのシマも届かなくなります",
  }),
);

const roomToGrow = compiled(
  {
    id: "nurikabe.room-to-grow",
    name: "シマの広がる余地",
    kind: "rule",
    lookFor: "まだ大きさが足りないのに、まわりの空きが少ないシマを探してみましょう。",
    description:
      "シマは数字の大きさまで広がらなければなりません。" +
      "あるマスを黒マスにすると、シマが広がれるマスの数が足りなくなるなら、そのマスは白マスです。" +
      "広がれるマスを数えるときは、ほかの数字のシマに接するマスは除きます。",
    difficulty: 5,
  },
  (_problem, { facts: [[budget], cells, left] }, lookFor) => ({
    pointers: pointTo(lookFor, cellHighlights(cells, "focus"), "枠で囲んだシマが、あと何マス広がれるか数えてみましょう。"),
    reasons: [...labeled("A", cellHighlights(cells, "reason")), ...labeled("B", cellHighlights(left, "reason"))],
    guide: `A のシマはあと ${budget} マス必要です。? を黒マスにしたとき、${left.length > 0 ? "A が広がれる B のマスで足りるか数えて" : "A がまだ広がれるか考えて"}みましょう`,
    message: `A のシマはあと ${budget} マス必要ですが、? を黒マスにすると、広がれる${left.length > 0 ? `のは B の ${left.length} マスだけになって` : "マスがなくなって"}しまいます`,
  }),
);

const poolBreaker = compiled(
  {
    id: "nurikabe.pool-breaker",
    name: "2×2 を崩す白への道",
    kind: "rule",
    lookFor: "黒マスが 2×2 のかたまりになりそうなところで、白マスになれるマスへシマが届く道が限られているところを探してみましょう。",
    description:
      "2×2 のマスには、どこかに白マスが入らなければなりません。その白マスはどこかのシマの一部になります。" +
      "あるマスを黒マスにすると、2×2 のどのマスにもシマが届かなくなるなら、そのマスは白マスです。",
    difficulty: 6,
  },
  (_problem, { facts: [, block] }, lookFor) => ({
    pointers: pointTo(lookFor, cellHighlights(block, "focus"), "枠で囲んだ 2×2 のマスに、シマが届く道を探してみましょう。"),
    reasons: labeled("A", cellHighlights(block, "reason")),
    guide: "A の 2×2 のどこかに白マスが入ります。? を黒マスにしたとき、A のマスにシマが届くか考えてみましょう",
    message: "? を黒マスにすると、A の 2×2 のどのマスにもシマが届かなくなり、黒マスの 2×2 のかたまりができてしまいます",
  }),
);

const areaCount = compiled(
  {
    id: "nurikabe.area-count",
    name: "区画の白マスの数",
    kind: "rule",
    lookFor: "黒マスで仕切られて、ほかとつながっていない一角を探して、中の数字を足してみましょう。",
    description:
      "シマは黒マスを越えられないので、黒マスで仕切られた区画に入る白マスの数は、区画の中の数字の合計と同じです。" +
      "白マスがもう合計だけあれば残りは黒マス、未確定のマスを全部白マスにしてちょうど合計になるなら全部白マスです。",
    difficulty: 5,
  },
  (_problem, { facts: [[full, sum, whites], cells] }, lookFor) => ({
    pointers: pointTo(lookFor, cellHighlights(cells, "focus"), "枠で囲んだ一角の数字を足して、白マスの数と比べてみましょう。"),
    reasons: labeled("A", cellHighlights(cells, "reason")),
    guide: `A は黒マスで仕切られた区画で、中の数字の合計は ${sum} です。白マスの数と比べて、? がどうなるか考えてみましょう`,
    message: full
      ? `A は黒マスで仕切られた区画で、白マスは中の数字の合計の ${sum} マスがもうそろっているので、? は白マスにできません`
      : `A は黒マスで仕切られた区画で、白マスは中の数字の合計の ${sum} マス入ります。白マスは ${whites} マスなので、? を全部白マスにしてちょうど足ります`,
  }),
);

const areaDepth = compiled(
  {
    id: "nurikabe.area-depth",
    name: "区画の奥",
    kind: "rule",
    lookFor: "黒マスで仕切られた広い一角で、入る黒マスが少ないところを探してみましょう。",
    description:
      "黒マスで仕切られた区画に入る黒マスの数は、区画の広さから中の数字の合計を引いた数です。" +
      "区画の中の黒マスは、区画のまわりの黒マスとつながらなければなりません。" +
      "まわりの黒マスから離れすぎていて、そこまで黒マスを並べるには数が足りないマスは、白マスです。",
    difficulty: 6,
  },
  (_problem, { facts: [[size, sum, blacks], cells] }, lookFor) => ({
    pointers: pointTo(lookFor, cellHighlights(cells, "focus"), "枠で囲んだ一角に、黒マスがいくつ入るか数えてみましょう。"),
    reasons: labeled("A", cellHighlights(cells, "reason")),
    guide: "A は黒マスで仕切られた区画です。入る黒マスの数を、広さと中の数字の合計から求めて、? まで黒マスを並べられるか考えてみましょう",
    message:
      `A は黒マスで仕切られた ${size} マスの区画で、中の数字の合計は ${sum} なので、入る黒マスは ${blacks} マスです。` +
      `? を黒マスにすると、まわりの黒マスとつなぐのに ${blacks} マスより多くの黒マスが要ります`,
  }),
);

const strandedWall = compiled(
  {
    id: "nurikabe.stranded-wall",
    name: "つながれない黒マス",
    kind: "rule",
    lookFor: "白マスに囲まれて、ほかの黒マスへ道がつながらないマスを探してみましょう。",
    description: "黒マスはすべてつながります。黒マスにしても、白マスに阻まれてほかの黒マスへつながれないマスは、白マスです。",
    difficulty: 5,
  },
  (_problem, { changes }, lookFor) => ({
    pointers: pointTo(lookFor, cellHighlights(changes.map((ch) => ch.index), "focus"), "枠で囲んだマスから、ほかの黒マスへの道を探してみましょう。"),
    reasons: [],
    guide: "? を黒マスにしたとき、白マスを通らずにほかの黒マスへつながれるか考えてみましょう",
    message: "? は白マスに囲まれていて、黒マスにしてもほかの黒マスへつながれません",
  }),
);

const wallLink = compiled(
  {
    id: "nurikabe.wall-link",
    name: "黒マスをつなぐ道",
    kind: "rule",
    lookFor: "離れている黒マスどうしをつなぐ道のうち、狭くなっているところを探してみましょう。",
    description:
      "黒マスはすべてつながります。離れている黒マスどうしをつなぐ道がどれも同じマスを通るなら、" +
      "そのマスを白マスにすると黒マスが分断されてしまうので、黒マスです。すぐ隣の出口はいくつもあっても、その先で道が 1 つに絞られていることがあります。",
    difficulty: 5,
  },
  (_problem, { facts: [, cells], changes }, lookFor) => ({
    pointers: pointTo(lookFor, cellHighlights(cells, "focus"), "枠で囲んだ黒マスから、ほかの黒マスへつながる道をたどってみましょう。"),
    reasons: labeled("A", cellHighlights(cells, "reason")),
    guide: "A の黒マスからほかの黒マスへつながる道のうち、? を通らないものがあるか考えてみましょう",
    message:
      changes.length === 1
        ? "A の黒マスとほかの黒マスをつなぐ道は、どれも ? を通ります。? を白マスにすると、黒マスが分断されてしまいます"
        : "A の黒マスとほかの黒マスをつなぐ道は、どれも ? をすべて通ります。? を 1 マスでも白マスにすると、黒マスが分断されてしまいます",
  }),
);

const islandShapesTechnique = compiled(
  {
    id: "nurikabe.island-shapes",
    name: "シマの形を比べる",
    kind: "rule",
    lookFor: "広がり方の少ないシマを探して、広がる形を比べてみましょう。",
    description:
      "シマが数字の大きさまで広がる形を挙げて比べます。完成したシマのまわりは黒マスになるので、" +
      "まわりに黒マスの 2×2 のかたまりができてしまう形は使えません。" +
      "残る形のどれでもシマに入るマスは白マス、どれでもシマのまわりになるマスは黒マスです。",
    difficulty: 7,
  },
  (_problem, { facts: [[need, count, kept], cells, ...ways] }, lookFor) => {
    const rejected = count - kept;
    return {
      pointers: pointTo(lookFor, cellHighlights(cells, "focus"), "枠で囲んだシマが、あと何マスどう広がれるか見てみましょう。"),
      reasons: labeled("A", cellHighlights(cells, "reason")),
      cases: ways.map(([poolSize, ...rest]) => {
        const block = rest.slice(0, poolSize);
        const shapeSize = rest[poolSize];
        const shape = rest.slice(poolSize + 1, poolSize + 1 + shapeSize);
        const around = rest.slice(poolSize + 1 + shapeSize);
        const changes = [...setAll(shape.filter((c) => !cells.includes(c)), WHITE), ...setAll(around, BLACK)];
        return poolSize > 0
          ? { changes, message: "シマのまわりに黒マスの 2×2 のかたまりができてしまいます", highlights: cellHighlights(block, "error") }
          : { changes, message: "この形でも ? は同じになります", highlights: [] };
      }),
      guide: `A のシマがあと ${need} マス広がる形を挙げて、? がどうなるか比べてみましょう`,
      message:
        rejected === 0
          ? `A のシマがあと ${need} マス広がる形は ${count} 通りあり、${count === 2 ? "どちらの" : "どの"}形でも ? は同じになります`
          : kept === 1
            ? `A のシマがあと ${need} マス広がる形は ${count} 通りですが、${rejected} 通りはまわりに黒マスの 2×2 ができてしまうので、残るのは 1 通りだけです。その形から ? が決まります`
            : `A のシマがあと ${need} マス広がる形は ${count} 通りですが、${rejected} 通りはまわりに黒マスの 2×2 ができてしまいます。残る ${kept} 通りでは、${kept === 2 ? "どちら" : "どれ"}でも ? は同じになります`,
    };
  },
);

export const nurikabeTechniques: NurikabeTechnique[] = [
  one,
  diagonalClues,
  skippedClues,
  separate,
  islandComplete,
  lastCell,
  pool,
  islandExit,
  wallExit,
  unreachable,
  roomToGrow,
  strandedWall,
  wallLink,
  areaCount,
  onlyRoute,
  areaDepth,
  poolBreaker,
  islandShapesTechnique,
];

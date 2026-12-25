import { Grid } from "../../core/grid.ts";
import { compiledTechnique, type RawDeduction } from "../../core/native.ts";
import { LightUpEngine } from "../../native/tokihodoki_engine.js";
import type { BoardState, Change, ContradictionCase, Deduction, Side, Technique, TechniqueExample } from "../../core/types.ts";
import { cellHighlights, labeled, letter, pointTo } from "../common.ts";
import { LIGHT, NONE, UNKNOWN, createLightUpProblem, engineOf, type LightUpProblem } from "./model.ts";

type LightUpTechnique = Technique<LightUpProblem>;

/** An example board from rows of cells: "." white, "#" black, a digit a numbered black cell. */
export function lightUpExample(rows: string[], open: Side[], setup?: (grid: Grid, state: BoardState) => void): TechniqueExample<LightUpProblem> {
  const grid = new Grid(rows[0].length, rows.length);
  const clues = rows.flatMap((row) => [...row].map((ch) => (ch === "." ? -1 : ch === "#" ? -2 : Number(ch))));
  const state: BoardState = { cells: new Array(grid.cellCount).fill(UNKNOWN), edges: [], notes: [] };
  setup?.(grid, state);
  return { problem: createLightUpProblem(grid, clues), state, open };
}

function setAll(cells: Iterable<number>, value: number): Change[] {
  return [...cells].map((index) => ({ layer: "cells", index, value }));
}

/** A technique whose deductions wasm/src/lightup.rs finds. */
function compiled(
  technique: Omit<LightUpTechnique, "find">,
  explain: (problem: LightUpProblem, raw: RawDeduction, lookFor: string) => Omit<Deduction, "techniqueId" | "changes">,
): LightUpTechnique {
  return compiledTechnique(engineOf, () => LightUpEngine.techniqueIds(), technique, explain);
}

const zero = compiled(
  {
    id: "lightup.zero",
    name: "0 のまわり",
    kind: "pattern",
    lookFor: "0 が書かれた黒マスを探してみましょう。",
    description: "最初に探したい定石です。0 の黒マスの上下左右には電球を置けません。すべて ・ を付けましょう。",
    example: () => lightUpExample(["...", ".0.", "..."], ["top", "bottom", "left", "right"]),
    difficulty: 1,
  },
  (_problem, { facts: [[c]] }, lookFor) => ({
    pointers: pointTo(lookFor, cellHighlights([c], "focus"), "枠で囲んだ 0 のまわりを見てみましょう。"),
    reasons: labeled("A", cellHighlights([c], "reason")),
    guide: "A の 0 のまわりの ? に電球を置けるか考えてみましょう",
    message: "A は 0 なので、まわりの ? には電球を置けません",
  }),
);

const seen = compiled(
  {
    id: "lightup.seen",
    name: "照らされたマス",
    kind: "rule",
    lookFor: "電球の光が届いているのに、まだ ・ の付いていないマスを探してみましょう。",
    description: "電球どうしは照らし合ってはいけません。電球の光が届くマスには、電球を置けません。",
    difficulty: 1,
    mergesAfterMove: true,
    madeAtOnce: true,
  },
  (_problem, { facts: [[c]] }, lookFor) => ({
    pointers: pointTo(lookFor, cellHighlights([c], "focus"), "枠で囲んだ電球の光が届くマスを見てみましょう。"),
    reasons: labeled("A", cellHighlights([c], "reason")),
    guide: "A の電球の光が届く ? に電球を置けるか考えてみましょう",
    message: "? には A の電球の光が届くので、電球を置くと照らし合ってしまいます",
  }),
);

const numberFull = compiled(
  {
    id: "lightup.number-full",
    name: "数字を満たしたら残りは電球なし",
    kind: "rule",
    lookFor: "まわりの電球の数が、もう数字と同じになっている黒マスを探してみましょう。",
    description: "数字はまわりの電球の数です。まわりに数字だけ電球を置いたら、残りのマスには電球を置けません。",
    difficulty: 2,
  },
  (problem, { facts: [[c, lights]] }, lookFor) => ({
    pointers: pointTo(lookFor, cellHighlights([c], "focus"), "枠で囲んだ数字のまわりの電球を数えてみましょう。"),
    reasons: labeled("A", cellHighlights([c], "reason")),
    guide: `A の ${problem.clues[c]} のまわりの電球を数えて、残りの ? に電球を置けるか考えてみましょう`,
    message: `A の ${problem.clues[c]} のまわりにはすでに電球が ${lights} 個あるので、残りの ? には電球を置けません`,
  }),
);

const numberNeedsAll = compiled(
  {
    id: "lightup.number-needs-all",
    name: "残りのマスすべてに電球",
    kind: "rule",
    lookFor: "まわりに電球を置ける場所が、数字と同じだけしか残っていない黒マスを探してみましょう。",
    description:
      "数字のまわりで電球を置けるのは、・ が付いておらず、ほかの電球の光も届いていないマスです。" +
      "その数が足りない電球の数と同じなら、すべてに電球を置きます。",
    difficulty: 2,
  },
  (problem, { facts: [[c, need]] }, lookFor) => ({
    pointers: pointTo(lookFor, cellHighlights([c], "focus"), "枠で囲んだ数字のまわりで、電球を置けるマスを数えてみましょう。"),
    reasons: labeled("A", cellHighlights([c], "reason")),
    guide: `A の ${problem.clues[c]} に足りない電球の数と、まわりで電球を置けるマス ? の数を比べてみましょう`,
    message: `A の ${problem.clues[c]} にはあと ${need} 個の電球が必要で、まわりで電球を置けるのも ? の ${need} マスだけです`,
  }),
);

const onlyLighter = compiled(
  {
    id: "lightup.only-lighter",
    name: "照らせる場所が 1 つ",
    kind: "rule",
    lookFor: "まだ照らされていないマスで、照らせる電球の置き場所が 1 か所しかないところを探してみましょう。",
    description:
      "すべての白マスが照らされなければなりません。まだ照らされていないマスを照らせるのは、そのマス自身か、そこから縦横に見えるマスに置く電球だけです。" +
      "置ける場所が 1 か所しかなければ、そこに電球を置きます。",
    difficulty: 3,
  },
  (_problem, { facts: [[c]], changes: [place] }, lookFor) => {
    const self = place.index === c;
    return {
      pointers: pointTo(lookFor, cellHighlights([c], "focus"), "枠で囲んだマスを照らせる場所を探してみましょう。"),
      reasons: self ? [] : labeled("A", cellHighlights([c], "reason")),
      guide: self ? "? を照らせる電球の置き場所が、? のほかにあるか考えてみましょう" : "A のマスを照らせる電球の置き場所が、? のほかにあるか考えてみましょう",
      message: self ? "? には縦横のどこからも光が届かないので、? に電球を置くしかありません" : "A のマスを照らせる電球の置き場所は ? だけです",
    };
  },
);

const numberDiagonal = compiled(
  {
    id: "lightup.number-diagonal",
    principles: ["lightup.number-placements"],
    name: "数字のナナメ",
    kind: "pattern",
    lookFor: "3 などの、まわりに電球を置く場所の余裕が少ない数字の、ナナメのマスを見てみましょう。",
    description:
      "数字のナナメのマスに電球を置くと、数字のまわりの 2 マスを照らして、電球を置けなくしてしまいます。" +
      "そのせいで数字のまわりの電球が足りなくなるなら、そのマスには電球を置けません。3 のナナメのマスが代表例です。" +
      "数字のまわりの置き方のうち、ルールに反するものを除く考え方の特別な場合です。",
    example: () => lightUpExample(["...", ".3.", "..."], ["top", "bottom", "left", "right"]),
    difficulty: 4,
  },
  (problem, { facts: [[c, need], left] }, lookFor) => {
    const clue = problem.clues[c];
    return {
      pointers: pointTo(lookFor, cellHighlights([c], "focus"), "枠で囲んだ数字のまわりに電球を置く余裕があるか、ナナメのマスから考えてみましょう。"),
      reasons: [...labeled("A", cellHighlights([c], "reason")), ...labeled("B", cellHighlights(left, "reason"))],
      guide:
        left.length === 0
          ? `? に電球を置いたとき、A の ${clue} のまわりに電球を置けるマスが残るか考えてみましょう`
          : `? に電球を置いたとき、A の ${clue} のまわりで電球を置けるマス B で足りるか考えてみましょう`,
      message:
        left.length === 0
          ? `? に電球を置くと、A の ${clue} のまわりを照らして、電球を置けるマスがなくなってしまいます`
          : `? に電球を置くと、A の ${clue} のまわりで電球を置けるのは B の ${left.length} マスだけになり、あと ${need} 個に足りません`,
    };
  },
);

const leavesDark = compiled(
  {
    id: "lightup.leaves-dark",
    name: "照らせなくなるマス",
    kind: "rule",
    lookFor: "照らせる場所が少ないマスを探して、その場所をまとめて照らしてしまうマスを見てみましょう。",
    description:
      "電球を置くと、その光が届くマスにはもう電球を置けません。" +
      "あるマスに電球を置くと、まだ照らされていない別のマスを照らせる場所がすべてなくなってしまうなら、そのマスには電球を置けません。",
    difficulty: 4,
  },
  (_problem, { facts: [[left], lighters] }, lookFor) => {
    const [placed, all] = lighters.length === 1 ? ["B に置く電球だけ", ""] : lighters.length === 2 ? ["B のどちらかに置く電球", "どちらも "] : ["B のどこかに置く電球", "すべて "];
    return {
      pointers: pointTo(lookFor, cellHighlights([left], "focus"), "枠で囲んだマスを照らせる場所を探してみましょう。"),
      reasons: [...labeled("A", cellHighlights([left], "reason")), ...labeled("B", cellHighlights(lighters, "reason"))],
      guide: `A のマスを照らせるのは ${placed}です。? に電球を置いたとき、B に電球を置けるか考えてみましょう`,
      message: `A のマスを照らせるのは ${placed}ですが、? に電球を置くと B は${all || " "}? の光で照らされ、A を照らせなくなります`,
    };
  },
);

export type BrokenRule = "lit-each-other" | "too-many" | "too-few" | "dark";

/** In the order of the rules numbered by the compiled engine. */
export const BROKEN_RULES: BrokenRule[] = ["lit-each-other", "too-many", "too-few", "dark"];

/** What a way to place lights makes happen, told in a case. */
const CASE_MESSAGES: Record<BrokenRule, string> = {
  "lit-each-other": "電球どうしが照らし合ってしまいます",
  "too-many": "ほかの数字のまわりの電球が多すぎてしまいます",
  "too-few": "ほかの数字のまわりに電球を置ける場所が足りなくなります",
  dark: "照らせないマスができてしまいます",
};

const numberPlacements = compiled(
  {
    id: "lightup.number-placements",
    name: "数字のまわりの置き方",
    kind: "rule",
    lookFor: "まわりの電球の置き方が少ない数字を探して、置き方ごとに盤面がどうなるか比べてみましょう。",
    description:
      "数字のまわりに電球を置く方法を挙げて、ルールに反する置き方を除きます。" +
      "電球どうしが照らし合う置き方や、ほかのマスを照らせなくしたり、ほかの数字のまわりの電球を合わなくしたりする置き方は使えません。" +
      "残る置き方のどれでも同じになるマスは、そのとおりに決まります。" +
      "「数字のナナメ」も、同じ考え方の特別な場合です。",
    difficulty: 5,
  },
  (problem, { facts: [[c, ways, kept], places, ...cases] }, lookFor) => {
    const clue = problem.clues[c];
    const rejected = ways - kept;
    return {
      pointers: pointTo(lookFor, cellHighlights([c], "focus"), "枠で囲んだ数字のまわりに、電球を置く方法を考えてみましょう。"),
      reasons: labeled("A", cellHighlights([c], "reason")),
      cases: cases.map(([rule, count, ...rest]) => {
        const lights = rest.slice(count);
        return {
          changes: [...setAll(lights, LIGHT), ...setAll(places.filter((p) => !lights.includes(p)), NONE)],
          message: CASE_MESSAGES[BROKEN_RULES[rule]],
          highlights: cellHighlights(rest.slice(0, count), "error"),
        };
      }),
      guide: `A の ${clue} のまわりに電球を置く方法は ${ways} 通りです。それぞれルールに反しないか確かめて、残る置き方で ? がどうなるか比べてみましょう`,
      message:
        kept === 1
          ? `A の ${clue} のまわりに電球を置く方法は ${ways} 通りですが、${rejected} 通りはルールに反するので、残るのは 1 通りだけです`
          : `A の ${clue} のまわりに電球を置く方法は ${ways} 通りですが、${rejected} 通りはルールに反します。残る ${kept} 通りでは、${kept === 2 ? "どちら" : "どれ"}でも ? は同じになります`,
    };
  },
);

/** Whether the cell takes no light because one of the lights shines on it. */
function shoneOn(problem: LightUpProblem, cells: Change[], cell: number): boolean {
  return cells.some((ch) => ch.value === LIGHT && problem.sight[cell].includes(ch.index));
}

/** What a way left makes of `?`, and by what. */
function sharedBy(problem: LightUpProblem, decided: Change[], way: Change[], changes: Change[]): string {
  const placed = decided.filter((ch) => way.some((w) => w.index === ch.index));
  if (decided.every((ch) => ch.value === LIGHT)) return placed.length === decided.length ? "? に電球を置く置き方です" : "? は電球になります";
  if (decided.some((ch) => ch.value === LIGHT)) return "? は盤面に示したとおりになります";
  if (placed.length === decided.length) return "? に電球を置かない置き方です";
  const lit = decided.filter((ch) => shoneOn(problem, changes, ch.index));
  if (lit.length === decided.length) return "? は電球の光が届くので、電球を置けません";
  return lit.length + placed.filter((ch) => !lit.includes(ch)).length === decided.length ? "? は、電球を置かない置き方のマスか、電球の光が届くマスです" : "? には電球を置けません";
}

/** The ways to place lights compared, each with the marks around one number that follow from it. */
function followedWays(problem: LightUpProblem, facts: number[][], decided: Change[]): ContradictionCase[] {
  const pairs = (flat: number[]) => flat.flatMap((index, i): Change[] => (i % 2 === 0 ? [{ layer: "cells", index, value: flat[i + 1] }] : []));
  const numbers: number[] = [];
  const ways = Array.from({ length: facts.length / 4 }, (_, i) => facts.slice(4 * i, 4 * i + 4));
  // The only way left is what the hint decides, so that it would tell the answer among the cases.
  const only = ways.filter(([[rule]]) => rule < 0).length === 1;
  return ways.filter(([[rule]]) => rule >= 0 || !only).map(([[rule, ...at], [number], way, marks]) => {
    const following = pairs(marks);
    const changes = [...pairs(way), ...following];
    const told: string[] = [];
    const highlights = cellHighlights(at, "error");
    if (number !== undefined) {
      if (!numbers.includes(number)) numbers.push(number);
      const label = letter(1 + numbers.indexOf(number));
      const clue = problem.clues[number];
      highlights.push(...labeled(label, cellHighlights([number], "reason")));
      told.push(
        following[0].value === LIGHT
          ? `${label} の ${clue} のまわりで電球を置けるのは残りの ${following.length} マスだけになるので、${following.length === 1 ? "そこに" : "すべてに"}電球を置きます`
          : `${label} の ${clue} のまわりの電球が ${clue} 個になるので、残りのマスには電球を置けません`,
      );
    }
    if (rule >= 0) told.push(`${told.length > 0 ? "すると、" : ""}${CASE_MESSAGES[BROKEN_RULES[rule]]}`);
    else told.push(sharedBy(problem, decided, pairs(way), changes));
    return { changes, message: told.join("。"), highlights };
  });
}

/** What is left of the ways compared, after what counts them. */
function waysLeft(ways: number, kept: number): string {
  const both = kept === 2 ? "どちら" : "どれ";
  if (kept === ways) return `通りあり、${both}でも ? は同じになります`;
  if (kept === 1) return `通りですが、${ways - kept} 通りはルールに反するので、残るのは 1 通りだけです`;
  return `通りですが、${ways - kept} 通りはルールに反します。残る ${kept} 通りでは、${both}でも ? は同じになります`;
}

const NEXT_NUMBER = "電球を置くと、近くの数字の残りのマスも決まることがあります。そこまで進めて比べるのがこの考え方です。";

const numberWays = compiled(
  {
    id: "lightup.number-ways",
    name: "数字のまわりの置き方と、その次の手",
    kind: "rule",
    lookFor: "まわりの電球の置き方が 2〜3 通りしかない数字を探して、置いたあとに近くの数字がどうなるかまで比べてみましょう。",
    description:
      `数字のまわりの電球の置き方が 2〜3 通りしかなければ、1 つずつ置いてみて、その先を比べます。${NEXT_NUMBER}` +
      "ルールに反する置き方を除いて、残る置き方のどれでも同じになるマスは、そのとおりに決まります。",
    difficulty: 6,
  },
  (problem, { facts: [[c, ways, kept], ...told], changes }, lookFor) => {
    const counted = `A の ${problem.clues[c]} のまわりに電球を置く方法は ${ways} `;
    return {
      pointers: pointTo(lookFor, cellHighlights([c], "focus"), "枠で囲んだ数字のまわりに、電球を置く方法を考えてみましょう。"),
      reasons: labeled("A", cellHighlights([c], "reason")),
      cases: followedWays(problem, told, changes),
      guide: `${counted}通りです。それぞれ置いたときに近くの数字のまわりがどうなるかも見て、? がどうなるか比べてみましょう`,
      message: `${counted}${waysLeft(ways, kept)}`,
    };
  },
);

const lighterWays = compiled(
  {
    id: "lightup.lighter-ways",
    name: "照らし方と、その次の手",
    kind: "rule",
    lookFor: "まだ照らされていないマスで、照らせる電球の置き場所が 2〜3 か所しかないところを探して、置いたあとに近くの数字がどうなるかまで比べてみましょう。",
    description:
      `あるマスを照らせる電球の置き場所が 2〜3 か所しかなければ、1 つずつ置いてみて、その先を比べます。${NEXT_NUMBER}` +
      "ルールに反する置き方を除いて、残る置き方のどれでも同じになるマスは、そのとおりに決まります。",
    difficulty: 6,
  },
  (problem, { facts: [[c, ways, kept], ...told], changes }, lookFor) => {
    const itself = changes.some((ch) => ch.index === c);
    const counted = `${itself ? "? " : "A のマス"}を照らす電球の置き方は ${ways} `;
    return {
      pointers: pointTo(lookFor, cellHighlights([c], "focus"), "枠で囲んだマスを照らせる場所を探してみましょう。"),
      reasons: itself ? [] : labeled("A", cellHighlights([c], "reason")),
      cases: followedWays(problem, told, changes),
      guide: `${counted}通りです。それぞれ置いたときに近くの数字のまわりがどうなるかも見て、? がどうなるか比べてみましょう`,
      message: `${counted}${waysLeft(ways, kept)}`,
    };
  },
);

export const lightUpTechniques: LightUpTechnique[] = [zero, seen, numberFull, numberNeedsAll, onlyLighter, numberDiagonal, leavesDark, numberPlacements, numberWays, lighterWays];

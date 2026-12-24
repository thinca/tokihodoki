import { Grid } from "../../core/grid.ts";
import { compiledTechnique, type RawDeduction } from "../../core/native.ts";
import type { BoardState, Change, ContradictionCase, Deduction, Highlight, Side, Technique, TechniqueExample, TechniqueSource } from "../../core/types.ts";
import { HeyawakeEngine } from "../../native/tokihodoki_engine.js";
import { cellHighlights, labeled, letter, listed, pointTo } from "../common.ts";
import { BLACK, UNKNOWN, WHITE, createHeyawakeProblem, engineOf, type HeyawakeProblem } from "./model.ts";

type HeyawakeTechnique = Technique<HeyawakeProblem>;

const NIKOLI_HEYAWAKE: TechniqueSource = {
  title: "ニコリ「へやわけ」旧公式ページ",
  url: "https://web.archive.org/web/20120526193154/http://nikoli.co.jp/ja/puzzles/heyawake.html",
};

const WIKI_HEYAWAKE: TechniqueSource = {
  title: "ペンシルパズル Wiki「へやわけ用語の基礎知識β」",
  url: "https://seesaawiki.jp/pencilpuzzle/d/%A4%D8%A4%E4%A4%EF%A4%B1%CD%D1%B8%EC%A4%CE%B4%F0%C1%C3%C3%CE%BC%B1%A6%C2",
};

/** An example board from rows of room letters, with the clue of each letter, and "o" and "#" in `decided` for white and black cells. */
function heyawakeExample(rows: string[], clues: Record<string, number>, open: Side[] = [], decided: string[] = []): TechniqueExample<HeyawakeProblem> {
  const grid = new Grid(rows[0].length, rows.length);
  const label = rows.join("");
  const borders = new Set<number>();
  for (let c = 0; c < grid.cellCount; c++) {
    for (const n of grid.cellNeighbors[c]) if (label[c] !== label[n]) borders.add(grid.edgeBetween(c, n));
  }
  const order = [...new Set(label)];
  const problem = createHeyawakeProblem(grid, borders, order.map((ch) => clues[ch] ?? -1));
  const cells = rows.flatMap((row, r) => [...row].map((_, c) => ({ o: WHITE, "#": BLACK })[decided[r]?.[c] ?? ""] ?? UNKNOWN));
  return { problem, state: { cells, edges: [], notes: [] }, open };
}

function setAll(cells: Iterable<number>, value: number): Change[] {
  return [...cells].map((index) => ({ layer: "cells", index, value }));
}

/** A technique whose deductions wasm/src/heyawake.rs finds. */
function compiled(
  technique: Omit<HeyawakeTechnique, "find">,
  explain: (problem: HeyawakeProblem, raw: RawDeduction, lookFor: string, state: BoardState) => Omit<Deduction, "techniqueId" | "changes">,
): HeyawakeTechnique {
  return compiledTechnique(engineOf, () => HeyawakeEngine.techniqueIds(), technique, explain);
}

const zero = compiled(
  {
    id: "heyawake.zero",
    principles: ["heyawake.room-full"],
    name: "0 の部屋",
    kind: "pattern",
    lookFor: "0 が書かれた部屋を探してみましょう。",
    description: "最初に探したい定石です。0 の部屋には黒マスが入りません。部屋のマスはすべて白マスです。黒マスが数字の数だけそろった部屋の、ほかのマスが白マスになるのと同じ考え方です。",
    example: () => heyawakeExample(["aab", "aab", "ccc"], { a: 0 }, ["bottom", "right"]),
    source: NIKOLI_HEYAWAKE,
    difficulty: 1,
    precedesKeyChanges: true,
  },
  (problem, { facts: [[r]] }, lookFor) => {
    const room = problem.rooms[r];
    return {
      pointers: pointTo(lookFor, cellHighlights(room.cells, "focus"), "枠で囲んだ部屋を見てみましょう。"),
      reasons: labeled("A", cellHighlights(room.cells, "reason")),
      guide: "A の部屋に黒マスを置けるか考えてみましょう",
      message: "A は 0 の部屋なので、A には黒マスが入りません",
      tellsValue: true,
    };
  },
);

const adjacent = compiled(
  {
    id: "heyawake.adjacent",
    name: "黒マスのとなりは白",
    kind: "rule",
    lookFor: "黒マスの上下左右に、まだ決まっていないマスがないか見てみましょう。",
    description: "黒マスは縦横に隣り合いません。黒マスの上下左右は白マスになります。",
    difficulty: 1,
    mergesAfterMove: true,
    madeAtOnce: true,
  },
  (_problem, { facts: [[c]] }, lookFor) => ({
    pointers: pointTo(lookFor, cellHighlights([c], "focus"), "枠で囲んだ黒マスの上下左右を見てみましょう。"),
    reasons: labeled("A", cellHighlights([c], "reason")),
    guide: "黒マス A の上下左右の ? を黒マスにできるか考えてみましょう",
    message: "黒マス A の上下左右の ? を黒マスにすると、黒マスが隣り合ってしまいます",
  }),
);

const lastBlack = compiled(
  {
    id: "heyawake.last-black",
    name: "黒マスは 1 つ以上",
    kind: "rule",
    lookFor: "黒マスがまだ 1 つもなく、未確定のマスが 1 つだけ残っていないか見てみましょう。",
    description: "盤面には黒マスが 1 つ以上入ります。ほかのマスがすべて白マスなら、残った 1 マスは黒マスです。",
    difficulty: 1,
  },
  (_problem, { facts: [[c]] }, lookFor) => ({
    pointers: pointTo(lookFor, cellHighlights([c], "focus"), "枠で囲んだマスのほかに、黒マスを置けるマスがあるか見てみましょう。"),
    reasons: [],
    guide: "? を白マスにすると、盤面に黒マスが残るか考えてみましょう",
    message: "? のほかのマスはすべて白マスで、盤面には黒マスが 1 つ以上入るので、? は黒マスです",
    tellsValue: true,
  }),
);

const roomFull = compiled(
  {
    id: "heyawake.room-full",
    name: "数字を満たした部屋",
    kind: "rule",
    lookFor: "黒マスの数が、もう数字と同じになっている部屋を探してみましょう。",
    description: "数字と同じ数の黒マスが入った部屋では、残りのマスはすべて白マスです。「0 の部屋」も、同じ考え方の特別な場合です。",
    difficulty: 2,
  },
  (problem, { facts: [[r]] }, lookFor) => {
    const room = problem.rooms[r];
    return {
      pointers: pointTo(lookFor, cellHighlights(room.cells, "focus"), "枠で囲んだ部屋の黒マスを数えてみましょう。"),
      reasons: labeled("A", cellHighlights(room.cells, "reason")),
      guide: `A の部屋の黒マスを数えて ${room.clue} と比べ、残りのマスに黒マスを置けるか考えてみましょう`,
      message: `A の部屋にはすでに黒マスが ${room.clue} 個あるので、残りのマスには黒マスが入りません`,
      tellsValue: true,
    };
  },
);

const roomNeedsAll = compiled(
  {
    id: "heyawake.room-needs-all",
    principles: ["heyawake.divided-room"],
    name: "残りのマスすべてが黒",
    kind: "rule",
    lookFor: "未確定のマスが少なく、黒マスがまだ足りない部屋を探してみましょう。",
    description: "部屋に足りない黒マスの数と、未確定のマスの数が等しければ、未確定のマスはすべて黒マスです。",
    difficulty: 2,
  },
  (problem, { facts: [[r, blacks]], changes }, lookFor) => {
    const room = problem.rooms[r];
    return {
      pointers: pointTo(lookFor, cellHighlights(room.cells, "focus"), "枠で囲んだ部屋で、黒マスにできるマスを数えてみましょう。"),
      reasons: labeled("A", cellHighlights(room.cells, "reason")),
      guide: `A の部屋に足りない黒マスの数と、未確定のマス ? の数を比べてみましょう`,
      message: `A の部屋にはあと ${room.clue - blacks} 個の黒マスが必要で、未確定のマス ? もちょうど ${changes.length} 個です`,
    };
  },
);

const threeRooms = compiled(
  {
    id: "heyawake.three-rooms",
    name: "3 部屋にまたがらない",
    kind: "rule",
    lookFor: "白マスが縦や横にまっすぐ並んで、部屋の境界線をまたいでいるところを探してみましょう。",
    description:
      "白マスが縦または横にまっすぐ並んで、3 つ以上の部屋にまたがってはいけません。白マスにすると 2 本の境界線をまたぐ並びができてしまうマスは黒マスです。" +
      "「三連禁」とも呼ばれます。",
    source: WIKI_HEYAWAKE,
    difficulty: 3,
  },
  (_problem, { changes, facts: [[horizontal], run] }, lookFor) => {
    const both = changes.length > 1;
    return {
      pointers: pointTo(lookFor, cellHighlights(run, "focus"), "枠で囲んだ白マスの並びが、いくつの部屋にまたがりそうか見てみましょう。"),
      reasons: labeled("A", cellHighlights(run, "reason")),
      guide: `${both ? "それぞれの " : ""}? を白マスにすると、A の白マスと合わせていくつの部屋にまたがるか数えてみましょう`,
      message: `${both ? `${changes.length > 2 ? "どの" : "どちらの"} ? を白マスにしても` : "? を白マスにすると"}、A の白マスと${horizontal ? "横" : "縦"}につながって 3 つの部屋にまたがってしまいます`,
    };
  },
);

const connectivity = compiled(
  {
    id: "heyawake.connectivity",
    name: "白マスを分断しない",
    kind: "rule",
    lookFor: "黒マスに囲まれかけて、白マスの通り道が細くなっているところを探してみましょう。",
    description: "白マスはすべてひとつながりです。黒マスにすると白マスが分断されてしまうマスは白マスになります。「分断禁」とも呼ばれます。",
    source: WIKI_HEYAWAKE,
    difficulty: 4,
  },
  (_problem, { facts: [[c], ...shut] }, lookFor) => {
    const cut = shutIn(shut, [["?", []]], ["A", "B"]);
    const walled = cut.highlights.some((h) => h.label === "B");
    return {
      pointers: pointTo(lookFor, cellHighlights([c], "focus"), "枠で囲んだマスのまわりで、白マスがどうつながっているか見てみましょう。"),
      reasons: cut.highlights,
      guide: `? を黒マスにすると、白マス A がほかの白マスとつながったままでいられるか${walled ? "、B の黒マスも合わせて" : ""}考えてみましょう`,
      message: because(`黒マスにすると${cut.words}`, "白マス", "に決まります"),
      tellsValue: true,
    };
  },
);

/**
 * When white cells divide the cells of a room left for black cells into parts, each part takes a
 * limited number of black cells apart from one another. If the parts together take just as many
 * as the room still needs, each takes as many as it can, which fixes the parts that can take that
 * many in one way only, such as a line of an odd number of cells.
 */
const dividedRoom = compiled(
  {
    id: "heyawake.divided-room",
    name: "寸断の黒",
    kind: "pattern",
    lookFor: "白マスで区切られて、黒マスを置ける場所が細切れになった部屋を探してみましょう。",
    description:
      "部屋の中に白マスが入って、黒マスを置ける場所がいくつかに区切られることがあります。区切られたそれぞれの場所に黒マスを隣り合わせずに置ける数には限りがあります。" +
      "その合計が部屋に足りない黒マスの数とちょうど同じなら、区切られたどの場所にも、置ける最大の数だけ黒マスが入ります。" +
      "例えば 3 マス並んだ場所には 2 個入るので、両端が黒マスになります。" +
      "1×2n の部屋の n は、端の 1 マスが白マスに決まると、残りが両端から 1 マスおきに黒マスになります。" +
      "置ける場所が 1 マスずつに区切られた「残りのマスすべてが黒」や、区切られていない 1 列の「飛び石定理」も、同じ考え方の特別な場合です。",
    example: () => heyawakeExample(["bbbbbb", "aaaaaa", "bbbbbb"], { a: 3 }, ["top", "bottom", "left", "right"], ["", "..o"]),
    source: WIKI_HEYAWAKE,
    difficulty: 3,
  },
  (problem, { facts: [[r, need], open, counts] }, lookFor) => {
    const room = problem.rooms[r];
    const capacity =
      counts.length > 1
        ? `白マスで ${counts.length} つに区切られた B のそれぞれに隣り合わせずに置ける最大の数 ${counts.join(" 個、")} 個の合計`
        : "B に隣り合わせずに置ける最大の数";
    const pointers =
      counts.length > 1
        ? pointTo(lookFor, cellHighlights(room.cells, "focus"), "枠で囲んだ部屋で、黒マスを置ける場所がどう区切られているか見てみましょう。")
        : pointTo(
            "黒マスを置ける場所が狭まって、足りない黒マスを隣り合わせずに置く余裕がなくなった部屋を探してみましょう。",
            cellHighlights(room.cells, "focus"),
            "枠で囲んだ部屋で、黒マスを置ける場所がどこに残っているか見てみましょう。",
          );
    const rest = room.cells.filter((c) => !open.includes(c));
    const roomName = rest.length > 0 ? "A と B からなる部屋" : "B の部屋";
    return {
      pointers,
      reasons: [...labeled("A", cellHighlights(rest, "reason")), ...labeled("B", cellHighlights(open, "reason"))],
      guide: `${roomName}に足りない黒マスは ${need} 個です。黒マスを置ける B に、隣り合わせずに最大でいくつ置けるか数えて、そこから ? がどうなるか考えてみましょう`,
      message: `${roomName}に足りない黒マス ${need} 個は、${capacity}と同じなので、B には最大の数だけ黒マスを置くしかありません`,
    };
  },
);

/**
 * Ways to place black cells in a room that break a rule beyond it, from facts giving each as
 * `[rule, ...black cells]` followed by the cells where.
 */
export function brokenCases(facts: number[][]): ContradictionCase[] {
  const cases: ContradictionCase[] = [];
  for (let i = 0; i + 1 < facts.length; i += 2) {
    const [rule, ...blacks] = facts[i];
    cases.push({
      changes: setAll(blacks, BLACK),
      message: brokenRule(rule),
      highlights: brokenWhere(rule, facts[i + 1]),
    });
  }
  return cases;
}

const CUT_APART = "白マスが黒マスの並びで分断されてしまいます";

export function brokenRule(rule: number): string {
  return rule === 0 ? "白マスがまっすぐ 3 つの部屋にまたがってしまいます" : CUT_APART;
}

/** Highlights of where a placement breaks the rule, the whole row of black cells cutting the white cells apart marked as one. */
export function brokenWhere(rule: number, cells: number[]): Highlight[] {
  const highlights = cellHighlights(cells, "error");
  return rule === 0 ? highlights : labeled("!", highlights);
}

/**
 * In a room that needs one more black cell, the cells it can take are narrowed down by the white
 * runs a black cell elsewhere would leave through three rooms (the 1 theorems of Heyawake solvers,
 * such as 前倒しの１ and 押し出しの１). A room with a larger number counts once the other black
 * cells are in, and the hint says so first.
 */
const oneTheorem = compiled(
  {
    id: "heyawake.one-theorem",
    name: "1 の定理",
    kind: "pattern",
    lookFor: "黒マスがあと 1 つだけ入る部屋で、部屋のそばに白マスが並んでいるところを探してみましょう。",
    description:
      "黒マスがあと 1 つだけ入る部屋で、部屋のある列を全部白マスにすると、外側の白マスとつながって 3 つの部屋にまたがってしまうことがあります。" +
      "そのときは黒マスがその列のどこかに入るので、部屋のほかのマスは白マスに決まります。" +
      "列の両端の外側が白マスの形は「前倒しの 1」、片側に白マスが続く形は「押し出しの 1」と呼ばれます。" +
      "2 の部屋に黒マスがすでに 1 つあるときなど、黒マスがあと 1 つの部屋なら同じように使えます。",
    example: () => heyawakeExample(["bbbbb", "baaab", "caaad", "eeeee"], { a: 1 }, ["top", "bottom", "left", "right"], ["", "", "o...o"]),
    source: WIKI_HEYAWAKE,
    difficulty: 4,
  },
  (problem, { facts: [[r, blacks], candidates, allowed, outside] }, lookFor) => {
    const room = problem.rooms[r];
    const reduced = blacks > 0 || candidates.length < room.cells.length;
    const room1 = blacks > 0 ? `A の部屋は ${room.clue} ですが、黒マスがすでに ${blacks} つあるので、黒マスはあと 1 つです。` : "A は 1 の部屋です。";
    return {
      pointers: [
        { message: lookFor, highlights: [] },
        reduced
          ? {
              message:
                (blacks > 0
                  ? `枠で囲んだマスは、${room.clue} の部屋のうち、まだ黒マスを置ける場所です。黒マスはすでに ${blacks} つあるので、枠の中に黒マスがあと 1 つ入ります。`
                  : "枠で囲んだマスは、1 の部屋のうち、まだ黒マスを置ける場所です。") + "残り 1 つの黒マスをどこに置けるか、まわりの白マスから考えてみましょう。",
              highlights: cellHighlights(candidates, "focus"),
            }
          : { message: "枠で囲んだ 1 の部屋で、黒マスをどこに置けるか、まわりの白マスから考えてみましょう。", highlights: cellHighlights(room.cells, "focus") },
      ],
      reasons: [
        ...labeled("A", cellHighlights(room.cells, "reason")),
        ...labeled("B", cellHighlights(allowed, "reason")),
        ...labeled("C", cellHighlights(outside, "reason")),
      ],
      guide: `${room1}B 以外に黒マスを置いたとき、部屋の白マスが C の白マスとつながって何部屋にまたがるか数えて、そこから部屋のほかのマスがどうなるか考えてみましょう`,
      message: `${room1}B 以外に黒マスを置くと、部屋の白マスが C の白マスとつながって 3 つの部屋にまたがってしまうので、黒マスは B に入り、部屋のほかのマスには入りません`,
      tellsValue: true,
    };
  },
);

/**
 * One of the ways a room can take its black cells, telling where they go and what `?` becomes.
 * The black cells that are `?` themselves keep that label alone, as a place carries one label.
 */
function placementCase(way: number[], targets: Change[]): ContradictionCase {
  const targeted = new Set(targets.map((ch) => ch.index));
  const others = way.filter((cell) => !targeted.has(cell));
  const values = new Set(targets.map((ch) => ch.value));
  const becomes = values.size > 1 ? "盤面に示したとおりになります" : `${values.has(BLACK) ? "黒マス" : "白マス"}になります`;
  return {
    changes: setAll(way, BLACK),
    message: others.length > 0 ? `黒マスを B に置くと、? は${becomes}` : `? は${becomes}`,
    highlights: labeled("B", cellHighlights(others, "reason")),
  };
}

/** The most of `cells` that can be black without two side by side. */
function mostApart(cells: number[], neighbors: readonly (readonly number[])[], taken = 0, best = 0): number {
  if (taken + cells.length <= best) return best;
  if (cells.length === 0) return taken;
  const [first, ...rest] = cells;
  const withFirst = mostApart(
    rest.filter((c) => !neighbors[first].includes(c)),
    neighbors,
    taken + 1,
    best,
  );
  return mostApart(rest, neighbors, taken, Math.max(best, withFirst));
}

/**
 * The room `r` with `cell` taken as `value`, labeled `仮`, leaving too few places for its black
 * cells: those a black `cell` shuts beside it labeled `B`, and the ones left labeled `C`.
 */
function noRoomLeft(problem: HeyawakeProblem, state: BoardState, r: number, cell: number, value: number, need: number): ContradictionCase {
  const neighbors = problem.grid.cellNeighbors;
  const open = (board: number[]) => problem.rooms[r].cells.filter((c) => board[c] === UNKNOWN && neighbors[c].every((n) => board[n] !== BLACK));
  const tried = state.cells.slice();
  tried[cell] = value;
  const left = open(tried);
  const shut = open(state.cells).filter((c) => c !== cell && !left.includes(c));
  const most = mostApart(left, neighbors);
  const blocked = shut.length > 0 ? "隣の B には黒マスを置けなくなり、" : "";
  const fits = left.length > 0 ? `残る C には隣り合わせずに黒マスを ${most} 個までしか置けないので、残りの黒マス ${need} 個が入りません` : `残りの黒マス ${need} 個を置く場所がありません`;
  return {
    changes: [{ layer: "cells", index: cell, value }],
    message: `仮 を${value === BLACK ? "黒マス" : "白マス"}にすると、${blocked}${fits}`,
    highlights: [...labeled("仮", cellHighlights([cell], "assume")), ...labeled("B", cellHighlights(shut, "reason")), ...labeled("C", cellHighlights(left, "reason"))],
  };
}

const roomPlacement = compiled(
  {
    id: "heyawake.room-placement",
    name: "部屋の中の黒マスの置き方",
    kind: "pattern",
    lookFor: "黒マスの置き方が限られる部屋を探してみましょう。マスの数のわりに数字が大きい部屋や、まわりの白マスに挟まれた部屋がねらい目です。",
    description:
      "部屋に黒マスを隣り合わせずに置く方法は限られます。考えられる置き方をすべて比べて、どの置き方でも黒マス（または白マス）になるマスを決めましょう。" +
      "置き方が少なければ、白マスが 3 つの部屋にまたがったり分断されたりする置き方を除いて比べることもできます。" +
      "例えば 3×3 の部屋の 5 は、四隅と中央が黒マスになります。" +
      "あるマスを黒マスにすると置き方が 1 通りしか残らず、その置き方がルールに反するなら、そのマスは白マスです。" +
      "3×3 の部屋の 4 で辺の中央のどれかを黒マスにすると、辺の中央 4 マスすべてが黒マスになる置き方しか残らず、中央の白マスが分断されるので、辺の中央はすべて白マスになります。" +
      "盤面の端に立てた 2×n の部屋の n で、互い違いの 2 通りの置き方のどちらでも部屋の両脇が白マスになる「足下の白」もこの考え方です。",
    example: () => heyawakeExample(["bbbbb", "baaab", "baaab", "baaab", "bbbbb"], { a: 5 }, ["top", "bottom", "left", "right"]),
    difficulty: 5,
  },
  (problem, { facts: [[kind, r, ...numbers], ...rest], changes }, lookFor, state) => {
    const room = problem.rooms[r];
    const pointers = pointTo(lookFor, cellHighlights(room.cells, "focus"), "枠で囲んだ部屋に、黒マスを置く方法を考えてみましょう。");
    const reasons = labeled("A", cellHighlights(room.cells, "reason"));
    if (kind === 0) {
      const [ways] = numbers;
      return {
        pointers,
        reasons,
        cases: ways > 1 ? rest.map((way) => placementCase(way, changes)) : undefined,
        guide: "A の部屋に黒マスを隣り合わせずに置く方法を挙げて、? がどうなるか比べてみましょう",
        message:
          ways === 1
            ? "A の部屋に黒マスを隣り合わせずに置く方法は 1 通りしかなく、? はその置き方のとおりになります"
            : `A の部屋に黒マスを隣り合わせずに置く方法は ${ways} 通りあり、${ways === 2 ? "どちらの" : "どの"}置き方でも ? は同じになります`,
      };
    }
    if (kind === 1) {
      const [value, need] = numbers;
      const [cells] = rest;
      const other = value === BLACK ? "黒マス" : "白マス";
      const several = cells.length > 1;
      return {
        pointers,
        reasons,
        cases: cells.map((cell) => noRoomLeft(problem, state, r, cell, value, need)),
        assumingCases: several ? `? の ${cells.length} マスをひとつずつ${other}にしてみましょう。` : `? を${other}にしてみましょう。`,
        guide: `${several ? "? のどれかを" : "? を"}${other}にしたとき、A の部屋に残りの黒マスを隣り合わせずに置けるか考えてみましょう`,
        message: `${several ? "? のどれを" : "? を"}${other}に${several ? "しても" : "すると"}、A の部屋に残りの黒マス ${need} 個を隣り合わせずに置く場所が足りなくなります`,
      };
    }
    if (kind === 3) {
      const [cells, [rule, ...way]] = rest;
      const others = way.filter((c) => !cells.includes(c));
      const several = cells.length > 1;
      const blackened = others.length > 0 ? "? と B をすべて" : "? をすべて";
      return {
        pointers,
        reasons: [...reasons, ...labeled("B", cellHighlights(others, "reason"))],
        cases: brokenCases(rest.slice(1)),
        guide: `${several ? "? のどれかを" : "? を"}黒マスにしたとき、A の部屋に黒マスを隣り合わせずに置く方法が何通り残るか数えて、${others.length > 0 ? "B も含めた" : ""}その置き方がルールに反しないか確かめてみましょう`,
        message: `${several ? "? のどれを黒マスにしても" : "? を黒マスにすると"}、A の部屋に黒マスを隣り合わせずに置く方法は ${blackened}黒マスにする 1 通りしかなく、その置き方では${brokenRule(rule)}`,
      };
    }
    const [ways, valid] = numbers;
    const cases = brokenCases(rest);
    return {
      pointers,
      reasons,
      cases,
      guide: `A の部屋に黒マスを隣り合わせずに置く方法は ${ways} 通りです。それぞれ、白マスが 3 つの部屋にまたがったり分断されたりしないか確かめて、残る置き方で ? がどうなるか比べてみましょう`,
      message:
        valid === 1
          ? `A の部屋に黒マスを隣り合わせずに置く方法は ${ways} 通りですが、${cases.length} 通りはルールに反するので、残るのは 1 通りだけです`
          : `A の部屋に黒マスを隣り合わせずに置く方法は ${ways} 通りですが、${cases.length} 通りはルールに反します。残る ${valid} 通りの置き方では、${valid === 2 ? "どちら" : "どれ"}でも ? は同じになります`,
    };
  },
);

/**
 * Words telling which white cells are cut off and what shuts them in, from facts as
 * `[[whether the border closes them in: 0 not, 1 all, 2 some of those each try shuts in], white
 * cells, black cells around them]`, the white cells
 * labeled `C` and the black cells not among `around` labeled `D`. `around` gives the labels of
 * black cells the text names already, in the order to tell them.
 */
function shutIn([[border], whites, walls]: number[][], around: [string, number[]][], [white, wall] = ["C", "D"]) {
  const known = around.filter(([, cells]) => cells.length === 0 || walls.some((c) => cells.includes(c)));
  const others = walls.filter((c) => !around.some(([, cells]) => cells.includes(c)));
  const labels = [...known.map(([label]) => label), ...(others.length > 0 ? [wall] : [])];
  const by = border
    ? labels.length > 0
      ? ` ${labels.join("・")} ${border === 2 ? "や" : "と"}盤面の端`
      : "盤面の端"
    : ` ${listed(labels, "・")} `;
  return {
    words: `白マス ${white} が${by}に囲まれて分断される`,
    highlights: [...labeled(white, cellHighlights(whites, "reason")), ...labeled(wall, cellHighlights(others, "reason"))],
  };
}

/**
 * A sentence telling that `?` becomes `value` because of `why`, setting a supposition of `?` as
 * its own clause before the conclusion, `beforeValue` going between the reason and the value.
 */
function because(why: string, value: string, end: string, beforeValue = ""): string {
  const supposed = /^([黒白]マス)にすると(.*)$/.exec(why);
  if (supposed) return `? を${supposed[1]}にすると、${supposed[2]}ので、? は${value}${end}`;
  return `? は${/^[A-Z?]/.test(why) ? " " : ""}${why}ので${beforeValue}${value}${end}`;
}

/** A sentence telling what `?` becomes for each reason, splitting `?` by reason when they differ. */
function byReason(reasons: { why: string; value: string }[], end: string): string {
  if (reasons.length === 1) return because(reasons[0].why, reasons[0].value, end);
  if (reasons.every(({ value }) => value === reasons[0].value)) return `? は、${reasons.map(({ why }) => `${why}マスも`).join("、")}${reasons[0].value}${end}`;
  return `? のうち、${reasons.map(({ why, value }) => `${why}マスは${value}`).join("、")}${end}`;
}

/**
 * When the black cells of a room can go in only a few ways, a cell outside the room may come out
 * the same in each: white as the neighbor of a black cell, white as it would cut the white cells
 * apart if black, or black as it would let white cells run through three rooms if white.
 */
const eitherWay = compiled(
  {
    id: "heyawake.either-way",
    principles: ["heyawake.two-ways"],
    name: "どっちにしても",
    kind: "pattern",
    lookFor: "黒マスの置き方が 2、3 通りに限られる部屋を探して、部屋のまわりのマスがどの置き方でも同じになるところを見てみましょう。",
    description:
      "部屋の黒マスの置き方が少ないときは、置き方ごとに部屋のまわりのマスがどうなるか比べます。" +
      "ある置き方では黒マスの隣なので白マス、別の置き方では黒マスにすると白マスが分断されるので白マス、というように、どの置き方でも同じになるマスは、そのとおりに決まります。" +
      "2×n の部屋の n で、長い辺の外側の端以外のマスが白マスになる「腹の白」や、盤面の端に立てた部屋の両脇が白マスになる「足下の白」もこの考え方です。",
    example: () => heyawakeExample(["bbbbbb", "baaaab", "baaaab", "bbbbbb"], { a: 4 }, ["top", "bottom", "left", "right"]),
    source: WIKI_HEYAWAKE,
    difficulty: 5,
  },
  (problem, { facts: [[r, valid, whites, blacks, broken], ...rest] }, lookFor, state) => {
    const room = problem.rooms[r];
    const ways = Array.from({ length: rest.length / 4 }, (_, i) => rest.slice(4 * i, 4 * i + 4));
    const cases = ways.map(([[beside, cutting, ...way], ...shut]) => {
      const cut = shutIn(shut, [["?", []], ["B", way]]);
      const reasons = [
        ...(beside ? [{ why: "B の隣になる", value: "白マス" }] : []),
        ...(cutting ? [{ why: `黒マスにすると${cut.words}`, value: "白マス" }] : []),
        ...(blacks > 0 ? [{ why: "白マスにすると 3 つの部屋にまたがる", value: "黒マス" }] : []),
      ];
      const roomWhites = room.cells.filter((c) => state.cells[c] === UNKNOWN && !way.includes(c));
      return {
        changes: [...setAll(way, BLACK), ...setAll(roomWhites, WHITE)],
        message: `黒マスを B に置いたとき、${byReason(reasons, "になります")}`,
        highlights: [...labeled("B", cellHighlights(way, "reason")), ...(cutting ? cut.highlights : [])],
      };
    });
    const whyWhite = [ways.some(([[beside]]) => beside) ? "黒マスの隣になる" : null, ways.some(([[, cutting]]) => cutting) ? "黒マスにすると白マスが分断される" : null]
      .filter((reason) => reason !== null)
      .join("か、");
    const placing = `A の部屋に黒マスを${broken > 0 ? "ルールに反しないように" : ""}置く`;
    return {
      pointers: pointTo(lookFor, cellHighlights(room.cells, "focus"), "枠で囲んだ部屋の黒マスの置き方ごとに、部屋のまわりのマスがどうなるか考えてみましょう。"),
      reasons: labeled("A", cellHighlights(room.cells, "reason")),
      cases,
      guide: `${placing}方法は ${valid} 通りです。それぞれの置き方で ? がどうなるか比べてみましょう`,
      message: `${placing}方法は ${valid} 通りありますが、${valid === 2 ? "どちらの" : "どの"}置き方でも${
        blacks === 0
          ? `、${because(whyWhite, "白マス", "になります", "、")}`
          : whites === 0
            ? `、${because("白マスにすると 3 つの部屋にまたがる", "黒マス", "になります")}`
            : " ? は同じになります"
      }`,
      tellsValue: blacks === 0 || whites === 0,
    };
  },
);

const crossingCorridor = compiled(
  {
    id: "heyawake.crossing-corridor",
    principles: ["heyawake.two-ways"],
    name: "渡り廊下",
    kind: "pattern",
    lookFor: "両方を白マスにすると白マスが 3 つの部屋にまたがってしまう 2 マスを探して、そのどちらとも斜めに黒マスでつながりそうなマスを見てみましょう。",
    description:
      "白マスをはさんだ 2 マスは、両方を白マスにすると白マスが 3 つの部屋にまたがってしまうことがあります。そのときはどちらかが黒マスです。" +
      "あるマスを黒マスにすると、2 マスのどちらが黒マスでも白マスが分断されてしまう（または黒マスが隣り合う）なら、そのマスは白マスです。" +
      "「どっちにしても作戦」の代表的な形です。",
    example: () =>
      heyawakeExample(["aabccc", "aabccc", "aabccc", "aabccc", "aabccc", "aabccc"], {}, ["bottom", "right"], [".o#o", "..o", ".o#o", "o.o", "#o"]),
    source: WIKI_HEYAWAKE,
    difficulty: 5,
  },
  (problem, { changes, facts: [pair, ...shut] }, lookFor) => {
    const fit = pairFit(problem, pair, changes, "A", lookFor, "両方を白マスにすると白マスが 3 つの部屋にまたがってしまう 2 マス", shut, ["C", "B"]);
    return {
      pointers: pointTo(fit.lookFor, cellHighlights(pair, "focus"), "枠で囲んだ 2 マスを両方白マスにできるか考えてみましょう。"),
      reasons: [...labeled("A", cellHighlights(pair, "reason")), ...fit.highlights],
      guide: `A の 2 マスを両方白マスにすると 3 つの部屋にまたがるので、どちらかは黒マスです。${fit.guide}`,
      message: `A の 2 マスは両方を白マスにすると 3 つの部屋にまたがるので、どちらかは黒マスです。${fit.message}`,
    };
  },
);

const numberEitherWay = compiled(
  {
    id: "heyawake.number-either-way",
    principles: ["heyawake.two-ways"],
    name: "数字系どっちにしても",
    kind: "pattern",
    lookFor: "黒マスがあと 1 つで、置ける場所が 2 マスに絞られた部屋を探して、その 2 マスのどちらとも斜めに黒マスでつながりそうなマスを見てみましょう。",
    description:
      "数字から、部屋の 2 マスのどちらかが黒マスと決まることがあります。" +
      "あるマスを黒マスにすると、2 マスのどちらが黒マスでも白マスが分断されてしまう（または黒マスが隣り合う）なら、そのマスは白マスです。",
    example: () => heyawakeExample(["abbbd", "acccc", "acccc", "acccc", "acccc"], { b: 1 }, ["bottom", "right"], ["..o", ".o#o", "o.o", "#o"]),
    source: WIKI_HEYAWAKE,
    difficulty: 5,
  },
  (problem, { changes, facts: [[r], pair, ...shut] }, lookFor) => {
    const room = problem.rooms[r];
    const fit = pairFit(problem, pair, changes, "B", lookFor, "黒マスがあと 1 つで、置ける場所が 2 マスに絞られた部屋", shut, ["C", "D"]);
    return {
      pointers: pointTo(fit.lookFor, cellHighlights(room.cells, "focus"), "枠で囲んだ部屋の、残り 1 つの黒マスが入る場所を見てみましょう。"),
      reasons: [...labeled("A", cellHighlights(room.cells, "reason")), ...labeled("B", cellHighlights(pair, "reason")), ...fit.highlights],
      guide: `A の部屋の残り 1 つの黒マスは B のどちらかに入ります。${fit.guide}`,
      message: `A の部屋の残り 1 つの黒マスは B のどちらかに入ります。${fit.message}`,
    };
  },
);

/**
 * The texts of a technique whitening cells that would cut the white cells apart whichever of a
 * pair is black, told by how the cells stand to the pair: touching both diagonally, as the pattern
 * is drawn, or beside one, which then cannot be black with them and leaves the other to be.
 */
function pairFit(
  problem: HeyawakeProblem,
  pair: number[],
  changes: Change[],
  label: string,
  lookFor: string,
  place: string,
  shut: number[][],
  letters: [string, string],
) {
  const besides = changes.map(({ index }) => problem.grid.cellNeighbors[index].filter((n) => pair.includes(n)).length);
  const cut = shut[1].length > 0 ? shutIn(shut, [["?", []], [label, pair]], letters) : undefined;
  const [white, wall] = letters;
  const walled = cut?.highlights.some((h) => h.label === wall) ?? false;
  const connected = cut ? `白マス ${white} がほかの白マスとつながったままでいられるか${walled ? `、${wall} の黒マスも合わせて` : ""}考えてみましょう` : "白マスがつながったままでいられるか考えてみましょう";
  const split = cut ? cut.words.replace(/される$/, "されてしまいます") : "白マスが分断されてしまいます";
  if (besides.every((count) => count === 0)) {
    return {
      lookFor,
      guide: `? を黒マスにしたとき、${label} のどちらが黒マスでも${connected}`,
      message: `? を黒マスにすると、${label} のどちらが黒マスでも${cut ? "、" : ""}${split}`,
      highlights: cut?.highlights ?? [],
    };
  }
  if (besides.every((count) => count === 1)) {
    return {
      lookFor: `${place}を探して、その片方と隣り合い、もう片方と斜めに接するマスを見てみましょう。`,
      guide: `? を黒マスにしたとき、${label} のうち ? の隣のマスは黒マスにできません。もう一方が黒マスでも${connected}`,
      message: `? を黒マスにすると、${label} のうち ? の隣のマスは黒マスにできないので、もう一方が黒マスになり、${split}`,
      highlights: cut?.highlights ?? [],
    };
  }
  return {
    lookFor: `${place}を探して、そのどちらが黒マスでも黒マスにできなくなるマスを見てみましょう。`,
    guide: `? を黒マスにしたとき、${label} のどちらが黒マスでも白マスがつながったままでいられるか考えてみましょう`,
    message: `? を黒マスにすると、${label} のどちらが黒マスでも白マスが分断されるか黒マスが隣り合ってしまいます`,
    highlights: [],
  };
}

/**
 * A room that takes one more black cell stands between white cells and two cells beyond it, each
 * in line with cells of its own: its black cell is in line with one of the two at most, so that
 * the other would run white through three rooms, and one of the two is black (the ジョイントの１
 * of Heyawake solvers, which carries 押し出しの１ on to the next room).
 */
const jointOne = compiled(
  {
    id: "heyawake.joint-one",
    name: "ジョイントの 1",
    kind: "pattern",
    lookFor: "黒マスがあと 1 つだけ入る部屋をはさんで、白マスとまっすぐ並んでいるマスを探してみましょう。",
    description:
      "黒マスがあと 1 つだけ入る部屋では、部屋の 2 つの列のうち、少なくとも一方には黒マスが入らず、白マスだけになります。" +
      "その列が外側の白マスとつながっていると、列の先のマスは、白マスが 3 つの部屋にまたがらないように黒マスになります。" +
      "どちらの列が白マスだけになるかは決まらなくても、2 つの列の先にあるマスのどちらかが黒マスだと分かります。" +
      "その 2 マスが、黒マスがあと 1 つの同じ部屋にあれば、その部屋のほかのマスは白マスです。「押し出しの 1」が部屋を 1 つ越えて届くので、「遠当て」とも呼ばれます。" +
      "2 マスのどちらが黒マスでも黒マスにできないマスも、白マスに決まります。" +
      "間に入って白マスの並びを伝える部屋は「ジョイントの 1」と呼ばれます。",
    example: () => heyawakeExample(["bjjrr", "bjjrr"], { j: 1, r: 1 }, ["top", "bottom", "left", "right"], ["o....", "o...."]),
    source: WIKI_HEYAWAKE,
    difficulty: 6,
  },
  (problem, { changes, facts: [[kind, j, x, y, bare], , whites, ...rest] }, lookFor, state) => {
    const room = problem.rooms[j];
    const joining = (runWhites: number[], some: boolean) => (runWhites.length === 0 ? " A のマスと" : some ? " A のマスや白マス C と" : "白マス C と");
    const blacks = room.cells.filter((c) => state.cells[c] === BLACK).length;
    const one = blacks > 0 ? `A の部屋は ${room.clue} ですが、黒マスがすでに ${blacks} つあるので、入る黒マスはあと 1 つです。` : "A は 1 の部屋です。";
    const pointers = pointTo(lookFor, cellHighlights(room.cells, "focus"), "枠で囲んだ部屋に入る黒マスは、あと 1 つです。部屋のマスとまっすぐ並んでいる、部屋の外のマスを見てみましょう。");
    const base = (runWhites: number[]) => [
      ...labeled("A", cellHighlights(room.cells, "reason")),
      ...labeled("B", cellHighlights([x, y], "reason")),
      ...labeled("C", cellHighlights(runWhites, "reason")),
    ];
    if (kind === 2) {
      const [, , thirdWhites] = rest;
      const all = [...new Set([...whites, ...thirdWhites])];
      const run = joining(all, bare === 1 || thirdWhites.length === 0);
      return {
        pointers,
        reasons: base(all),
        guide: `${one}B の 2 マスと ? のそれぞれとまっすぐ並ぶ A のマスに黒マスが入らないとき、その先のマスが${run}合わせてどうなるか考えて、3 マスのうちいくつが黒マスになるか数えてみましょう`,
        message:
          `${one}B の 2 マスと ? のそれぞれとまっすぐ並ぶ A のマスのうち、黒マスが入る並びは 1 つだけです。` +
          `残りの並びの先のマスは、白マスにすると${run}つながって 3 つの部屋にまたがるので、黒マスになります。` +
          "つまり B と ? の 3 マスのうち 2 マス以上が黒マスですが、B の 2 マスは隣り合っていて両方を黒マスにはできないので、? は黒マスです",
        tellsValue: true,
      };
    }
    const run = joining(whites, bare === 1);
    const either =
      `${one}B の 2 マスそれぞれとまっすぐ並ぶ A のマスのうち、少なくとも一方の並びには黒マスが入りません。` +
      `その並びの先の B は、白マスにすると${run}つながって 3 つの部屋にまたがるので、黒マスになります。つまり B のどちらかは黒マスです`;
    const eitherGuide = `${one}B の 2 マスそれぞれとまっすぐ並ぶ A のマスに黒マスが入らないとき、その先の B が${run}合わせてどうなるか考えてみましょう。`;
    if (kind === 0) {
      return {
        pointers,
        reasons: base(whites),
        guide: `${eitherGuide}そこから、B と同じ部屋の ? に黒マスが入るか考えてみましょう`,
        message: `${either}。B のある部屋に入る黒マスもあと 1 つなので、? には黒マスが入りません`,
        tellsValue: true,
      };
    }
    if (kind === 1) {
      return {
        pointers,
        reasons: base(whites),
        guide: `${eitherGuide}そこから、B の両方と隣り合う ? を黒マスにできるか考えてみましょう`,
        message: `${either}。? は B の両方と隣り合うので、黒マスにすると B が 2 マスとも白マスになってしまいます`,
      };
    }
    const fit = pairFit(problem, [x, y], changes, "B", lookFor, "黒マスがあと 1 つの部屋をはさんで、どちらかが黒マスになる 2 マス", rest, whites.length > 0 ? ["D", "E"] : ["C", "D"]);
    return {
      pointers: pointTo(fit.lookFor, cellHighlights(room.cells, "focus"), "枠で囲んだ部屋に入る黒マスは、あと 1 つです。部屋のマスとまっすぐ並んでいる、部屋の外のマスを見てみましょう。"),
      reasons: [...base(whites), ...fit.highlights],
      guide: `${eitherGuide}${fit.guide}`,
      message: `${either}。${fit.message}`,
    };
  },
);

/**
 * White cells joined as one take a pair of white cells side by side less than there are of them,
 * while each black cell holds the pairs at its sides alone: two in a corner, three along an
 * edge, four inside. Where every room has a number the black cells are counted, and they have to
 * lie along the edges of the board far enough to leave the white cells their pairs.
 */
const adjacencyCount = compiled(
  {
    id: "heyawake.adjacency-count",
    name: "隣り合う組の数え上げ",
    kind: "pattern",
    lookFor: "すべての部屋に数字がある盤面で、黒マスを盤面の隅や端にどれだけ置かなければならないか数えてみましょう。",
    description:
      "上下左右に隣り合う 2 マスを 1 組として、盤面にある組を数えます。" +
      "白マスがひとつながりになるには、白マスどうしの組が、少なくとも白マスの数より 1 少ない数だけ必要です。" +
      "黒マスどうしは隣り合わないので、黒マスを含む組は黒マスごとに別々で、黒マスが盤面の隅にあると 2 組、端にあると 3 組、内側にあると 4 組です。" +
      "すべての部屋に数字があれば黒マスと白マスの数が分かるので、盤面にある組の数から、白マスどうしに必要な組の数を引くと、黒マスを含んでよい組の数が分かります。" +
      "黒マスの多い盤面では、黒マスを隅や端に寄せないとその数を超えてしまいます。" +
      "白マスにすると残りの黒マスをどう置いても超えてしまうマスは黒マス、黒マスにすると超えてしまうマスは白マスです。",
    example: () => heyawakeExample(["aaaaa", "aaaaa", "aaaaa"], { a: 6 }),
    difficulty: 6,
  },
  (_, { changes, facts: [[kind, all, whites, held], rim] }, lookFor) => {
    const which = `${changes.length === 1 ? "? を" : changes.length === 2 ? "? のどちらを" : "? のどれを"}${kind === 0 ? "白マス" : "黒マス"}に`;
    return {
      pointers: pointTo(lookFor, cellHighlights(rim, "focus"), "枠で囲んだ、盤面の端に並ぶマスに、残りの黒マスをいくつ置けるか見てみましょう。"),
      reasons: [],
      guide: `隣り合う 2 マスの組が盤面にいくつあり、そのうちいくつが白マスどうしでなければならないかを数えて、${which}しても残りの黒マスを置けるか考えてみましょう`,
      message:
        `盤面には隣り合う 2 マスの組が ${all} 組あり、白マス ${whites} 個がひとつながりになるには、白マスどうしの組が少なくとも ${whites - 1} 組必要なので、黒マスを含む組は ${all - (whites - 1)} 組までです。` +
        "黒マスを含む組は、黒マスが隅にあると 2 組、端にあると 3 組、内側にあると 4 組です。" +
        `${which}${changes.length === 1 ? "すると" : "しても"}、黒マスを含む組は、残りの黒マスをできるだけ隅や端に置いても ${held} 組以上になります`,
    };
  },
);

const KEPT = -1;
const LEAVES_ROOM = 2;

interface CheckedWay {
  rule: number;
  blacks: number[];
  cells: number[];
}

/**
 * The ways to place the rest of the black cells of each room of `?` in either of the two ways the
 * cells are tied in, from facts giving for each [rooms], then for each room [room, ways] and for
 * each way [what it breaks, as `brokenCases` tells or `LEAVES_ROOM`, or `KEPT`, ...black cells]
 * followed by the cells where.
 */
function settlingWays(facts: number[][]): { room: number; ways: CheckedWay[] }[][] {
  let i = 0;
  const next = () => facts[i++];
  return [0, 1].map(() =>
    Array.from({ length: next()[0] }, () => {
      const [room, count] = next();
      return {
        room,
        ways: Array.from({ length: count }, () => {
          const [rule, ...blacks] = next();
          return { rule, blacks, cells: next() };
        }),
      };
    }),
  );
}

/**
 * The ways the rooms of `?` can take the rest of their black cells when the cells `black` are
 * black and `white` white, each telling what `?` becomes or which rule it breaks; one telling `?`
 * beside a black cell instead when none of it is left to the ways.
 */
function settlingCases(
  problem: HeyawakeProblem,
  state: BoardState,
  label: string,
  black: number[],
  white: number[],
  rooms: { room: number; ways: CheckedWay[] }[],
  targets: Change[],
  placedLabel: string,
): ContradictionCase[] {
  const board = state.cells.slice();
  for (const c of black) board[c] = BLACK;
  for (const c of white) board[c] = WHITE;
  const tied = [...setAll(black, BLACK), ...setAll(white, WHITE)];
  if (rooms.length === 0) return [{ changes: tied, message: `${label} が黒マスのとき、? は黒マスの隣なので白マスです`, highlights: [] }];
  const targeted = new Set(targets.map((ch) => ch.index));
  return rooms.flatMap(({ room, ways }) => {
    const undecided = problem.rooms[room].cells.filter((c) => board[c] === UNKNOWN);
    const here = targets.filter((ch) => problem.roomOf[ch.index] === room);
    const values = new Set(here.map((ch) => ch.value));
    const becomes = values.size > 1 ? "盤面に示したとおりになります" : `${values.has(BLACK) ? "黒マス" : "白マス"}になります`;
    return ways.map(({ rule, blacks, cells }) => {
      const others = blacks.filter((c) => !targeted.has(c));
      const placed =
        blacks.length === 0
          ? `${label} が黒マスのとき、? のある部屋の黒マスは数字の数だけそろうので、`
          : `${label} が黒マスで、${others.length > 0 ? `部屋の黒マスを ${placedLabel} に置くと` : "部屋の黒マスを盤面のように置くと"}、`;
      const broken =
        rule === LEAVES_ROOM ? "まわりの部屋に黒マスをルールに反しないように置けなくなります" : brokenRule(rule);
      return {
        changes: [...tied, ...undecided.map((index) => ({ layer: "cells" as const, index, value: blacks.includes(index) ? BLACK : WHITE }))],
        message: `${placed}${rule === KEPT ? `? は${becomes}` : broken}`,
        highlights: [...labeled(placedLabel, cellHighlights(others, "reason")), ...(rule === KEPT ? [] : rule === LEAVES_ROOM ? cellHighlights(cells, "error") : brokenWhere(rule, cells))],
      };
    });
  });
}

/** The white cells in line with two of `cells` that would run through three rooms with them white. */
function runWhites(problem: HeyawakeProblem, state: BoardState, cells: number[]): number[] {
  const { grid, borderEdges } = problem;
  const whites = new Set<number>();
  for (const horizontal of [true, false]) {
    const lines = horizontal ? grid.rows : grid.cols;
    const length = horizontal ? grid.cols : grid.rows;
    for (let l = 0; l < lines; l++) {
      const line = Array.from({ length }, (_, i) => (horizontal ? grid.cell(l, i) : grid.cell(i, l)));
      const white = (i: number) => i >= 0 && i < length && state.cells[line[i]] === WHITE;
      for (let i = 0; i < length; i++) {
        if (!cells.includes(line[i])) continue;
        let j = i + 1;
        while (white(j)) j++;
        if (j >= length || !cells.includes(line[j])) continue;
        let from = i;
        while (white(from - 1)) from--;
        let to = j;
        while (white(to + 1)) to++;
        const borders = Array.from({ length: to - from }, (_, k) => from + k).filter((k) => borderEdges.has(grid.edgeBetween(line[k], line[k + 1])));
        if (borders.length < 2) continue;
        const span = line.slice(Math.min(i, borders[0]), Math.max(j, borders[borders.length - 1] + 1) + 1);
        for (const c of span) if (state.cells[c] === WHITE) whites.add(c);
      }
    }
  }
  return [...whites];
}

const BY_ADJACENT = 1;
const BY_RUN = 2;
const BY_NUMBER = 4;
const BY_ROOM_WAYS = 8;

/** What breaks when `?` is black, from whether it touches a black cell and whether it cuts the white cells apart, ending to go on with the sentence. */
function brokenBy([beside, cutting]: number[], ending: "終止" | "連用"): string {
  const breaks = [beside ? "黒マスが隣り合う" : null, cutting ? "白マスが分断される" : null].filter((w) => w !== null).join("か");
  return ending === "終止" ? breaks : breaks.replace(/隣り合う$/, "隣り合い").replace(/分断される$/, "分断され");
}

/**
 * Words telling that the black cells `black`, labeled `label`, take a room beyond its number,
 * `count` telling the black cells of a room with them; undefined when they take none so.
 */
function overfilled(problem: HeyawakeProblem, black: number[], label: string, count: (room: number) => number): string | undefined {
  const rooms = [...new Set(black.map((c) => problem.roomOf[c]))];
  const room = rooms.find((r) => problem.rooms[r].clue >= 0 && count(r) > problem.rooms[r].clue);
  if (room === undefined) return undefined;
  const { clue } = problem.rooms[room];
  const inside = black.filter((c) => problem.roomOf[c] === room).length;
  return inside > 1 ? `数字 ${clue} の部屋に ${label} の ${inside} マスが入って、黒マスが ${clue} を超えてしまう` : `${label} の入る数字 ${clue} の部屋の黒マスが ${clue} を超えてしまう`;
}

/** The room a way leaves no placement in, framed and named as a whole. */
function stuckRoom(cells: number[] | undefined, label: string): Highlight[] | undefined {
  return cells?.length ? labeled(label, cellHighlights(cells, "reason")) : undefined;
}

/**
 * Cells tied by the rules so that either the ones of A are all black and those of B all white, or
 * the other way around, as found from implications between cells black or white. A cell that
 * would break a rule as black in both ways is white: the どっちにしても作戦 at its most general.
 */
const twoWays = compiled(
  {
    id: "heyawake.two-ways",
    name: "どっちにしても作戦",
    kind: "pattern",
    lookFor: "黒マスが互い違いに入るしかないマスの並びを探して、その並びのそばのマスを見てみましょう。",
    description:
      "黒マスが隣り合わないことや、白マスが 3 つの部屋にまたがらないことから、マスどうしが結び付くことがあります。" +
      "例えば、隣り合う 2 マスを両方白マスにすると 3 つの部屋にまたがるなら、ちょうど一方が黒マスです。" +
      "こうした結び付きをたどると、あるマスの並び A と B について、A がすべて黒マスで B がすべて白マスか、その逆かの 2 通りに絞られることがあります。" +
      "そのそばのマスを黒マスにすると、どちらの場合も黒マスが隣り合うか白マスが分断されるなら、そのマスは白マスです。" +
      "部屋の残りの黒マスの置き方から、どちらの場合も同じになるマスも、そのとおりに決まります。" +
      "足下の白、どっちにしても、渡り廊下、数字系どっちにしても、どちらかの黒の壁も、この考え方で説明できます。",
    example: () => heyawakeExample(["abcd", "abcd", "abcd", "eeee"], {}, ["bottom", "right"], ["...o", "...o", "...o"]),
    source: WIKI_HEYAWAKE,
    difficulty: 6,
  },
  (problem, { changes, facts: [[by, kind, broken, failing, leaving, starving], a, b, ...rest] }, lookFor, state) => {
    const runs = by & BY_RUN ? runWhites(problem, state, [...a, ...b]) : [];
    const alongRuns = runs.length > 0 ? "C の白マスと並んで " : "";
    const caseLetters: [string, string] = runs.length > 0 ? ["D", "E"] : ["C", "D"];
    const rules = [
      by & BY_ADJACENT ? "黒マスが隣り合わないこと" : null,
      by & BY_RUN ? `白マスが ${alongRuns}3 つの部屋にまたがらないこと` : null,
      by & BY_NUMBER ? "部屋の数字の数だけ黒マスが入ること" : null,
      by & BY_ROOM_WAYS ? "部屋の黒マスの置き方が 2 通りしかないこと" : null,
    ].filter((rule) => rule !== null);
    const all = a.length === 2 && b.length === 2 ? " 2 マスとも" : a.length > 1 || b.length > 1 ? "すべて" : "";
    const tied = `${rules.join("と、")}から、A と B は一方が${all}黒マス、もう一方が${all}白マスです`;
    const someA = a.length === 1 ? "A " : a.length === 2 ? "A の一方" : "A のどれか";
    const restA = (value: string) => (a.length === 1 ? "" : a.length === 2 ? `もう一方の A も${value}` : `残りの A はすべて${value}`);
    const allB = b.length === 1 ? "" : b.length === 2 ? " 2 マスとも" : "すべて";
    const follow =
      a.length === 1 && b.length === 1 && by === (BY_ADJACENT | BY_RUN)
        ? `A と B は隣り合うので両方を黒マスにはできず、両方を白マスにすると白マスが ${alongRuns}3 つの部屋にまたがるので、どちらか一方だけが黒マスです`
        : `${someA}を黒マスにすると、${rules.join("と、")}から、${a.length > 1 ? `${restA("黒マス")}、` : ""}B は${allB}白マスに決まります。` +
          `${someA}を白マスにすると、同じように B は${allB}黒マス${a.length > 1 ? `、${restA("白マス")}` : ""}に決まるので、A と B のどちらか一方が${all}黒マスです`;
    const pointers = pointTo(lookFor, cellHighlights([...a, ...b], "focus"), "枠で囲んだマスの、黒マスの入り方を考えてみましょう。");
    const reasons = [...labeled("A", cellHighlights(a, "reason")), ...labeled("B", cellHighlights(b, "reason")), ...labeled("C", cellHighlights(runs, "reason"))];
    // Leaving a room around without a way rules out a placement too, which the hint has to tell.
    const placing = (around: number | undefined) => `部屋に残りの黒マスを${around ? "、ルールに反せず、まわりの部屋にも黒マスを置けるように" : "ルールに反しないように"}置`;
    const blacksIn = (room: number, black: number[]) => problem.rooms[room].cells.filter((c) => state.cells[c] === BLACK || black.includes(c)).length;
    if (kind === 2) {
      const [bad, good] = failing === 0 ? ["A", "B"] : ["B", "A"];
      const [badCells, goodCells] = failing === 0 ? [a, b] : [b, a];
      const outside = changes.filter((ch) => !a.includes(ch.index) && !b.includes(ch.index));
      const beyond = outside.length > 0;
      const over = broken === 4 ? overfilled(problem, badCells, bad, (room) => blacksIn(room, badCells)) : undefined;
      const stuck = broken === 4 && !over ? stuckRoom(rest[0], caseLetters[0]) : undefined;
      // A room the way fills already breaks a rule with its rest white, which [rule] and the cells
      // where tell after the room.
      const [filledRule, filledWhere] = stuck && rest[1] ? [rest[1][0], rest[2]] : [undefined, []];
      const filledRest = filledRule === undefined ? [] : rest[0].filter((c) => state.cells[c] === UNKNOWN && !a.includes(c) && !b.includes(c));
      const leftRoom = filledRule === LEAVES_ROOM ? stuckRoom(filledWhere, caseLetters[1]) : undefined;
      const breaks = over
        ? `、${over}`
        : filledRule !== undefined
          ? `、${caseLetters[0]} の部屋の黒マスは数字の数だけそろい、残りのマスが白マスになって、${
              filledRule === LEAVES_ROOM ? `${caseLetters[1]} の部屋に黒マスをルールに反しないように置けなくなる` : filledRule === 0 ? "白マスがまっすぐ 3 つの部屋にまたがってしまう" : "白マスが分断されてしまう"
            }`
          : stuck
            ? `、${caseLetters[0]} の${placing(starving)}けなくなる`
            : ["", "黒マスが隣り合ってしまう", "白マスが分断されてしまう", "白マスが 3 つの部屋にまたがってしまう", "部屋に残りの黒マスをルールに反しないように置けなくなる"][broken];
      const filled = outside.every((ch) => ch.value === WHITE && problem.rooms[problem.roomOf[ch.index]].clue === blacksIn(problem.roomOf[ch.index], goodCells));
      const cut = broken === 2 ? shutIn(rest, [[bad, failing === 0 ? a : b]], caseLetters) : undefined;
      const settled = `${tied}。${bad} が黒マスだと${breaks}ので、${good} が黒マス、${bad} が白マスです`;
      return {
        pointers,
        reasons: [...reasons, ...(stuck ?? []), ...(leftRoom ?? [])],
        cases: [
          {
            changes: [...setAll(failing === 0 ? a : b, BLACK), ...setAll(failing === 0 ? b : a, WHITE), ...setAll(filledRest, WHITE)],
            message: `${bad} が黒マスだと${cut ? `、${cut.words.replace(/される$/, "されてしまう")}` : breaks}ので、成り立ちません`,
            highlights: cut?.highlights ?? [...(stuck ?? []), ...(filledRule === undefined ? [] : (leftRoom ?? brokenWhere(filledRule, filledWhere)))],
          },
        ],
        guide: `${follow}。${bad} を黒マスにしたとき${leftRoom ? `、${caseLetters[0]} の部屋の残りのマスが白マスになっても ${caseLetters[1]} の部屋に黒マスを置けるか` : filledRule !== undefined ? ` ${caseLetters[0]} の部屋の残りのマスがどうなるか` : stuck ? ` ${caseLetters[0]} の部屋に残りの黒マスを置けるか` : "ルールに反しないか"}確かめて、そこから ${beyond ? "?" : "A と B"} がどうなるか考えてみましょう`,
        message: `${settled}${
          !beyond ? "" : filled ? `。${good} が黒マスなので、? のある部屋の黒マスは数字の数だけそろい、? は白マスです` : `。? は、そのうえで ? のある${placing(leaving)}いたときのとおりに決まります`
        }`,
        tellsValue: true,
        ...(beyond ? { messageOfReasons: settled } : {}),
        // Only a room left without a placement, as the player has to try its ways, while the other rules break at a glance.
        ...(stuck ? { fails: { layer: "cells" as const, index: badCells[0], value: BLACK } } : {}),
      };
    }
    if (kind === 1) {
      const ways = settlingWays(rest);
      const filled = ways.every((rooms) => rooms.length > 0 && rooms.every(({ ways }) => ways.length === 1 && ways[0].rule === KEPT && ways[0].blacks.length === 0));
      return {
        pointers,
        reasons,
        cases: ways.flatMap((rooms, i) => (i === 0 ? settlingCases(problem, state, "A", a, b, rooms, changes, caseLetters[0]) : settlingCases(problem, state, "B", b, a, rooms, changes, caseLetters[0]))),
        guide: filled
          ? `${follow}。A と B のどちらが黒マスのときも、? のある部屋に黒マスがいくつ入るか見てみましょう`
          : `${follow}。A と B のどちらが黒マスのときも、? のある部屋に残りの黒マスをどう置けるか${leaving ? "（まわりの部屋に黒マスを置けなくならないかも含めて）" : ""}考えてみましょう`,
        message: filled
          ? `${tied}。どちらが黒マスでも、? のある部屋の黒マスは数字の数だけそろうので、? は白マスです`
          : `${tied}。どちらが黒マスでも、? のある${placing(leaving)}くと、? は同じになります`,
        tellsValue: filled,
      };
    }
    const flags = [rest[0], rest[4]];
    const whenBlack = (label: string, black: number[], white: number[], [[beside, cutting], ...shut]: number[][]) => {
      const cut = shutIn(shut, [["?", []], [label, black]], caseLetters);
      const reasons = [
        ...(beside ? [{ why: "黒マスの隣になる", value: "白マス" }] : []),
        ...(cutting ? [{ why: `黒マスにすると${cut.words}`, value: "白マス" }] : []),
      ];
      return {
        changes: [...setAll(black, BLACK), ...setAll(white, WHITE)],
        message: `${label} が黒マスのとき、${byReason(reasons, "です")}`,
        highlights: cutting ? cut.highlights : [],
      };
    };
    return {
      pointers,
      reasons,
      cases: [whenBlack("A", a, b, rest.slice(0, 4)), whenBlack("B", b, a, rest.slice(4, 8))],
      guide: `${follow}。A が黒マスの場合と B が黒マスの場合のそれぞれで、? を黒マスにできるか考えてみましょう`,
      message:
        brokenBy(flags[0], "終止") === brokenBy(flags[1], "終止")
          ? `${tied}。? を黒マスにすると、A と B のどちらが黒マスでも、${brokenBy(flags[0], "終止")}ので、? は白マスです`
          : `${tied}。? を黒マスにすると、A が黒マスなら${brokenBy(flags[0], "連用")}、B が黒マスなら${brokenBy(flags[1], "終止")}ので、? は白マスです`,
      tellsValue: true,
    };
  },
);

interface NamedPair {
  pair: [number, number];
  letter: string;
  /** Whether both cells white would make white cells run through three rooms, or else a room needs a black cell there. */
  run: boolean;
}

/** The pairs given as (cell, cell, whether of a run) each, named with letters from the `first` on. */
function namePairs(flat: number[], first: number): NamedPair[] {
  const pairs: NamedPair[] = [];
  for (let i = 0; i < flat.length; i += 3) pairs.push({ pair: [flat[i], flat[i + 1]], letter: letter(first + i / 3), run: flat[i + 2] === 1 });
  return pairs;
}

function letters(pairs: NamedPair[]): string {
  return listed(pairs.map((p) => p.letter));
}

/** Sentences telling why each pair has a black cell. */
function whyPairs(pairs: NamedPair[]): string[] {
  const each = (some: NamedPair[]) => (some.length === 1 ? `${some[0].letter} の 2 マスは` : `${letters(some)} はそれぞれ 2 マスの組で、${some.length === 2 ? "どちらも" : "どれも"}`);
  const runs = pairs.filter((p) => p.run);
  const numbers = pairs.filter((p) => !p.run);
  return [
    ...(runs.length > 0 ? [`${each(runs)}両方を白マスにすると 3 つの部屋にまたがるので、どちらかが黒マスです`] : []),
    ...(numbers.length > 0 ? [`${each(numbers)}部屋の残りの黒マスが入るのがそこだけなので、どちらかが黒マスです`] : []),
  ];
}

/**
 * Sentences telling why the pairs only `?` black makes have a black cell, after the ones that
 * tell what else it makes black, if any, and as more of what is told before unless they are `alone`.
 */
function whyMadePairs(pairs: NamedPair[], cascaded: boolean, alone: boolean): string[] {
  const reasons: [NamedPair[], string][] = [
    [pairs.filter((p) => p.run), "両方を白マスにすると 3 つの部屋にまたがるようになる"],
    [pairs.filter((p) => !p.run), "部屋の残りの黒マスが入るのがそこだけになる"],
  ];
  return reasons
    .filter(([some]) => some.length > 0)
    .map(([some, why], i) => {
      const made = i > 0 ? "" : cascaded ? "黒マスの隣は白マスなので、" : "? を黒マスにして隣を白マスにすると、";
      return `${made}${letters(some)} の 2 マス${alone && i === 0 ? "は" : "も"}、${some.length > 1 ? "それぞれ" : ""}${why}ので、どちらかが黒マスになります`;
    });
}

/** Sentences telling that the pairs make a wall with black cells. */
function wallOfNamedPairs(pairs: NamedPair[]): string[] {
  if (pairs.length === 0) return [];
  if (pairs.length === 1) return [`${pairs[0].letter} は、組のどちらが黒マスになっても黒マスと斜めにつながるので、壁の一部になります`];
  return [`${letters(pairs)} は、組のどちらが黒マスになっても黒マスやほかの組と斜めにつながるので、つながって壁になります`];
}

function pairHighlights(pairs: NamedPair[], role: Highlight["role"]): Highlight[] {
  return pairs.flatMap(({ pair, letter }) => labeled(letter, cellHighlights(pair, role)));
}

/** The cells reached from one past neither black cells nor those of the wall. */
function partOf(grid: Grid, state: BoardState, wall: Set<number>, from: number): Set<number> {
  const seen = new Set([from]);
  const stack = [from];
  while (stack.length > 0) {
    for (const n of grid.cellNeighbors[stack.pop()!]) {
      if (state.cells[n] === BLACK || wall.has(n) || seen.has(n)) continue;
      seen.add(n);
      stack.push(n);
    }
  }
  return seen;
}

/** Which of the two white cells split apart lies on the smaller side, which a wall reaching few sides closes in. */
function enclosedOf(grid: Grid, state: BoardState, pairs: NamedPair[], split: number[]): number {
  const walled = new Set(pairs.flatMap(({ pair }) => pair));
  const size = (from: number) => partOf(grid, state, walled, from).size;
  return size(split[1]) < size(split[0]) ? split[1] : split[0];
}

const MAX_PAIRS_TRIED = 10;

/** The cells that may be cut off with the white cell, by which of each pair of the wall is black. */
function mayBeCutOff(grid: Grid, state: BoardState, pairs: NamedPair[], cell: number): Set<number> {
  if (pairs.length > MAX_PAIRS_TRIED) return partOf(grid, state, new Set(), cell);
  const cells = new Set<number>();
  for (let choice = 0; choice < 1 << pairs.length; choice++) {
    const black = new Set(pairs.map(({ pair }, i) => pair[(choice >> i) & 1]));
    for (const c of partOf(grid, state, black, cell)) cells.add(c);
  }
  return cells;
}

/**
 * How a wall of black cells and pairs splits the white cells, told by the sides of the board it
 * goes between rather than by two white cells it splits, which may lie far apart on a large
 * board, or else by the white cell `enclosed` it closes in, with the sides that help it to. A pair
 * reaches a side only with both its cells on it, as either may be the black one.
 */
function wallSplits(grid: Grid, state: BoardState, blacks: number[], pairs: NamedPair[], enclosed: number, name: string): string {
  const sides = [
    ["上端", (r: number) => r === 0],
    ["下端", (r: number) => r === grid.rows - 1],
    ["左端", (_: number, c: number) => c === 0],
    ["右端", (_: number, c: number) => c === grid.cols - 1],
  ] as const;
  const on = (cell: number, at: (r: number, c: number) => boolean) => {
    const { r, c } = grid.cellPosition(cell);
    return at(r, c);
  };
  const part = [...mayBeCutOff(grid, state, pairs, enclosed)];
  const closing = sides.filter(([, at]) => part.some((c) => on(c, at)));
  const reached = closing.filter(([, at]) => blacks.some((b) => on(b, at)) || pairs.some(({ pair }) => pair.every((c) => on(c, at))));
  const names = (some: typeof closing) => some.map(([side]) => side).join("・");
  if (reached.length > 2) return `盤面の${names(reached)}につながって白マスを分断し`;
  if (reached.length === 2) return `盤面の${reached[0][0]}から${reached[1][0]}まで続いて白マスを分断し`;
  const helped = closing.length === 0 ? "" : `盤面の${closing.length > 2 ? "端" : names(closing)}と合わせて`;
  return `${helped}白マス ${name} を囲んで分断し`;
}

/**
 * Words telling how the cells of the cascade follow from `cell` black, given as (black cell, white
 * cell it made, cell made black, whether that pair is of a run) each, the cells named with letters
 * in the order they come, and highlights of them.
 */
function explainCascade(cell: number, flat: number[]) {
  const causes: { by: number; white: number; black: number; run: boolean }[] = [];
  for (let i = 0; i < flat.length; i += 4) causes.push({ by: flat[i], white: flat[i + 1], black: flat[i + 2], run: flat[i + 3] === 1 });
  const names = new Map([[cell, "?"]]);
  const name = (c: number) => {
    if (!names.has(c)) names.set(c, letter(names.size - 1));
    return names.get(c)!;
  };
  for (const { white, black } of causes) {
    name(white);
    name(black);
  }
  const whyOf = (run: boolean) => (run ? "両方を白マスにすると 3 つの部屋にまたがる" : "部屋の残りの黒マスが入るのがそこだけな");
  const reasons = [...new Set(causes.map((c) => c.run))].map((run) => {
    const pairs = causes.filter((c) => c.run === run).map(({ white, black }) => `${name(white)} と ${name(black)}`);
    return pairs.length === 1 ? `${pairs[0]} は、${whyOf(run)}ので、どちらかが黒マスです` : `${pairs.join("、")} は、それぞれ${whyOf(run)}ので、どちらかが黒マスです`;
  });
  const [first, ...rest] = [...new Set(causes.map((c) => c.by))];
  const blacksBy = (by: number) => listed(causes.filter((c) => c.by === by).map((c) => name(c.black)));
  const whites = [...new Set(causes.filter((c) => c.by === first).map((c) => c.white))];
  const madeBlack = (white: number) => listed(causes.filter((c) => c.by === first && c.white === white).map((c) => name(c.black)));
  // The first step shows how a black cell carries over to a pair; the rest go the same way, so
  // naming what each makes black is enough.
  const steps =
    first === undefined
      ? []
      : [
          whites.length === 1
            ? `${name(first)} を黒マスにすると、${name(whites[0])} が白マスになるので、${madeBlack(whites[0])} が黒マスになります`
            : `${name(first)} を黒マスにすると、${whites.map((w) => `${name(w)} が白マスになるので ${madeBlack(w)} が`).join("、")}黒マスになります`,
          ...(rest.length > 0 ? [`同じように、${rest.map((by) => `${name(by)} から ${blacksBy(by)}`).join("、")} が黒マスになります`] : []),
        ];
  const named = [...names.keys()].filter((c) => c !== cell);
  return {
    sentences: [...reasons, ...steps],
    pairs: causes.map(({ white, black }) => `${name(white)} と ${name(black)}`),
    highlights: named.flatMap((c) => labeled(names.get(c)!, cellHighlights([c], "reason"))),
    letters: named.length,
    names,
    blacks: causes.map((c) => c.black),
  };
}

/**
 * The contradiction of white cells cut apart by a wall of pairs whichever cell of each is black,
 * from the pairs as (cell, cell, whether of a run) each and the two white cells split apart. The
 * black cells the wall goes on through are named, so that the text tells the whole of it.
 */
export function wallContradiction(grid: Grid, state: BoardState, flat: number[], split: number[]): { message: string; highlights: Highlight[] } {
  const pairs = namePairs(flat, 0);
  const blacks = blacksAlongWall(grid, state, pairs, split[0]);
  const blackLetters = blacks.map((_, i) => letter(pairs.length + i));
  const enclosed = enclosedOf(grid, state, pairs, split);
  const enclosedLetter = letter(pairs.length + blacks.length);
  const splits = wallSplits(grid, state, blacks, pairs, enclosed, enclosedLetter);
  const named = splits.includes(`白マス ${enclosedLetter}`) ? labeled(enclosedLetter, cellHighlights([enclosed], "error")) : [];
  const cut = blacks.length > 0 ? `この壁と黒マス ${listed(blackLetters)} が斜めにつながって、${splits}ています` : `この壁は${splits}ています`;
  return {
    message: [...whyPairs(pairs), ...wallOfNamedPairs(pairs), cut].join("。") + "。",
    highlights: [...pairHighlights(pairs, "error"), ...blacks.flatMap((c, i) => labeled(blackLetters[i], cellHighlights([c], "error"))), ...named],
  };
}

/**
 * The black cells standing between the white cell `from` and the rest with the pairs, in the order
 * they go on from the last pair.
 */
function blacksAlongWall(grid: Grid, state: BoardState, pairs: NamedPair[], from: number): number[] {
  const walled = new Set(pairs.flatMap(({ pair }) => pair));
  const open = (c: number) => state.cells[c] !== BLACK && !walled.has(c);
  const inside = new Set([from]);
  const stack = [from];
  const around = new Set<number>();
  while (stack.length > 0) {
    const c = stack.pop()!;
    for (const n of grid.cellNeighbors[c]) {
      if (state.cells[n] === BLACK) around.add(n);
      else if (open(n) && !inside.has(n)) {
        inside.add(n);
        stack.push(n);
      }
    }
  }
  const left = [...around].filter((b) => grid.cellNeighbors[b].some((n) => state.cells[n] !== BLACK && !inside.has(n)));
  const apart = (a: number, b: number) => {
    const [p, q] = [grid.cellPosition(a), grid.cellPosition(b)];
    return Math.max(Math.abs(p.r - q.r), Math.abs(p.c - q.c));
  };
  const ordered: number[] = [];
  let last: number[] = pairs[pairs.length - 1].pair;
  while (left.length > 0) {
    const near = (c: number) => Math.min(...last.map((l) => apart(c, l)));
    const best = left.reduce((b, c) => (near(c) < near(b) ? c : b));
    left.splice(left.indexOf(best), 1);
    ordered.push(best);
    last = [best];
  }
  return ordered;
}

function diagonalCells(grid: Grid, cell: number): number[] {
  const { r, c } = grid.cellPosition(cell);
  return [grid.cell(r - 1, c - 1), grid.cell(r - 1, c + 1), grid.cell(r + 1, c - 1), grid.cell(r + 1, c + 1)].filter((n) => n >= 0);
}

function touchesBlackDiagonally(grid: Grid, state: BoardState, cell: number): boolean {
  return diagonalCells(grid, cell).some((n) => state.cells[n] === BLACK);
}

const pairWall = compiled(
  {
    id: "heyawake.pair-wall",
    principles: ["heyawake.two-ways"],
    name: "どちらかの黒の壁",
    kind: "pattern",
    lookFor: "どちらかが黒マスになる 2 マスの組が、黒マスと斜めにつながって並んでいるところを探してみましょう。",
    description:
      "両方を白マスにすると 3 つの部屋にまたがってしまう 2 マスは、どちらかが黒マスになる組です。" +
      "部屋の残りの黒マスが入る場所が 2 マスしかないときも、その 2 マスが組になります。" +
      "組の 2 マスがどちらも同じ黒マスと斜めに接していれば、どちらが黒マスになっても、その黒マスと斜めにつながります。" +
      "こうして黒マスと組が斜めにつながっていくと、どちらが黒マスかは決まらないまま、白マスを分ける壁ができます。" +
      "あるマスを黒マスにすると、この壁で白マスが分断されてしまうなら、そのマスは白マスです。" +
      "黒マスにしたマスの隣が組の片方なら、そこは白マスになるので、組のもう一方が黒マスになって壁に加わります。" +
      "例えば幅 1 の部屋に 1 マスおきに黒マスが並ぶと、間の白マスの上下（左右）が組になり、部屋に沿って壁ができます。",
    example: () => heyawakeExample(["aaaaaaa", "aaaaaaa", "bbbbbbb", "ccccccc", "ccccccc"], {}, [], ["...o", "o.o.o", "#o#o#o", "o.o.o", "...o"]),
    source: WIKI_HEYAWAKE,
    difficulty: 6,
  },
  (problem, { facts: [[x], causes, wallPairs, split, already] }, lookFor, state) => {
    const cascade = explainCascade(x, causes);
    // Named in the order they are told, the pairs the board holds before those only ? makes.
    const inWall = namePairs(wallPairs, cascade.letters);
    const told = [1, 0].flatMap((held) => inWall.filter((_, i) => already[i] === held)).map((p, i) => ({ ...p, letter: letter(cascade.letters + i) }));
    const walls = inWall.map(({ pair }) => told.find((p) => p.pair[0] === pair[0] && p.pair[1] === pair[1])!);
    const held = told.slice(0, already.filter((v) => v === 1).length);
    const made = told.slice(held.length);
    const alone = held.length === 0 && cascade.pairs.length === 0;
    const known =
      made.length > 0
        ? [...whyPairs(held), ...cascade.sentences, ...whyMadePairs(made, cascade.letters > 0, alone), ...wallOfNamedPairs(told)]
        : [...whyPairs(told), ...wallOfNamedPairs(told), ...cascade.sentences];
    const then = cascade.letters > 0 || made.length > 0 ? "すると" : "? を黒マスにすると、";
    const placed: BoardState = { ...state, cells: state.cells.map((v, c) => (c === x || cascade.blacks.includes(c) ? BLACK : v)) };
    const blacks = blacksAlongWall(problem.grid, placed, walls.length > 0 ? walls : [{ pair: [x, x], letter: "", run: false }], split[0]);
    const enclosed = enclosedOf(problem.grid, placed, walls, split);
    const enclosedName = cascade.names.get(enclosed) ?? letter(cascade.letters + walls.length);
    const splits = wallSplits(problem.grid, placed, blacks, walls, enclosed, enclosedName);
    const named = splits.includes(`白マス ${enclosedName}`) && !cascade.names.has(enclosed) ? labeled(enclosedName, cellHighlights([enclosed], "reason")) : [];
    const cut = `${walls.length > 0 ? "黒マスと組でできた壁" : "斜めにつながった黒マス"}が${splits}てしまいます`;
    return {
      pointers: pointTo(
        walls.some(({ pair }) => pair.some((c) => touchesBlackDiagonally(problem.grid, state, c)))
          ? lookFor
          : "黒マスにすると、どちらかが黒マスになる 2 マスの組と斜めにつながって、白マスを分ける壁ができるマスを探してみましょう。",
        cellHighlights([x], "focus"),
        "枠で囲んだマスを黒マスにしたとき、まわりの組がどうつながるか見てみましょう。",
      ),
      reasons: [...cascade.highlights, ...pairHighlights(told, "reason"), ...cellHighlights(blacks.filter((b) => state.cells[b] === BLACK), "reason")],
      ...(named.length > 0 ? { fills: named } : {}),
      guide: [
        ...(held.length > 0 ? [`${letters(held)} は${held.length > 1 ? "それぞれ、" : "、"}どちらかが黒マスになる 2 マスの組です`] : []),
        ...(cascade.pairs.length > 0 ? [`${cascade.pairs.join("、")} ${held.length > 0 ? "も" : "は"}、${cascade.pairs.length > 1 ? "それぞれ" : ""}どちらかが黒マスになります`] : []),
        ...(made.length > 0 ? [`? を黒マスにすると、${letters(made)} ${alone ? "は" : "も"}、${made.length > 1 ? "それぞれ" : ""}どちらかが黒マスになる組になります`] : []),
        cascade.pairs.length > 0
          ? "? を黒マスにすると、どのマスが黒マスになって、斜めにどうつながるか考えてみましょう"
          : `${made.length > 0 ? "" : "? を黒マスにすると、"}${letters(told)} と黒マスが斜めにどうつながるか考えてみましょう`,
      ].join("。"),
      message: [...known, `${then}${cut}`].join("。"),
    };
  },
);

const corner22 = compiled(
  {
    id: "heyawake.corner-2x2",
    name: "砲台",
    kind: "pattern",
    lookFor: "盤面の隅にある、2 が書かれた 2×2 の部屋を探してみましょう。",
    description:
      "盤面の隅にある 2×2 の部屋の 2 は、隅のマスとその対角のマスが黒マスになります。" +
      "もう一方の対角に黒マスを置くと、隅のマスが黒マスに囲まれて白マスが分断されるためです。黒マスの並びを砲台に見立てた呼び名です。",
    example: () => heyawakeExample(["aab", "aab", "ccb"], { a: 2 }, ["bottom", "right"]),
    source: WIKI_HEYAWAKE,
    difficulty: 3,
  },
  (problem, { facts: [[r]] }, lookFor) => {
    const room = problem.rooms[r];
    return {
      pointers: pointTo(lookFor, cellHighlights(room.cells, "focus"), "枠で囲んだ部屋の形と、盤面の隅との位置を見てみましょう。"),
      reasons: labeled("A", cellHighlights(room.cells, "reason")),
      guide: "A の部屋に黒マスを対角に置く 2 通りのうち、隅のマスが白マスのまま閉じ込められてしまうのはどちらかを確かめて、そこから ? がどうなるか考えてみましょう",
      message: "A は盤面の隅にある 2×2 の部屋の 2 です。部屋の ? のうち、隅のマスとその対角以外に黒マスを置くと、隅のマスが黒マスに囲まれて閉じ込められてしまいます",
    };
  },
);

const edge23 = compiled(
  {
    id: "heyawake.edge-2x3",
    name: "天地開闢",
    kind: "pattern",
    lookFor: "長い辺が盤面の外周に接している、3 が書かれた 2×3 の部屋を探してみましょう。",
    description:
      "長い辺が盤面の外周に接している 2×3 の部屋の 3 は、外周側の中央と内側の両端が黒マスになります。" +
      "互い違いのもう一方の置き方では、外周側の中央が白マスになり、黒マスと外周に囲まれて閉じ込められてしまうためです。",
    example: () => heyawakeExample(["bbbbb", "baaab", "baaab"], { a: 3 }, ["top", "left", "right"]),
    source: WIKI_HEYAWAKE,
    difficulty: 3,
  },
  (problem, { facts: [[r]] }, lookFor) => {
    const room = problem.rooms[r];
    return {
      pointers: pointTo(lookFor, cellHighlights(room.cells, "focus"), "枠で囲んだ部屋の形と、外周との位置を見てみましょう。"),
      reasons: labeled("A", cellHighlights(room.cells, "reason")),
      guide: "A の部屋に 3 つの黒マスを互い違いに置く方法は 2 通りです。外周側の白マスが閉じ込められないのはどちらかを確かめて、そこから ? がどうなるか考えてみましょう",
      message: "A は長い辺が外周に接する 2×3 の部屋の 3 です。部屋の ? に黒マスを互い違いに置く 2 通りのうち、外周側の中央を白マスにする置き方では、その白マスが黒マスと外周に囲まれて閉じ込められてしまいます",
    };
  },
);

const steppingStones = compiled(
  {
    id: "heyawake.stepping-stones",
    principles: ["heyawake.divided-room"],
    name: "飛び石定理",
    kind: "pattern",
    lookFor: "1 列に並んだ細長い部屋で、数字がマスの数の半分より大きいものを探してみましょう。",
    description:
      "1×(2n−1) の部屋に n が書かれていると、黒マスは両端から 1 マスおきに入ります。例えば 1×3 の部屋の 2 は両端が黒マス、1×5 の部屋の 3 は両端と中央が黒マスです。" +
      "黒マスが飛び石のように並ぶことからの呼び名です。",
    example: () => heyawakeExample(["bbbbb", "baaab", "bbbbb"], { a: 2 }, ["top", "bottom", "left", "right"]),
    source: WIKI_HEYAWAKE,
    difficulty: 2,
  },
  (problem, { facts: [[r]] }, lookFor) => {
    const room = problem.rooms[r];
    return {
      pointers: pointTo(lookFor, cellHighlights(room.cells, "focus"), "枠で囲んだ部屋のマスの数と、数字を比べてみましょう。"),
      reasons: labeled("A", cellHighlights(room.cells, "reason")),
      guide: `A の ${room.cells.length} マスに、黒マスを隣り合わせずに ${room.clue} 個置く方法を確かめて、そこから ? がどうなるか考えてみましょう`,
      message: `A は ${room.cells.length} マスが 1 列に並んだ、数字が ${room.clue} の部屋なので、黒マスを隣り合わせずに置くには、? のうち両端から 1 マスおきにするしかありません`,
    };
  },
);

const whiteCross = compiled(
  {
    id: "heyawake.white-cross",
    name: "角の白十字",
    kind: "pattern",
    lookFor: "盤面の隅にある、4 が書かれた 3×3 の部屋を探してみましょう。",
    description:
      "盤面の隅にある 3×3 の部屋の 4 は、四隅が黒マス、残りの十字形のマスが白マスになります。" +
      "ほかの置き方では、隅のあたりの白マスが黒マスと盤面の端に閉じ込められてしまうためです。",
    example: () => heyawakeExample(["aaab", "aaab", "aaab", "bbbb"], { a: 4 }, ["bottom", "right"]),
    source: WIKI_HEYAWAKE,
    difficulty: 3,
  },
  (problem, { facts: [[r]] }, lookFor) => {
    const room = problem.rooms[r];
    return {
      pointers: pointTo(lookFor, cellHighlights(room.cells, "focus"), "枠で囲んだ部屋の形と、盤面の隅との位置を見てみましょう。"),
      reasons: labeled("A", cellHighlights(room.cells, "reason")),
      guide: "A の部屋に黒マスを 4 つ置く方法のうち、隅のあたりの白マスが閉じ込められないものを確かめて、そこから ? がどうなるか考えてみましょう",
      message: "A は盤面の隅にある 3×3 の部屋の 4 です。部屋の ? のうち、四隅以外に黒マスを置くと、隅のあたりの白マスが閉じ込められてしまいます",
    };
  },
);

/**
 * In a 2×n room with n, each row across the room takes one black cell, alternating sides, in two
 * ways. Where the short side lies on the border, a black cell beside the room, but at the far end,
 * would in one way touch a black cell and in the other shut in a white cell of the room.
 */
const besideFoot = compiled(
  {
    id: "heyawake.beside-foot",
    principles: ["heyawake.two-ways", "heyawake.room-placement"],
    name: "足下の白",
    kind: "pattern",
    lookFor: "幅 2 の細長い部屋で、数字が長さと同じで、短い辺が盤面の端に接しているものを探してみましょう。",
    description:
      "2×n の部屋に n が書かれていると、黒マスは互い違いに入るしかなく、置き方は 2 通りです。" +
      "短い辺が盤面の端に接していれば、部屋の両脇のマスは、盤面の端から n−1 マスまで白マスです。" +
      "そこを黒マスにすると、一方の置き方では部屋の黒マスと隣り合い、もう一方では部屋の白マスが黒マスと盤面の端に閉じ込められてしまうためです。" +
      "部屋の脇が盤面の別の端に沿っていれば、n マス目の脇も同じ理由で白マスです。" +
      "盤面の端に接するマスを「足下の白」、残りを「腹の白」と呼びます。",
    example: () => heyawakeExample(["bbaabb", "bbaabb", "bbaabb", "bbbbbb"], { a: 3 }, ["bottom", "left", "right"]),
    source: WIKI_HEYAWAKE,
    difficulty: 4,
  },
  (problem, { changes, facts: [[r], ...rest] }, lookFor) => {
    const room = problem.rooms[r];
    const square = room.clue === 2;
    const targets = changes.map((ch) => ch.index);
    const ways = Array.from({ length: rest.length / 4 }, (_, i) => ({ way: rest[4 * i], shut: rest.slice(4 * i + 1, 4 * i + 4) }));
    const besides = ways.map(({ way }) => targets.filter((c) => problem.grid.cellNeighbors[c].some((n) => way.includes(n))));
    const cases = ways.map(({ way, shut }, i) => {
      const beside = besides[i].length;
      const cut = shutIn(shut, [["?", []], ["B", way]]);
      const others = targets.length - beside === 1 && beside > 0 ? "もう一方の ?" : "残りの ?";
      const message =
        beside === targets.length
          ? "? は B の隣なので白マスになります"
          : beside === 0
            ? because(`黒マスにすると${cut.words}`, "白マス", "になります")
            : `B の隣の ? は白マスです。${others} も、黒マスにすると${cut.words}ので白マスになります`;
      return { changes: setAll(way, BLACK), message: `黒マスを B に置いたとき、${message}`, highlights: [...labeled("B", cellHighlights(way, "reason")), ...(beside < targets.length ? cut.highlights : [])] };
    });
    const walls = ways.some(({ shut: [[border]] }, i) => besides[i].length < targets.length && border) ? "黒マスや盤面の端" : "黒マス";
    const shutting = `黒マスにすると A の白マスが${walls}に閉じ込められる`;
    const why = [besides.some((b) => b.length > 0) ? "黒マスの隣になる" : null, besides.some((b) => b.length < targets.length) ? shutting : null].filter((w) => w !== null).join("か、");
    return {
      pointers: pointTo(
        square ? "1 辺が盤面の端に接する 2×2 の部屋で、2 が書かれたものを探してみましょう。" : lookFor,
        cellHighlights(room.cells, "focus"),
        "枠で囲んだ部屋の形と、盤面の端との位置を見てみましょう。",
      ),
      reasons: labeled("A", cellHighlights(room.cells, "reason")),
      cases,
      guide: "A の部屋の黒マスは互い違いに入るしかなく、置き方は 2 通りです。それぞれの置き方で、? を黒マスにできるか考えてみましょう",
      message: `A は 2×${room.clue} の部屋の ${room.clue} なので、黒マスは互い違いに入るしかなく、置き方は 2 通りです。A の${square ? " 1 辺" : "短い辺"}は盤面の端に接しているので、どちらの置き方でも、${because(why, "白マス", "です", "、")}`,
      tellsValue: true,
    };
  },
);

export const heyawakeTechniques: HeyawakeTechnique[] = [
  zero,
  adjacent,
  lastBlack,
  roomFull,
  roomNeedsAll,
  steppingStones,
  threeRooms,
  dividedRoom,
  corner22,
  edge23,
  whiteCross,
  besideFoot,
  connectivity,
  oneTheorem,
  roomPlacement,
  eitherWay,
  crossingCorridor,
  numberEitherWay,
  twoWays,
  pairWall,
  jointOne,
  adjacencyCount,
];

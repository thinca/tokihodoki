import { Grid } from "../../core/grid.ts";
import type { BoardState, Change, ContradictionCase, Highlight, Side, Technique, TechniqueExample, TechniqueSource } from "../../core/types.ts";
import { cellHighlights, labeled, pointTo } from "../common.ts";
import { BLACK, UNKNOWN, WHITE, countIn, createHeyawakeProblem, cuttingCells, linesOf, whiteRun, whitesApartWhicheverBlack, whitesConnected, whitesSplitWhicheverBlack, type HeyawakeProblem, type Room } from "./model.ts";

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

function unknownCells(state: BoardState, cells: readonly number[]): number[] {
  return cells.filter((c) => state.cells[c] === UNKNOWN);
}

const zero: HeyawakeTechnique = {
  id: "heyawake.zero",
  name: "0 の部屋",
  kind: "pattern",
  lookFor: "0 が書かれた部屋を探してみましょう。",
  description: "解き始めの入り口です。0 の部屋には黒マスが入りません。部屋のマスはすべて白マスです。",
  example: () => heyawakeExample(["aab", "aab", "ccc"], { a: 0 }, ["bottom", "right"]),
  source: NIKOLI_HEYAWAKE,
  difficulty: 1,
  *find(problem, state) {
    for (const room of problem.rooms) {
      if (room.clue !== 0) continue;
      const unknown = unknownCells(state, room.cells);
      if (unknown.length === 0) continue;
      yield {
        techniqueId: this.id,
        pointers: pointTo(this.lookFor, cellHighlights(room.cells, "focus"), "枠で囲んだ部屋を見てみましょう。"),
        reasons: labeled("A", cellHighlights(room.cells, "reason")),
        changes: setAll(unknown, WHITE),
        guide: "A の部屋の ? に黒マスを置けるか考えてみましょう",
        message: "A は 0 の部屋なので、部屋の中の ? には黒マスが入りません",
      };
    }
  },
};

const adjacent: HeyawakeTechnique = {
  id: "heyawake.adjacent",
  name: "黒マスのとなりは白",
  kind: "rule",
  lookFor: "黒マスの上下左右に、まだ決まっていないマスがないか見てみましょう。",
  description: "黒マスは縦横に隣り合いません。黒マスの上下左右は白マスになります。",
  difficulty: 1,
  mergesAfterMove: true,
  *find(problem, state) {
    const { grid } = problem;
    for (let c = 0; c < grid.cellCount; c++) {
      if (state.cells[c] !== BLACK) continue;
      const unknown = unknownCells(state, grid.cellNeighbors[c]);
      if (unknown.length === 0) continue;
      yield {
        techniqueId: this.id,
        pointers: pointTo(this.lookFor, cellHighlights([c], "focus"), "枠で囲んだ黒マスの上下左右を見てみましょう。"),
        reasons: labeled("A", cellHighlights([c], "reason")),
        changes: setAll(unknown, WHITE),
        guide: "黒マス A の上下左右の ? を黒マスにできるか考えてみましょう",
        message: "黒マス A の上下左右の ? を黒マスにすると、黒マスが隣り合ってしまいます",
      };
    }
  },
};

const roomFull: HeyawakeTechnique = {
  id: "heyawake.room-full",
  name: "数字を満たした部屋",
  kind: "rule",
  lookFor: "黒マスの数が、もう数字と同じになっている部屋を探してみましょう。",
  description: "数字と同じ数の黒マスが入った部屋では、残りのマスはすべて白マスです。",
  difficulty: 2,
  *find(problem, state) {
    for (const room of problem.rooms) {
      if (room.clue < 0) continue;
      const unknown = unknownCells(state, room.cells);
      if (unknown.length === 0 || countIn(state, room.cells, BLACK) !== room.clue) continue;
      yield {
        techniqueId: this.id,
        pointers: pointTo(this.lookFor, cellHighlights(room.cells, "focus"), "枠で囲んだ部屋の黒マスを数えてみましょう。"),
        reasons: labeled("A", cellHighlights(room.cells, "reason")),
        changes: setAll(unknown, WHITE),
        guide: `A の部屋の黒マスを数えて ${room.clue} と比べ、残りの ? に黒マスを置けるか考えてみましょう`,
        message: `A の部屋にはすでに黒マスが ${room.clue} 個あるので、残りの ? には黒マスが入りません`,
      };
    }
  },
};

const roomNeedsAll: HeyawakeTechnique = {
  id: "heyawake.room-needs-all",
  name: "残りのマスすべてが黒",
  kind: "rule",
  lookFor: "未確定のマスが少なく、黒マスがまだ足りない部屋を探してみましょう。",
  description: "部屋に足りない黒マスの数と、未確定のマスの数が等しければ、未確定のマスはすべて黒マスです。",
  difficulty: 2,
  *find(problem, state) {
    for (const room of problem.rooms) {
      if (room.clue <= 0) continue;
      const unknown = unknownCells(state, room.cells);
      const blacks = countIn(state, room.cells, BLACK);
      if (unknown.length === 0 || blacks + unknown.length !== room.clue) continue;
      yield {
        techniqueId: this.id,
        pointers: pointTo(this.lookFor, cellHighlights(room.cells, "focus"), "枠で囲んだ部屋で、黒マスにできるマスを数えてみましょう。"),
        reasons: labeled("A", cellHighlights(room.cells, "reason")),
        changes: setAll(unknown, BLACK),
        guide: `A の部屋に足りない黒マスの数と、未確定のマス ? の数を比べてみましょう`,
        message: `A の部屋にはあと ${room.clue - blacks} 個の黒マスが必要で、未確定のマス ? もちょうど ${unknown.length} 個です`,
      };
    }
  },
};

const threeRooms: HeyawakeTechnique = {
  id: "heyawake.three-rooms",
  name: "3 部屋にまたがらない",
  kind: "rule",
  lookFor: "白マスが縦や横にまっすぐ並んで、部屋の境界線をまたいでいるところを探してみましょう。",
  description:
    "白マスが縦または横にまっすぐ並んで、3 つ以上の部屋にまたがってはいけません。白マスにすると 2 本の境界線をまたぐ並びができてしまうマスは黒マスです。" +
    "「三連禁」とも呼ばれます。",
  source: WIKI_HEYAWAKE,
  difficulty: 3,
  *find(problem, state) {
    const { grid } = problem;
    for (let c = 0; c < grid.cellCount; c++) {
      if (state.cells[c] !== UNKNOWN) continue;
      for (const horizontal of [true, false]) {
        const run = whiteRun(problem, state, c, horizontal);
        if (run.borders < 2) continue;
        yield {
          techniqueId: this.id,
          pointers: pointTo(this.lookFor, cellHighlights(run.cells.filter((x) => x !== c), "focus"), "枠で囲んだ白マスの並びが、いくつの部屋にまたがりそうか見てみましょう。"),
          reasons: labeled("A", cellHighlights(run.cells.filter((x) => x !== c), "reason")),
          changes: setAll([c], BLACK),
          guide: `? を白マスにすると、A の白マスと合わせていくつの部屋にまたがるか数えてみましょう`,
          message: `? を白マスにすると、A の白マスと${horizontal ? "横" : "縦"}につながって 3 つの部屋にまたがってしまいます`,
        };
        break;
      }
    }
  },
};

const connectivity: HeyawakeTechnique = {
  id: "heyawake.connectivity",
  name: "白マスを分断しない",
  kind: "rule",
  lookFor: "黒マスに囲まれかけて、白マスの通り道が細くなっているところを探してみましょう。",
  description: "白マスはすべてひとつながりです。黒マスにすると白マスが分断されてしまうマスは白マスになります。「分断禁」とも呼ばれます。",
  source: WIKI_HEYAWAKE,
  difficulty: 4,
  *find(problem, state) {
    const { grid } = problem;
    for (const c of cuttingCells(problem, state).sort((a, b) => a - b)) {
      yield {
        techniqueId: this.id,
        pointers: pointTo(this.lookFor, cellHighlights([c], "focus"), "枠で囲んだマスのまわりで、白マスがどうつながっているか見てみましょう。"),
        reasons: cellHighlights(grid.cellNeighbors[c].filter((n) => state.cells[n] !== BLACK), "reason"),
        changes: setAll([c], WHITE),
        guide: "? を黒マスにすると、まわりの白マスがつながったままでいられるか考えてみましょう",
        message: "? を黒マスにすると、白マスが分断されてしまいます",
      };
    }
  },
};

/** Cells of `cells` in groups joined side by side. */
function adjacentGroups({ grid }: HeyawakeProblem, cells: readonly number[]): number[][] {
  const inSet = new Set(cells);
  const seen = new Set<number>();
  const groups: number[][] = [];
  for (const start of cells) {
    if (seen.has(start)) continue;
    const group: number[] = [];
    const stack = [start];
    seen.add(start);
    while (stack.length > 0) {
      const c = stack.pop()!;
      group.push(c);
      for (const n of grid.cellNeighbors[c]) {
        if (inSet.has(n) && !seen.has(n)) {
          seen.add(n);
          stack.push(n);
        }
      }
    }
    groups.push(group);
  }
  return groups;
}

/** The cells of a group in order along it when they make a single line, bent or not, else null. */
function pathOrder({ grid }: HeyawakeProblem, group: number[]): number[] | null {
  const inGroup = new Set(group);
  const links = (c: number) => grid.cellNeighbors[c].filter((n) => inGroup.has(n));
  if (group.some((c) => links(c).length > 2)) return null;
  const start = group.length === 1 ? group[0] : group.find((c) => links(c).length === 1);
  if (start === undefined) return null;
  const order = [start];
  let prev = -1;
  let cur = start;
  for (;;) {
    const next = links(cur).find((n) => n !== prev);
    if (next === undefined) break;
    order.push(next);
    prev = cur;
    cur = next;
  }
  return order.length === group.length ? order : null;
}

/** Groups larger than this that are not a single line are not searched for their most black cells. */
const MAX_SEARCHED_GROUP = 16;

/**
 * The most black cells a group of cells takes apart from one another, with the cells black and
 * white in every way to place that many, or null when the group is too large to search.
 */
function fullestPlacement(problem: HeyawakeProblem, group: number[]): { most: number; blacks: number[]; whites: number[] } | null {
  const line = pathOrder(problem, group);
  if (line) {
    const most = Math.ceil(line.length / 2);
    if (line.length % 2 === 0) return { most, blacks: [], whites: [] };
    return { most, blacks: line.filter((_, i) => i % 2 === 0), whites: line.filter((_, i) => i % 2 === 1) };
  }
  if (group.length > MAX_SEARCHED_GROUP) return null;
  const { grid } = problem;
  let most = -1;
  let ways: number[][] = [];
  const chosen: number[] = [];
  const walk = (from: number) => {
    if (chosen.length + group.length - from < most) return;
    if (from === group.length) {
      if (chosen.length > most) {
        most = chosen.length;
        ways = [];
      }
      ways.push([...chosen]);
      return;
    }
    const c = group[from];
    if (!chosen.some((x) => grid.cellNeighbors[c].includes(x))) {
      chosen.push(c);
      walk(from + 1);
      chosen.pop();
    }
    walk(from + 1);
  };
  walk(0);
  return {
    most,
    blacks: group.filter((c) => ways.every((w) => w.includes(c))),
    whites: group.filter((c) => ways.every((w) => !w.includes(c))),
  };
}

/**
 * The parts the cells left for black cells in a room fall into, when together they take just as
 * many black cells as the room still needs, so that each takes as many as it can; else null.
 */
function filledParts(problem: HeyawakeProblem, state: BoardState, room: Room) {
  const { grid } = problem;
  if (room.clue <= 0) return null;
  const need = room.clue - countIn(state, room.cells, BLACK);
  if (need <= 0) return null;
  const open = unknownCells(state, room.cells).filter((c) => grid.cellNeighbors[c].every((n) => state.cells[n] !== BLACK));
  const parts = [];
  let most = 0;
  for (const group of adjacentGroups(problem, open)) {
    const fullest = fullestPlacement(problem, group);
    if (!fullest) return null;
    parts.push(fullest);
    most += fullest.most;
  }
  return most === need ? { need, open, parts } : null;
}

/**
 * When white cells divide the cells of a room left for black cells into parts, each part takes a
 * limited number of black cells apart from one another. If the parts together take just as many
 * as the room still needs, each takes as many as it can, which fixes the parts that can take that
 * many in one way only, such as a line of an odd number of cells.
 */
const dividedRoom: HeyawakeTechnique = {
  id: "heyawake.divided-room",
  name: "寸断の黒",
  kind: "pattern",
  lookFor: "白マスで区切られて、黒マスを置ける場所が細切れになった部屋を探してみましょう。",
  description:
    "部屋の中に白マスが入って、黒マスを置ける場所がいくつかに区切られることがあります。区切られたそれぞれの場所に黒マスを隣り合わせずに置ける数には限りがあります。" +
    "その合計が部屋に足りない黒マスの数とちょうど同じなら、区切られたどの場所にも、置ける最大の数だけ黒マスが入ります。" +
    "例えば 3 マス並んだ場所には 2 個入るので、両端が黒マスになります。" +
    "1×2n の部屋の n は、端の 1 マスが白マスに決まると、残りが両端から 1 マスおきに黒マスになります。",
  example: () => heyawakeExample(["bbbbbb", "aaaaaa", "bbbbbb"], { a: 3 }, ["top", "bottom", "left", "right"], ["", "..o"]),
  source: WIKI_HEYAWAKE,
  difficulty: 3,
  *find(problem, state) {
    for (const room of problem.rooms) {
      const filled = filledParts(problem, state, room);
      if (!filled) continue;
      const { need, open, parts } = filled;
      const blacks = parts.flatMap((p) => p.blacks);
      const whites = parts.flatMap((p) => p.whites);
      if (blacks.length + whites.length === 0) continue;
      const counts = parts.map((p) => p.most);
      const most = need;
      const capacity =
        parts.length > 1
          ? `B は白マスで ${parts.length} つに区切られていて、黒マスを隣り合わせずに置けるのはそれぞれ最大 ${counts.join(" 個、")} 個、合わせて ${most} 個です`
          : `B に黒マスを隣り合わせずに置けるのは最大 ${most} 個です`;
      yield {
        techniqueId: this.id,
        pointers: pointTo(this.lookFor, cellHighlights(room.cells, "focus"), "枠で囲んだ部屋で、黒マスを置ける場所がどう区切られているか見てみましょう。"),
        reasons: [...labeled("A", cellHighlights(room.cells, "reason")), ...labeled("B", cellHighlights(open, "reason"))],
        changes: [...setAll(blacks, BLACK), ...setAll(whites, WHITE)],
        guide: `A の部屋に足りない黒マスは ${need} 個です。黒マスを置ける B に、隣り合わせずに最大でいくつ置けるか数えて、そこから ? がどうなるか考えてみましょう`,
        message: `A の部屋に足りない黒マスは ${need} 個です。${capacity}。ちょうど足りる数なので、区切られたどの場所にも置ける最大の数だけ黒マスが入り、そこから ? が決まります`,
      };
    }
  },
};

const MAX_PLACEMENTS = 20000;

function binomial(n: number, k: number): number {
  let result = 1;
  for (let i = 1; i <= k; i++) result = (result * (n - k + i)) / i;
  return result;
}

/** The board with `blacks` shaded in the room and its other undecided cells white. */
function withPlacement(state: BoardState, room: Room, blacks: number[]): BoardState {
  const placed = { ...state, cells: state.cells.slice() };
  for (const c of unknownCells(state, room.cells)) placed.cells[c] = WHITE;
  for (const c of blacks) placed.cells[c] = BLACK;
  return placed;
}

/**
 * A run of white cells through three rooms that shading `blacks` in the room and leaving its other
 * undecided cells white would make, or null.
 */
function threeRoomRun(problem: HeyawakeProblem, state: BoardState, room: Room, blacks: number[]): number[] | null {
  const unknown = unknownCells(state, room.cells);
  const placed = withPlacement(state, room, blacks);
  for (const c of unknown) {
    if (placed.cells[c] !== WHITE) continue;
    for (const horizontal of [true, false]) {
      const run = whiteRun(problem, placed, c, horizontal);
      if (run.borders >= 2) return run.cells;
    }
  }
  return null;
}

/** White cells in groups joined through cells that are not black. */
function whiteGroups(problem: HeyawakeProblem, state: BoardState): number[][] {
  const { grid } = problem;
  const seen = new Uint8Array(grid.cellCount);
  const groups: number[][] = [];
  for (let start = 0; start < grid.cellCount; start++) {
    if (seen[start] || state.cells[start] !== WHITE) continue;
    const group: number[] = [];
    const stack = [start];
    seen[start] = 1;
    while (stack.length > 0) {
      const c = stack.pop()!;
      if (state.cells[c] === WHITE) group.push(c);
      for (const n of grid.cellNeighbors[c]) {
        if (!seen[n] && state.cells[n] !== BLACK) {
          seen[n] = 1;
          stack.push(n);
        }
      }
    }
    groups.push(group);
  }
  return groups;
}

/**
 * Ways to place the missing black cells among the undecided cells of a room apart from one another
 * and from black cells, or null when there are more than `limit`.
 */
function placementWays(problem: HeyawakeProblem, state: BoardState, room: Room, limit: number): number[][] | null {
  const { grid } = problem;
  const cells = unknownCells(state, room.cells).filter((c) => grid.cellNeighbors[c].every((n) => state.cells[n] !== BLACK));
  const need = room.clue - countIn(state, room.cells, BLACK);
  if (need < 0 || binomial(cells.length, need) > MAX_PLACEMENTS) return null;
  const ways: number[][] = [];
  const chosen: number[] = [];
  const walk = (from: number) => {
    if (ways.length > limit) return;
    if (chosen.length === need) {
      ways.push([...chosen]);
      return;
    }
    for (let i = from; i <= cells.length - (need - chosen.length); i++) {
      if (chosen.some((c) => grid.cellNeighbors[cells[i]].includes(c))) continue;
      chosen.push(cells[i]);
      walk(i + 1);
      chosen.pop();
    }
  };
  walk(0);
  return ways.length > limit ? null : ways;
}

/** The rule a way to place black cells in a room breaks beyond the room, with where, or null. */
function brokenRule(problem: HeyawakeProblem, state: BoardState, room: Room, blacks: number[]): ContradictionCase | null {
  const changes = setAll(blacks, BLACK);
  const run = threeRoomRun(problem, state, room, blacks);
  if (run) return { changes, message: "白マスがまっすぐ 3 つの部屋にまたがってしまいます", highlights: cellHighlights(run, "error") };
  const groups = whiteGroups(problem, withPlacement(state, room, blacks));
  if (groups.length > 1) {
    const shut = groups.reduce((a, b) => (a.length <= b.length ? a : b));
    return { changes, message: "白マスが分断されてしまいます", highlights: cellHighlights(shut, "error") };
  }
  return null;
}

/**
 * When every way to place the missing black cells in a room apart from one another breaks a rule,
 * those ways with the rule each breaks, to be checked one by one; null when one of them holds or
 * when there are more than `limit`, too many to check by hand.
 */
export function failedPlacements(problem: HeyawakeProblem, state: BoardState, room: Room, limit: number): ContradictionCase[] | null {
  if (room.clue - countIn(state, room.cells, BLACK) <= 0) return null;
  const ways = placementWays(problem, state, room, limit);
  if (!ways) return null;
  const cases: ContradictionCase[] = [];
  for (const blacks of ways) {
    const broken = brokenRule(problem, state, room, blacks);
    if (!broken) return null;
    cases.push(broken);
  }
  return cases;
}

/**
 * Enumerates placements of the missing black cells in a room that keep black cells apart, leave
 * no white cells running straight through three rooms and do not cut the white cells apart, the
 * rest of the room being white.
 */
export function placements(problem: HeyawakeProblem, state: BoardState, room: Room): { count: number; blackIn: number[]; cells: number[] } | null {
  const { grid } = problem;
  const unknown = unknownCells(state, room.cells);
  const cells = unknown.filter((c) => grid.cellNeighbors[c].every((n) => state.cells[n] !== BLACK));
  const need = room.clue - countIn(state, room.cells, BLACK);
  if (need < 0 || need > cells.length || binomial(cells.length, need) > MAX_PLACEMENTS) return null;
  const blackIn = new Array<number>(cells.length).fill(0);
  const chosen: number[] = [];
  let count = 0;
  const walk = (from: number) => {
    if (chosen.length === need) {
      const blacks = chosen.map((i) => cells[i]);
      if (threeRoomRun(problem, state, room, blacks) || !whitesConnected(problem, withPlacement(state, room, blacks))) return;
      count++;
      for (const i of chosen) blackIn[i]++;
      return;
    }
    for (let i = from; i <= cells.length - (need - chosen.length); i++) {
      if (chosen.some((j) => grid.cellNeighbors[cells[i]].includes(cells[j]))) continue;
      chosen.push(i);
      walk(i + 1);
      chosen.pop();
    }
  };
  walk(0);
  return { count, blackIn, cells };
}

/**
 * In a room that needs one more black cell, the cells it can take are narrowed down by the white
 * runs a black cell elsewhere would leave through three rooms (the 1 theorems of Heyawake solvers,
 * such as 前倒しの１ and 押し出しの１). A room with a larger number counts once the other black
 * cells are in, and the hint says so first.
 */
const oneTheorem: HeyawakeTechnique = {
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
  *find(problem, state) {
    const { grid } = problem;
    for (const room of problem.rooms) {
      const blacks = countIn(state, room.cells, BLACK);
      if (room.clue - blacks !== 1) continue;
      const unknown = unknownCells(state, room.cells);
      const candidates = unknown.filter((c) => grid.cellNeighbors[c].every((n) => state.cells[n] !== BLACK));
      if (candidates.length < 2) continue;
      const runs = new Map(candidates.map((c) => [c, threeRoomRun(problem, state, room, [c])]));
      const allowed = candidates.filter((c) => !runs.get(c));
      if (allowed.length === 0 || allowed.length === candidates.length) continue;
      const outside = new Set([...runs.values()].flatMap((run) => (run ?? []).filter((c) => !room.cells.includes(c))));
      const reduced = blacks > 0 || candidates.length < room.cells.length;
      const room1 = blacks > 0 ? `A の部屋は ${room.clue} ですが、黒マスがすでに ${blacks} つあるので、黒マスはあと 1 つです。` : "A は 1 の部屋です。";
      yield {
        techniqueId: this.id,
        pointers: [
          { message: this.lookFor, highlights: [] },
          reduced
            ? {
                message:
                  (blacks > 0 ? `枠で囲んだマスは、${room.clue} の部屋のうち、まだ黒マスを置ける場所です。黒マスはすでに ${blacks} つあるので、ここに黒マスがあと 1 つ入ります。` : "枠で囲んだマスは、1 の部屋のうち、まだ黒マスを置ける場所です。") +
                  "残り 1 つの黒マスをどこに置けるか、まわりの白マスから考えてみましょう。",
                highlights: cellHighlights(candidates, "focus"),
              }
            : { message: "枠で囲んだ 1 の部屋で、黒マスをどこに置けるか、まわりの白マスから考えてみましょう。", highlights: cellHighlights(room.cells, "focus") },
        ],
        reasons: [
          ...labeled("A", cellHighlights(room.cells, "reason")),
          ...labeled("B", cellHighlights(allowed, "reason")),
          ...labeled("C", cellHighlights(outside, "reason")),
        ],
        changes: [...setAll(allowed.length === 1 ? allowed : [], BLACK), ...setAll(unknown.filter((c) => !allowed.includes(c)), WHITE)],
        guide: `${room1}B 以外に黒マスを置いたとき、部屋の白マスが C の白マスとつながって何部屋にまたがるか数えて、そこから ? がどうなるか考えてみましょう`,
        message: `${room1}B 以外に黒マスを置くと、部屋の白マスが C の白マスとつながって 3 つの部屋にまたがってしまうので、黒マスは B に入り、部屋のほかのマス ? には入りません`,
      };
    }
  },
};

const roomPlacement: HeyawakeTechnique = {
  id: "heyawake.room-placement",
  name: "部屋の中の黒マスの置き方",
  kind: "pattern",
  lookFor: "黒マスの置き方が限られる部屋を探してみましょう。マスの数のわりに数字が大きい部屋や、まわりの白マスに挟まれた部屋がねらい目です。",
  description:
    "部屋に黒マスを隣り合わせずに置く方法は限られます。考えられる置き方をすべて比べて、どの置き方でも黒マス（または白マス）になるマスを決めましょう。" +
    "置き方が少なければ、白マスが 3 つの部屋にまたがったり分断されたりする置き方を除いて比べることもできます。" +
    "例えば 3×3 の部屋の 5 は、四隅と中央が黒マスになります。",
  example: () => heyawakeExample(["bbbbb", "baaab", "baaab", "baaab", "bbbbb"], { a: 5 }, ["top", "bottom", "left", "right"]),
  difficulty: 5,
  *find(problem, state) {
    const { grid } = problem;
    for (const room of problem.rooms) {
      if (room.clue <= 0) continue;
      const unknown = unknownCells(state, room.cells);
      if (unknown.length === 0) continue;
      const ways = placementWays(problem, state, room, MAX_PLACEMENTS);
      if (!ways || ways.length === 0) continue;
      const decided = (valid: number[][]) => ({
        blacks: unknown.filter((c) => valid.every((w) => w.includes(c))),
        whites: unknown.filter((c) => valid.every((w) => !w.includes(c))),
      });
      const pointers = pointTo(this.lookFor, cellHighlights(room.cells, "focus"), "枠で囲んだ部屋に、黒マスを置く方法を考えてみましょう。");
      const reasons = labeled("A", cellHighlights(room.cells, "reason"));
      // Within the room alone first. A few ways are shown one by one; with more, a cell is decided
      // only where the other value leaves no way at all, which shows at once.
      const plain = decided(ways);
      if (plain.blacks.length + plain.whites.length > 0) {
        if (ways.length <= MAX_CHECKED_WAYS) {
          yield {
            techniqueId: this.id,
            pointers,
            reasons,
            cases: ways.length > 1 ? ways.map((w) => ({ changes: setAll(w, BLACK), message: "この置き方でも ? は同じになります", highlights: [] })) : undefined,
            changes: [...setAll(plain.blacks, BLACK), ...setAll(plain.whites, WHITE)],
            guide: "A の部屋に黒マスを隣り合わせずに置く方法を挙げて、? がどうなるか比べてみましょう",
            message:
              ways.length === 1
                ? "A の部屋に黒マスを隣り合わせずに置く方法は 1 通りしかなく、? はその置き方のとおりになります"
                : `A の部屋に黒マスを隣り合わせずに置く方法は ${ways.length} 通りあり、${ways.length === 2 ? "どちら" : "どの"}の置き方でも ? は同じになります`,
          };
          continue;
        }
        for (const [cell, value] of [...plain.blacks.map((c) => [c, WHITE] as const), ...plain.whites.map((c) => [c, BLACK] as const)]) {
          if (value === BLACK && grid.cellNeighbors[cell].some((n) => state.cells[n] === BLACK)) continue;
          const tried = { ...state, cells: state.cells.slice() };
          tried.cells[cell] = value;
          if (placementWays(problem, tried, room, 0)?.length !== 0) continue;
          const other = value === BLACK ? "黒マス" : "白マス";
          const need = room.clue - countIn(tried, room.cells, BLACK);
          yield {
            techniqueId: this.id,
            pointers,
            reasons,
            cases: [{ changes: [{ layer: "cells", index: cell, value }], message: `? を${other}にすると、残りの黒マス ${need} 個を隣り合わせずに置く場所が足りません`, highlights: [] }],
            changes: [{ layer: "cells", index: cell, value: value === BLACK ? WHITE : BLACK }],
            guide: `? を${other}にしたとき、A の部屋に残りの黒マスを隣り合わせずに置けるか考えてみましょう`,
            message: `? を${other}にすると、A の部屋に残りの黒マス ${need} 個を隣り合わせずに置く場所が足りなくなります`,
          };
        }
        continue;
      }
      // Ruling out ways by rules beyond the room takes checking them one by one, so only a few.
      if (ways.length > MAX_CHECKED_WAYS) continue;
      const broken = ways.map((w) => brokenRule(problem, state, room, w));
      const valid = ways.filter((_, i) => !broken[i]);
      if (valid.length === 0) continue;
      const kept = decided(valid);
      if (kept.blacks.length + kept.whites.length === 0) continue;
      const cases = broken.filter((b): b is ContradictionCase => b !== null);
      yield {
        techniqueId: this.id,
        pointers,
        reasons,
        cases,
        changes: [...setAll(kept.blacks, BLACK), ...setAll(kept.whites, WHITE)],
        guide: `A の部屋に黒マスを隣り合わせずに置く方法は ${ways.length} 通りです。それぞれ、白マスが 3 つの部屋にまたがったり分断されたりしないか確かめて、残る置き方で ? がどうなるか比べてみましょう`,
        message:
          valid.length === 1
            ? `A の部屋に黒マスを隣り合わせずに置く方法は ${ways.length} 通りですが、${cases.length} 通りはルールに反するので、残るのは 1 通りだけです`
            : `A の部屋に黒マスを隣り合わせずに置く方法は ${ways.length} 通りですが、${cases.length} 通りはルールに反します。残る ${valid.length} 通りの置き方では、${valid.length === 2 ? "どちら" : "どれ"}でも ? は同じになります`,
      };
    }
  },
};

/** Ways to place black cells in a room that a hint goes through one by one. */
const MAX_CHECKED_WAYS = 3;

/** Undecided cells outside a room that a way to place its black cells decides, with why. */
function forcedOutside(problem: HeyawakeProblem, state: BoardState, room: Room, blacks: number[]) {
  const { grid } = problem;
  const placed = withPlacement(state, room, blacks);
  const outside = (c: number) => problem.roomOf[c] !== problem.rooms.indexOf(room) && state.cells[c] === UNKNOWN;
  const beside = new Set(blacks.flatMap((b) => grid.cellNeighbors[b]).filter(outside));
  const cutting = new Set(cuttingCells(problem, placed).filter((c) => outside(c) && !beside.has(c)));
  const lines = new Set<number>();
  for (const c of room.cells) {
    const { r, c: col } = grid.cellPosition(c);
    for (let k = 0; k < grid.cols; k++) lines.add(grid.cell(r, k));
    for (let k = 0; k < grid.rows; k++) lines.add(grid.cell(k, col));
  }
  const running = new Set(
    [...lines].filter((c) => outside(c) && !beside.has(c) && !cutting.has(c) && [true, false].some((h) => whiteRun(problem, placed, c, h).borders >= 2)),
  );
  return { beside, cutting, running };
}

/**
 * When the black cells of a room can go in only a few ways, a cell outside the room may come out
 * the same in each: white as the neighbor of a black cell, white as it would cut the white cells
 * apart if black, or black as it would let white cells run through three rooms if white.
 */
const eitherWay: HeyawakeTechnique = {
  id: "heyawake.either-way",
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
  *find(problem, state) {
    for (const room of problem.rooms) {
      if (room.clue <= 0 || room.clue - countIn(state, room.cells, BLACK) <= 0) continue;
      const ways = placementWays(problem, state, room, MAX_CHECKED_WAYS);
      if (!ways) continue;
      const valid = ways.filter((w) => !brokenRule(problem, state, room, w));
      if (valid.length < 2) continue;
      const forced = valid.map((w) => forcedOutside(problem, state, room, w));
      const whiteIn = (f: (typeof forced)[number], c: number) => f.beside.has(c) || f.cutting.has(c);
      const candidates = new Set(forced.flatMap((f) => [...f.beside, ...f.cutting, ...f.running]));
      const whites = [...candidates].filter((c) => forced.every((f) => whiteIn(f, c)));
      const blacks = [...candidates].filter((c) => forced.every((f) => f.running.has(c)));
      if (whites.length + blacks.length === 0) continue;
      const targets = [...whites, ...blacks];
      const cases = valid.map((w, i) => {
        const f = forced[i];
        const whiteReason = [
          whites.some((c) => f.beside.has(c)) ? "黒マスの隣になる" : null,
          whites.some((c) => f.cutting.has(c)) ? "黒マスにすると白マスが分断される" : null,
        ]
          .filter((r) => r !== null)
          .join("か、");
        const blackReason = "白マスにすると 3 つの部屋にまたがる";
        const message =
          blacks.length === 0
            ? `この置き方では、? は${whiteReason}ので白マスになります`
            : whites.length === 0
              ? `この置き方では、? は${blackReason}ので黒マスになります`
              : `この置き方では、? のうち、${whiteReason}マスは白マス、${blackReason}マスは黒マスになります`;
        return { changes: setAll(w, BLACK), message, highlights: [] };
      });
      yield {
        techniqueId: this.id,
        pointers: pointTo(this.lookFor, cellHighlights(room.cells, "focus"), "枠で囲んだ部屋の黒マスの置き方ごとに、部屋のまわりのマスがどうなるか考えてみましょう。"),
        reasons: labeled("A", cellHighlights(room.cells, "reason")),
        cases,
        changes: [...setAll(blacks, BLACK), ...setAll(whites, WHITE)],
        guide: `A の部屋に黒マスを置く方法は ${valid.length} 通りです。それぞれの置き方で ? がどうなるか比べてみましょう`,
        message: `A の部屋に黒マスを置く方法は ${valid.length} 通りありますが、${valid.length === 2 ? "どちら" : "どの"}の置き方でも ? は${targets.length === whites.length ? "白マス" : targets.length === blacks.length ? "黒マス" : "同じ"}になります`,
      };
    }
  },
};

/** Pairs of undecided cells that cannot both be white, as white cells would run through three rooms. */
function runPairs(problem: HeyawakeProblem, state: BoardState): [number, number][] {
  const { lines, lineOf, positionOf } = linesOf(problem);
  const white = (cell: number) => state.cells[cell] === WHITE;
  const pairs: [number, number][] = [];
  for (let a = 0; a < problem.grid.cellCount; a++) {
    if (state.cells[a] !== UNKNOWN) continue;
    for (let axis = 0; axis < 2; axis++) {
      const { cells, bordered } = lines[lineOf[axis][a]];
      const i = positionOf[axis][a];
      let borders = 0;
      for (let k = i; k > 0 && white(cells[k - 1]); k--) borders += bordered[k - 1];
      let j = i;
      for (; j + 1 < cells.length && white(cells[j + 1]); j++) borders += bordered[j];
      if (borders >= 2 || j + 1 >= cells.length) continue;
      const b = cells[j + 1];
      if (state.cells[b] !== UNKNOWN) continue;
      borders += bordered[j];
      for (j++; j + 1 < cells.length && white(cells[j + 1]); j++) borders += bordered[j];
      if (borders >= 2) pairs.push([a, b]);
    }
  }
  return pairs;
}

/** Pairs of undecided cells one of which takes the last black cell of a room. */
function numberPairs(problem: HeyawakeProblem, state: BoardState): { pair: [number, number]; room: Room }[] {
  const { grid } = problem;
  const pairs: { pair: [number, number]; room: Room }[] = [];
  for (const room of problem.rooms) {
    if (room.clue - countIn(state, room.cells, BLACK) !== 1) continue;
    const open = unknownCells(state, room.cells).filter((c) => grid.cellNeighbors[c].every((n) => state.cells[n] !== BLACK));
    if (open.length === 2) pairs.push({ pair: [open[0], open[1]], room });
  }
  return pairs;
}

/** Whether a black cell could make part of a wall: a black cell or the border touches it at a corner. */
function mayWall({ grid }: HeyawakeProblem, state: BoardState, cell: number): boolean {
  const { r, c } = grid.cellPosition(cell);
  if (r === 0 || c === 0 || r === grid.rows - 1 || c === grid.cols - 1) return true;
  return [grid.cell(r - 1, c - 1), grid.cell(r - 1, c + 1), grid.cell(r + 1, c - 1), grid.cell(r + 1, c + 1)].some((d) => state.cells[d] === BLACK);
}

/**
 * Finds cells that, if black, would break a rule whichever cell of a pair is black: the black cells
 * would touch, or cut the white cells apart.
 */
function* eitherOfPair(
  problem: HeyawakeProblem,
  state: BoardState,
  pairs: [number, number][],
): Generator<{ pair: [number, number]; whites: number[] }> {
  const { grid } = problem;
  const shut = new Map<number, Set<number>>();
  const shutBy = (a: number) => {
    let cells = shut.get(a);
    if (!cells) {
      const blackened = { ...state, cells: state.cells.slice() };
      blackened.cells[a] = BLACK;
      cells = new Set([...grid.cellNeighbors[a].filter((n) => state.cells[n] === UNKNOWN), ...cuttingCells(problem, blackened)]);
      shut.set(a, cells);
    }
    return cells;
  };
  for (const pair of pairs) {
    const [a, b] = pair;
    if (!mayWall(problem, state, a) || !mayWall(problem, state, b)) continue;
    const byB = shutBy(b);
    const whites = [...shutBy(a)].filter((x) => x !== a && x !== b && byB.has(x));
    if (whites.length > 0) yield { pair, whites: whites.sort((x, y) => x - y) };
  }
}

const crossingCorridor: HeyawakeTechnique = {
  id: "heyawake.crossing-corridor",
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
  *find(problem, state) {
    for (const { pair, whites } of eitherOfPair(problem, state, runPairs(problem, state))) {
      yield {
        techniqueId: this.id,
        pointers: pointTo(this.lookFor, cellHighlights(pair, "focus"), "枠で囲んだ 2 マスを両方白マスにできるか考えてみましょう。"),
        reasons: labeled("A", cellHighlights(pair, "reason")),
        changes: setAll(whites, WHITE),
        guide: "A の 2 マスを両方白マスにすると 3 つの部屋にまたがるので、どちらかは黒マスです。? を黒マスにしたとき、A のどちらが黒マスでも白マスがつながったままでいられるか考えてみましょう",
        message: "A の 2 マスは両方を白マスにすると 3 つの部屋にまたがるので、どちらかは黒マスです。? を黒マスにすると、A のどちらが黒マスでも白マスが分断されるか黒マスが隣り合ってしまいます",
      };
    }
  },
};

const numberEitherWay: HeyawakeTechnique = {
  id: "heyawake.number-either-way",
  name: "数字系どっちにしても",
  kind: "pattern",
  lookFor: "黒マスがあと 1 つで、置ける場所が 2 マスに絞られた部屋を探して、その 2 マスのどちらとも斜めに黒マスでつながりそうなマスを見てみましょう。",
  description:
    "数字から、部屋の 2 マスのどちらかが黒マスと決まることがあります。" +
    "あるマスを黒マスにすると、2 マスのどちらが黒マスでも白マスが分断されてしまう（または黒マスが隣り合う）なら、そのマスは白マスです。",
  example: () => heyawakeExample(["abbbd", "acccc", "acccc", "acccc", "acccc"], { b: 1 }, ["bottom", "right"], ["..o", ".o#o", "o.o", "#o"]),
  source: WIKI_HEYAWAKE,
  difficulty: 5,
  *find(problem, state) {
    const rooms = numberPairs(problem, state);
    for (const { pair, whites } of eitherOfPair(problem, state, rooms.map((r) => r.pair))) {
      const room = rooms.find((r) => r.pair === pair)!.room;
      yield {
        techniqueId: this.id,
        pointers: pointTo(this.lookFor, cellHighlights(room.cells, "focus"), "枠で囲んだ部屋の、残り 1 つの黒マスが入る場所を見てみましょう。"),
        reasons: [...labeled("A", cellHighlights(room.cells, "reason")), ...labeled("B", cellHighlights(pair, "reason"))],
        changes: setAll(whites, WHITE),
        guide: "A の部屋の残り 1 つの黒マスは B のどちらかに入ります。? を黒マスにしたとき、B のどちらが黒マスでも白マスがつながったままでいられるか考えてみましょう",
        message: "A の部屋の残り 1 つの黒マスは B のどちらかに入ります。? を黒マスにすると、B のどちらが黒マスでも白マスが分断されるか黒マスが隣り合ってしまいます",
      };
    }
  },
};

/** Pairs of undecided cells at least one of which is black. */
function blackPairs(problem: HeyawakeProblem, state: BoardState): [number, number][] {
  return [...runPairs(problem, state), ...numberPairs(problem, state).map((r) => r.pair)];
}

/** Pairs of `pairs` that the white cells need to be cut apart: none of them can be left out. */
function neededPairs(problem: HeyawakeProblem, state: BoardState, pairs: readonly [number, number][]): [number, number][] {
  const kept = pairs.map(() => true);
  const without = (from: number, to: number) => pairs.filter((_, i) => kept[i] && (i < from || i >= to));
  // Most pairs are far from the wall, so whole ranges of them are left out at once, halving the
  // ranges that cannot, from the last pair back as when leaving them out one by one.
  const leaveOut = (from: number, to: number) => {
    if (whitesApartWhicheverBlack(problem, state, without(from, to))) {
      kept.fill(false, from, to);
    } else if (to - from > 1) {
      const middle = (from + to) >> 1;
      leaveOut(middle, to);
      leaveOut(from, middle);
    }
  };
  leaveOut(0, pairs.length);
  return pairs.filter((_, i) => kept[i]);
}

/**
 * Pairs in the order to follow them along the wall, nearest first to `from`, or else to the
 * border, and then each nearest to the one before.
 */
function alongWall({ grid }: HeyawakeProblem, pairs: [number, number][], from?: number): [number, number][] {
  const center = ([a, b]: [number, number]) => {
    const p = grid.cellPosition(a);
    const q = grid.cellPosition(b);
    return { r: (p.r + q.r) / 2, c: (p.c + q.c) / 2 };
  };
  const toBorder = ({ r, c }: { r: number; c: number }) => Math.min(r, c, grid.rows - 1 - r, grid.cols - 1 - c);
  const apart = (p: { r: number; c: number }, q: { r: number; c: number }) => Math.max(Math.abs(p.r - q.r), Math.abs(p.c - q.c));
  const left = pairs.slice();
  const ordered: [number, number][] = [];
  let distance = (pair: [number, number]) => (from === undefined ? toBorder(center(pair)) : apart(center(pair), grid.cellPosition(from)));
  while (left.length > 0) {
    const i = left.reduce((best, pair, j) => (distance(pair) < distance(left[best]) ? j : best), 0);
    const [next] = left.splice(i, 1);
    ordered.push(next);
    distance = (pair) => apart(center(pair), center(next));
  }
  return ordered;
}

function letter(i: number): string {
  return i < 26 ? String.fromCharCode(65 + i) : `Z${i - 25}`;
}

/**
 * The pairs of the state that cut the white cells apart whichever cell of each is black, in the
 * order along the wall, and a white cell of each side nearest to `from`, other than those to
 * `avoid` when the side has others; or null if the white cells stay together.
 */
function wallOfPairs(problem: HeyawakeProblem, state: BoardState, from?: number, avoid?: ReadonlySet<number>) {
  const pairs = blackPairs(problem, state);
  const split = whitesSplitWhicheverBlack(problem, state, pairs, from, avoid);
  if (!split) return null;
  return { pairs: alongWall(problem, neededPairs(problem, state, pairs), from), split };
}

interface NamedPair {
  pair: [number, number];
  letter: string;
  /** Whether both cells white would make white cells run through three rooms, or else a room needs a black cell there. */
  run: boolean;
}

/** The pairs of the state named with letters from the `first` on. */
function namePairs(problem: HeyawakeProblem, state: BoardState, pairs: [number, number][], first: number): NamedPair[] {
  const key = ([a, b]: [number, number]) => `${Math.min(a, b)},${Math.max(a, b)}`;
  const runs = new Set(runPairs(problem, state).map(key));
  return pairs.map((pair, i) => ({ pair, letter: letter(first + i), run: runs.has(key(pair)) }));
}

function letters(pairs: NamedPair[]): string {
  return pairs.map((p) => p.letter).join("、");
}

/** Sentences telling why each pair has a black cell. */
function whyPairs(pairs: NamedPair[]): string[] {
  const each = (some: NamedPair[]) => (some.length === 1 ? `${some[0].letter} の 2 マスは` : `${letters(some)} はそれぞれ 2 マスの組で、どれも`);
  const runs = pairs.filter((p) => p.run);
  const numbers = pairs.filter((p) => !p.run);
  return [
    ...(runs.length > 0 ? [`${each(runs)}両方を白マスにすると 3 つの部屋にまたがるので、どちらかが黒マスです`] : []),
    ...(numbers.length > 0 ? [`${each(numbers)}部屋の残りの黒マスが入るのがそこだけなので、どちらかが黒マスです`] : []),
  ];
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

/** Highlights of the white cells split apart, labeled from the `first` letter on, and their names. */
function splitWhites([a, b]: [number, number], first: number, role: Highlight["role"]) {
  return {
    highlights: [...labeled(letter(first), cellHighlights([a], role)), ...labeled(letter(first + 1), cellHighlights([b], role))],
    names: `白マス ${letter(first)} と ${letter(first + 1)}`,
  };
}

/**
 * Words telling how the cells of the cascade follow from `cell` black, the cells named with letters
 * in the order they come, and highlights of them.
 */
function explainCascade(problem: HeyawakeProblem, state: BoardState, cell: number, causes: { by: number; white: number; black: number }[]) {
  const key = (a: number, b: number) => `${Math.min(a, b)},${Math.max(a, b)}`;
  const runs = new Set(runPairs(problem, state).map(([a, b]) => key(a, b)));
  const names = new Map([[cell, "?"]]);
  const name = (c: number) => {
    if (!names.has(c)) names.set(c, letter(names.size - 1));
    return names.get(c)!;
  };
  for (const { white, black } of causes) {
    name(white);
    name(black);
  }
  const reasons = causes.map(({ white, black }) => {
    const why = runs.has(key(white, black)) ? "両方を白マスにすると 3 つの部屋にまたがる" : "部屋の残りの黒マスが入るのがそこだけな";
    return `${name(white)} と ${name(black)} は、${why}ので、どちらかが黒マスです`;
  });
  const steps: string[] = [];
  for (const [i, { by, white }] of causes.entries()) {
    if (i > 0 && causes[i - 1].by === by && causes[i - 1].white === white) continue;
    const blacks = causes.filter((c) => c.by === by && c.white === white).map((c) => name(c.black));
    steps.push(`${name(by)} を黒マスにすると、${name(white)} が白マスになるので、${blacks.join(" と ")} が黒マスになります`);
  }
  const named = [...names.keys()].filter((c) => c !== cell);
  return {
    sentences: [...reasons, ...steps],
    highlights: named.flatMap((c) => labeled(names.get(c)!, cellHighlights([c], "reason"))),
    letters: named.length,
    cells: new Set(named),
  };
}

/** The contradiction of white cells cut apart by a wall of pairs whichever cell of each is black, or null. */
export function wallContradiction(problem: HeyawakeProblem, state: BoardState): { message: string; highlights: Highlight[] } | null {
  const wall = wallOfPairs(problem, state);
  if (!wall) return null;
  const pairs = namePairs(problem, state, wall.pairs, 0);
  const whites = splitWhites(wall.split, pairs.length, "error");
  return {
    message: [...whyPairs(pairs), ...wallOfNamedPairs(pairs), `この壁で${whites.names} が分断されています`].join("。") + "。",
    highlights: [...pairHighlights(pairs, "error"), ...whites.highlights],
  };
}

/** For each cell of the pairs, the cells it makes a pair with. */
function partnersOf(pairs: readonly [number, number][]): Map<number, number[]> {
  const partners = new Map<number, number[]>();
  for (const [a, b] of pairs) {
    partners.set(a, [...(partners.get(a) ?? []), b]);
    partners.set(b, [...(partners.get(b) ?? []), a]);
  }
  return partners;
}

/**
 * The cells with `cell` black and what follows at once: the neighbors of black cells white, and the
 * other cell of a pair black when one of them is white, telling for each such black cell the
 * white cell of its pair and the black cell that made it white. Null if black cells come to touch,
 * or both cells of a pair to be white.
 */
function blackenedWithPairs(problem: HeyawakeProblem, state: BoardState, cell: number, partners: Map<number, number[]>) {
  const { grid } = problem;
  const changed = new Map([[cell, BLACK]]);
  const value = (c: number) => changed.get(c) ?? state.cells[c];
  const blacks = [cell];
  const causes: { by: number; white: number; black: number }[] = [];
  for (let k = 0; k < blacks.length; k++) {
    for (const n of grid.cellNeighbors[blacks[k]]) {
      if (value(n) === BLACK) return null;
      if (value(n) === WHITE) continue;
      changed.set(n, WHITE);
      for (const other of partners.get(n) ?? []) {
        if (value(other) === WHITE) return null;
        if (value(other) === BLACK) continue;
        changed.set(other, BLACK);
        blacks.push(other);
        causes.push({ by: blacks[k], white: n, black: other });
      }
    }
  }
  return { changed, blacks, causes };
}

const AROUND = [
  [-1, -1],
  [-1, 0],
  [-1, 1],
  [0, 1],
  [1, 1],
  [1, 0],
  [1, -1],
  [0, -1],
] as const;

function kingAdjacent({ grid }: HeyawakeProblem, a: number, b: number): boolean {
  const p = grid.cellPosition(a);
  const q = grid.cellPosition(b);
  return a !== b && Math.abs(p.r - q.r) <= 1 && Math.abs(p.c - q.c) <= 1;
}

/**
 * Walls of black cells and pairs, as a function from a cell around a given cell to the wall it
 * makes there, if any. A pair joins a wall when it touches it at a corner whichever of its cells is
 * black, and touches a cell when both of its cells do.
 */
function pairWalls(problem: HeyawakeProblem, state: BoardState, pairs: readonly [number, number][]) {
  const { grid } = problem;
  const n = grid.cellCount;
  const border = n + pairs.length;
  const parent = Array.from({ length: border + 1 }, (_, i) => i);
  const find = (x: number): number => {
    while (parent[x] !== x) x = parent[x] = parent[parent[x]];
    return x;
  };
  const join = (x: number, y: number) => {
    parent[find(x)] = find(y);
  };
  const onBorder = (c: number) => {
    const { r, c: col } = grid.cellPosition(c);
    return r === 0 || col === 0 || r === grid.rows - 1 || col === grid.cols - 1;
  };
  const around = (c: number) => {
    const { r, c: col } = grid.cellPosition(c);
    return AROUND.map(([dr, dc]) => grid.cell(r + dr, col + dc)).filter((x) => x >= 0);
  };
  const pairsOf = new Map<number, number[]>();
  pairs.forEach((pair, i) => {
    for (const c of pair) pairsOf.set(c, [...(pairsOf.get(c) ?? []), i]);
  });
  for (let c = 0; c < n; c++) {
    if (state.cells[c] !== BLACK) continue;
    if (onBorder(c)) join(c, border);
    for (const m of around(c)) if (state.cells[m] === BLACK) join(c, m);
  }
  pairs.forEach(([a, b], i) => {
    if (onBorder(a) && onBorder(b)) join(n + i, border);
    for (const m of around(a)) {
      if (!kingAdjacent(problem, b, m)) continue;
      if (state.cells[m] === BLACK) join(n + i, m);
      for (const j of pairsOf.get(m) ?? []) {
        const [x, y] = pairs[j];
        if (j !== i && [x, y].every((q) => kingAdjacent(problem, a, q) && kingAdjacent(problem, b, q))) join(n + i, n + j);
      }
    }
  });
  const wallAt = (cell: number, at: number): number => {
    if (at < 0) return find(border);
    if (state.cells[at] === BLACK) return find(at);
    for (const i of pairsOf.get(at) ?? []) {
      const [a, b] = pairs[i];
      if (kingAdjacent(problem, cell, a === at ? b : a)) return find(n + i);
    }
    return -1;
  };
  return wallAt;
}

/** The number of pieces around a cell that cells which may make a wall come in, to rule cells out quickly. */
function wallPieces({ grid }: HeyawakeProblem, state: BoardState, partners: Map<number, number[]>, cell: number): number {
  const { r, c } = grid.cellPosition(cell);
  let pieces = 0;
  let last = false;
  for (let i = 0; i <= AROUND.length; i++) {
    const [dr, dc] = AROUND[i % AROUND.length];
    const m = grid.cell(r + dr, c + dc);
    const wall = m < 0 || state.cells[m] === BLACK || partners.has(m);
    if (wall && !last && i > 0) pieces++;
    last = wall;
  }
  return pieces;
}

/**
 * Whether new black cells would close a wall: one of them has a wall come around it apart in two
 * places, the others joining the walls they touch.
 */
function closesWall({ grid }: HeyawakeProblem, wallAt: (cell: number, at: number) => number, blacks: readonly number[]): boolean {
  const fresh = new Set(blacks);
  const ring = (b: number) => {
    const { r, c } = grid.cellPosition(b);
    return AROUND.map(([dr, dc]) => {
      const m = grid.cell(r + dr, c + dc);
      return m >= 0 && fresh.has(m) ? -2 - m : wallAt(b, m);
    });
  };
  const rings = new Map(blacks.map((b) => [b, ring(b)]));
  for (const b of blacks) {
    const parent = new Map<number, number>();
    const find = (x: number): number => {
      while (parent.has(x)) x = parent.get(x)!;
      return x;
    };
    for (const other of blacks) {
      if (other === b) continue;
      for (const w of rings.get(other)!) {
        if (w === -1 || w === -2 - b || find(w) === find(-2 - other)) continue;
        parent.set(find(w), find(-2 - other));
      }
    }
    const walls = rings.get(b)!.map((w) => (w === -1 ? -1 : find(w)));
    const start = walls.indexOf(-1);
    if (start < 0) continue;
    const seen = new Set<number>();
    let piece: number[] = [];
    for (let k = 1; k <= walls.length; k++) {
      const w = walls[(start + k) % walls.length];
      if (w !== -1) {
        piece.push(w);
        continue;
      }
      if (piece.some((x) => seen.has(x))) return true;
      for (const x of piece) seen.add(x);
      piece = [];
    }
  }
  return false;
}

const pairWall: HeyawakeTechnique = {
  id: "heyawake.pair-wall",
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
  *find(problem, state) {
    const pairs = blackPairs(problem, state);
    if (pairs.length === 0) return;
    const partners = partnersOf(pairs);
    const wallAt = pairWalls(problem, state, pairs);
    for (let x = 0; x < problem.grid.cellCount; x++) {
      if (state.cells[x] !== UNKNOWN) continue;
      const cascades = problem.grid.cellNeighbors[x].some((n) => partners.has(n));
      if (!cascades && (wallPieces(problem, state, partners, x) < 2 || !closesWall(problem, wallAt, [x]))) continue;
      // A cell whose black would make black cells touch through the pairs is left to the
      // techniques that tell that, as no wall is to be shown.
      const blackened = blackenedWithPairs(problem, state, x, partners);
      if (!blackened || (cascades && !closesWall(problem, wallAt, blackened.blacks))) continue;
      const cells = state.cells.slice();
      for (const [c, v] of blackened.changed) cells[c] = v;
      const blackenedState = { ...state, cells };
      const cascade = explainCascade(problem, state, x, blackened.causes);
      const wall = wallOfPairs(problem, blackenedState, x, cascade.cells);
      if (!wall) continue;
      const walls = namePairs(problem, blackenedState, wall.pairs, cascade.letters);
      const whites = splitWhites(wall.split, cascade.letters + walls.length, "reason");
      const known = [...whyPairs(walls), ...wallOfNamedPairs(walls), ...cascade.sentences];
      const then = cascade.letters > 0 ? "すると" : "? を黒マスにすると、";
      const cut = walls.length > 0 ? "黒マスと組でできた壁で" : "斜めにつながった黒マスで";
      yield {
        techniqueId: this.id,
        pointers: pointTo(this.lookFor, cellHighlights([x], "focus"), "枠で囲んだマスを黒マスにしたとき、まわりの組がどうつながるか見てみましょう。"),
        reasons: [...cascade.highlights, ...pairHighlights(walls, "reason"), ...whites.highlights],
        changes: setAll([x], WHITE),
        guide: [...known, `? を黒マスにしたとき、${whites.names} がつながったままでいられるか考えてみましょう`].join("。"),
        message: [...known, `${then}${cut}${whites.names} が分断されてしまいます`].join("。"),
      };
    }
  },
};

/** Cells of a rectangular room as rows of cells, or null if the room is not a rectangle. */
function roomRows(problem: HeyawakeProblem, room: Room): number[][] | null {
  const { grid } = problem;
  const positions = room.cells.map((c) => grid.cellPosition(c));
  const top = Math.min(...positions.map((p) => p.r));
  const left = Math.min(...positions.map((p) => p.c));
  const height = Math.max(...positions.map((p) => p.r)) - top + 1;
  const width = Math.max(...positions.map((p) => p.c)) - left + 1;
  if (height * width !== room.cells.length) return null;
  return Array.from({ length: height }, (_, r) => Array.from({ length: width }, (_, c) => grid.cell(top + r, left + c)));
}

function transpose(rows: number[][]): number[][] {
  return rows[0].map((_, c) => rows.map((row) => row[c]));
}

/** Changes that make `blacks` black and `whites` white, or null if a decided cell disagrees. */
function fixedPlacement(state: BoardState, blacks: number[], whites: number[]): Change[] | null {
  const wanted = [...blacks.map((c) => [c, BLACK]), ...whites.map((c) => [c, WHITE])];
  if (wanted.some(([c, value]) => state.cells[c] !== UNKNOWN && state.cells[c] !== value)) return null;
  return wanted.filter(([c]) => state.cells[c] === UNKNOWN).map(([index, value]) => ({ layer: "cells", index, value }));
}

const corner22: HeyawakeTechnique = {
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
  *find(problem, state) {
    const { grid } = problem;
    for (const room of problem.rooms) {
      if (room.clue !== 2 || room.cells.length !== 4) continue;
      const rows = roomRows(problem, room);
      if (!rows || rows.length !== 2) continue;
      const [[a, b], [c, d]] = rows;
      for (const [corner, opposite, others] of [
        [a, d, [b, c]],
        [d, a, [b, c]],
        [b, c, [a, d]],
        [c, b, [a, d]],
      ] as const) {
        if (grid.cellNeighbors[corner].length !== 2) continue;
        const changes = fixedPlacement(state, [corner, opposite], [...others]);
        if (!changes || changes.length === 0) break;
        yield {
          techniqueId: this.id,
          pointers: pointTo(this.lookFor, cellHighlights(room.cells, "focus"), "枠で囲んだ部屋の形と、盤面の隅との位置を見てみましょう。"),
          reasons: labeled("A", cellHighlights(room.cells, "reason")),
          changes,
          guide: "A の部屋に黒マスを対角に置く 2 通りのうち、隅のマスが白マスのまま閉じ込められてしまうのはどちらかを確かめて、そこから ? がどうなるか考えてみましょう",
          message: "A は盤面の隅にある 2×2 の部屋の 2 です。部屋の ? のうち、隅のマスとその対角以外に黒マスを置くと、隅のマスが黒マスに囲まれて閉じ込められてしまいます",
        };
        break;
      }
    }
  },
};

/** The cell beyond `cell`, seen from its neighbor `from`, or -1 outside the board. */
function beyond({ grid }: HeyawakeProblem, cell: number, from: number): number {
  const p = grid.cellPosition(cell);
  const q = grid.cellPosition(from);
  return grid.cell(2 * p.r - q.r, 2 * p.c - q.c);
}

function onBorder(problem: HeyawakeProblem, cell: number, from: number): boolean {
  return beyond(problem, cell, from) < 0;
}

const edge23: HeyawakeTechnique = {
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
  *find(problem, state) {
    for (const room of problem.rooms) {
      if (room.clue !== 3 || room.cells.length !== 6) continue;
      const rows = roomRows(problem, room);
      if (!rows) continue;
      const [first, second] = rows.length === 2 ? rows : transpose(rows);
      if (first.length !== 3) continue;
      for (const [outer, inner] of [
        [first, second],
        [second, first],
      ]) {
        if (!onBorder(problem, outer[0], inner[0])) continue;
        const changes = fixedPlacement(state, [outer[1], inner[0], inner[2]], [outer[0], outer[2], inner[1]]);
        if (!changes || changes.length === 0) break;
        yield {
          techniqueId: this.id,
          pointers: pointTo(this.lookFor, cellHighlights(room.cells, "focus"), "枠で囲んだ部屋の形と、外周との位置を見てみましょう。"),
          reasons: labeled("A", cellHighlights(room.cells, "reason")),
          changes,
          guide: "A の部屋に 3 つの黒マスを互い違いに置く方法は 2 通りです。外周側の白マスが閉じ込められないのはどちらかを確かめて、そこから ? がどうなるか考えてみましょう",
          message: "A は長い辺が外周に接する 2×3 の部屋の 3 です。部屋の ? に黒マスを互い違いに置く 2 通りのうち、外周側の中央を白マスにする置き方では、その白マスが黒マスと外周に囲まれて閉じ込められてしまいます",
        };
        break;
      }
    }
  },
};

const steppingStones: HeyawakeTechnique = {
  id: "heyawake.stepping-stones",
  name: "飛び石定理",
  kind: "pattern",
  lookFor: "1 列に並んだ細長い部屋で、数字がマスの数の半分より大きいものを探してみましょう。",
  description:
    "1×(2n−1) の部屋に n が書かれていると、黒マスは両端から 1 マスおきに入ります。例えば 1×3 の部屋の 2 は両端が黒マス、1×5 の部屋の 3 は両端と中央が黒マスです。" +
    "黒マスが飛び石のように並ぶことからの呼び名です。",
  example: () => heyawakeExample(["bbbbb", "baaab", "bbbbb"], { a: 2 }, ["top", "bottom", "left", "right"]),
  source: WIKI_HEYAWAKE,
  difficulty: 2,
  *find(problem, state) {
    for (const room of problem.rooms) {
      if (room.clue <= 0 || room.cells.length !== 2 * room.clue - 1) continue;
      const rows = roomRows(problem, room);
      if (!rows || (rows.length !== 1 && rows[0].length !== 1)) continue;
      const line = rows.flat();
      const changes = fixedPlacement(
        state,
        line.filter((_, i) => i % 2 === 0),
        line.filter((_, i) => i % 2 === 1),
      );
      if (!changes || changes.length === 0) continue;
      yield {
        techniqueId: this.id,
        pointers: pointTo(this.lookFor, cellHighlights(room.cells, "focus"), "枠で囲んだ部屋のマスの数と、数字を比べてみましょう。"),
        reasons: labeled("A", cellHighlights(room.cells, "reason")),
        changes,
        guide: `A の ${room.cells.length} マスに、黒マスを隣り合わせずに ${room.clue} 個置く方法を確かめて、そこから ? がどうなるか考えてみましょう`,
        message: `A は ${room.cells.length} マスが 1 列に並んだ部屋の ${room.clue} で、黒マスを隣り合わせずに置くには、? のうち両端から 1 マスおきにするしかありません`,
      };
    }
  },
};

const whiteCross: HeyawakeTechnique = {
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
  *find(problem, state) {
    const { grid } = problem;
    for (const room of problem.rooms) {
      if (room.clue !== 4 || room.cells.length !== 9) continue;
      const rows = roomRows(problem, room);
      if (!rows || rows.length !== 3) continue;
      const corners = [rows[0][0], rows[0][2], rows[2][0], rows[2][2]];
      if (!corners.some((c) => grid.cellNeighbors[c].length === 2)) continue;
      const changes = fixedPlacement(
        state,
        corners,
        room.cells.filter((c) => !corners.includes(c)),
      );
      if (!changes || changes.length === 0) continue;
      yield {
        techniqueId: this.id,
        pointers: pointTo(this.lookFor, cellHighlights(room.cells, "focus"), "枠で囲んだ部屋の形と、盤面の隅との位置を見てみましょう。"),
        reasons: labeled("A", cellHighlights(room.cells, "reason")),
        changes,
        guide: "A の部屋に黒マスを 4 つ置く方法のうち、隅のあたりの白マスが閉じ込められないものを確かめて、そこから ? がどうなるか考えてみましょう",
        message: "A は盤面の隅にある 3×3 の部屋の 4 です。部屋の ? のうち、四隅以外に黒マスを置くと、隅のあたりの白マスが閉じ込められてしまいます",
      };
    }
  },
};

/**
 * In a 2×n room with n, each row across the room takes one black cell, alternating sides. Where the
 * short side lies on the border, a black cell beside the room on the border would shut in a white cell.
 */
const besideFoot: HeyawakeTechnique = {
  id: "heyawake.beside-foot",
  name: "足下の白",
  kind: "pattern",
  lookFor: "幅 2 の細長い部屋で、数字が長さと同じで、短い辺が盤面の端に接しているものを探してみましょう。",
  description:
    "2×n の部屋に n が書かれ、短い辺が盤面の端に接していると、盤面の端に沿って部屋の両隣にあるマスは白マスです。" +
    "そこを黒マスにすると、部屋の端の白マスが黒マスと盤面の端に閉じ込められてしまうためです。",
  example: () => heyawakeExample(["bbaabb", "bbaabb", "bbaabb", "bbbbbb"], { a: 3 }, ["bottom", "left", "right"]),
  source: WIKI_HEYAWAKE,
  difficulty: 4,
  *find(problem, state) {
    for (const room of problem.rooms) {
      if (room.clue < 2 || room.cells.length !== 2 * room.clue) continue;
      const rows = roomRows(problem, room);
      if (!rows) continue;
      const across = rows[0].length === 2 ? rows : transpose(rows);
      if (across[0].length !== 2) continue;
      for (const [end, next] of [
        [across[0], across[1]],
        [across.at(-1)!, across.at(-2)!],
      ]) {
        if (!onBorder(problem, end[0], next[0])) continue;
        const beside = [beyond(problem, end[0], end[1]), beyond(problem, end[1], end[0])].filter((c) => c >= 0);
        const changes = fixedPlacement(state, [], beside);
        if (!changes || changes.length === 0) continue;
        yield {
          techniqueId: this.id,
          pointers: pointTo(this.lookFor, cellHighlights(room.cells, "focus"), "枠で囲んだ部屋の形と、盤面の端との位置を見てみましょう。"),
          reasons: labeled("A", cellHighlights(room.cells, "reason")),
          changes,
          guide: "? を黒マスにすると、A の部屋の盤面の端のマスがどうなるか考えてみましょう",
          message: `A は短い辺が盤面の端に接する 2×${room.clue} の部屋の ${room.clue} です。? を黒マスにすると、部屋の端の白マスが閉じ込められてしまいます`,
        };
      }
    }
  },
};

export const heyawakeTechniques: HeyawakeTechnique[] = [
  zero,
  adjacent,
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
  pairWall,
];

import { describe, expect, it } from "vitest";
import { Grid } from "../src/core/grid.ts";
import { BLACK, WHITE, createHeyawakeProblem, decodeHeyawake, encodeHeyawake, type HeyawakeProblem } from "../src/puzzles/heyawake/model.ts";
import { heyawakeTechniques } from "../src/puzzles/heyawake/techniques.ts";
import { assessAssumption, chooseDeduction, findHint, followAssessment, hintFromHypothesis, propagate, solve } from "../src/core/engine.ts";
import { parsePzprUrl } from "../src/core/pzpr-url.ts";
import type { Problem, PuzzleDefinition } from "../src/core/types.ts";
import { decodeBoard } from "../src/core/board-code.ts";
import { heyawake } from "../src/puzzles/heyawake/index.ts";
import { explainDeduction, hintLevels, presentHint } from "../src/core/hint-presenter.ts";
import { hintsOf, loadBoard, plainText } from "./hint-views.ts";
import { searchedHere } from "./search-here.ts";

describe("heyawake decoding", () => {
  const body = "lll155007rs12222j";
  const problem = decodeHeyawake(new Grid(6, 6), body);

  it("splits rooms like pzprjs", () => {
    // Room ids taken from the pzprjs test data of the same puzzle.
    const expected = [
      [0, 1, 1, 2, 2, 3],
      [0, 1, 1, 2, 2, 3],
      [0, 1, 1, 2, 2, 3],
      [4, 4, 4, 4, 4, 3],
      [5, 5, 5, 6, 6, 3],
      [5, 5, 5, 6, 6, 7],
    ].flat();
    expect(problem.roomOf).toEqual(expected);
    expect(problem.rooms.map((r) => r.clue)).toEqual([2, 2, 2, 2, -1, -1, -1, -1]);
  });

  it("round-trips", () => {
    expect(encodeHeyawake(problem)).toBe(body);
  });
});

/** Builds a problem from rows of room letters; rooms are numbered in order of their first cell. */
function problemOf(rows: string[], clues: number[]) {
  const grid = new Grid(rows[0].length, rows.length);
  const label = rows.join("");
  const borders = new Set<number>();
  for (let c = 0; c < grid.cellCount; c++) {
    for (const n of grid.cellNeighbors[c]) if (label[c] !== label[n]) borders.add(grid.edgeBetween(c, n));
  }
  return createHeyawakeProblem(grid, borders, clues);
}

/** `decided` are rows with "o" and "#" for cells already white and black. */
function deduce(id: string, rows: string[], clues: number[], decided?: string[]) {
  const problem = problemOf(rows, clues);
  const technique = heyawakeTechniques.find((t) => t.id === id)!;
  const state = { cells: (decided ?? rows).flatMap((row) => [...row].map((ch) => (!decided ? 0 : ch === "o" ? WHITE : ch === "#" ? BLACK : 0))), edges: [], notes: [] };
  const board = rows.map((row) => [...row].map(() => "."));
  for (const d of technique.find(problem, state)) {
    for (const ch of d.changes) {
      const { r, c } = problem.grid.cellPosition(ch.index);
      board[r][c] = ch.value === BLACK ? "#" : ch.value === WHITE ? "o" : "?";
    }
  }
  return board.map((row) => row.join(""));
}

/** The two-ways deductions on the board of `problem` with the cells of `rows` marked "o" white. */
function twoWaysOn(problem: ReturnType<typeof heyawake.decode>, rows: string[]) {
  const state = { cells: rows.flatMap((row) => [...row].map((ch) => (ch === "o" ? WHITE : ch === "#" ? BLACK : 0))), edges: [], notes: [] };
  return [...heyawakeTechniques.find((t) => t.id === "heyawake.two-ways")!.find(problem, state)];
}

describe("heyawake patterns", () => {
  it("shades the corner of a 2x2 room with 2 in a corner", () => {
    expect(deduce("heyawake.corner-2x2", ["bbaa", "bbaa", "cccc"], [-1, 2, -1])).toEqual(["..o#", "..#o", "...."]);
    expect(deduce("heyawake.corner-2x2", ["abbb", "abbb", "cccc"], [2, -1, -1])).toEqual(["....", "....", "...."]);
  });

  it("tells the cells of a room whose black would leave no room for the rest in one hint", () => {
    expect(deduce("heyawake.room-placement", ["aaa", "aaa", "aaa"], [4], ["...", "..o", "..."])).toEqual([".o.", "o..", ".o."]);
  });

  it("whitens at once every cell whose black leaves a room only a way breaking a rule", () => {
    expect(deduce("heyawake.room-placement", ["aaa", "aaa", "aaa"], [4])).toEqual([".o.", "o.o", ".o."]);
  });

  it("rules out the ways of a room breaking a rule beyond it along with what the room alone decides", () => {
    expect(deduce("heyawake.room-placement", ["aaaa", "bbbb", "cccc"], [2, -1, -1], [".o..", "...o", "...o"])).toEqual(["#.o#", "....", "...."]);
  });

  it("shades both ends of a white run in one hint when either would run through three rooms", () => {
    const problem = problemOf(["abcd"], [-1, -1, -1, -1]);
    const state = { cells: [0, WHITE, WHITE, 0], edges: [], notes: [] };
    const found = [...heyawakeTechniques.find((t) => t.id === "heyawake.three-rooms")!.find(problem, state)];
    expect(found.map((d) => d.changes.map((ch) => [ch.index, ch.value]))).toEqual([
      [
        [0, BLACK],
        [3, BLACK],
      ],
    ]);
    expect(found[0].message).toBe("どちらの ? を白マスにしても、A の白マスと横につながって 3 つの部屋にまたがってしまいます");
  });

  it("shades in the same hint the end of a part of the white run that would run through three rooms", () => {
    const problem = problemOf(["aabbcd"], [-1, -1, -1, -1, -1, -1]);
    const state = { cells: [WHITE, WHITE, 0, WHITE, WHITE, 0], edges: [], notes: [] };
    const found = [...heyawakeTechniques.find((t) => t.id === "heyawake.three-rooms")!.find(problem, state)];
    expect(found.map((d) => d.changes.map((ch) => [ch.index, ch.value]))).toEqual([
      [
        [2, BLACK],
        [5, BLACK],
      ],
    ]);
    expect(found[0].message).toBe("どちらの ? を白マスにしても、A の白マスと横につながって 3 つの部屋にまたがってしまいます");
  });

  it("keeps black cells of a room from shutting in a white cell", () => {
    expect(deduce("heyawake.room-placement", ["baa", "ccc"], [-1, 1, -1], ["o..", "#.."])).toEqual([".o#", "..."]);
  });

  it("puts the black cell of a 1 in the row white cells on both sides would run through", () => {
    const rows = ["bbbbb", "baaab", "caaad", "eeeee"];
    expect(deduce("heyawake.one-theorem", rows, [-1, 1, -1, -1, -1], [".....", ".....", "o...o", "....."])).toEqual([".....", ".ooo.", ".....", "....."]);
  });

  it("takes a room with one black cell missing as a 1", () => {
    const rows = ["bbbbb", "baaab", "caaad", "eeeee"];
    expect(deduce("heyawake.one-theorem", rows, [-1, 2, -1, -1, -1], [".....", ".#...", "o...o", "....."])).toEqual([".....", "..oo.", ".o...", "....."]);
  });

  it("whitens the rest of a room that a room with one black cell left pushes one of two cells of black", () => {
    expect(deduce("heyawake.joint-one", ["bjjrr", "bjjrr"], [-1, 1, 1], ["o....", "o...."])).toEqual(["....o", "....o"]);
    expect(deduce("heyawake.joint-one", ["bjjrr", "bjjrr"], [-1, 2, 1], ["o....", "o...."])).toEqual([".....", "....."]);
    expect(deduce("heyawake.joint-one", ["bjjrr", "bjjrr"], [-1, 1, 1], ["o....", "....."])).toEqual([".....", "....."]);
    const rows = ["bjjrr", "bjjrr", "bjjrr"];
    const decided = ["o#o..", "oo...", "o...."];
    expect(deduce("heyawake.joint-one", rows, [-1, 2, 1], decided)).toEqual(["...oo", "....o", "....o"]);
    const problem = problemOf(rows, [-1, 2, 1]);
    const state = { cells: decided.flatMap((row) => [...row].map((ch) => (ch === "o" ? WHITE : ch === "#" ? BLACK : 0))), edges: [], notes: [] };
    const [deduction] = heyawakeTechniques.find((t) => t.id === "heyawake.joint-one")!.find(problem, state);
    expect(deduction.message).toBe(
      "A の部屋は 2 ですが、黒マスがすでに 1 つあるので、入る黒マスはあと 1 つです。B の 2 マスそれぞれとまっすぐ並ぶ A のマスのうち、少なくとも一方の並びには黒マスが入りません。" +
        "その並びの先の B は、白マスにすると白マス C とつながって 3 つの部屋にまたがるので、黒マスになります。つまり B のどちらかは黒マスです。" +
        "B のある部屋に入る黒マスもあと 1 つなので、? には黒マスが入りません",
    );
    expect(deduction.reasons.filter((h) => h.label === "B").map((h) => h.index)).toEqual([8, 13]);
    expect(deduction.reasons.filter((h) => h.label === "C").map((h) => h.index)).toEqual([5, 6, 10]);
  });

  it("whitens a cell beside both of two cells that a room with one black cell left pushes one of black", () => {
    expect(deduce("heyawake.joint-one", ["aajjkk", "aajjkk", "aajjkk"], [-1, 1, -1], [".o....", "......", ".o...."])).toEqual(["......", "....o.", "......"]);
  });

  it("shades the cell a room with one black cell left pushes besides two cells side by side", () => {
    expect(deduce("heyawake.joint-one", ["ajjk", "ajjk", "ajjk"], [-1, 1, -1], ["o...", "o...", "o..."])).toEqual(["...#", "...o", "...#"]);
  });

  it("puts the black cells where they leave the white cells pairs side by side enough to join", () => {
    expect(deduce("heyawake.adjacency-count", ["aaaaa", "aaaaa", "aaaaa"], [6])).toEqual(["#.#.#", ".....", "#.#.#"]);
    expect(deduce("heyawake.adjacency-count", ["aaaaa", "aaaaa", "aaaaa"], [5])).toEqual([".....", ".....", "....."]);
    expect(deduce("heyawake.adjacency-count", ["aabbb", "aabbb", "aabbb"], [2, 4])).toEqual(["#.#.#", ".....", "#.#.#"]);
    expect(deduce("heyawake.adjacency-count", ["aabbb", "aabbb", "aabbb"], [-1, 4])).toEqual([".....", ".....", "....."]);
    const problem = problemOf(["aaaaa", "aaaaa", "aaaaa"], [6]);
    const [deduction] = heyawakeTechniques.find((t) => t.id === "heyawake.adjacency-count")!.find(problem, heyawake.createState(problem));
    expect(deduction.message).toBe(
      "盤面には隣り合う 2 マスの組が 22 組あり、白マス 9 個がひとつながりになるには、白マスどうしの組が少なくとも 8 組必要なので、黒マスを含む組は 14 組までです。" +
        "黒マスを含む組は、黒マスが隅にあると 2 組、端にあると 3 組、内側にあると 4 組です。" +
        "? のどれを白マスにしても、黒マスを含む組は、残りの黒マスをできるだけ隅や端に置いても 15 組以上になります",
    );
    expect(heyawake.check(problem, propagate(heyawake, problem, heyawake.createState(problem)).state).solved).toBe(true);
  });

  it("whitens a cell that would leave the white cells too few pairs side by side to join", () => {
    expect(deduce("heyawake.adjacency-count", ["aaa", "aaa", "aaa"], [3])).toEqual(["...", ".o.", "..."]);
    expect(deduce("heyawake.adjacency-count", ["aaa", "aaa", "aaa"], [2])).toEqual(["...", "...", "..."]);
  });

  it("fills each part of a room divided by white cells when they take just as many as needed", () => {
    expect(deduce("heyawake.divided-room", ["aaaaaa"], [3], ["..o..."])).toEqual(["...#o#"]);
    expect(deduce("heyawake.divided-room", ["aaaaaaaaaaaaaaaaaaaa"], [10], ["o..................."])).toEqual([".#o#o#o#o#o#o#o#o#o#"]);
    expect(deduce("heyawake.divided-room", ["aaa", "aaa"], [2], [".oo", "o.."])).toEqual(["#..", "..."]);
    expect(deduce("heyawake.divided-room", ["aaaaaa"], [2], ["..o..."])).toEqual(["......"]);
  });

  it("decides cells outside a room that come out the same in each way to place its black cells", () => {
    expect(deduce("heyawake.either-way", ["bbbbbb", "baaaab", "baaaab", "bbbbbb"], [-1, 4])).toEqual(["..oo..", "......", "......", "..oo.."]);
    expect(deduce("heyawake.either-way", ["bbbbbb", "bbbbbb", "bbbbbb", "bbaabb", "bbaabb"], [-1, 2])).toEqual(["......", "......", "......", "......", ".o..o."]);
  });

  it("whitens beside a 2xn room with n standing on the border", () => {
    expect(deduce("heyawake.beside-foot", ["bbaabb", "bbaabb", "bbaabb", "bbbbbb"], [-1, 3])).toEqual([".o..o.", ".o..o.", "......", "......"]);
    expect(deduce("heyawake.beside-foot", ["dddd", "bbbb", "aaab", "aaab", "cccc"], [-1, -1, 3, -1])).toEqual(["....", "oo..", "....", "....", "ooo."]);
    expect(deduce("heyawake.beside-foot", ["bbbbb", "aaaab", "aaaab", "bbbbb"], [-1, 4], [".....", "#....", ".....", "....."])).toEqual([
      ".....",
      ".....",
      ".....",
      ".....",
    ]);
  });

  it("leaves a 2xn room one of whose two ways cuts the white cells apart to the placements of the room", () => {
    const rows = ["bbbbb", "bbaaa", "bbaaa", "bbbbb", "bbbbb"];
    const decided = [".....", ".....", "#....", ".#...", "....."];
    expect(deduce("heyawake.beside-foot", rows, [-1, 3], decided)).toEqual([".....", ".....", ".....", ".....", "....."]);
    expect(deduce("heyawake.room-placement", rows, [-1, 3], decided)).toEqual([".....", "..#o#", "..o#o", ".....", "....."]);
    const problem = problemOf(rows, [-1, 3]);
    const state = { cells: decided.flatMap((row) => [...row].map((ch) => (ch === "#" ? BLACK : 0))), edges: [], notes: [] };
    const [deduction] = heyawakeTechniques.find((t) => t.id === "heyawake.room-placement")!.find(problem, state);
    expect(deduction.message).toBe("A の部屋に黒マスを隣り合わせずに置く方法は 2 通りですが、1 通りはルールに反するので、残るのは 1 通りだけです");
    expect(deduction.cases!.map((c) => [c.message, c.highlights.filter((h) => h.label === "!").map((h) => h.index).sort((x, y) => x - y)])).toEqual([
      ["白マスが黒マスの並びで分断されてしまいます", [8, 10, 12, 14, 16]],
    ]);
  });

  it("leaves a cell beside a black cell already out of those a 2xn room whitens beside it", () => {
    expect(deduce("heyawake.beside-foot", ["bbaabb", "bbaabb", "bbaabb", "bbbbbb"], [-1, 3], ["#.....", "......", "......", "......"])).toEqual([
      "....o.",
      ".o..o.",
      "......",
      "......",
    ]);
  });

  it("tells why the cells beside a room come out the same in each way", () => {
    const messageOf = (id: string, rows: string[], clues: number[]) => {
      const technique = heyawakeTechniques.find((t) => t.id === id)!;
      const problem = problemOf(rows, clues);
      return [...technique.find(problem, heyawake.createState(problem))][0].message;
    };
    expect(messageOf("heyawake.either-way", ["bbbbbb", "baaaab", "baaaab", "bbbbbb"], [-1, 4])).toBe(
      "A の部屋に黒マスを置く方法は 2 通りありますが、どちらの置き方でも、? は黒マスの隣になるか、黒マスにすると白マスが分断されるので、白マスになります",
    );
    expect(messageOf("heyawake.stepping-stones", ["bbbbbbb", "baaaaab", "bbbbbbb"], [-1, 3])).toBe(
      "A は 5 マスが 1 列に並んだ、数字が 3 の部屋なので、黒マスを隣り合わせずに置くには、? のうち両端から 1 マスおきにするしかありません",
    );
    expect(messageOf("heyawake.beside-foot",["bbaabb", "bbaabb", "bbaabb", "bbbbbb"], [-1, 3])).toBe(
      "A は 2×3 の部屋の 3 なので、黒マスは互い違いに入るしかなく、置き方は 2 通りです。" +
        "A の短い辺は盤面の端に接しているので、どちらの置き方でも、? は黒マスの隣になるか、黒マスにすると A の白マスが黒マスや盤面の端に閉じ込められるので、白マスです",
    );
  });

  it("whitens a cell that would cut the white cells apart whichever of two cells is black", () => {
    const rows = ["aabccc", "aabccc", "aabccc", "aabccc", "aabccc", "aabccc"];
    expect(deduce("heyawake.crossing-corridor", rows, [-1, -1, -1], [".o#o..", "..o...", ".o#o..", "o.o...", "#o....", "......"])).toEqual([
      "......",
      "......",
      "......",
      ".o....",
      "......",
      "......",
    ]);
    const room = ["abbbd", "acccc", "acccc", "acccc", "acccc"];
    expect(deduce("heyawake.number-either-way", room, [-1, 1, -1, -1], ["..o..", ".o#o.", "o.o..", "#o...", "....."])).toEqual([
      ".....",
      ".....",
      ".o...",
      ".....",
      ".....",
    ]);
  });

  it("tells a cell beside one of the pair it whitens by the shape it stands in", () => {
    const problem = heyawake.decode(parsePzprUrl("?heyawake/8/8/hkd38q20g41001s06v7v03u001g04i00")!);
    const state = decodeBoard(heyawake, problem, "1_prcVL26xQGXGP10Wo_jZxML")!;
    const deduction = [...heyawakeTechniques.find((t) => t.id === "heyawake.crossing-corridor")!.find(problem, state)].find((d) =>
      d.changes.some((ch) => ch.index === problem.grid.cell(5, 4)),
    )!;
    expect(deduction.pointers?.[0].message).toBe(
      "両方を白マスにすると白マスが 3 つの部屋にまたがってしまう 2 マスを探して、その片方と隣り合い、もう片方と斜めに接するマスを見てみましょう。",
    );
    expect(deduction.message).toBe(
      "A の 2 マスは両方を白マスにすると 3 つの部屋にまたがるので、どちらかは黒マスです。" +
        "? を黒マスにすると、A のうち ? の隣のマスは黒マスにできないので、もう一方が黒マスになり、白マス C が ?・A・B と盤面の端に囲まれて分断されてしまいます",
    );
  });

  it("whitens beside cells tied to be black in either of two ways", () => {
    expect(deduce("heyawake.two-ways", ["abcd", "abcd", "abcd", "eeee"], [-1, -1, -1, -1, -1], ["...o", "...o", "...o", "...."])).toEqual([
      "o...",
      "o...",
      "o...",
      ".oo.",
    ]);
  });

  it("whitens the rest of a room that cells tied in two ways fill either way", () => {
    const problem = heyawake.decode(parsePzprUrl("?heyawake/8/8/30o6928ikk5003ofu00f03o00g1h44g00")!);
    const rows = ["oooo....", "oooo....", ".....ooo", "........", "........", ".....ooo", "......oo", "oooo..oo"];
    const [deduction] = twoWaysOn(problem, rows).filter((d) => d.message.includes("どちらが黒マスでも"));
    expect(deduction.message).toContain("? のある部屋の黒マスは数字の数だけそろうので、? は白マスです");
    expect(deduction.changes.map((ch) => [ch.index, ch.value])).toEqual([[6, WHITE], [7, WHITE], [14, WHITE], [15, WHITE]]);
  });

  it("whitens the rest of a room that cells tied in two ways fill either way leaving the rooms around a way", () => {
    const problem = heyawake.decode(parsePzprUrl("?heyawake/8/8/30o6928ikk5003ofu00f03o00g1h44g00")!);
    const rows = ["oooo..oo", "oooo..oo", ".....ooo", "...o....", ".o......", "..o..ooo", ".o#o..oo", "oooo..oo"];
    const [deduction] = twoWaysOn(problem, rows).filter((d) => d.message.includes("どちらが黒マスでも"));
    expect(deduction.message).toContain("? のある部屋に残りの黒マスを、ルールに反せず、まわりの部屋にも黒マスを置けるように置くと、? は同じになります");
    expect(deduction.changes.map((ch) => [ch.index, ch.value])).toEqual([[35, WHITE]]);
    expect(deduction.cases?.filter((c) => c.message.endsWith("まわりの部屋に黒マスをルールに反しないように置けなくなります"))).toHaveLength(2);
  });

  it("leaves to other techniques the rest of a room that cells tied in two ways settle in too many ways to show", () => {
    const problem = heyawake.decode(parsePzprUrl("?heyawake/8/8/30o6928ikk5003ofu00f03o00g1h44g00")!);
    const rows = ["oooo..oo", "oooo..oo", ".....ooo", "........", "........", ".....ooo", "......oo", "oooo..oo"];
    expect(twoWaysOn(problem, rows).filter((d) => d.message.includes("どちらが黒マスでも"))).toEqual([]);
  });

  it("tells cells tied in two ways as single cells when A and B are one cell each", () => {
    const problem = heyawake.decode(parsePzprUrl("?heyawake/8/8/lldb8q6jkt70001ng07s0000g2g20g403h")!);
    const state = decodeBoard(heyawake, problem, "1rEBX_m6vMaiVFktYATD")!;
    const deduction = [...heyawakeTechniques.find((t) => t.id === "heyawake.two-ways")!.find(problem, state)].find((d) =>
      d.changes.some((ch) => ch.index === problem.grid.cell(1, 1)),
    )!;
    expect(deduction.message).toContain("A と B は一方が黒マス、もう一方が白マスです");
  });

  it("tells why cells tied in two ways cannot both be white, and shows the ways a room takes its black cells in each", () => {
    const problem = heyawake.decode(parsePzprUrl("?heyawake/8/8/lldb8q6jkt70001ng07s0000g2g20g403h")!);
    const state = decodeBoard(heyawake, problem, "1rEBX_m6vMaiVFktYATD")!;
    const deduction = [...heyawakeTechniques.find((t) => t.id === "heyawake.two-ways")!.find(problem, state)].find((d) =>
      d.changes.some((ch) => ch.index === problem.grid.cell(1, 1)),
    )!;
    expect(deduction.guide).toContain("A と B は隣り合うので両方を黒マスにはできず、両方を白マスにすると白マスが C の白マスと並んで 3 つの部屋にまたがるので、どちらか一方だけが黒マスです");
    const blacksOf = (c: { changes: { index: number; value: number }[] }) =>
      c.changes.filter((ch) => ch.value === BLACK).map((ch) => ch.index).sort((x, y) => x - y);
    const cell = (r: number, c: number) => problem.grid.cell(r, c);
    expect(deduction.cases?.map((c) => [blacksOf(c), c.message])).toEqual([
      [[cell(0, 1), cell(1, 2), cell(2, 0)].sort((x, y) => x - y), "A が黒マスで、部屋の黒マスを D に置くと、? は白マスになります"],
      [[cell(0, 2), cell(1, 1), cell(2, 0)].sort((x, y) => x - y), "A が黒マスで、部屋の黒マスを D に置くと、白マスが黒マスの並びで分断されてしまいます"],
      [[cell(2, 1)], "B が黒マスのとき、? は黒マスの隣なので白マスです"],
    ]);
    expect(deduction.cases?.[1].highlights.filter((h) => h.role === "error").length).toBeGreaterThan(0);
  });

  it("decides cells tied in two ways when one way breaks a rule", () => {
    expect(deduce("heyawake.two-ways", ["abcd", "abcd", "abcd", "ebfg"], [-1, -1, -1, 1, -1, 2, -1], ["....", "..oo", "....", "..oo"])).toEqual([
      "....",
      "o#..",
      "....",
      "o#..",
    ]);
  });

  it("tells nothing of the rest of the room when a way breaking decides only the cells tied", () => {
    const deductions = twoWaysOn(problemOf(["abcd", "abcd", "abcd", "ebfg"], [-1, -1, -1, 1, -1, 2, -1]), ["....", "..oo", "....", "..oo"]);
    expect(deductions.length).toBeGreaterThan(0);
    for (const d of deductions) expect(d.message).toMatch(/(A が黒マス、B|B が黒マス、A) が白マスです$/);
  });

  it("decides cells tied in two ways when one way leaves a room around without a way", () => {
    const problem = heyawake.decode(parsePzprUrl("?heyawake/8/8/j4p69082gk500007vs0fu00002g0g4h00")!);
    const rows = ["o....ooo", "o....ooo", "o....ooo", "o.......", "........", ".....ooo", "oooo..oo", "oooo..oo"];
    const deduction = twoWaysOn(problem, rows).find((d) => d.changes.some((ch) => ch.index === problem.grid.cell(2, 2)))!;
    expect(deduction.message).toContain("B が黒マスだと、D の部屋に残りの黒マスを、ルールに反せず、まわりの部屋にも黒マスを置けるように置けなくなるので、A が黒マス、B が白マスです");
    const room = deduction.reasons.find((h) => h.label === "D")!;
    expect(new Set(deduction.reasons.filter((h) => problem.roomOf[h.index] === problem.roomOf[room.index]).map((h) => h.index)).size).toBe(problem.rooms[problem.roomOf[room.index]].cells.length);
    expect(deduction.changes.map((ch) => [ch.index, ch.value]).sort((a, b) => a[0] - b[0])).toEqual([
      [1, WHITE], [2, WHITE], [3, BLACK], [4, WHITE], [9, WHITE], [10, WHITE], [11, WHITE], [12, BLACK], [17, WHITE], [18, WHITE], [19, BLACK], [20, WHITE],
    ]);
  });

  it("whitens a cell that would close a wall of pairs one of which is black", () => {
    const rows = ["aaaaaaa", "aaaaaaa", "bbbbbbb", "ccccccc", "ccccccc"];
    expect(deduce("heyawake.pair-wall", rows, [-1, -1, -1], ["...o...", "o.o.o..", "#o#o#o.", "o.o.o..", "...o..."])).toEqual([
      ".......",
      ".......",
      "......o",
      ".......",
      ".......",
    ]);
    expect(deduce("heyawake.pair-wall", rows, [-1, -1, -1], ["...o...", "o.o.o..", "#o.o#o.", "o.o.o..", "...o..."])).toEqual([
      ".......",
      ".......",
      ".......",
      ".......",
      ".......",
    ]);
  });

  it("leaves out a cell that only leads to another closing the wall in no more pairs", () => {
    const rows = ["aaaaaaa", "aaaaaaa", "bbbbbbb", "ccccccc", "ccccccc"];
    const problem = problemOf(rows, [-1, -1, -1]);
    const cells = ["...o...", "o.o.o.o", "#o#o#o.", "o.o.o..", "...o..."].flatMap((row) => [...row].map((ch) => (ch === "o" ? WHITE : ch === "#" ? BLACK : 0)));
    const technique = heyawakeTechniques.find((t) => t.id === "heyawake.pair-wall")!;
    const deductions = [...technique.find(problem, { cells, edges: [], notes: [] })];
    expect(deductions.map((d) => d.changes)).toEqual([[{ layer: "cells", index: problem.grid.cell(2, 6), value: WHITE }]]);
    expect(deductions[0].guide).toBe("A、B、C はそれぞれ、どちらかが黒マスになる 2 マスの組です。? を黒マスにすると、A、B、C と黒マスが斜めにどうつながるか考えてみましょう");
  });

  it.each([
    ["heyawake.crossing-corridor", "j4p69082gk500007vs0fu00002g0g4h00", ["ooo#oooo", "oooo#ooo", "ooo#oooo", "o...o#o#", "...o#o#o", "...#oooo", "oooo..oo", "oooo..oo"], 52, 27],
    ["heyawake.either-way", "71oe1gk518a0000f1vo0ss001h02i00", ["..oo#ooo", "..o#oooo", "..oo#ooo", "..o#oooo", "..#oo...", "........", "ooo..ooo", "ooo..ooo"], 32, 33],
    ["heyawake.two-ways", "n5pebiol59a0003g0rrv00001i01j0", ["...o#ooo", "..o#oooo", "..oo#ooo", "..o#oo#o", ".o#oo#o#", "..o.#ooo", ".....ooo", ".....ooo"], 25, 2],
    ["heyawake.beside-foot", "lldb8m5ldbag0007uu3o003013g22231g21g", ["....o#o#", "...o#ooo", "....o#o#", "...o#ooo", "....o...", "........", "........", "........"], 16, 3],
  ])("%s asks only about cells the board leaves open without it", (id, body, rows, asked, alone) => {
    const problem = heyawake.decode(parsePzprUrl(`?heyawake/8/8/${body}`)!);
    const state = { cells: rows.flatMap((row) => [...row].map((ch) => (ch === "o" ? WHITE : ch === "#" ? BLACK : 0))), edges: [], notes: [] };
    const decided = [...heyawakeTechniques.find((t) => t.id === id)!.find(problem, state)].flatMap((d) => d.changes.map((ch) => ch.index));
    expect(decided).toContain(asked);
    expect(decided).not.toContain(alone);
  });

  it("tells a wall of pairs by the sides of the board it reaches", () => {
    const rows = ["aaaaaaa", "aaaaaaa", "bbbbbbb", "ccccccc", "ccccccc"];
    const problem = problemOf(rows, [-1, -1, -1]);
    const stateOf = (decided: string[]) => ({
      cells: decided.flatMap((row) => [...row].map((ch) => (ch === "o" ? WHITE : ch === "#" ? BLACK : 0))),
      edges: [],
      notes: [],
    });
    const technique = heyawakeTechniques.find((t) => t.id === "heyawake.pair-wall")!;
    const [deduction] = technique.find(problem, stateOf(["...o...", "o.o.o..", "#o#o#o.", "o.o.o..", "...o..."]));
    expect(deduction.message).toContain("黒マスと組でできた壁が盤面の左端から右端まで続いて白マスを分断してしまいます");
    expect(deduction.reasons.filter((h) => !h.label).map((h) => h.index).sort((a, b) => a - b)).toEqual([14, 16, 18]);
    const contradiction = heyawake.findContradiction(problem, stateOf(["...o...", "o.o.o.o", "#o#o#o#", "o.o.o.o", "...o..."]))!;
    expect(contradiction.message).toContain("この壁と黒マス D、E、F、G が斜めにつながって、盤面の左端から右端まで続いて白マスを分断しています");
    expect(contradiction.highlights.filter((h) => /^[D-G]$/.test(h.label ?? "")).map((h) => h.index)).toEqual([20, 18, 16, 14]);
  });

  it("tells the pairs whose other cell a cell black would make black", () => {
    const url = parsePzprUrl("http://x/?heyawake/8/8/2gkd30o20g00u3o0u3vg1vvg0g0h1h32g")!;
    const problem = heyawake.decode(url);
    const state = decodeBoard(heyawake, problem, "1IQGfXPMrqV7Si1rpSb96loH")!;
    const technique = heyawakeTechniques.find((t) => t.id === "heyawake.pair-wall")!;
    const [deduction] = technique.find(problem, state);
    expect(deduction.message).toBe(
      "A と B は、両方を白マスにすると 3 つの部屋にまたがるので、どちらかが黒マスです。" +
        "A と C は、部屋の残りの黒マスが入るのがそこだけなので、どちらかが黒マスです。" +
        "? を黒マスにすると、A が白マスになるので、B と C が黒マスになります。" +
        "すると斜めにつながった黒マスが盤面の下端から左端まで続いて白マスを分断してしまいます",
    );
    expect(deduction.reasons.filter((h) => h.label).map((h) => [h.label, h.index])).toEqual([["A", 35], ["B", 34], ["C", 27]]);
    expect(deduction.reasons.filter((h) => !h.label).map((h) => h.index).sort((a, b) => a - b)).toEqual([9, 16, 18, 45, 52, 54, 63]);
  });

  it("tells the cascade past its first step by what each cell makes black", () => {
    const problem = heyawake.decode(parsePzprUrl("?heyawake/8/8/71oe1gk518a0000f1vo0ss001h02i00")!);
    const rows = ["..o..ooo", "..o..ooo", "..o..ooo", ".....ooo", "........", "........", "ooo..ooo", "ooo..ooo"];
    const state = { cells: rows.flatMap((row) => [...row].map((ch) => (ch === "o" ? WHITE : 0))), edges: [], notes: [] };
    const technique = heyawakeTechniques.find((t) => t.id === "heyawake.pair-wall")!;
    const deduction = [...technique.find(problem, state)].find((d) => d.changes.some((ch) => ch.index === problem.grid.cell(4, 3)))!;
    expect(deduction.message).toContain("? を黒マスにすると、A が白マスになるので B が、C が白マスになるので D が黒マスになります。同じように、B から F、F から H、H から J が黒マスになります。");
    expect(deduction.message).toContain("すると斜めにつながった黒マスが白マス A を囲んで分断してしまいます");
    expect(deduction.reasons.filter((h) => h.label === "A")).toHaveLength(1);
  });

  /** What the technique tells of the cell at the row and column. */
  function toldOf(id: string, url: string, r: number, c: number) {
    const { def, problem, state } = loadBoard("", url);
    const technique = heyawakeTechniques.find((t) => t.id === id)!;
    const deduction = [...technique.find(problem as HeyawakeProblem, state)].find((d) => d.changes.some((ch) => ch.index === problem.grid.cell(r, c)))!;
    const { highlights } = explainDeduction(def, deduction);
    return { message: deduction.message, labeled: (label: string) => highlights.filter((h) => h.label === label).map((h) => problem.grid.cellPosition(h.index)) };
  }

  it("names as shut in a white cell the wall it tells goes around, not one that other pairs would shut in", () => {
    const { message, labeled } = toldOf("heyawake.pair-wall", "heyawake/7/7/631goc6300703vs0000g1h1g2#1JbOUC76X73D", 3, 2);
    expect(message).toMatch(/すると斜めにつながった黒マスが白マス C を囲んで分断してしまいます$/);
    expect(labeled("C")).toEqual([{ r: 3, c: 3 }]);
  });

  it("names the sides of the board that close the part a wall shuts in", () => {
    const board = "heyawake/6/5/f777u7gn9ml1h1g0h#1KgEMZ4Lwj";
    expect(toldOf("heyawake.pair-wall", board, 1, 2).message).toMatch(/すると斜めにつながった黒マスが白マス E を囲んで分断してしまいます$/);
    expect(toldOf("heyawake.pair-wall", board, 4, 5).message).toMatch(/すると黒マスと組でできた壁が盤面の上端・右端と合わせて白マス E を囲んで分断してしまいます$/);
  });

  it("tells ways ruled out by a room around having no way left, not as breaking a rule in the room itself", () => {
    expect(toldOf("heyawake.two-ways", "heyawake/5/5/4psto2b73121001#1J3XAPI6GAqd5T", 1, 2).message).toContain(
      "A が黒マスだと、D の部屋に残りの黒マスを、ルールに反せず、まわりの部屋にも黒マスを置けるように置けなくなるので、B が黒マス、A が白マスです。",
    );
  });

  it("says that the ways of a room it counts are those breaking no rule where others do", () => {
    const { def, problem, state } = loadBoard("", "heyawake/6/4/2205ufvsg121.g0#1LXBy5rOL");
    const hint = findHint(def, problem, state);
    if (hint.type !== "hypothesis") throw new Error(hint.type);
    expect(hint.hypothesis.steps.find((step) => step.techniqueId === "heyawake.either-way")?.message).toBe("A の部屋に黒マスをルールに反しないように置く方法は 2 通りありますが、どちらの置き方でも ? は同じになります");
  });

  it("shades the border side middle of a 2x3 room with 3 on the border", () => {
    expect(deduce("heyawake.edge-2x3", ["bbbbb", "baaab", "baaab"], [-1, 3])).toEqual([".....", ".#o#.", ".o#o."]);
    expect(deduce("heyawake.edge-2x3", ["bbbb", "aabb", "aabb", "aabb", "cccc"], [-1, 3, -1])).toEqual(["....", "o#..", "#o..", "o#..", "...."]);
    expect(deduce("heyawake.edge-2x3", ["bbbb", "aaab", "aaab", "bbbb"], [-1, 3])).toEqual(["....", "....", "....", "...."]);
  });
});

it("whitens beside all the black cells of the last move in one hint", () => {
  const problem = problemOf(["aaaaa", "aaaaa", "aaaaa"], [-1]);
  const state = heyawake.createState(problem);
  const blacks = [problem.grid.cell(0, 0), problem.grid.cell(1, 2), problem.grid.cell(2, 4)];
  for (const c of blacks) state.cells[c] = BLACK;
  const moved = blacks.slice(0, 2).map((index) => ({ layer: "cells" as const, index, value: BLACK }));
  const chosen = chooseDeduction(heyawake, problem, state, moved);
  expect(chosen?.deduction.techniqueId).toBe("heyawake.adjacent");
  expect(chosen?.deduction.changes.map((ch) => ch.index).sort((a, b) => a - b)).toEqual([1, 2, 5, 6, 8, 12]);
  expect(chooseDeduction(heyawake, problem, state)?.deduction.changes).toHaveLength(2);
});

it("whitens beside all the black cells of a step in one step on the way", () => {
  const problem = problemOf(["bbbbb", "aaaaa", "bbbbb"], [-1, 3]);
  const { steps } = propagate(heyawake, problem, heyawake.createState(problem));
  expect(steps.map((s) => s.techniqueId).slice(0, 2)).toEqual(["heyawake.stepping-stones", "heyawake.adjacent"]);
  expect(steps[1].changes).toHaveLength(6);
});

it("solves a puzzle with a 2x3 room with 3 on the border", () => {
  const problem = heyawake.decode(parsePzprUrl("?heyawake/8/8/05188i4l59a0vs07u1rv000000h30g321")!);
  const result = solve(heyawake, problem, heyawake.createState(problem));
  expect(result.status).toBe("solved");
});

it("tells a puzzle whose room without a number may take another shaded cell", () => {
  // Shading the bottom right cell, in a room without a number, solves it as well.
  const problem = heyawake.decode(parsePzprUrl("heyawake/6/6/ii8ccc0fps1g0g0g20g0")!);
  expect(solve(heyawake, problem, heyawake.createState(problem)).status).toBe("multiple");
});

it("shows on the board where a hint decides black and white cells", () => {
  const technique = heyawake.techniques.find((t) => t.id === "heyawake.corner-2x2")!;
  const { problem, state } = technique.example!();
  const deduction = [...technique.find(problem, state)][0];
  const hint = { type: "deduction" as const, deduction, technique, followsLastMove: false };
  const view = presentHint(heyawake as never, problem, state, hint as never, hintLevels(hint as never));
  expect(view.paragraphs).toContain("? は盤面に示したとおりに決まります。");
  expect(view.previewsChanges).toBe(true);
  expect(deduction.changes.every((ch) => view.hypotheticalState!.cells[ch.index] === ch.value)).toBe(true);
});

it("goes through the ways a room placement rules out", () => {
  const technique = heyawake.techniques.find((t) => t.id === "heyawake.room-placement")!;
  const grid = new Grid(3, 2);
  const problem = createHeyawakeProblem(grid, new Set([grid.edgeBetween(0, 1), grid.edgeBetween(1, 4), grid.edgeBetween(2, 5), grid.edgeBetween(0, 3)]), [-1, 1, -1]);
  const state = { cells: [WHITE, 0, 0, BLACK, 0, 0], edges: [], notes: [] };
  const [deduction] = technique.find(problem, state);
  expect(deduction.changes).toEqual([{ layer: "cells", index: 2, value: BLACK }, { layer: "cells", index: 1, value: WHITE }]);
  expect(deduction.cases?.map((c) => c.message)).toEqual(["白マスが黒マスの並びで分断されてしまいます"]);
  const hint = { type: "deduction" as const, deduction, technique, followsLastMove: false };
  expect(hintLevels(hint as never)).toBe(5);
  expect(presentHint(heyawake as never, problem, state, hint as never, 4, 1).paragraphs[0]).toBe("白マスが黒マスの並びで分断されてしまいます（盤面の !）。");
});

it("tells black cells that leave the white cells too few pairs side by side to join as a contradiction", () => {
  const problem = problemOf(["aaaaa", "aaaaa", "aaaaa"], [6]);
  const cells = heyawake.createState(problem).cells.map((_, c) => (c === 7 ? BLACK : 0));
  expect(heyawake.findContradiction(problem, { cells, edges: [], notes: [] })?.message).toBe(
    "盤面には隣り合う 2 マスの組が 22 組あります。黒マスを含む組は、黒マスが隅にあると 2 組、端にあると 3 組、内側にあると 4 組で、残りの黒マスをできるだけ隅や端に置いても 16 組以上になります。" +
      "白マスどうしの組は 6 組以下しか残らず、白マス 9 個がひとつながりになるのに必要な 8 組に足りません。",
  );
  expect(heyawake.findContradiction(problemOf(["aaaaa", "aaaaa", "aaaaa"], [5]), { cells, edges: [], notes: [] })).toBeNull();
});

it("names the room a contradiction of its number is about by !", () => {
  const grid = new Grid(3, 1);
  const problem = createHeyawakeProblem(grid, new Set(), [1]);
  const contradiction = heyawake.findContradiction(problem, { cells: [WHITE, WHITE, WHITE], edges: [], notes: [] })!;
  expect(contradiction.message).toBe("! の部屋に数字の数だけ黒マスを置けません。");
  expect(contradiction.highlights.filter((h) => h.role === "error")).toHaveLength(3);
  expect(contradiction.highlights.filter((h) => h.label === "!")).toHaveLength(1);
});

/** The hint assuming the cell at the row and column, whichever assumption the search would choose on the board. */
function hintAssuming(url: string, r: number, c: number) {
  const { def, problem, state } = loadBoard("gen", url);
  const candidate = def.assumptionCandidates(problem, state).find((x) => x.layer === "cells" && x.index === problem.grid.cell(r, c))!;
  return { def, problem, state, hint: hintFromHypothesis(def, problem, state, followAssessment(def, problem, state, assessAssumption(def, problem, state, candidate, 40)!)) };
}

it("puts no ! over a contradiction whose places its message names by letters", () => {
  const { def, problem, state, hint } = hintAssuming("heyawake/8/8/hca2qmllda0003sfs0060rvgg12g3g332g0g#1n7u70C3JMGS_hDASj6r", 0, 6);
  if (hint.type !== "hypothesis") throw new Error(hint.type);
  const view = presentHint(def, problem, state, hint, 3, hint.hypothesis.steps.length);
  expect(view.highlights.filter((h) => h.label === "!")).toEqual([]);
  expect(view.highlights.filter((h) => h.label === "C").map((h) => h.index)).toEqual([9, 25]);
  expect(view.paragraphs.some((p) => typeof p === "string" && p.startsWith("矛盾: C と D は"))).toBe(true);
});

it("counts the ways of a room an assumption is in as its words tell, and says what the ways announced are of", () => {
  const url = "heyawake/8/8/8i4h4969icj0001jpv0300s0250g21320g";
  for (const [code, announced] of [
    ["1FUMqunTSjwUjKw9m5w4kNLoX", "そう仮定すると、枠で囲んだ部屋に黒マスを隣り合わせずに置く方法は 1 通りだけになります。その置き方を確かめると矛盾が見つかるはずです。"],
    ["1-vMoNTGG8yiCONOS7CeuvMkP", "そう仮定すると、枠で囲んだ部屋に黒マスを隣り合わせずに置く方法は 3 通りになります。それぞれを確かめると矛盾が見つかるはずです。"],
  ]) {
    const { def, problem, state, lastMove } = loadBoard("gen", `${url}#${code}`);
    const hint = findHint(def, problem, state, { lastMove });
    if (hint.type !== "hypothesis") throw new Error(hint.type);
    expect(presentHint(def, problem, state, hint, 1).paragraphs.join("")).not.toContain("置き方の少ない部屋");
    const tried = presentHint(def, problem, state, hint, 2);
    expect(tried.paragraphs.at(-1)).toBe(announced);
    const { rooms, roomOf } = problem as HeyawakeProblem;
    expect(tried.highlights.filter((h) => h.role === "focus").map((h) => h.index)).toEqual(rooms[roomOf[hint.hypothesis.assumption.index]].cells);
  }
});

it("takes a board with no black cell for no answer, and shades the last cell left", () => {
  const problem = problemOf(["aaaaaa", "aaaaaa", "aaaaaa", "aaaaab"], [0, -1]);
  const state = heyawake.createState(problem);
  expect(heyawake.check(problem, state).solved).toBe(false);
  expect(solve(heyawake, problem, state).status).toBe("solved");
  for (const technique of ["heyawake.zero", "heyawake.last-black"]) {
    const hint = findHint(heyawake, problem, state);
    if (hint.type !== "deduction") throw new Error(hint.type);
    expect(hint.deduction.techniqueId).toBe(technique);
    for (const ch of hint.deduction.changes) state.cells[ch.index] = ch.value;
  }
  expect(heyawake.check(problem, state).solved).toBe(true);
  const white = { ...state, cells: state.cells.map(() => WHITE) };
  expect(heyawake.findContradiction(problem, white)?.message).toBe("盤面に黒マスが 1 つもありません。");
});

/**
 * The definition choosing the easiest deduction rather than one shading a cell, for the tests of
 * how a technique is told on a board where a black cell would come first.
 */
function easiestFirst<P extends Problem>(def: PuzzleDefinition<P>): PuzzleDefinition<P> {
  return { ...def, isKeyChange: undefined };
}

function chosenHint(url: string, board: string) {
  const problem = heyawake.decode(parsePzprUrl(url)!);
  const state = decodeBoard(heyawake, problem, board)!;
  const { deduction } = chooseDeduction(easiestFirst(heyawake), problem, state)!;
  const technique = heyawake.techniques.find((t) => t.id === deduction.techniqueId)!;
  return { problem, state, hint: { type: "deduction" as const, deduction, technique, followsLastMove: false } };
}

it("tells the one way a hint checks without numbering it", () => {
  const { problem, state, hint } = chosenHint("?heyawake/8/8/hkd38q20g41001s06v7v03u001g04i00", "14LrOe7GEY2phd8XnnYGTs6r");
  expect(hint.deduction.cases).toHaveLength(1);
  const view = presentHint(heyawake as never, problem, state, hint as never, hintLevels(hint as never) - 1, 1);
  expect(view.paragraphs).toEqual(["A が黒マスだと、白マス D が A・E と盤面の端に囲まれて分断されてしまうので、成り立ちません。"]);
});

function labeledCells(view: { highlights: { label?: string; index: number }[] }, label: string, cols = 8): string[] {
  return view.highlights.filter((h) => h.label === label).map((h) => `r${Math.floor(h.index / cols) + 1}c${(h.index % cols) + 1}`).sort();
}

it("labels the white cells a way cuts apart and the black cells shutting them in", () => {
  const url = "?heyawake/8/8/hkd38q20g41001s06v7v03u001g04i00";
  const corridor = chosenHint(url, "14LrOe7GEY2phd8XnnYGTs6r");
  const cut = presentHint(heyawake as never, corridor.problem, corridor.state, corridor.hint as never, hintLevels(corridor.hint as never) - 1, 1);
  expect(labeledCells(cut, "D")).toEqual(["r1c6", "r1c7", "r1c8", "r2c7", "r2c8", "r3c6", "r3c7", "r3c8", "r4c7"]);
  expect(labeledCells(cut, "E")).toEqual(["r1c5", "r2c6", "r3c5"]);
  const alone = chosenHint(url, "1T6RUuzc1ylp0dWWhK9C-Ss9b7");
  const shut = presentHint(heyawake as never, alone.problem, alone.state, alone.hint as never, hintLevels(alone.hint as never) - 1, 1);
  expect(shut.paragraphs).toEqual(["B が黒マスだと、白マス D が B に囲まれて分断されてしまうので、成り立ちません。"]);
  expect(labeledCells(shut, "D")).toEqual(["r3c5"]);
});

it("tells apart the ? each way of a room whitens beside its black cells and those it would cut the white cells apart", () => {
  const { problem, state, hint } = chosenHint("?heyawake/8/8/hkd38q20g41001s06v7v03u001g04i00", "1JuWXW7HvH5rLDw4BxDMw0TL57");
  expect(hint.technique.id).toBe("heyawake.either-way");
  const level = hintLevels(hint as never) - 1;
  const views = hint.deduction.cases!.map((_, i) => presentHint(heyawake as never, problem, state, hint as never, level, i + 1));
  expect(views.map((v) => v.paragraphs)).toEqual(
    views.map((_, i) => [`置き方 ${i + 1}: 黒マスを B に置いたとき、? は、B の隣になるマスも、黒マスにすると白マス C が ? と B に囲まれて分断されるマスも白マスになります。`]),
  );
  expect(labeledCells(views[0], "B")).toEqual(["r3c2", "r3c4", "r4c3", "r4c5"]);
  expect(labeledCells(views[0], "C")).toEqual(["r3c3", "r4c4"]);
  expect(labeledCells(views[1], "C")).toEqual(["r3c4", "r4c3"]);
});

it("spaces the label a way's reason begins with from the particle before it", () => {
  const { problem, state, hint } = chosenHint("?heyawake/8/8/30o61gc30o600vo01vo700000103g12g1", "1l4uduYs2f9PEw_e1IA4HKb");
  expect(hint.technique.id).toBe("heyawake.either-way");
  const view = presentHint(heyawake as never, problem, state, hint as never, hintLevels(hint as never) - 1, 2);
  expect(view.paragraphs).toEqual(["置き方 2: 黒マスを B に置いたとき、? は B の隣になるので白マスになります。"]);
});

it("tells a way of a room apart from the supposition of ? made inside it", () => {
  const [, first, second] = caseSteps("heyawake/8/8/30o610830o6003o0vs0f03o00g1344g0g#12vGrlhGG4wEVdppZ7PQYzVNv5Skgn", "heyawake.either-way", { afterLastMove: false });
  expect(first.text).toBe("置き方 1: 黒マスを B に置いたとき、? を黒マスにすると、白マス C が ?・B・D と盤面の端に囲まれて分断されるので、? は白マスになります。");
  expect(first.labels).toMatchObject({ "?": ["r2c5"], B: ["r1c6"] });
  expect(second.text).toBe("置き方 2: 黒マスを B に置いたとき、? は B の隣になるので白マスになります。");
});

it("tells cells tied in two ways of two cells each as one and the other", () => {
  const either = (url: string) => {
    const { def, problem, state } = loadBoard("gen", url);
    const hint = findHint(easiestFirst(def), problem, state);
    if (hint.type !== "deduction") throw new Error(hint.type);
    expect(hint.deduction.techniqueId).toBe("heyawake.two-ways");
    return [3, hintLevels(hint)].map((level) => presentHint(def, problem, state, hint, level).paragraphs.filter((p) => typeof p === "string")[0]);
  };
  const follow =
    "A の一方を黒マスにすると、黒マスが隣り合わないことと、白マスが C の白マスと並んで 3 つの部屋にまたがらないことから、もう一方の A も黒マス、B は 2 マスとも白マスに決まります。" +
    "A の一方を白マスにすると、同じように B は 2 マスとも黒マス、もう一方の A も白マスに決まるので、A と B のどちらか一方が 2 マスとも黒マスです。";
  const tied = "黒マスが隣り合わないことと、白マスが C の白マスと並んで 3 つの部屋にまたがらないことから、A と B は一方が 2 マスとも黒マス、もう一方が 2 マスとも白マスです。";
  for (const url of ["heyawake/8/8/30o61gc128i003o0fs7vv0000g14i0h#1Ywa-zzrvCWe4k9iHDst_x7", "heyawake/8/8/b2om5g410800003g1vvov3vg0h0h2g02#1xMiZKA5EEvWDjn9nAG_HfBD"]) {
    const [guide, message] = either(url);
    expect(guide.slice(0, follow.length)).toBe(follow);
    expect(message.slice(0, tied.length)).toBe(tied);
  }
});

it("tells the room that two ways fill or overfill by its number rather than by placing the rest of its black cells", () => {
  const texts = (url: string) => {
    const { def, problem, state } = loadBoard("gen", url);
    const hint = findHint(def, problem, state);
    if (hint.type !== "deduction") throw new Error(hint.type);
    expect(hint.deduction.techniqueId).toBe("heyawake.two-ways");
    const text = (level: number, step?: number) => presentHint(def, problem, state, hint, level, step).paragraphs.filter((p) => typeof p === "string")[0] as string;
    return { guide: text(3), steps: hint.deduction.cases!.map((_, i) => text(4, i + 1)), message: text(hintLevels(hint)) };
  };
  const filled = texts("heyawake/8/8/30o61gc128i003o0fs7vv0000g14i0h#1Ywa-zzrvCWe4k9iHDst_x7");
  expect(filled.guide).toMatch(/A と B のどちらが黒マスのときも、\? のある部屋に黒マスがいくつ入るか見てみましょう。$/);
  expect(filled.message).toMatch(/どちらが黒マスでも、\? のある部屋の黒マスは数字の数だけそろうので、\? は白マスです。$/);
  const overfilled = texts("heyawake/8/8/30o62cj4p69g000fvo003ge01g0j10g#139EpyrFk0Qn5yrshjmT");
  expect(overfilled.steps).toEqual(["A が黒マスだと、数字 1 の部屋に A の 2 マスが入って、黒マスが 1 を超えてしまうので、成り立ちません。"]);
  expect(overfilled.message).toMatch(
    /A が黒マスだと、数字 1 の部屋に A の 2 マスが入って、黒マスが 1 を超えてしまうので、B が黒マス、A が白マスです。B が黒マスなので、\? のある部屋の黒マスは数字の数だけそろい、\? は白マスです。$/,
  );
});

/** Each step of the cases of the hint on the board, with the cells of each label as rNcM. */
function caseSteps(url: string, techniqueId: string, { afterLastMove = true } = {}) {
  const { def, problem, state, lastMove } = loadBoard("gen", url);
  const hint = findHint(easiestFirst(def), problem, state, afterLastMove ? { lastMove } : {});
  if (hint.type !== "deduction") throw new Error(hint.type);
  expect(hint.deduction.techniqueId).toBe(techniqueId);
  const at = (i: number) => `r${Math.floor(i / problem.grid.cols) + 1}c${(i % problem.grid.cols) + 1}`;
  return Array.from({ length: hint.deduction.cases!.length + 1 }, (_, step) => {
    const view = presentHint(def, problem, state, hint, hintLevels(hint) - 1, step);
    const labels: Record<string, string[]> = {};
    for (const h of view.highlights) if (h.label) (labels[h.label] ??= []).push(at(h.index));
    return { text: view.paragraphs.join(""), labels };
  });
}

it("tells whose white cells a black cell beside a 2×n room would shut in, and by what, in each way", () => {
  const [, first, second] = caseSteps("heyawake/8/8/30p69icb2om003o0e3vg0s000g1g4i031#1v7DuG6AEO3MiULK3Nu5kzj", "heyawake.beside-foot");
  expect(first.text).toBe("置き方 1: 黒マスを B に置いたとき、B の隣の ? は白マスです。もう一方の ? も、黒マスにすると白マス C が ?・B と盤面の端に囲まれて分断されるので白マスになります。");
  expect(first.labels).toMatchObject({ B: ["r6c3", "r7c4", "r8c3"], C: ["r8c4"] });
  expect(second.text).toBe("置き方 2: 黒マスを B に置いたとき、B の隣の ? は白マスです。もう一方の ? も、黒マスにすると白マス C が ? と B に囲まれて分断されるので白マスになります。");
  expect(second.labels).toMatchObject({ B: ["r6c4", "r7c3", "r8c4"], C: ["r7c4"] });
});

it("settles a 2×n room by the way cutting the white cells apart, not by what both ways whiten beside it", () => {
  const board = loadBoard("gen", "heyawake/8/8/30o61i8ikl5003o0fvofe00021142022g0g");
  const hints = [...hintsOf(board)];
  const techniques = hints.map(({ hint }) => (hint.type === "deduction" ? hint.deduction.techniqueId : hint.type));
  expect(techniques).not.toContain("heyawake.beside-foot");
  expect(techniques.at(-1)).toBe("solved");
  const { hint, state } = hints[techniques.indexOf("heyawake.room-placement")];
  if (hint.type !== "deduction") throw new Error(hint.type);
  const cell = (r: number, c: number) => r * 8 + c;
  expect(hint.deduction.changes.filter((ch) => ch.value === BLACK).map((ch) => ch.index)).toEqual([cell(2, 1), cell(2, 3), cell(3, 0), cell(3, 2)]);
  const broken = presentHint(board.def, board.problem, state, hint, hintLevels(hint) - 1, 1);
  expect(broken.paragraphs.join("")).toBe("白マスが黒マスの並びで分断されてしまいます（盤面の !）。");
  expect(labeledCells(broken, "!")).toEqual(["r3c1", "r3c3", "r4c2", "r4c4", "r4c6", "r4c8", "r5c5", "r5c7"]);
});

it("tells the supposition that ? is black as a clause of its own before what ? becomes", () => {
  const [, , second] = caseSteps("heyawake/8/8/n5pebiol59a0003g0rrv00001i01j0#1u9EehtX-QhcQUkEfA1U2MQVD", "heyawake.two-ways", { afterLastMove: false });
  expect(second.text).toBe("置き方 2: B が黒マスのとき、? を黒マスにすると、白マス D が ?・B と盤面の端に囲まれて分断されるので、? は白マスです。");
  expect(second.labels).toMatchObject({ B: ["r1c5", "r2c4"], "?": ["r1c3"], D: ["r1c4"] });
});

it("tells each cell leaving a room too few places for its black cells as the one assumed, with the places it shuts and leaves", () => {
  const steps = caseSteps("heyawake/8/8/30p69icb2om003o0e3vg0s000g1g4i031#1i1bbg1KCrrxFZj_UE-gZKLz", "heyawake.room-placement");
  expect(steps.map((s) => s.text)).toEqual([
    "? の 3 マスをひとつずつ黒マスにしてみましょう。",
    ...steps.slice(1).map(() => "仮 を黒マスにすると、隣の B には黒マスを置けなくなり、残る C には隣り合わせずに黒マスを 2 個までしか置けないので、残りの黒マス 3 個が入りません。"),
  ]);
  expect(steps.slice(1).map((s) => s.labels)).toEqual([
    { 仮: ["r4c2"], B: ["r3c2", "r4c3", "r5c2"], C: ["r3c4", "r4c4", "r5c3", "r5c4"] },
    { 仮: ["r4c4"], B: ["r3c4", "r4c3", "r5c4"], C: ["r3c2", "r4c2", "r5c2", "r5c3"] },
    { 仮: ["r5c3"], B: ["r4c3", "r5c2", "r5c4"], C: ["r3c2", "r3c4", "r4c2", "r4c4"] },
  ]);
});

it("whitens the middles of the sides of a 3×3 room of 4 in one hint, as any of them black leaves only the way cutting off the center", () => {
  const { def, problem, state, lastMove } = loadBoard("gen", "heyawake/8/8/30p69icb2om003o0e3vg0s000g1g4i031#1qrBv8x4CffyN48xh0ScEKWstJz");
  const hint = findHint(def, problem, state, { lastMove });
  if (hint.type !== "deduction") throw new Error(hint.type);
  const cell = (r: number, c: number) => (r - 1) * 8 + (c - 1);
  expect(hint.deduction.techniqueId).toBe("heyawake.room-placement");
  expect(hint.deduction.changes.map((ch) => [ch.index, ch.value])).toEqual([cell(3, 3), cell(4, 2), cell(4, 4), cell(5, 3)].map((c) => [c, WHITE]));
  expect(hint.deduction.message).toBe(
    "? のどれを黒マスにしても、A の部屋に黒マスを隣り合わせずに置く方法は ? をすべて黒マスにする 1 通りしかなく、その置き方では白マスが黒マスの並びで分断されてしまいます",
  );
  const [, broken] = caseSteps("heyawake/8/8/30p69icb2om003o0e3vg0s000g1g4i031#1qrBv8x4CffyN48xh0ScEKWstJz", "heyawake.room-placement");
  expect(broken).toEqual({ text: "白マスが黒マスの並びで分断されてしまいます（盤面の !）。", labels: { "!": ["r3c3", "r5c3", "r4c2", "r4c4"] } });
});

it("decides all a room settles in the ways the rules beyond it leave, not only those the room alone settles", () => {
  const { hint } = chosenHint("?heyawake/8/8/lldb8m5ldbag0007uu3o003013g22231g21g", "13JDTIXb6Q-hOyvMPl7ISz");
  expect(hint.technique.id).toBe("heyawake.room-placement");
  const cells = (r: number, c: number) => (r - 1) * 8 + (c - 1);
  expect(hint.deduction.changes.map((ch) => [ch.index, ch.value]).sort(([a], [b]) => a - b)).toEqual([
    [cells(1, 8), BLACK],
    [cells(2, 7), WHITE],
    [cells(2, 8), WHITE],
    [cells(3, 8), BLACK],
  ]);
  expect(hint.deduction.message).toBe("A の部屋に黒マスを隣り合わせずに置く方法は 3 通りですが、2 通りはルールに反するので、残るのは 1 通りだけです");
});

it("tells where each way of a room puts its black cells and what ? becomes", () => {
  const problem = problemOf(["aaaa", "bbbb"], [2, -1]);
  const state = { cells: [0, WHITE, 0, 0, 0, 0, 0, 0], edges: [], notes: [] };
  const technique = heyawake.techniques.find((t) => t.id === "heyawake.room-placement")!;
  const [deduction] = [...technique.find(problem, state)];
  const hint = { type: "deduction" as const, deduction, technique, followsLastMove: false };
  expect(deduction.changes).toEqual([{ layer: "cells", index: 0, value: BLACK }]);
  const level = hintLevels(hint as never) - 1;
  const views = hint.deduction.cases!.map((_, i) => presentHint(heyawake as never, problem, state, hint as never, level, i + 1));
  expect(views.map((v) => v.paragraphs)).toEqual(views.map((_, i) => [`置き方 ${i + 1}: 黒マスを B に置くと、? は黒マスになります。`]));
  expect(views.map((view) => view.highlights.filter((h) => h.label === "B").map((h) => h.index))).toEqual([[2], [3]]);
});

it("tells a step of an assumption by the easiest technique deciding it on the board the replay shows", () => {
  const stepTechniques = (url: string, r: number, c: number) => {
    const { hint } = hintAssuming(url, r, c);
    if (hint.type !== "hypothesis") throw new Error(hint.type);
    return hint.hypothesis.steps.map((step) => step.techniqueId);
  };
  expect(stepTechniques("heyawake/8/8/hca2qmllda0003sfs0060rvgg12g3g332g0g#1n7u70C3JMGS_hDASj6r", 0, 6)).toEqual([
    "heyawake.adjacent",
    "heyawake.connectivity",
    "heyawake.three-rooms",
  ]);
  expect(stepTechniques("heyawake/8/8/hca2qmllda0003sfs0060rvgg12g3g332g0g#1TkSZJDaJrAmfChk2HRh7", 1, 5)).toEqual(["heyawake.adjacent", "heyawake.room-needs-all"]);
});

it("first tells what to look for in the shape the hint points at", () => {
  const firstLevel = (url: string, techniqueId: string) => {
    const { def, problem, state, lastMove } = loadBoard("gen", url);
    const hint = findHint(def, problem, state, { lastMove });
    if (hint.type !== "deduction") throw new Error(hint.type);
    expect(hint.deduction.techniqueId).toBe(techniqueId);
    return presentHint(def, problem, state, hint, 1).paragraphs[0];
  };
  expect(firstLevel("heyawake/8/8/a2hjcr6pkl5003vg0000fg00120g15g02g#19EIA2L_bTvG0GJ1bYnI3z5GMw3D", "heyawake.beside-foot")).toBe(
    "1 辺が盤面の端に接する 2×2 の部屋で、2 が書かれたものを探してみましょう。",
  );
  expect(firstLevel("heyawake/8/8/a2hjcr6pkl5003vg0000fg00120g15g02g#1BYBI7MvW9isu4aTbEn-1keov", "heyawake.divided-room")).toBe(
    "黒マスを置ける場所が狭まって、足りない黒マスを隣り合わせずに置く余裕がなくなった部屋を探してみましょう。",
  );
  expect(firstLevel("heyawake/8/8/g40118aaikl003vvo0vg0000g2323g0g0#1bxHoh3GgZFmTKtbaTL", "heyawake.pair-wall")).toBe(
    "黒マスにすると、どちらかが黒マスになる 2 マスの組と斜めにつながって、白マスを分ける壁ができるマスを探してみましょう。",
  );
});

it("calls the assumed cell 仮 in a contradiction and stacks no letters on a cell", () => {
  const replay = (url: string) => {
    const { def, problem, state, lastMove } = loadBoard("gen", url);
    const hint = findHint(def, problem, state, { lastMove });
    if (hint.type !== "hypothesis") throw new Error(hint.type);
    return presentHint(def, problem, state, hint, 3, 1);
  };
  const stacked = (view: { highlights: { label?: string; index: number }[] }) => {
    const at = new Map<number, Set<string>>();
    for (const h of view.highlights) if (h.label) at.set(h.index, (at.get(h.index) ?? new Set()).add(h.label));
    return [...at.values()].filter((labels) => labels.size > 1).map((labels) => [...labels]);
  };
  const wall = replay("heyawake/8/8/28icj4p68200u3o00070vrvg052i23g#1anHHNBOtYskf8OkdHtNdzwSD");
  expect(wall.paragraphs.slice(1, 3)).toEqual([
    ["1 手目", "（", "基本ルール「", { technique: "heyawake.adjacent" }, "」", "）", ": 黒マス 仮 の上下左右の A を黒マスにすると、黒マスが隣り合ってしまいます。"],
    "矛盾: B と C はそれぞれ 2 マスの組で、どちらも両方を白マスにすると 3 つの部屋にまたがるので、どちらかが黒マスです。B と C は、組のどちらが黒マスになっても黒マスやほかの組と斜めにつながるので、つながって壁になります。この壁と黒マス 仮、D、E、F、G、H が斜めにつながって、盤面の上端から左端まで続いて白マスを分断しています。",
  ]);
  expect(stacked(wall)).toEqual([]);
});

it("shows one contradiction where the black cells every way of a room puts break a rule already", () => {
  const board = loadBoard("gen", "heyawake/8/8/28icj4p68200u3o00070vrvg052i23g#1BcBm-T8Q4-uxnDmN-9XPmJhD");
  const { problem, state } = board;
  // Without the placements of rooms, which reach the contradiction on this board before the wall of pairs does.
  const def = searchedHere({ ...board.def, techniques: board.def.techniques.filter((t) => t.id !== "heyawake.room-placement") });
  const candidate = def.assumptionCandidates(problem, state).find((c) => c.layer === "cells" && c.index === 7)!;
  const shown = hintFromHypothesis(def, problem, state, followAssessment(def, problem, state, assessAssumption(def, problem, state, candidate, 40)!));
  if (shown.type !== "hypothesis") throw new Error(shown.type);
  const hint = shown.hypothesis;
  const view = presentHint(def, problem, state, shown, 3, hint.steps.length);
  expect(hint.steps.map((s) => s.techniqueId)).toEqual(["heyawake.divided-room", "heyawake.adjacent", "heyawake.pair-wall", "heyawake.divided-room"]);
  expect(hint.contradiction.cases ?? []).toEqual([]);
  expect(view.paragraphs).toContain("矛盾（盤面の !）: 白マスが分断されています。");
  expect(view.highlights.filter((h) => h.label === "!").map((h) => h.index)).toEqual([29]);
});

it("names a divided room by its parts, so that no cell carries two labels", () => {
  const { def, problem, state, lastMove } = loadBoard("gen", "heyawake/8/8/28i4h082gk5003ofu00fu000g3g244g00#1r5kw0f80Jh0dWO6d6xKPsz");
  const hint = findHint(def, problem, state, { lastMove });
  if (hint.type !== "hypothesis") throw new Error(hint.type);
  const view = presentHint(def, problem, state, hint, 3, 1);
  expect(view.paragraphs[1]).toContain(
    ": 仮 と A からなる部屋に足りない黒マス 4 個は、A に隣り合わせずに置ける最大の数と同じなので、A には最大の数だけ黒マスを置くしかありません。A は盤面に示したとおりに決まります。",
  );
  const letters = new Map<number, Set<string>>();
  for (const h of view.highlights) if (h.label && h.label !== "?") letters.set(h.index, (letters.get(h.index) ?? new Set()).add(h.label));
  expect([...letters.values()].filter((labels) => labels.size > 1)).toEqual([]);
});

it("names the white cells the black cells close in, not the larger part with fewer whites decided", () => {
  const { def, problem, state, lastMove } = loadBoard("gen", "heyawake/8/8/c30o518b0o60000fu00fu0001g0g24g01#1I9G3oyBkIc3471e82CbvbuJb");
  const hint = findHint(easiestFirst(def), problem, state, { lastMove });
  if (hint.type !== "deduction") throw new Error(hint.type);
  const view = presentHint(def, problem, state, hint, 4, 2);
  expect(view.paragraphs.join("")).toContain("白マス C が ?・B・D と盤面の端に囲まれて分断される");
  const shut = view.highlights.filter((h) => h.label === "C").map((h) => problem.grid.cellPosition(h.index));
  expect(shut.length).toBeGreaterThan(0);
  expect(shut.every(({ r, c }) => r <= 3 && c >= 2)).toBe(true);
});

it("tells the border along with the black cells when it closes in only some of the white cells told", () => {
  const { def, problem, state, lastMove } = loadBoard("gen", "heyawake/8/8/30o610830o6003o0vs0f03o00g1344g0g#10RCa2c_i0sbRSpJX4mKwqee6j");
  const hint = findHint(easiestFirst(def), problem, state, { lastMove });
  if (hint.type !== "deduction") throw new Error(hint.type);
  expect(presentHint(def, problem, state, hint, 4, 1).paragraphs.join("")).toContain("白マス C が ?・B や盤面の端に囲まれて分断される");
});

describe("the cells the white cells would be cut apart or run through rooms by", () => {
  const answer = (url: string, techniqueId: string) => {
    const { def, problem, state, lastMove } = loadBoard("gen", url);
    const hint = findHint(easiestFirst(def), problem, state, { lastMove });
    if (hint.type !== "deduction") throw new Error(hint.type);
    expect(hint.deduction.techniqueId).toBe(techniqueId);
    const view = presentHint(def, problem, state, hint, hintLevels(hint));
    return { text: view.paragraphs.filter((p) => typeof p === "string")[0], view };
  };

  it("names the white cells two cells would run through three rooms with", () => {
    const { text, view } = answer("heyawake/8/8/30o610830o6003o0vs0f03o00g1344g0g#1Gxa8NnLX1ShmNFXW2iwsdr", "heyawake.two-ways");
    expect(text).toMatch(/^黒マスが隣り合わないことと、白マスが C の白マスと並んで 3 つの部屋にまたがらないことから、/);
    expect(labeledCells(view, "C")).toEqual(["r1c4", "r2c4"]);
  });

  it("names the black cells a corridor would join into a wall, and the white cells it would cut off", () => {
    const diagonal = answer("heyawake/8/8/n5pebiol59a0003g0rrv00001i01j0#119BIYoaP8rDkAdgnv00ogYR_", "heyawake.crossing-corridor");
    expect(diagonal.text).toMatch(/A のどちらが黒マスでも、白マス C が \?・A・B と盤面の端に囲まれて分断されてしまいます。/);
    expect(labeledCells(diagonal.view, "B")).toEqual(["r1c5", "r2c4", "r3c5", "r4c4", "r5c3"]);
    expect(labeledCells(diagonal.view, "C")).toEqual(["r1c3", "r1c4", "r2c3", "r3c3", "r3c4", "r4c3"]);
    const beside = answer("heyawake/8/8/28i4h082gk5003ofu00fu000g3g244g00#1NKChrdJb8C5BwaUmdIqKfRr", "heyawake.crossing-corridor");
    expect(beside.text).toMatch(/もう一方が黒マスになり、白マス C が \?・A・B と盤面の端に囲まれて分断されてしまいます。/);
    expect(labeledCells(beside.view, "B")).toEqual(["r4c6", "r4c8", "r5c5", "r5c7", "r6c4"]);
  });
});

it("names the white cells a black ? would cut off, and what shuts them in, in a hint of 白マスを分断しない", () => {
  const levels = (url: string) => {
    const { def, problem, state, lastMove } = loadBoard("gen", url);
    const hint = findHint(easiestFirst(def), problem, state, { lastMove });
    if (hint.type !== "deduction") throw new Error(hint.type);
    expect(hint.deduction.techniqueId).toBe("heyawake.connectivity");
    const at = (i: number) => `r${Math.floor(i / problem.grid.cols) + 1}c${(i % problem.grid.cols) + 1}`;
    return [3, 4].map((level) => {
      const view = presentHint(def, problem, state, hint, level);
      const labels: Record<string, string[]> = {};
      for (const h of view.highlights) if (h.label) (labels[h.label] ??= []).push(at(h.index));
      return { text: view.paragraphs.join(""), labels };
    });
  };
  const cornered = (labels: Record<string, string[]>) => [
    { text: "? を黒マスにすると、白マス A がほかの白マスとつながったままでいられるか、B の黒マスも合わせて考えてみましょう。", labels },
    { text: "? を黒マスにすると、白マス A が ?・B と盤面の端に囲まれて分断されるので、? は白マスに決まります。", labels },
  ];
  expect(levels("heyawake/8/8/n5pebiol59a0003g0rrv00001i01j0#1xjBLwfOKbrBv7e2b1_ZjN-Puf")).toEqual(cornered({ "?": ["r1c3"], A: ["r1c4"], B: ["r2c4", "r1c5"] }));
  expect(levels("heyawake/8/8/hsf7pufgt18001s0003sfs0012h13g3g0#1hDBHTf16hbEge53BUXeozglP")).toEqual(cornered({ "?": ["r1c5"], A: ["r1c6"], B: ["r2c6", "r1c7"] }));
  expect(levels("heyawake/8/8/20g410a2gk50u07v03vgu00002g4430h#1vcBHTfuXc2i5pliMXnk3J2qH")).toEqual(cornered({ "?": ["r8c2"], A: ["r8c1"], B: ["r7c1"] }));
});

it("tells once what ? black breaks when it breaks the same in both ways", () => {
  const { def, problem, state, lastMove } = loadBoard("gen", "heyawake/8/8/8i4h4969icj0001jpv0300s0250g21320g#1GQDCKMCExXc88z47JU6b");
  const hint = findHint(def, problem, state, { lastMove });
  if (hint.type !== "deduction") throw new Error(hint.type);
  expect(hint.deduction.message).toBe(
    "黒マスが隣り合わないことと、白マスが C の白マスと並んで 3 つの部屋にまたがらないことから、A と B は一方がすべて黒マス、もう一方がすべて白マスです。? を黒マスにすると、A と B のどちらが黒マスでも、黒マスが隣り合うか白マスが分断されるので、? は白マスです",
  );
});

describe("the black cells a hint tells cut the white cells apart", () => {
  const view = (board: string, level: number, step: number) => {
    const { def, problem, state, lastMove } = loadBoard("gen", board);
    const hint = findHint(def, problem, state, { lastMove });
    return presentHint(def, problem, state, hint, level, step);
  };

  it("leaves out of the wall a black cell standing inside the white cells it shuts in", () => {
    const shut = view("heyawake/8/8/hsf7pufgt18001s0003sfs0012h13g3g0#1qDEH_Ch3RJt212yb3H2LUXpnE3", 4, 3);
    expect(shut.paragraphs[0]).toContain("白マス C が ?・B・D と盤面の端に囲まれて分断される");
    expect(labeledCells(shut, "D")).toEqual(["r1c7", "r2c6", "r3c7", "r4c6", "r5c5", "r6c4"]);
  });

  it("marks the row of black cells a placement cuts the white cells apart with", () => {
    const cut = view("heyawake/8/8/20g410a2gk50u07v03vgu00002g4430h#1MSNIQUAsdtiTiGUX_GQGttgn", 4, 1);
    expect(cut.paragraphs).toEqual(["白マスが黒マスの並びで分断されてしまいます（盤面の !）。"]);
    expect(labeledCells(cut, "!")).toEqual(["r3c6", "r3c8", "r4c1", "r4c3", "r4c5", "r4c7", "r5c2", "r5c4"]);
  });

  it("names every black cell a wall of pairs goes on through to split the white cells", () => {
    const { def, problem, state } = loadBoard("gen", "heyawake/8/8/2gk510928i4g03o0u3o0u3v00g02231g0g#1IxMxv9kL_L78Clb7Usnas80X");
    const assessment = assessAssumption(def, problem, state, { layer: "cells", index: problem.grid.cell(5, 5), values: [BLACK, WHITE] }, 40)!;
    const wall = presentHint(def, problem, state, { type: "hypothesis", hypothesis: followAssessment(def, problem, state, assessment) }, 3, 4);
    expect(wall.paragraphs).toContain(
      "矛盾: C、D、E、F はそれぞれ 2 マスの組で、どれも両方を白マスにすると 3 つの部屋にまたがるので、どちらかが黒マスです。C、D、E、F は、組のどちらが黒マスになっても黒マスやほかの組と斜めにつながるので、つながって壁になります。この壁と黒マス B、仮、G、H が斜めにつながって、盤面の左端から右端まで続いて白マスを分断しています。",
    );
    expect([..."BGH"].map((label) => labeledCells(wall, label))).toEqual([["r7c5"], ["r5c7"], ["r4c8"]]);
    expect(labeledCells(wall, "仮")).toEqual(["r6c6"]);
  });
});

describe("a value ruled out by a room it leaves without a placement", () => {
  it("is assumed and followed step by step rather than told inside another assumption", () => {
    const { def, problem, state, lastMove } = loadBoard("gen", "heyawake/8/8/2gk510928i4g03o0u3o0u3v00g02231g0g#1IxMxv9kL_L78Clb7Usnas80X");
    const hint = findHint(def, problem, state, { lastMove });
    if (hint.type !== "hypothesis") throw new Error(hint.type);
    expect(hint.hypothesis.assumption).toEqual({ layer: "cells", index: problem.grid.cell(6, 6), value: BLACK });
    expect(hint.hypothesis.steps.map((s) => s.techniqueId)).not.toContain("heyawake.two-ways");
    expect(hint.insteadOfTechnique).toBeFalsy();
  });

  it("is shown breaking by a cell of the room that breaks a rule either way, rather than by its three placements", () => {
    const { def, problem, state, lastMove } = loadBoard("gen", "heyawake/8/8/2gk510928i4g03o0u3o0u3v00g02231g0g#1IxMxv9kL_L78Clb7Usnas80X");
    const hint = findHint(def, problem, state, { lastMove });
    const text = (step: number) => presentHint(def, problem, state, hint, 3, step);
    expect(text(4).paragraphs.slice(1)).toEqual(["矛盾: 枠で囲んだ部屋の A は、黒マスにしても白マスにしてもルールに反します。", "A を黒マスにすると、白マスが黒マスの並びで分断されてしまいます（盤面の !）。"]);
    expect(labeledCells(text(4), "A")).toEqual(["r6c6"]);
    expect(labeledCells(text(4), "!")).not.toContain("r6c6");
    expect(text(5).paragraphs.slice(1)).toEqual([
      "矛盾: 枠で囲んだ部屋の A は、黒マスにしても白マスにしてもルールに反します。",
      "A を白マスにすると、白マスがまっすぐ 3 つの部屋にまたがってしまいます（盤面の !）。",
      "したがって、仮 は「白マス」に決まります。",
    ]);
  });

  it("is assumed rather than told by the technique deciding it, with what each step decides", () => {
    const loaded = loadBoard("gen", "heyawake/8/8/30o610830o6003o0vs0f03o00g1344g0g#1Gxa8NnLX1ShmNFXW2iwsdr");
    const board = { ...loaded, def: easiestFirst(loaded.def) };
    const { hint, state } = [...hintsOf(board, 2)][1];
    if (hint.type !== "hypothesis") throw new Error(hint.type);
    expect(hint.insteadOfTechnique).toBe(true);
    expect(presentHint(board.def, board.problem, state, hint, 1).paragraphs).toEqual(["仮 の印の場所を仮に決めて、その先を考えてみましょう。"]);
    const step = presentHint(board.def, board.problem, state, hint, 3, 1).paragraphs[1];
    expect(plainText(board.def, step)).toBe(
      "1 手目（定石「寸断の黒」）: A と B からなる部屋に足りない黒マス 4 個は、B に隣り合わせずに置ける最大の数と同じなので、B には最大の数だけ黒マスを置くしかありません。B は盤面に示したとおりに決まります。",
    );
  });
});

it("shades the last black cell before the white cells left, as the board is solved without them", () => {
  const { def, problem, state, lastMove } = loadBoard("gen", "heyawake/6/6/iiqqqo07o00fg202g31#1ec8HeKTgrCR2wr");
  const hint = findHint(def, problem, state, { lastMove });
  if (hint.type !== "deduction") throw new Error(hint.type);
  expect(hint.deduction.changes).toEqual([{ layer: "cells", index: problem.grid.cell(3, 2), value: BLACK }]);
});

it("whitens a 0 room before a black cell, as a player starts there", () => {
  const { def, problem, state, lastMove } = loadBoard("gen", "heyawake/6/6/iiqqqo07o00fg202g31#1b9H2HJXB6HT7T");
  const hint = findHint(def, problem, state, { lastMove });
  if (hint.type !== "deduction") throw new Error(hint.type);
  expect(hint.technique.id).toBe("heyawake.zero");
});

it("whitens the cells next to a black cell before a room reasons from them as counted out", () => {
  const { def, problem, state, lastMove } = loadBoard("gen", "heyawake/6/6/iiqqqo07o00fg202g31#1b9H2HJXB6HT7T");
  const zero = findHint(def, problem, state, { lastMove });
  if (zero.type !== "deduction") throw new Error(zero.type);
  for (const ch of zero.deduction.changes) state[ch.layer][ch.index] = ch.value;
  const hint = findHint(def, problem, state, { lastMove });
  if (hint.type !== "deduction") throw new Error(hint.type);
  expect(hint.deduction.changes).toEqual([
    { layer: "cells", index: problem.grid.cell(4, 2), value: WHITE },
    { layer: "cells", index: problem.grid.cell(5, 1), value: WHITE },
  ]);
});

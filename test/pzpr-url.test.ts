import { describe, expect, it } from "vitest";
import { decode4Cell, decodeNumber16, encode4Cell, encodeNumber16, parsePzprUrl, splitQuery } from "../src/core/pzpr-url.ts";
import { findPuzzleByPzprId, hasOtherRules } from "../src/puzzles/registry.ts";
import { decodeArrowNumbers } from "../src/puzzles/yajilin/model.ts";

describe("parsePzprUrl", () => {
  it.each([
    "https://puzz.link/p?slither/10/8/abc",
    "https://pzplus.tck.mn/p?slither/10/8/abc",
    "http://pzv.jp/p.html?slither/10/8/abc",
    "slither/10/8/abc",
    "?slither/10/8/abc#foo",
    "https://puzz.link/p?slither_edit/10/8/abc",
    "http://pzv.jp/p.html?type=player&slither_play/10/8/abc",
  ])("parses %s", (url) => {
    expect(parsePzprUrl(url)).toMatchObject({ pid: "slither", cols: 10, rows: 8, body: "abc", pflag: "", query: "slither/10/8/abc" });
  });

  it("reads variant and pflag", () => {
    expect(parsePzprUrl("https://puzz.link/p?slither/v:foo/f/5/5/xyz")).toMatchObject({ variant: "foo", pflag: "f", cols: 5, body: "xyz" });
  });

  it("skips leading query parameters", () => {
    expect(parsePzprUrl("https://puzz.link/p?type=player&nurikabe/5/5/g5")).toMatchObject({ pid: "nurikabe", query: "nurikabe/5/5/g5" });
  });

  it.each([
    "https://puzz.link/p?slither/10/8/abc これ面白い",
    "「スリザー」https://puzz.link/p?slither/10/8/abc 　#パズル",
    "(https://puzz.link/p?slither/10/8/abc)",
    "slither/10/8/abc 10x8",
  ])("leaves out the words around the link in %s", (text) => {
    expect(parsePzprUrl(text)).toMatchObject({ body: "abc", query: "slither/10/8/abc" });
  });

  it("rejects invalid input", () => {
    expect(parsePzprUrl("https://example.com/")).toBeNull();
    expect(parsePzprUrl("slither/x/5/abc")).toBeNull();
  });
});

describe("hasOtherRules", () => {
  it.each([
    ["slither/5/5/cbcbcddad", false],
    ["slither/f/5/5/cbcbcddad", true],
    ["slither/v:/5/5/cbcbcddad", true],
    ["yajilin/6/6/g21a31", false],
    ["yajilin/b/6/6/g21a31", false],
    ["yajilin/ob/6/6/g21a31", true],
  ])("tells of %s: %s", (query, other) => {
    const url = parsePzprUrl(query)!;
    expect(hasOtherRules(findPuzzleByPzprId(url.pid)!, url)).toBe(other);
  });
});

describe("a puzzle no board can be made of", () => {
  it.each([
    ["slither/9999/9999/g", "盤面が大きすぎます"],
    ["sudoku/8/8/g", "数独の大きさは"],
    ["sudoku/9/9/-10", "9 より大きい数字があります"],
    ["mashu/3/3/0.0", "途中で切れているか、壊れています"],
    ["evolmino/3/1/0100", "枝分かれや合流のある矢印があります"],
    ["evolmino/3/3/0002322064", "枝分かれや合流のある矢印があります"],
  ])("is refused, saying why: %s", (query, reason) => {
    const url = parsePzprUrl(query)!;
    expect(() => findPuzzleByPzprId(url.pid)!.decode(url)).toThrow(reason);
  });
});

describe("splitQuery", () => {
  it.each([
    ["debug=1&slither/10/8/abc", "slither/10/8/abc", "1"],
    ["slither/10/8/abc&fbclid=IwAR0-a_b.c", "slither/10/8/abc", null],
    ["fbclid=IwAR0-a_b.c&debug=1", "", "1"],
    ["utm_source=chatgpt.com", "", null],
    ["wt.ref=news/a&slither/10/8/abc", "slither/10/8/abc", null],
    ["akari/4/2/i=0h", "akari/4/2/i=0h", null],
    ["", "", null],
  ])("tells the puzzle from the options in %s", (query, puzzle, debug) => {
    const found = splitQuery(query);
    expect(found.puzzle).toBe(puzzle);
    expect(found.options.get("debug")).toBe(debug);
  });
});

describe("encoders", () => {
  it("round-trips number16", () => {
    const values = [-1, 3, -1, -1, 17, -2, ...new Array(25).fill(-1), 300, 0];
    expect(decodeNumber16(encodeNumber16(values), values.length)).toEqual(values);
  });

  it("refuses a number cut off at the end of a URL", () => {
    expect(() => decodeNumber16("3g-", 9)).toThrow("途中で切れている");
    expect(() => decodeArrowNumbers("a2", 9)).toThrow("途中で切れている");
  });

  it("round-trips 4cell", () => {
    const values = [0, -1, 3, -1, -1, 2, 1, -2, ...new Array(23).fill(-1), 1, -1];
    expect(decode4Cell(encode4Cell(values), values.length)).toEqual(values);
  });
});

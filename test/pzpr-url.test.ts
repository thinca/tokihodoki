import { describe, expect, it } from "vitest";
import { decode4Cell, decodeNumber16, encode4Cell, encodeNumber16, parsePzprUrl } from "../src/core/pzpr-url.ts";

describe("parsePzprUrl", () => {
  it.each([
    "https://puzz.link/p?slither/10/8/abc",
    "https://pzplus.tck.mn/p?slither/10/8/abc",
    "http://pzv.jp/p.html?slither/10/8/abc",
    "slither/10/8/abc",
    "?slither/10/8/abc#foo",
  ])("parses %s", (url) => {
    expect(parsePzprUrl(url)).toMatchObject({ pid: "slither", cols: 10, rows: 8, body: "abc", pflag: "" });
  });

  it("reads variant and pflag", () => {
    expect(parsePzprUrl("https://puzz.link/p?slither/v:foo/f/5/5/xyz")).toMatchObject({ variant: "foo", pflag: "f", cols: 5, body: "xyz" });
  });

  it("skips leading query parameters", () => {
    expect(parsePzprUrl("https://puzz.link/p?type=player&nurikabe/5/5/g5")).toMatchObject({ pid: "nurikabe", query: "nurikabe/5/5/g5" });
  });

  it("rejects invalid input", () => {
    expect(parsePzprUrl("https://example.com/")).toBeNull();
    expect(parsePzprUrl("slither/x/5/abc")).toBeNull();
  });
});

describe("encoders", () => {
  it("round-trips number16", () => {
    const values = [-1, 3, -1, -1, 17, -2, ...new Array(25).fill(-1), 300, 0];
    expect(decodeNumber16(encodeNumber16(values), values.length)).toEqual(values);
  });

  it("round-trips 4cell", () => {
    const values = [0, -1, 3, -1, -1, 2, 1, -2, ...new Array(23).fill(-1), 1, -1];
    expect(decode4Cell(encode4Cell(values), values.length)).toEqual(values);
  });
});

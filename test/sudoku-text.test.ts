import { describe, expect, it } from "vitest";
import { decodeNumber16 } from "../src/core/pzpr-url.ts";
import { sudokuQueryFromText } from "../src/puzzles/sudoku/text.ts";

const LINE = ".3.6...7..2..574.....4...2.1.......69..7.3..13.......5.4...6.....852..9..9...8.6.";

function cluesOf(query: string | null): number[] {
  expect(query).toMatch(/^sudoku\/9\/9\//);
  return decodeNumber16(query!.split("/")[3], 81);
}

describe("sudokuQueryFromText", () => {
  it("reads one line, with dots or zeros for blanks", () => {
    const clues = cluesOf(sudokuQueryFromText(LINE));
    expect(clues.slice(0, 4)).toEqual([-1, 3, -1, 6]);
    expect(clues.filter((v) => v > 0)).toHaveLength(26);
    expect(sudokuQueryFromText(LINE.replaceAll(".", "0"))).toBe(sudokuQueryFromText(LINE));
  });

  it("reads a grid printed with separators over several lines", () => {
    const rows = LINE.match(/.{9}/g)!.map((row) => `${row.slice(0, 3)} | ${row.slice(3, 6)} | ${row.slice(6)}`);
    const grid = [...rows.slice(0, 3), "------+-------+------", ...rows.slice(3, 6), "------+-------+------", ...rows.slice(6)].join("\n");
    expect(sudokuQueryFromText(grid)).toBe(sudokuQueryFromText(LINE));
  });

  it("finds the grid in a URL parameter", () => {
    expect(sudokuQueryFromText(`https://www.sudokuwiki.org/sudoku.htm?bd=${LINE.replaceAll(".", "0")}`)).toBe(sudokuQueryFromText(LINE));
  });

  it("rejects other text", () => {
    expect(sudokuQueryFromText(LINE.slice(1))).toBeNull();
    expect(sudokuQueryFromText("https://puzz.link/p?slither/5/5/cbcbcddad")).toBeNull();
    expect(sudokuQueryFromText(`${LINE} a`)).toBeNull();
  });
});

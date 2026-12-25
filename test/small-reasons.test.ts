import { describe, expect, it } from "vitest";
import "../src/core/native-node.ts";
import { Grid } from "../src/core/grid.ts";
import { parsePzprUrl } from "../src/core/pzpr-url.ts";
import { findPuzzleByPzprId } from "../src/puzzles/registry.ts";
import { samples } from "../src/samples.ts";
import { reasonModelOf } from "../scripts/discovery/reason-models.ts";
import { loopAmong } from "../scripts/discovery/slither.ts";
import { ONE, OPEN, ZERO, decides, findReason, seen, signature, type SearchOptions } from "../scripts/discovery/small-reasons.ts";

const options: SearchOptions = { tries: 4, maxReach: 5, enough: 4, random: () => 0.5 };

function board(clued: [cell: number, clue: number][]) {
  const grid = new Grid(4, 4);
  const clues = new Array<number>(grid.cellCount).fill(-1);
  for (const [cell, clue] of clued) clues[cell] = clue;
  const model = reasonModelOf("slither", { grid, clues } as never)!;
  return { grid, model, masks: new Uint8Array(grid.edgeCount).fill(OPEN) };
}

it("finds that a line coming to a corner of a 3 leaves the other way out crossed, from the 3 and the point alone", () => {
  const { grid, model, masks } = board([[5, 3], [15, 2]]);
  const [enters, other] = [grid.hEdge(1, 0), grid.vEdge(0, 1)];
  masks[enters] = ONE;
  const reason = findReason(model, masks, other, false, options)!;
  expect(signature(model, reason)).toBe("clue 3 + point");
  expect(reason.facts).toEqual([enters]);
});

it("needs the loop rule where a line would close a loop apart from another line", () => {
  const { grid, model, masks } = board([]);
  const [top, bottom, left, right] = grid.cellEdges[grid.cell(1, 1)];
  for (const e of [top, bottom, left, grid.hEdge(4, 3)]) masks[e] = ONE;
  const reason = findReason(model, masks, right, false, options)!;
  expect(signature(model, reason)).toBe("one loop");
  expect(reason.facts).toHaveLength(4);
});

it("finds the loop that lines close, leaving out the lines beside it", () => {
  const grid = new Grid(3, 3);
  const loop = [...grid.cellEdges[grid.cell(1, 1)]];
  expect(loopAmong(grid.edgeVertices, [grid.hEdge(0, 0), ...loop])!.sort()).toEqual(loop.sort());
  expect(loopAmong(grid.edgeVertices, loop.slice(1))).toBeNull();
});

describe("the puzzles as stated for the search", () => {
  const stated = samples.flatMap(({ name, url }) => {
    const parsed = parsePzprUrl(url)!;
    const def = findPuzzleByPzprId(parsed.pid)!;
    const problem = def.decode(parsed);
    const model = reasonModelOf(def.id, problem);
    return model ? [{ name, def, problem, model }] : [];
  });

  it("covers every puzzle but Evolmino, whose rules on blocks do not come apart into instances", () => {
    expect(new Set(stated.map(({ def }) => def.id))).toEqual(new Set(["slither", "nurikabe", "heyawake", "sudoku", "lightup", "shikaku", "hashi", "masyu", "yajilin", "numberlink"]));
  });

  it.each(stated)("decides each element as the answer of $name has it, and never otherwise", ({ def, problem, model }) => {
    const start = def.createState(problem);
    const masks = seen(model, model.masks(start));
    const answer = seen(model, model.masks(def.solveAnswer(problem, start, 10000).state!));
    const facts = [...masks.keys()].filter((e) => masks[e] !== OPEN);
    const rules = [...model.rules.keys()];
    const open = [...masks.keys()].filter((e) => masks[e] === OPEN && answer[e] !== OPEN && (model.shows?.(e, answer[e] === ONE) ?? true));
    expect(open.length).toBeGreaterThan(0);
    for (const target of open.filter((_, i) => i % Math.ceil(open.length / 6) === 0)) {
      expect(decides(model, masks, { target, one: answer[target] === ONE, rules, facts })).toBe(true);
      expect(decides(model, masks, { target, one: answer[target] === ZERO, rules, facts })).toBe(false);
    }
  });
});

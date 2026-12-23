import { describe, expect, it } from "vitest";
import { Grid } from "../src/core/grid.ts";
import type { BoardState, Problem, Technique } from "../src/core/types.ts";
import { masyuExample, masyuTechniques } from "../src/puzzles/masyu/techniques.ts";
import { slitherTechniques } from "../src/puzzles/slither/techniques.ts";
import { yajilinExample, yajilinTechniques } from "../src/puzzles/yajilin/techniques.ts";

type Pair = [[number, number], [number, number]];

function told<P extends Problem>(techniques: Technique<P>[], id: string, problem: P, state: BoardState): { edges: number[][]; message: string }[] {
  const technique = techniques.find((t) => t.id === id)!;
  return [...technique.find(problem, state)].map((d) => ({ edges: d.changes.map((ch) => [ch.index, ch.value]), message: d.message }));
}

/** Two rooms of 2×2 cells side by side, joined by the two links between them. */
const upper: Pair = [[0, 1], [0, 2]];
const lower: Pair = [[1, 1], [1, 2]];

describe("parts few ways lead out of", () => {
  const masyu = (rows: string[], lines: Pair[], crosses: Pair[]) => {
    const { problem, state } = masyuExample(rows, lines, [], crosses);
    const link = ([a, b]: Pair) => problem.grid.edgeBetween(problem.grid.cell(...a), problem.grid.cell(...b));
    return { found: told(masyuTechniques, "masyu.pocket", problem, state), upper: link(upper), lower: link(lower) };
  };

  it("lets a single end out through the only way", () => {
    const { found, upper: way } = masyu(["....", "...."], [lower], []);
    expect(found).toContainEqual({ edges: [[way, 1]], message: "水色のマスにこれから線が出入りできるのは ? だけです。線の端 A は途切れないように、? から外へ出るしかありません" });
  });

  it("keeps lines out of a part they could not leave", () => {
    const { found, upper: way } = masyu(["....", "...."], [], [lower]);
    expect(found).toContainEqual({ edges: [[way, 2]], message: "水色のマスにこれから線が出入りできるのは ? だけです。? から線が入ると、外へ出られなくなってしまいます" });
  });

  it("joins the two ends in a part to each other", () => {
    const { found, upper: way } = masyu(["....", "...."], [[[0, 0], [1, 0]]], [lower]);
    expect(found.map((d) => d.edges)).toContainEqual([[way, 2]]);
  });

  it("goes both ways where the loop passes inside and outside", () => {
    const { found, upper: one, lower: other } = masyu(["o...", "...o"], [], []);
    expect(found.map((d) => d.edges)).toContainEqual([[one, 1], [other, 1]].sort(([a], [b]) => a - b));
  });

  it("tells nothing of two ways out of a part the loop may leave out", () => {
    expect(masyu(["o...", "...."], [], []).found).toEqual([]);
  });

  it("goes around the clues and black cells of Yajilin", () => {
    const { problem, state } = yajilinExample(["o . . . o".split(" "), ". . >0 . .".split(" "), ". . . . .".split(" ")], []);
    const edges = told(yajilinTechniques, "yajilin.pocket", problem, state).map((d) => d.edges.map(([e, value]) => [problem.grid.edgePosition(e).r, value]));
    expect(edges).toContainEqual([[0, 1], [2, 1]]);
  });

  it("follows the points of Slitherlink", () => {
    const grid = new Grid(3, 1);
    const state: BoardState = { cells: [0, 0, 0], edges: new Array(grid.edgeCount).fill(0), notes: [] };
    state.edges[grid.vEdge(0, 0)] = 1;
    state.edges[grid.vEdge(0, 3)] = 1;
    const problem = { grid, clues: [-1, -1, -1] };
    const [first] = told(slitherTechniques, "slither.pocket", problem, state);
    expect(first.message).toMatch(/^水色の点にこれから線が出入りできるのは \? の 2 か所だけ/);
    expect(first.edges.every(([, value]) => value === 1)).toBe(true);
  });
});

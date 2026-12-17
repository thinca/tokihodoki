import { expect, it } from "vitest";
import { parsePzprUrl } from "../src/core/pzpr-url.ts";
import { findPuzzleByPzprId } from "../src/puzzles/registry.ts";
import { BRIDGE, NONE, createHashiProblem, drawn, firstOf, secondOf, type HashiProblem } from "../src/puzzles/hashi/model.ts";
import { Grid } from "../src/core/grid.ts";
import type { Change, InputAction, InputContext } from "../src/core/types.ts";

it("tells every link of an island that counting gives bridges to in one hint", () => {
  const def = findPuzzleByPzprId("hashikake")!;
  const problem = def.decode(parsePzprUrl("hashikake/7/7/i2h1m4h6g3h2n2i2m3g3g2g")!);
  const technique = def.techniques.find((t) => t.id === "hashi.island-count")!;
  const four = [...technique.find(problem, def.createState(problem))].find((d) => d.message.startsWith("A の 4"))!;
  expect(four.changes).toHaveLength(4);
  expect(four.message).toBe("A の 4 に、どの ? についても、それ以外の方向からかけられる橋は多くても 2 本です。そのため ? にはそれぞれ 2 本の橋が必要です");
});

it("tells the count of bridges a link can take no more of than it needs", () => {
  const def = findPuzzleByPzprId("hashikake")!;
  const blank = [-1, -1, -1];
  const messages = (clues: number[], id: string) => {
    const problem = createHashiProblem(new Grid(3, 3), clues);
    return [...def.techniques.find((t) => t.id === id)!.find(problem, def.createState(problem))].map((d) => d.message);
  };
  expect(messages([1, -1, 2, ...blank, -1, -1, 1], "hashi.island-count")).toContain(
    "A の 1 に橋をかけられるのは ? の方向だけです。そのため ? にはちょうど 1 本の橋が必要です",
  );
  expect(messages([1, -1, 1, ...blank, 2, -1, 2], "hashi.count-apart")).toContain(
    "B に 1 本でも橋をかけると、そこでつながる島の数字がどれも満たされて孤立してしまうので、B には橋をかけられません。そのため A の 1 に橋をかけられるのは ? の方向だけです。? にはちょうど 1 本の橋が必要です",
  );
});

it("crosses out only links without bridges on a right click", () => {
  const def = findPuzzleByPzprId("hashikake")!;
  const problem = def.decode(parsePzprUrl("hashikake/7/7/i2h1m4h6g3h2n2i2m3g3g2g")!) as HashiProblem;
  const state = def.createState(problem);
  const l = problem.links.findIndex((link) => link.cells.length > 0);
  const { r, c } = problem.grid.cellPosition(problem.links[l].cells[0]);
  const tap = (action: InputAction) => {
    const ctx = { problem, state, cursor: null, notes: false, setCursor: () => {}, apply: (changes: Change[]) => changes.forEach((ch) => (state[ch.layer][ch.index] = ch.value)) } as InputContext<HashiProblem>;
    def.input.pointerDown(ctx, { x: c + 0.5, y: r + 0.5, action });
    def.input.pointerUp?.(ctx);
  };
  tap("primary");
  tap("secondary");
  expect(drawn(state, l)).toBe(1);
  tap("primary");
  tap("primary");
  tap("secondary");
  expect(state.edges[firstOf(l)]).toBe(NONE);
  tap("primary");
  expect(drawn(state, l)).toBe(1);
});

it("leaves a link a bridge crosses unmarked, as the board shows it closed", () => {
  const def = findPuzzleByPzprId("hashikake")!;
  // The two bridges between the 3s in the middle column cross the link between the 2s of the middle row.
  const blank = [-1, -1, -1, -1, -1];
  const problem = createHashiProblem(new Grid(5, 5), [2, -1, 3, -1, 1, ...blank, 2, -1, -1, -1, 2, ...blank, 1, -1, 3, -1, 2]);
  const state = def.createState(problem);
  const vertical = problem.links.findIndex((link) => !link.horizontal && link.cells.includes(12));
  const horizontal = problem.links.findIndex((link) => link.horizontal && link.cells.includes(12));
  state.edges[firstOf(vertical)] = BRIDGE;
  state.edges[secondOf(vertical)] = BRIDGE;
  expect(def.assumptionCandidates(problem, state).map((c) => c.index)).not.toContain(firstOf(horizontal));
  const marked = def.techniques.flatMap((t) => [...t.find(problem, state)].flatMap((d) => d.changes.map((ch) => ch.index)));
  expect(marked).not.toContain(firstOf(horizontal));
});

it("leaves the links of an island with its number reached unmarked, as its color shows them closed", () => {
  const def = findPuzzleByPzprId("hashikake")!;
  const blank = [-1, -1, -1, -1, -1];
  const problem = createHashiProblem(new Grid(5, 5), [2, -1, 3, -1, 1, ...blank, 2, -1, -1, -1, 2, ...blank, 1, -1, 3, -1, 2]);
  const state = def.createState(problem);
  // The 1 at the bottom left takes its one bridge from the 2 above it.
  const up = problem.links.findIndex((link) => !link.horizontal && link.cells.includes(15));
  const right = problem.links.findIndex((link) => link.horizontal && link.cells.includes(21));
  state.edges[firstOf(up)] = BRIDGE;
  expect(def.assumptionCandidates(problem, state).map((c) => c.index)).not.toContain(firstOf(right));
  const marked = def.techniques.flatMap((t) => [...t.find(problem, state)].flatMap((d) => d.changes.map((ch) => ch.index)));
  expect(marked).not.toContain(firstOf(right));
});

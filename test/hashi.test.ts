import { expect, it } from "vitest";
import { parsePzprUrl } from "../src/core/pzpr-url.ts";
import { findPuzzleByPzprId } from "../src/puzzles/registry.ts";
import { BRIDGE, NONE, createHashiProblem, drawn, firstOf, linkOf as linkOfEdge, secondOf, type HashiProblem } from "../src/puzzles/hashi/model.ts";
import { Grid } from "../src/core/grid.ts";
import type { Change, InputAction, InputContext, Problem, PuzzleDefinition } from "../src/core/types.ts";
import { findHint } from "../src/core/engine.ts";
import { hintLevels, hintSteps, presentHint } from "../src/core/hint-presenter.ts";
import { hintsOf, labelCountProblems, loadBoard, plainText } from "./hint-views.ts";
import { dragPath } from "../src/ui/svg.ts";
import { searchedHere } from "./search-here.ts";

/** The puzzle without crossing out a link that closes off islands, which comes before counting apart on some of these boards. */
function withoutIsolating<P extends Problem>(def: PuzzleDefinition<P>): PuzzleDefinition<P> {
  return { ...def, techniques: def.techniques.filter((t) => t.id !== "hashi.isolating") };
}

/** The puzzle without the techniques given, for the tests of how an assumption is told on boards those techniques decide. */
function without<P extends Problem>(def: PuzzleDefinition<P>, ...ids: string[]): PuzzleDefinition<P> {
  return searchedHere({ ...def, techniques: def.techniques.filter((t) => !ids.includes(t.id)) });
}

/** The techniques that decide what the boards of the tests of assumptions below were assumed on. */
const BEYOND_COUNTING = ["hashi.blocking", "hashi.used-up", "hashi.past-ones", "hashi.pair-count", "hashi.bridge-total"];

it("tells every link of an island that counting gives bridges to in one hint", () => {
  const def = findPuzzleByPzprId("hashikake")!;
  const problem = def.decode(parsePzprUrl("hashikake/7/7/i2h1m4h6g3h2n2i2m3g3g2g")!);
  const technique = def.techniques.find((t) => t.id === "hashi.island-count")!;
  const four = [...technique.find(problem, def.createState(problem))].find((d) => d.message.startsWith("4 の A"))!;
  expect(four.changes).toHaveLength(4);
  expect(four.message).toBe("4 の A では、どちらの ? についても、それ以外の方向からかけられる橋は多くても 2 本なので、? にはそれぞれ 2 本の橋が必要です");
});

it("tells as one bridge the need of a link that can take no more", () => {
  const { def, problem, state, lastMove } = loadBoard("gen", "hashikake/10/10/i2h4h12m1i1p2g1i24g3i6g4q3m1i2i3h3p3g3g3i2g#1mmToP1XdFXi");
  const hint = findHint(def, problem, state, { lastMove });
  if (hint.type !== "deduction") throw new Error(hint.type);
  expect(hint.deduction.message).toBe(
    "B の数字はすでに満たされていて、B へはこれ以上橋をかけられません。C の 1 には 1 本しかかけられません。A の 4 に、それぞれの ? 以外の方向からかけられる橋を数えると、数字に足りない分を ? にかけるしかないので、A から左の ? には 2 本、A から下の ? には 1 本の橋が必要です",
  );
});

it("counts first an island that only its own links give bridges to before naming it as a reason", () => {
  const { def, problem, state } = loadBoard("gen", "hashikake/10/10/1g1h4h2q3h2i2g1q1g4g4g4g11x1g2g2i1j2h4i2g1n#1iYI3bZ8uGC");
  const technique = def.techniques.find((t) => t.id === "hashi.island-count")!;
  const deciding = (s: typeof state, link: number) => [...technique.find(problem, s)].find((d) => d.changes.some((c) => c.index === firstOf(link)));
  expect(deciding(state, 6)).toBeUndefined();
  const one = deciding(state, 7)!;
  expect(one.message).toBe("A の 1 に橋をかけられるのは ? の方向だけなので、? にはちょうど 1 本の橋が必要です");
  const after = { ...state, edges: state.edges.map((v, e) => one.changes.find((c) => c.index === e)?.value ?? v) };
  expect(deciding(after, 6)?.message).toBe(
    "B の数字はすでに満たされていて、B へはこれ以上橋をかけられず、C の 1 には 1 本しかかけられず、A の 3 に ? 以外の方向からかけられる橋は多くても 2 本なので、? には少なくとも 1 本の橋が必要です",
  );
});

it("counts first an island with the fewest ways to take bridges", () => {
  for (const [url, island] of [
    ["hashikake/10/10/2h4g4g1q21j3h2q1h3i3g6u2h3g3h5i2q21h2h3g3g#1BgBg", 19],
    ["hashikake/10/10/1g1h4h2q3h2i2g1q1g4g4g4g11x1g2g2i1j2h4i2g1n#1BgBg", 8],
    ["hashikake/10/10/1g1h4h2q3h2i2g1q1g4g4g4g11x1g2g2i1j2h4i2g1n#1iYI3bZ8uGC", 50],
  ] as const) {
    const { def, problem, state, lastMove } = loadBoard("gen", url);
    const hint = findHint(def, problem, state, { lastMove });
    if (hint.type !== "deduction") throw new Error(hint.type);
    expect(hint.deduction.message).toMatch(/^A の \d に橋をかけられるのは \? の方向だけなので/);
    expect(hint.deduction.reasons.find((h) => h.label === "A")?.index).toBe(island);
  }
});

it("tells how many bridges both islands counted apart can take besides their links", () => {
  const { def, problem, state, lastMove } = loadBoard("gen", "hashikake/10/10/p2i2g3h2n1g4h4g2l2i4g2g3n2k1p3h23g4h3m1h4g2g#1tqBHgJP7SBW2Yky");
  const hint = findHint(def, problem, state, { lastMove });
  if (hint.type !== "deduction") throw new Error(hint.type);
  expect(hint.deduction.message).toBe(
    "B に 2 本の橋をかけると、A と C の島の数字がどちらも満たされて、そのまとまりが孤立してしまうので、B には多くても 1 本しかかけられません。そのため、A の 2 と C の 2 に、それぞれ ? 以外の方向からかけられる橋は多くても 1 本なので、? にはそれぞれ少なくとも 1 本の橋が必要です",
  );
});

it("tells the links of an island counted alike as both when there are two", () => {
  const { def, problem, state, lastMove } = loadBoard("gen", "hashikake/10/10/i1g3h3h4h2h2g1q5g2g4g3p2h3i5i4m2i4g2w2i2g3g3#1xaD1mubxxJUpbOQpca");
  const hint = findHint(without(def, ...BEYOND_COUNTING), problem, state, { lastMove });
  if (hint.type !== "hypothesis") throw new Error(hint.type);
  expect(hint.hypothesis.steps[0].message).toBe(
    "B の数字はすでに満たされていて、B へはこれ以上橋をかけられず、5 の A では、どちらの ? についても、それ以外の方向からかけられる橋は多くても 3 本なので、? にはそれぞれ 2 本の橋が必要です",
  );
});

it("tells the count of bridges a link can take no more of than it needs", () => {
  const def = findPuzzleByPzprId("hashikake")!;
  const blank = [-1, -1, -1];
  const messages = (clues: number[], id: string, width = 3) => {
    const problem = createHashiProblem(new Grid(width, 3), clues);
    return [...def.techniques.find((t) => t.id === id)!.find(problem, def.createState(problem))].map((d) => d.message);
  };
  expect(messages([1, -1, 2, ...blank, -1, -1, 1], "hashi.island-count")).toContain(
    "A の 1 に橋をかけられるのは ? の方向だけなので、? にはちょうど 1 本の橋が必要です",
  );
});

it("tells a link needs exactly one bridge only where the island's 1 tells why it takes no more", () => {
  const { def, problem, state, lastMove } = loadBoard("gen", "hashikake/10/10/2g4i3h2k3h2h2g2h2h4u3i4i3i2i3i3i3q2g1n1h3i2#1KGBBuR1WQrUQ4i");
  const hint = findHint(def, problem, state, { lastMove });
  if (hint.type !== "deduction") throw new Error(hint.type);
  expect(hint.deduction.message).toContain("A の 2 に ? 以外の方向からかけられる橋は多くても 1 本なので、? には少なくとも 1 本の橋が必要です");
});

it("keeps a space between a number and the particle after it in what to count", () => {
  const { def, problem, state, lastMove } = loadBoard("gen", "hashikake/10/10/2g4i3h2k3h2h2g2h2h4u3i4i3i2i3i3i3q2g1n1h3i2#1YOxifpy");
  const hint = findHint(def, problem, state, { lastMove });
  expect(presentHint(def, problem, state, hint, 3).paragraphs.join("")).toContain("（B の 1 も考えて）");
});

it("leaves a link any bridge would close off to 孤立させる橋 rather than counting apart around it", () => {
  const def = findPuzzleByPzprId("hashikake")!;
  // The 1s in the top row would close each other off with any bridge.
  const problem = createHashiProblem(new Grid(5, 3), [1, -1, 1, -1, 2, -1, -1, -1, -1, -1, 2, -1, 2, -1, -1]);
  const state = def.createState(problem);
  const pair = problem.links.findIndex((link) => link.horizontal && link.from === 0);
  const changed = (id: string) => [...def.techniques.find((t) => t.id === id)!.find(problem, state)].flatMap((d) => d.changes.map((ch) => ch.index));
  expect(changed("hashi.isolating")).toContain(firstOf(pair));
  expect(changed("hashi.count-apart")).not.toContain(firstOf(pair));
});

it("tells what keeps the other links of an island from two bridges", () => {
  const counts = (url: string) => {
    const { def, problem, state, lastMove } = loadBoard("gen", url);
    const hint = findHint(def, problem, state, { lastMove });
    if (hint.type !== "deduction") throw new Error(hint.type);
    return hint.deduction;
  };
  const reached = counts("hashikake/10/10/g2i3h3r3g1w3i5h5g2k2j1g1r4g4g4h4g3g1j1g2g2g2g#196HUx5gGeFfV6di");
  expect(reached.guide).toBe("A の 2 に、? 以外の方向から（B の数字も考えて）何本の橋をかけられるか数えてみましょう");
  expect(reached.message).toBe(
    "B の数字はすでに満たされていて、B へはこれ以上橋をかけられず、A の 2 に橋をかけられるのは ? の方向だけなので、? には 2 本の橋が必要です",
  );
  const left = counts("hashikake/10/10/g2h1g2g3j3i2l1g3j3l4r4g5h5g4u1g3g2j3i1i4i4i2#1aGHWIpeXc_i");
  expect(left.message).toBe(
    "B にはすでにほかの橋がかかっていて、あと 1 本しかかけられず、C の 1 には 1 本しかかけられず、A の 3 に ? 以外の方向からかけられる橋は多くても 2 本なので、? には少なくとも 1 本の橋が必要です",
  );
  expect(left.reasons.filter((h) => h.label === "B")).toHaveLength(1);
});

it("ends with what the link needs, without naming the bridge again", () => {
  const { def, problem, state, lastMove } = loadBoard("gen", "hashikake/10/10/g2i3h3r3g1w3i5h5g2k2j1g1r4g4g4h4g3g1j1g2g2g2g#196HUx5gGeFfV6di");
  const hint = findHint(def, problem, state, { lastMove });
  const view = presentHint(def, problem, state, hint, hintLevels(hint));
  expect(view.paragraphs).toEqual([
    "B の数字はすでに満たされていて、B へはこれ以上橋をかけられず、A の 2 に橋をかけられるのは ? の方向だけなので、? には 2 本の橋が必要です。",
  ]);
});

it("tells the most the other links of an island can take and what the link needs in one sentence", () => {
  const { def, problem, state, lastMove } = loadBoard("gen", "hashikake/10/10/g2i3h3r3g1w3i5h5g2k2j1g1r4g4g4h4g3g1j1g2g2g2g#1Z8rf5423-D5k48pdhAvW");
  const hint = findHint(withoutIsolating(def), problem, state, { lastMove });
  if (hint.type !== "deduction") throw new Error(hint.type);
  expect(hint.deduction.techniqueId).toBe("hashi.count-apart");
  expect(hint.deduction.message).toBe(
    "B に 2 本の橋をかけると、A、C、D の島の数字がどれも満たされて、そのまとまりが孤立してしまうので、B には多くても 1 本しかかけられません。そのため、A の 2 に ? 以外の方向からかけられる橋は多くても 1 本、D の 3 には多くても 2 本なので、? にはそれぞれ少なくとも 1 本の橋が必要です",
  );
});

it("decides by counting apart what the same caps give at the other end of the capped link too", () => {
  const decided = (url: string) => {
    const { def, problem, state, lastMove } = loadBoard("gen", url);
    const hint = findHint(withoutIsolating(def), problem, state, { lastMove });
    if (hint.type !== "deduction") throw new Error(hint.type);
    expect(hint.deduction.techniqueId).toBe("hashi.count-apart");
    const hashi = problem as HashiProblem;
    const at = (island: number) => {
      const { r, c } = hashi.grid.cellPosition(hashi.islands[island]);
      return `r${r + 1}c${c + 1}`;
    };
    const links = hint.deduction.changes
      .filter((change) => change.value === BRIDGE)
      .map((change) => hashi.links.find((_, l) => firstOf(l) === change.index))
      .filter((link) => link !== undefined)
      .map((link) => `${at(link.from)}-${at(link.to)}`)
      .sort();
    return { links, guide: hint.deduction.guide };
  };
  const capped = decided("hashikake/10/10/g2i3h3r3g1w3i5h5g2k2j1g1r4g4g4h4g3g1j1g2g2g2g#1Z8rf5423-D5k48pdhAvW");
  expect(capped.links).toEqual(["r1c2-r1c6", "r3c2-r5c2"]);
  expect(capped.guide).toBe(
    "B に何本かけると、A、C、D の島が孤立してしまうか考えて、A の 2 と D の 3 に、それぞれ ? 以外の方向から何本の橋をかけられるか数えてみましょう",
  );
  expect(decided("hashikake/10/10/g2i3h3r3g1w3i5h5g2k2j1g1r4g4g4h4g3g1j1g2g2g2g#1U-PNDNvwUacCUB4OQZnm").links).toEqual(["r5c6-r9c6", "r7c4-r9c4"]);
});

it("labels the whole group a link counting apart would close off, not only its two ends", () => {
  const board = loadBoard("gen", "hashikake/10/10/g2h1g2g3j3i2l1g3j3l4r4g5h5g4u1g3g2j3i1i4i4i2#1FaGyALfFyYNVAUnK");
  const { problem } = board;
  const hint = [...hintsOf(board, 2)][1].hint;
  if (hint.type !== "deduction") throw new Error(hint.type);
  expect(hint.deduction.techniqueId).toBe("hashi.count-apart");
  expect(hint.deduction.message).toBe(
    "B にはすでに 1 本かかっていて、2 本目をかけると、A、C、D の島の数字がどれも満たされて、そのまとまりが孤立してしまうので、B にはこれ以上かけられません。そのため、A の 4 と D の 2 は、どちらも ? 以外の方向にかけられる橋がすでにすべてかかっているので、? にはそれぞれ 1 本の橋が必要です",
  );
  const at = (label: string) =>
    hint.deduction.reasons
      .filter((h) => h.label === label)
      .map((h) => {
        const { r, c } = problem.grid.cellPosition(h.index);
        return `r${r + 1}c${c + 1}`;
      })
      .sort();
  expect(at("C")).toEqual(["r1c5", "r1c7", "r1c9", "r4c9"]);
  expect(at("D")).toEqual(["r8c9"]);
});

it("labels the other end of the capped link apart from the islands bridges join, and asks how many bridges close them off", () => {
  const { def, problem, state, lastMove } = loadBoard("gen", "hashikake/10/10/h1g3h2r3g4g5h4p1g2s4g3i4g3h2g2l1i2g2k2k2h4h2g#1FLF80ud1giFBScAK");
  const hint = findHint(withoutIsolating(def), problem, state, { lastMove });
  if (hint.type !== "deduction") throw new Error(hint.type);
  expect(hint.deduction.techniqueId).toBe("hashi.count-apart");
  expect(hint.deduction.guide).toBe(
    "B に何本かけると、A、C、D の島が孤立してしまうか考えて、A の 2 と D の 4 に、それぞれ ? 以外の方向から何本の橋をかけられるか数えてみましょう",
  );
  const at = (label: string) =>
    hint.deduction.reasons
      .filter((h) => h.label === label)
      .map((h) => {
        const { r, c } = problem.grid.cellPosition(h.index);
        return `r${r + 1}c${c + 1}`;
      });
  expect(at("C")).toEqual(["r7c8"]);
  expect(at("D")).toEqual(["r3c8"]);
});

it("marks with ! all of what the contradiction of an assumption breaks, and names what it rests on", () => {
  const contradiction = (url: string) => {
    const { def, problem, state, lastMove } = loadBoard("gen", url);
    const hint = findHint(without(def, ...BEYOND_COUNTING), problem, state, { lastMove });
    if (hint.type !== "hypothesis") throw new Error(hint.type);
    const view = presentHint(def, problem, state, hint, 3, hintSteps(hint, 3));
    const at = (label: string) =>
      view.highlights
        .filter((h) => h.label === label)
        .map((h) => {
          const { r, c } = problem.grid.cellPosition(h.index);
          return `r${r + 1}c${c + 1}`;
        })
        .sort();
    return { text: view.paragraphs.find((p) => typeof p === "string" && p.startsWith("矛盾")), at };
  };
  const short = contradiction("hashikake/10/10/2h2g1g2g4z4h6i3g5p3g1g2g4h4p5h3h3g1q4g3g3g3i#1ooRv0WAbzUcC6tOlK");
  expect(short.text).toBe("矛盾（盤面の !）: D と E の数字はすでに満たされていて、これ以上橋をかけられないため、! の島に数字の数だけ橋をかけられません。");
  expect(short.at("!")).toEqual(["r10c7"]);
  expect([...short.at("D"), ...short.at("E")].sort()).toEqual(["r10c5", "r8c7"]);
  const closed = contradiction("hashikake/10/10/g1g3i1g1p1h3g4g4r3g1h2i2p4h3i3g2r2g3h4g34h2l#1KJC6wIlGjUi_cO2HDBS");
  expect(closed.text).toBe("矛盾（盤面の !）: ! の島のまとまりは、ほかの島とつながれません。");
  expect(closed.at("!")).toEqual(["r10c1", "r10c4", "r3c1", "r5c1", "r7c1"]);
  const reached = contradiction("hashikake/10/10/g1g3i1g1p1h3g4g4r3g1h2i2p4h3i3g2r2g3h4g34h2l#156Bhlj7Cl15gFddnpaJ5aG");
  expect(reached.at("!")).toEqual(["r1c10", "r3c6", "r3c8", "r5c10", "r5c6", "r7c10", "r7c8", "r9c10", "r9c3", "r9c5", "r9c8"]);
});

it("names the links that bridges across them close as a reason an island falls short in a contradiction", () => {
  const contradiction = (code: string) => {
    const { def, problem, state, lastMove } = loadBoard("gen", `hashikake/10/10/p1g2g5g4g2w2i2g3g5i3j1l2j1h3i2g2g1i2h3g3h3q#${code}`);
    const hint = findHint(without(def, ...BEYOND_COUNTING), problem, state, { lastMove });
    if (hint.type !== "hypothesis") throw new Error(hint.type);
    const view = presentHint(def, problem, state, hint, 3, hintSteps(hint, 3));
    const at = (label: string) =>
      view.highlights
        .filter((h) => h.label === label && h.kind === "edge")
        .map((h) => {
          const hashi = problem as HashiProblem;
          const { from, to } = hashi.links[linkOfEdge(h.index)];
          return [from, to].map((i) => hashi.grid.cellPosition(hashi.islands[i])).map(({ r, c }) => `r${r + 1}c${c + 1}`).join("-");
        });
    return { text: view.paragraphs.map((p) => plainText(def, p)).find((p) => p.startsWith("矛盾")), at };
  };
  const below = contradiction("1rMTpob54N-j1EyS");
  expect(below.text).toBe(
    "矛盾（盤面の !）: C の数字はすでに満たされていて、これ以上橋をかけられず、! から下の D にはほかの橋が交差していてかけられないため、! の島に数字の数だけ橋をかけられません。",
  );
  expect(below.at("D")).toEqual(["r4c7-r8c7"]);
  const above = contradiction("194CLl0AZ5wo8BP1y");
  expect(above.text).toBe(
    "矛盾（盤面の !）: D の数字はすでに満たされていて、これ以上橋をかけられず、! から上の E にはほかの橋が交差していてかけられないため、! の島に数字の数だけ橋をかけられません。",
  );
  expect(above.at("E")).toEqual(["r4c7-r8c7"]);
  const right = contradiction("1ieV7_N858u4Iwiki");
  expect(right.text).toBe(
    "矛盾（盤面の !）: E と F の数字はすでに満たされていて、これ以上橋をかけられず、! から右の G にはほかの橋が交差していてかけられないため、! の島に数字の数だけ橋をかけられません。",
  );
  expect(right.at("G")).toEqual(["r5c5-r5c9"]);
});

it("first points at an isolation by the count of bridges it takes on the board", () => {
  const firstLevel = (url: string) => {
    const { def, problem, state, lastMove } = loadBoard("gen", url);
    const hint = findHint(withoutIsolating(def), problem, state, { lastMove });
    if (hint.type !== "deduction") throw new Error(hint.type);
    expect(hint.deduction.techniqueId).toBe("hashi.count-apart");
    return presentHint(def, problem, state, hint, 1).paragraphs[0];
  };
  expect(firstLevel("hashikake/10/10/g2i3h3r3g1w3i5h5g2k2j1g1r4g4g4h4g3g1j1g2g2g2g#1Z8rf5423-D5k48pdhAvW")).toBe(
    "2 本かけると、橋でつながった島のまとまりが孤立してしまう方向を持つ島を探して、橋の数を数え合わせてみましょう。",
  );
});

it("first shows counting apart where it closes off the fewest islands", () => {
  const { def, problem, state, lastMove } = loadBoard("gen", "hashikake/10/10/h1g3h2r3g4g5h4p1g2s4g3i4g3h2g2l1i2g2k2k2h4h2g#1k_JJre4NkoIaFfAio2inW");
  const hint = findHint(def, problem, state, { lastMove });
  if (hint.type !== "deduction") throw new Error(hint.type);
  expect(hint.deduction.techniqueId).toBe("hashi.count-apart");
  expect(hint.deduction.reasons.filter((h) => h.label === "C" || h.label === "D")).toHaveLength(2);
});

it("first points at an island whose number comes close to the most bridges it can take, not at few ways", () => {
  const board = loadBoard("gen", "hashikake/10/10/2h2g1g2g4z4h6i3g5p3g1g2g4h4p5h3h3g1q4g3g3g3i#1s_ETUP7e5ErC");
  const { hint, state } = [...hintsOf(board, 5)].find(({ hint }) => hint.type === "deduction" && hint.deduction.message.includes("6 の A"))!;
  if (hint.type !== "deduction") throw new Error(hint.type);
  expect(hint.deduction.techniqueId).toBe("hashi.island-count");
  expect(presentHint(board.def, board.problem, state, hint, 1).paragraphs[0]).toBe("数字が、その島にかけられる橋の本数の上限に近い島を探してみましょう。");
});

it("tells a bridge crossing the other link of an island", () => {
  const def = findPuzzleByPzprId("hashikake")!;
  const blank = [-1, -1, -1, -1, -1];
  // The two bridges between the 3s in the middle column cross the link between the 2s of the middle row.
  const problem = createHashiProblem(new Grid(5, 5), [2, -1, 3, -1, 1, ...blank, 2, -1, -1, -1, 2, ...blank, 1, -1, 3, -1, 2]);
  const state = def.createState(problem);
  const vertical = problem.links.findIndex((link) => !link.horizontal && link.cells.includes(12));
  state.edges[firstOf(vertical)] = BRIDGE;
  state.edges[secondOf(vertical)] = BRIDGE;
  const technique = def.techniques.find((t) => t.id === "hashi.island-count")!;
  const messages = [...technique.find(problem, state)].map((d) => d.message);
  expect(messages).toContain(
    "B の 1 には 1 本しかかけられず、A から右へは、C の橋が交差していて橋をかけられず、A の 2 に ? 以外の方向からかけられる橋は多くても 1 本なので、? には少なくとも 1 本の橋が必要です",
  );
});

it("tells each way from an island that a crossing bridge closes", () => {
  const { def, problem, state, lastMove } = loadBoard("gen", "hashikake/10/10/2g4i3h2k3h2h2g2h2h4u3i4i3i2i3i3i3q2g1n1h3i2#1laBAO_3YIhv2_C");
  const hint = findHint(def, problem, state, { lastMove });
  if (hint.type !== "deduction") throw new Error(hint.type);
  expect(hint.deduction.message).toBe(
    "A から上へも左へも、それぞれ B の橋が交差していて橋をかけられず、A の 2 に橋をかけられるのは ? の方向だけなので、? には 2 本の橋が必要です",
  );
});

it("tells in one sentence a crossing bridge and the bridges it leaves an island to take", () => {
  const { def, problem, state, lastMove } = loadBoard("gen", "hashikake/10/10/2h4g4g1q21j3h2q1h3i3g6u2h3g3h5i2q21h2h3g3g#1BiBlMUf-MAtnr3OC");
  const hint = findHint(def, problem, state, { lastMove });
  if (hint.type !== "deduction") throw new Error(hint.type);
  expect(hint.deduction.message).toBe(
    "A から下へは、B の橋が交差していて橋をかけられず、A の 2 に橋をかけられるのは ? の方向だけなので、? には 2 本の橋が必要です",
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

it("draws only the bridges a drag passes, however far into an island it goes", () => {
  const def = findPuzzleByPzprId("hashikake")!;
  const drag = (size: number, clues: number[], corners: [number, number][], action: InputAction) => {
    const problem = createHashiProblem(new Grid(size, size), clues);
    const state = def.createState(problem);
    const ctx = { problem, state, cursor: null, notes: false, setCursor: () => {}, apply: (changes: Change[]) => changes.forEach((ch) => (state[ch.layer][ch.index] = ch.value)) } as InputContext<HashiProblem>;
    const [first, ...rest] = corners.map(([x, y]) => ({ x, y }));
    def.input.pointerDown(ctx, { ...first, action });
    for (const point of dragPath([first, ...rest])) def.input.pointerMove?.(ctx, { ...point, action });
    def.input.pointerUp?.(ctx);
    return problem.links.flatMap((link, l) => (drawn(state, l) ? [`${problem.islands[link.from]}-${problem.islands[link.to]}:${drawn(state, l)}`] : [])).sort();
  };
  const apart = [2, -1, 2, -1, -1, -1, 2, -1, 2];
  const corners: [number, number][] = [[0.5, 0.5], [2.5, 0.5], [2.5, 2.5], [0.5, 2.5], [0.5, 0.5]];
  for (const action of ["primary", "cycle"] as const) {
    for (const from of corners.slice(0, 4)) {
      for (const to of corners.slice(0, 4).filter(([x, y]) => (x === from[0]) !== (y === from[1]))) {
        expect(drag(3, apart, [from, to, [to[0] + 0.3, to[1] + 0.3], [to[0] - 0.3, to[1] - 0.3]], action)).toHaveLength(1);
      }
    }
    expect(drag(3, apart, corners.slice(0, 3), action)).toEqual(["0-2:1", "2-8:1"]);
    expect(drag(2, [2, 2, 2, 2], [[0.5, 0.5], [1.5, 0.5], [1.5, 1.5], [0.5, 1.5], [0.5, 0.5]], action)).toEqual(["0-1:1", "0-2:1", "1-3:1", "2-3:1"]);
  }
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

it("tells a capped link that already has its bridges as taking no more, and links whose islands have all their other bridges as needing exactly what is left", () => {
  const { def, problem, state, lastMove } = loadBoard("gen", "hashikake/10/10/i1g3h3h4h2h2g1q5g2g4g3p2h3i5i4m2i4g2w2i2g3g3#1KGdpoyBpc5bOQpca");
  const hint = findHint(def, problem, state, { lastMove });
  if (hint.type !== "deduction") throw new Error(hint.type);
  expect(hint.deduction.techniqueId).toBe("hashi.count-apart");
  expect(hint.deduction.message).toBe(
    "B にはすでに 1 本かかっていて、2 本目をかけると、A、C、D の島の数字がどれも満たされて、そのまとまりが孤立してしまうので、B にはこれ以上かけられません。そのため、A の 4 と D の 2 は、どちらも ? 以外の方向にかけられる橋がすでにすべてかかっているので、? にはそれぞれ 1 本の橋が必要です",
  );
});

it.each([
  ["hashikake/10/10/1h2g1h1k1g2s3h4h5g2i2h1i1r4i4h32q3g3g2i2h1l#1HPBAyWW_xN_DzgnjeKVBG", "r1c1-r1c4"],
  ["hashikake/10/10/2h4g4g1q21j3h2q1h3i3g6u2h3g3h5i2q21h2h3g3g#1EFovYKKWd3zdzzzGEg_Mm", "r10c1-r10c4"],
])("crosses out a link closing off a few islands before counting apart a large group", (url, closing) => {
  const { def, problem, state, lastMove } = loadBoard("gen", url);
  const hint = findHint(def, problem, state, { lastMove });
  if (hint.type !== "deduction") throw new Error(hint.type);
  expect(hint.deduction.techniqueId).toBe("hashi.isolating");
  const hashi = problem as HashiProblem;
  const at = (island: number) => {
    const { r, c } = hashi.grid.cellPosition(hashi.islands[island]);
    return `r${r + 1}c${c + 1}`;
  };
  const [change] = hint.deduction.changes;
  const { from, to } = hashi.links[change.index / 2];
  expect(`${at(from)}-${at(to)}`).toBe(closing);
  expect(change.value).toBe(NONE);
});

it("tells in one step both bridges of a link a step found again with fewer steps before it puts", () => {
  const { def, problem, state, lastMove } = loadBoard("gen", "hashikake/10/10/g2i3i31i2i2r1i2h3p32i5i3p2k1h2g1i5g4h3p#1fxNGtoLLqi-Ya2C");
  const hint = findHint(without(def, ...BEYOND_COUNTING), problem, state, { lastMove });
  if (hint.type !== "hypothesis") throw new Error(hint.type);
  const { steps } = hint.hypothesis;
  expect(steps.map((s) => s.changes.length)).toEqual([1, 2, 1, 2]);
  expect(steps.some((s, i) => i > 0 && s.message === steps[i - 1].message)).toBe(false);
});

it("names an island with its number reached that closes another way of an island counted apart", () => {
  const { def, problem, state, lastMove } = loadBoard("gen", "hashikake/10/10/2i3i1zg2i5i3i1i1m2k2g5i4j2g3g1h3g1g2n4g5h4g2g#1SpB_O9qObO_9fRKFHisk2");
  const hint = findHint(def, problem, state, { lastMove });
  if (hint.type !== "deduction") throw new Error(hint.type);
  expect(hint.deduction.message).toBe(
    "B に 2 本の橋をかけると、A と C の島の数字がどちらも満たされて、そのまとまりが孤立してしまうので、B には多くても 1 本しかかけられません。D の数字はすでに満たされていて、D へはこれ以上橋をかけられません。そのため、A の 2 と C の 2 に、それぞれ ? 以外の方向からかけられる橋は多くても 1 本なので、? にはそれぞれ少なくとも 1 本の橋が必要です",
  );
  expect(hint.deduction.reasons.filter((h) => h.label === "D").map((h) => h.index)).toEqual([60]);
});

it("tells the two islands a link counted apart would close off as both, not as every one", () => {
  const { def, problem, state, lastMove } = loadBoard("gen", "hashikake/10/10/p1g2g5g4g2w2i2g3g5i3j1l2j1h3i2g2g1i2h3g3h3q#1eAuvRN-2Bsde9C");
  const hint = findHint(def, problem, state, { lastMove });
  if (hint.type !== "deduction") throw new Error(hint.type);
  expect(hint.deduction.techniqueId).toBe("hashi.count-apart");
  const view = presentHint(def, problem, state, hint, hintLevels(hint));
  const text = view.paragraphs.map((p) => plainText(def, p)).join("");
  expect(text).toContain("A と C の島の数字がどちらも満たされて");
  expect(labelCountProblems(text, view.highlights)).toEqual([]);
});

it("crosses out in one hint the links on both sides of a 1 that each close it off with the 1 there", () => {
  const { def, problem, state, lastMove } = loadBoard("gen", "hashikake/10/10/1g1h4h2q3h2i2g1q1g4g4g4g11x1g2g2i1j2h4i2g1n#1zPGuJgCATexr4WPWW");
  const hint = findHint(def, problem, state, { lastMove });
  if (hint.type !== "deduction") throw new Error(hint.type);
  expect(hint.deduction.techniqueId).toBe("hashi.isolating");
  expect(hint.deduction.changes).toHaveLength(2);
  const view = presentHint(def, problem, state, hint, hintLevels(hint));
  const text = view.paragraphs.map((p) => plainText(def, p)).join("");
  expect(text).toContain("A の 1 は、上の B の 1 とも下の C の 1 とも、間の ? に橋をかけるとどちらも満たされて、ほかの島とつながれなくなります");
  expect(labelCountProblems(text, view.highlights)).toEqual([]);
});

it("gives bridges in one hint to the 1s at both ends of a link a bridge crosses", () => {
  const { def, problem, state, lastMove } = loadBoard("gen", "hashikake/10/10/2i3i1zg2i5i3i1i1m2k2g5i4j2g3g1h3g1g2n4g5h4g2g#1dXajXj_B-y");
  const hint = findHint(def, problem, state, { lastMove });
  if (hint.type !== "deduction") throw new Error(hint.type);
  expect(hint.deduction.techniqueId).toBe("hashi.island-count");
  expect(hint.deduction.changes).toHaveLength(2);
  const view = presentHint(def, problem, state, hint, hintLevels(hint));
  const text = view.paragraphs.map((p) => plainText(def, p)).join("");
  expect(text).toContain(
    "A から右へ、C から左へは、B の橋が交差していて橋をかけられず、A の 1 にも C の 1 にも橋をかけられるのは ? の方向だけなので、? にはそれぞれちょうど 1 本の橋が必要です",
  );
  expect(labelCountProblems(text, view.highlights)).toEqual([]);
});

it("tells by the name the step gives it an island the contradiction counts among others", () => {
  const { def, problem, state, lastMove } = loadBoard("gen", "hashikake/10/10/p1g2g5g4g2w2i2g3g5i3j1l2j1h3i2g2g1i2h3g3h3q#1u12CXSIpnNcW_qC");
  const hint = findHint(without(def, ...BEYOND_COUNTING), problem, state, { lastMove });
  if (hint.type !== "hypothesis") throw new Error(hint.type);
  const view = presentHint(def, problem, state, hint, hintLevels(hint), hintSteps(hint, hintLevels(hint)));
  const text = view.paragraphs.map((p) => plainText(def, p)).join("");
  expect(text).toContain("A、D、E の数字はすでに満たされていて、これ以上橋をかけられないため、! の島に数字の数だけ橋をかけられません");
  expect(labelCountProblems(text, view.highlights)).toEqual([]);
  const places = new Map<number, string[]>();
  for (const h of view.highlights) if (h.label && h.kind === "cell") places.set(h.index, [...(places.get(h.index) ?? []), h.label]);
  expect([...places.values()].filter((labels) => labels.length > 1)).toEqual([]);
  const islandsOf = new Map<string, Set<number>>();
  for (const h of view.highlights) if (h.label && h.kind === "cell" && /^[A-Z]$/.test(h.label)) islandsOf.set(h.label, new Set([...(islandsOf.get(h.label) ?? []), h.index]));
  expect([...islandsOf].filter(([, at]) => at.size > 1).map(([label]) => label)).toEqual([]);
});

/** A problem from rows of cells, "." empty and a digit an island, with the link between the islands at two cells. */
function boardOf(rows: string[]) {
  const grid = new Grid(rows[0].length, rows.length);
  const problem = createHashiProblem(grid, rows.flatMap((row) => [...row].map((ch) => (ch === "." ? -1 : Number(ch)))));
  const island = ([r, c]: number[]) => problem.islandAt[grid.cell(r, c)];
  const link = (a: number[], b: number[]) => problem.links.findIndex((l) => l.from === island(a) && l.to === island(b));
  return { problem, link };
}

it("asks for a bridge where the other links of an island would use up its bridges and close it off", () => {
  const def = findPuzzleByPzprId("hashikake")!;
  const technique = def.techniques.find((t) => t.id === "hashi.used-up")!;
  const { problem, link } = boardOf(["1.3.2", ".....", "..2.2"]);
  const found = [...technique.find(problem, def.createState(problem))];
  expect(found.map((d) => d.changes)).toEqual([
    [{ layer: "edges", index: firstOf(link([0, 2], [0, 4])), value: BRIDGE }],
    [{ layer: "edges", index: firstOf(link([0, 2], [2, 2])), value: BRIDGE }],
  ]);
  expect(found[0].message).toBe("A の 3 の橋をすべて B にかけると、A と C の島の数字がどれも満たされて、そのまとまりが孤立してしまうので、? には少なくとも 1 本の橋が必要です");
  expect(found[0].reasons.filter((h) => h.label === "C").map((h) => h.index)).toEqual([0, 12]);
  const short = boardOf(["1.3.3", ".....", "..3.3"]);
  expect([...technique.find(short.problem, def.createState(short.problem))]).toEqual([]);
});

it("counts the bridges an island has left to use up, and names an island with its number reached beside it", () => {
  const def = findPuzzleByPzprId("hashikake")!;
  const technique = def.techniques.find((t) => t.id === "hashi.used-up")!;
  const { problem, link } = boardOf(["..1.2", ".....", "1.3.2", ".....", "..2.."]);
  const state = def.createState(problem);
  state.edges[firstOf(link([0, 2], [0, 4]))] = BRIDGE;
  state.edges[firstOf(link([2, 2], [2, 4]))] = BRIDGE;
  const found = [...technique.find(problem, state)];
  expect(found.map((d) => d.changes)).toEqual([[{ layer: "edges", index: firstOf(link([2, 2], [4, 2])), value: BRIDGE }]]);
  expect(found[0].message).toBe(
    "D の数字はすでに満たされていて、D へはこれ以上橋をかけられません。A の 3 の残りの橋をすべて B にかけると、A と C の島の数字がどれも満たされて、そのまとまりが孤立してしまうので、? には少なくとも 1 本の橋が必要です",
  );
  expect(found[0].reasons.filter((h) => h.label === "D").map((h) => h.index)).toEqual([2]);
});

it("counts two islands as one where the islands beside both take fewer bridges than their links could", () => {
  const def = findPuzzleByPzprId("hashikake")!;
  const technique = def.techniques.find((t) => t.id === "hashi.pair-count")!;
  const { problem, link } = boardOf(["2.1.2", ".....", "..2.4", ".....", "2.3.2"]);
  const found = [...technique.find(problem, def.createState(problem))];
  expect(found.map((d) => d.changes)).toEqual([
    [
      { layer: "edges", index: firstOf(link([0, 4], [2, 4])), value: BRIDGE },
      { layer: "edges", index: firstOf(link([4, 0], [4, 2])), value: BRIDGE },
    ],
  ]);
  expect(found[0].message).toBe(
    "A の 4 と B の 3 には、合わせて 7 本の橋が必要です。A と B のどちらにもとなり合う C の島には、合わせて 4 本しか橋をかけられません。" +
      "そのため、A と B に必要な橋のうち少なくとも 3 本は、残りの方向にかけることになります。" +
      "? の一方を除くと、残りの方向にかけられる橋は多くても 2 本なので、? にはそれぞれ少なくとも 1 本の橋が必要です",
  );
});

it("counts two islands as one where links of theirs cross each other", () => {
  const def = findPuzzleByPzprId("hashikake")!;
  const technique = def.techniques.find((t) => t.id === "hashi.pair-count")!;
  const { problem, link } = boardOf(["1.3.3", ".....", "3...3", ".....", "3.4.."]);
  const corner = [...technique.find(problem, def.createState(problem))].find((d) => d.reasons.some((h) => h.label === "C" && h.index === 0))!;
  expect(corner.changes).toEqual([
    { layer: "edges", index: firstOf(link([0, 2], [0, 4])), value: BRIDGE },
    { layer: "edges", index: firstOf(link([2, 0], [4, 0])), value: BRIDGE },
  ]);
  expect(corner.message).toBe(
    "A の 3 と B の 3 には、合わせて 6 本の橋が必要です。A と B のどちらにもとなり合う C には 1 本しか橋をかけられません。" +
      "D の 2 つの方向は交差するので、橋をかけられるのはどちらか一方だけで、合わせて多くても 2 本です。" +
      "そのため、A と B に必要な橋のうち少なくとも 3 本は、残りの方向にかけることになります。" +
      "? の一方を除くと、残りの方向にかけられる橋は多くても 2 本なので、? にはそれぞれ少なくとも 1 本の橋が必要です",
  );
  expect(corner.reasons.filter((h) => h.label === "D").map((h) => h.index).sort((x, y) => x - y)).toEqual([firstOf(link([0, 2], [4, 2])), firstOf(link([2, 0], [2, 4]))].sort((x, y) => x - y));
});

it("leaves to the count of one island the bridges counting two as one gives no more of", () => {
  const def = findPuzzleByPzprId("hashikake")!;
  const technique = def.techniques.find((t) => t.id === "hashi.pair-count")!;
  const { problem, link } = boardOf(["....2", ".....", "..1.4", ".....", "2.2.1"]);
  const four = problem.grid.cell(2, 4);
  const found = [...technique.find(problem, def.createState(problem))].find((d) => d.reasons.some((h) => h.label === "A" && h.index === four))!;
  const left = link([4, 0], [4, 2]);
  expect(found.changes).toEqual([
    { layer: "edges", index: firstOf(left), value: BRIDGE },
    { layer: "edges", index: secondOf(left), value: BRIDGE },
  ]);
  expect(found.message).toBe(
    "A の 4 と B の 2 には、合わせて 6 本の橋が必要です。A と B のどちらにもとなり合う C の島には、合わせて 2 本しか橋をかけられません。" +
      "そのため、A と B に必要な橋のうち少なくとも 4 本は、残りの方向にかけることになります。" +
      "? 以外の残りの方向 D にかけられる橋は多くても 2 本なので、? には 2 本の橋が必要です",
  );
});

it("keeps the bridges left for joining groups where there are just enough of them", () => {
  const def = findPuzzleByPzprId("hashikake")!;
  const technique = def.techniques.find((t) => t.id === "hashi.bridge-total")!;
  const { problem, link } = boardOf(["..1..", ".....", "1.3.2", ".....", "1.2.2"]);
  const state = def.createState(problem);
  expect([...technique.find(problem, state)][0].message).toBe(
    "橋は全部で 6 本で、島は 7 個なので、どの橋も別々の島のまとまりをつなぎます。A の 2 には 2 本の橋が必要で、A からまだつながっていない島へ橋をかけられる方向は ? の 2 つなので、? にはそれぞれ 1 本の橋が必要です",
  );
  for (const l of [link([2, 2], [2, 4]), link([2, 4], [4, 4]), link([4, 2], [4, 4])]) state.edges[firstOf(l)] = BRIDGE;
  const found = [...technique.find(problem, state)];
  expect(found.map((d) => d.changes)).toEqual([
    [{ layer: "edges", index: firstOf(link([2, 2], [4, 2])), value: NONE }],
    [
      { layer: "edges", index: firstOf(link([0, 2], [2, 2])), value: BRIDGE },
      { layer: "edges", index: firstOf(link([2, 0], [2, 2])), value: BRIDGE },
    ],
    [{ layer: "edges", index: firstOf(link([4, 0], [4, 2])), value: BRIDGE }],
  ]);
  expect(found.map((d) => d.message)).toEqual([
    "残りの橋は 3 本で、島のまとまりは 4 個なので、残りの橋はどれも別々のまとまりをつなぎます。? は、すでに橋でつながっている A の島どうしの間にあるので、橋をかけられません",
    "残りの橋は 3 本で、島のまとまりは 4 個なので、残りの橋はどれも別々のまとまりをつなぎます。A の 3 にはあと 2 本の橋が必要で、A からまだつながっていない島へ橋をかけられる方向は ? の 2 つなので、? にはそれぞれ 1 本の橋が必要です",
    "残りの橋は 3 本で、島のまとまりは 4 個なので、残りの橋はどれも別々のまとまりをつなぎます。A の 2 にはあと 1 本の橋が必要で、A からまだつながっていない島へ橋をかけられる方向は ? だけなので、? には 1 本の橋が必要です",
  ]);
});

it("takes the links of an island to one group for one bridge where the bridges left are just enough", () => {
  const def = findPuzzleByPzprId("hashikake")!;
  const technique = def.techniques.find((t) => t.id === "hashi.bridge-total")!;
  const { problem, link } = boardOf(["2.2..", ".....", "2.2.1", ".....", "1...."]);
  const state = def.createState(problem);
  for (const l of [link([0, 0], [0, 2]), link([0, 0], [2, 0])]) state.edges[firstOf(l)] = BRIDGE;
  const two = problem.grid.cell(2, 2);
  const found = [...technique.find(problem, state)].find((d) => d.reasons.some((h) => h.label === "A" && h.index === two))!;
  expect(found.changes).toEqual([{ layer: "edges", index: firstOf(link([2, 2], [2, 4])), value: BRIDGE }]);
  expect(found.message).toBe(
    "残りの橋は 3 本で、島のまとまりは 4 個なので、残りの橋はどれも別々のまとまりをつなぎます。A の 2 には 2 本の橋が必要で、A から橋をかけられる先は、まだつながっていない 2 個のまとまりです。" +
      "B の方向は同じまとまりにつながるので、かけられるのは合わせて 1 本です。そのため、? には 1 本の橋が必要です",
  );
  expect(found.reasons.filter((h) => h.label === "B").map((h) => h.index).sort((x, y) => x - y)).toEqual([firstOf(link([0, 2], [2, 2])), firstOf(link([2, 0], [2, 2]))].sort((x, y) => x - y));
});

it("takes bridges too few to join the groups of islands for a contradiction", () => {
  const def = findPuzzleByPzprId("hashikake")!;
  const { problem, link } = boardOf(["..1.1..", ".......", "1.4.4.1", ".......", "..1.1.."]);
  const state = def.createState(problem);
  expect(def.findContradiction(problem, state)).toBeNull();
  const middle = link([2, 2], [2, 4]);
  state.edges[firstOf(middle)] = BRIDGE;
  expect(def.findContradiction(problem, state)).toBeNull();
  state.edges[secondOf(middle)] = BRIDGE;
  expect(def.findContradiction(problem, state)?.message).toBe("残りの橋は 5 本しかなく、7 個に分かれた島のまとまりをひとつながりにできません。");
});

it("crosses out a link whose bridge would close the links across it that some islands need to join the rest", () => {
  const def = findPuzzleByPzprId("hashikake")!;
  const technique = def.techniques.find((t) => t.id === "hashi.blocking")!;
  const { problem, link } = boardOf([".2.2.", ".....", "1...2", ".....", "22.23"]);
  const found = [...technique.find(problem, def.createState(problem))];
  expect(found.map((d) => d.changes)).toEqual([[{ layer: "edges", index: firstOf(link([2, 0], [2, 4])), value: NONE }]]);
  expect(found[0].message).toBe("? に橋をかけると、交差する B には橋をかけられなくなり、A の島がほかの島とつながれなくなります");
  expect(found[0].reasons.filter((h) => h.label === "A").map((h) => h.index)).toEqual([1, 3]);
  expect(found[0].reasons.filter((h) => h.label === "B").map((h) => h.index).sort((x, y) => x - y)).toEqual([firstOf(link([0, 1], [4, 1])), firstOf(link([0, 3], [4, 3]))].sort((x, y) => x - y));
});

it("crosses out a link whose bridge would reach the numbers of the islands some others need to join the rest", () => {
  const def = findPuzzleByPzprId("hashikake")!;
  const technique = def.techniques.find((t) => t.id === "hashi.blocking")!;
  const { problem, link } = boardOf(["2.2.1", ".....", "..2.2", ".....", "1...."]);
  const state = def.createState(problem);
  state.edges[firstOf(link([0, 0], [0, 2]))] = BRIDGE;
  const found = [...technique.find(problem, state)];
  expect(found.map((d) => d.changes)).toEqual([[{ layer: "edges", index: firstOf(link([0, 2], [0, 4])), value: NONE }]]);
  expect(found[0].message).toBe("? に橋をかけると、B の数字が満たされて B にはそれ以上橋をかけられなくなり、A の島がほかの島とつながれなくなります");
  expect(found[0].reasons.filter((h) => h.label === "A").map((h) => h.index)).toEqual([12, 14]);
  expect(found[0].reasons.filter((h) => h.label === "B").map((h) => h.index)).toEqual([2, 4]);
});

it("gives a bridge to the only link joining islands to the rest before bridges join them", () => {
  const def = findPuzzleByPzprId("hashikake")!;
  const technique = def.techniques.find((t) => t.id === "hashi.only-exit")!;
  const { problem, link } = boardOf(["2.2....", ".......", "2.3.3.2", ".......", "....2.2"]);
  const found = [...technique.find(problem, def.createState(problem))];
  expect(found.map((d) => d.changes)).toEqual([[{ layer: "edges", index: firstOf(link([2, 2], [2, 4])), value: BRIDGE }]]);
  expect(found[0].message).toBe("A の島の集まりをほかの島とつなげられるのは ? だけです");
  expect(found[0].pointers?.map((pointer) => pointer.message)).toEqual([
    "盤面の一部の島の集まりのうち、その外の島へ橋を伸ばせる方向が 1 つしかないものを探してみましょう。",
    "枠で囲んだ島の集まりから、ほかの島へ橋を伸ばせる方向を探してみましょう。",
  ]);
  expect(found[0].reasons.filter((h) => h.label === "A").map((h) => h.index)).toEqual([0, 2, 14, 16]);
});

it("gives a bridge to the only link that joins islands to the rest without going through a 1", () => {
  const def = findPuzzleByPzprId("hashikake")!;
  const technique = def.techniques.find((t) => t.id === "hashi.past-ones")!;
  const { problem, link } = boardOf(["2.3", "...", "2.1", "...", "2.2"]);
  const found = [...technique.find(problem, def.createState(problem))];
  expect(found.map((d) => d.changes)).toContainEqual([{ layer: "edges", index: firstOf(link([0, 0], [0, 2])), value: BRIDGE }]);
  const top = found.find((d) => d.changes[0].index === firstOf(link([0, 0], [0, 2])))!;
  expect(top.message).toBe(
    "? を通らずに A の島からほかの島へ向かう道は、どれも B の 1 の島に行き着きます。1 の島には橋が 1 本しかかからず、その先へはつなげないので、A の島をほかの島とつなげられるのは ? だけです",
  );
  expect(top.reasons.filter((h) => h.label === "A").map((h) => h.index)).toEqual([2]);
  expect(top.reasons.filter((h) => h.label === "B").map((h) => h.index)).toEqual([8]);
  const open = boardOf(["2.3", "...", "2.2", "...", "2.2"]);
  expect([...technique.find(open.problem, def.createState(open.problem))]).toEqual([]);
});

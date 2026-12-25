import { Grid } from "../../core/grid.ts";
import { compiledTechnique, reasonsOf, type RawDeduction } from "../../core/native.ts";
import type { BoardState, Deduction, Highlight, Side, Technique, TechniqueExample } from "../../core/types.ts";
import { HashiEngine } from "../../native/tokihodoki_engine.js";
import { cellHighlights, labeled, listed, pointTo } from "../common.ts";
import { BRIDGE, UNKNOWN, clueOf, createHashiProblem, drawn, drawnAt, engineOf, firstOf, linkOf, secondOf, type HashiProblem } from "./model.ts";

type HashiTechnique = Technique<HashiProblem>;

/** An example board from rows of cells: "." empty, a digit an island with its number, "o" an island without one. */
export function hashiExample(rows: string[], open: Side[], setup?: (problem: HashiProblem, state: BoardState) => void): TechniqueExample<HashiProblem> {
  const grid = new Grid(rows[0].length, rows.length);
  const clues = rows.flatMap((row) => [...row].map((ch) => (ch === "." ? -1 : ch === "o" ? -2 : Number(ch))));
  const problem = createHashiProblem(grid, clues);
  const state: BoardState = { cells: [], edges: new Array(problem.links.length * 2).fill(UNKNOWN), notes: [] };
  setup?.(problem, state);
  return { problem, state, open };
}

/** A technique whose deductions wasm/src/hashi.rs finds. */
function compiled(
  technique: Omit<HashiTechnique, "find">,
  explain: (problem: HashiProblem, raw: RawDeduction, lookFor: string, state: BoardState) => Omit<Deduction, "techniqueId" | "changes">,
): HashiTechnique {
  return compiledTechnique(engineOf, () => HashiEngine.techniqueIds(), technique, explain);
}

function islandHighlights(problem: HashiProblem, islands: Iterable<number>, role: Highlight["role"]): Highlight[] {
  return cellHighlights([...islands].map((i) => problem.islands[i]), role);
}

function linkHighlights(links: Iterable<number>, role: Highlight["role"]): Highlight[] {
  return [...links].map((l) => ({ kind: "edge", index: firstOf(l), role }));
}

/**
 * What the link needs, after "? には"; `exact` when it can take no more than that and the island's
 * number tells why, which other caps the hint does not.
 */
function needed(count: number, exact: boolean): string {
  return count >= 2 ? " 2 本の橋が必要です" : exact ? "ちょうど 1 本の橋が必要です" : "少なくとも 1 本の橋が必要です";
}

/** How many bridges each link the deduction draws on needs: two where it draws the second one. */
function needsOf(raw: RawDeduction): Map<number, number> {
  const needs = new Map<number, number>();
  for (const ch of raw.changes) needs.set(linkOf(ch.index), Math.max(needs.get(linkOf(ch.index)) ?? 0, ch.index === secondOf(linkOf(ch.index)) ? 2 : 1));
  return needs;
}

/** A count of bridges to go before "の橋が必要です"; `exact` when the link can take no more than that. */
function bridgeCount(count: number, exact = false): string {
  return count >= 2 ? " 2 本" : exact ? " 1 本" : "少なくとも 1 本";
}

/** Why the link needs bridges, from the most the other links of the island can take, ending in a noun to go before "なので". */
function fromOthers(clue: number, others: number): string {
  return others === 0 ? `A の ${clue} に橋をかけられるのは ? の方向だけ` : `A の ${clue} に ? 以外の方向からかけられる橋は多くても ${others} 本`;
}

const WAYS = ["上", "下", "左", "右"];

/** The ways from the island along the links, in the order of `WAYS`. */
export function waysAlong(problem: HashiProblem, island: number, links: number[]): string[] {
  return links.map((link) => wayFrom(problem, island, link)).sort((a, b) => WAYS.indexOf(a) - WAYS.indexOf(b));
}

function wayFrom(problem: HashiProblem, island: number, link: number): string {
  const { from, horizontal } = problem.links[link];
  return horizontal ? (from === island ? "右" : "左") : from === island ? "下" : "上";
}

/** Which ways from island A the bridges labeled `label` close, by crossing the links that go there, up to "かけられ". */
function crossedWays(problem: HashiProblem, island: number, bridges: number[], label: string): string {
  const ways = crossedWaysFrom(problem, island, bridges);
  return ways.length === 1
    ? `A から${ways[0]}へは、${label} の橋が交差していて橋をかけられ`
    : `A から${ways.map((way) => `${way}へ`).join("も")}も、それぞれ ${label} の橋が交差していて橋をかけられ`;
}

function crossedWaysFrom(problem: HashiProblem, island: number, bridges: number[]): string[] {
  return waysAlong(
    problem,
    island,
    problem.linksOf[island].filter((link) => problem.crossingsOf[link].some((other) => bridges.includes(other))),
  );
}

/** Islands A and C at the two ends of a link the bridges B cross, counted alike as each taking bridges on one link only. */
function bothEndsCrossed(problem: HashiProblem, raw: RawDeduction, lookFor: string, partner: number): Omit<Deduction, "techniqueId" | "changes"> {
  const [[island, , need, others, , , exact], , , , crossing] = raw.facts;
  const clue = clueOf(problem, island);
  const ways = (at: number) => crossedWaysFrom(problem, at, crossing).join("と");
  const counted = others === 0 ? "橋をかけられるのは ? の方向だけ" : ` ? 以外の方向からかけられる橋は多くても ${others} 本`;
  return {
    pointers: pointTo(lookFor, islandHighlights(problem, [island, partner], "focus"), "枠で囲んだ島に、どの方向から何本の橋をかけられるか考えてみましょう。"),
    reasons: [
      ...labeled("A", islandHighlights(problem, [island], "reason")),
      ...labeled("B", linkHighlights(crossing, "reason")),
      ...labeled("C", islandHighlights(problem, [partner], "reason")),
      ...reasonsOf(raw),
    ],
    guide: `A の ${clue} と C の ${clue} に、それぞれ ? 以外の方向から（B の交差する橋も考えて）何本の橋をかけられるか数えてみましょう`,
    tellsValue: true,
    message: `A から${ways(island)}へ、C から${ways(partner)}へは、B の橋が交差していて橋をかけられず、A の ${clue} にも C の ${clue} にも${counted}なので、? にはそれぞれ${needed(need, exact === 1 && clue === 1)}`,
  };
}

const islandCount = compiled(
  {
    id: "hashi.island-count",
    name: "島の橋の数え合わせ",
    kind: "rule",
    lookFor: "数字が、その島にかけられる橋の本数の上限に近い島を探してみましょう。",
    description:
      "島の数字は、その島にかかる橋の数で、1 つの方向には 2 本までかけられます。" +
      "ある方向を除いたほかの方向に、× や交差する橋、相手の島の数字のせいで数字の分の橋をかけきれないなら、足りない分はその方向にかけるしかありません。",
    difficulty: 2,
  },
  (problem, raw, lookFor) => {
    const [[island, , need, others, links, alike, exact], reached, rest, ones, crossing, full, [partner]] = raw.facts;
    if (partner !== undefined) return bothEndsCrossed(problem, raw, lookFor, partner);
    const clue = clueOf(problem, island);
    const each = links > 1;
    const limits = [
      { places: reached, edges: false, look: "の数字", why: (x: string) => `${x} の数字はすでに満たされていて、${x} へはこれ以上橋をかけられ` },
      { places: rest, edges: false, look: "にすでにかかった橋", why: (x: string) => `${x} にはすでにほかの橋がかかっていて、あと 1 本しかかけられ` },
      { places: ones, edges: false, look: "の 1", why: (x: string) => `${x} の 1 には 1 本しかかけられ` },
      { places: crossing, edges: true, look: "の交差する橋", why: (x: string) => crossedWays(problem, island, crossing, x) },
    ]
      .filter((limit) => limit.places.length > 0)
      .map((limit, n) => ({ ...limit, label: String.fromCharCode("B".charCodeAt(0) + n) }));
    const why = limits.map((limit) => `${limit.why(limit.label)}ません。`).join("");
    const because = limits.map((limit) => `${limit.why(limit.label)}ず、`).join("");
    const conclude = (claim: string, result: string) => `${because}${claim}なので、${result}`;
    const listed = limits.map((limit) => `${limit.label} ${limit.look}`).join("、");
    const looks = limits.length > 0 ? `（${listed}${/[0-9]$/.test(listed) ? " " : ""}も考えて）` : "";
    return {
      pointers: pointTo(lookFor, islandHighlights(problem, [island], "focus"), "枠で囲んだ島に、どの方向から何本の橋をかけられるか考えてみましょう。"),
      reasons: [
        ...labeled("A", islandHighlights(problem, [island], "reason")),
        ...limits.flatMap((limit) => labeled(limit.label, limit.edges ? linkHighlights(limit.places, "reason") : islandHighlights(problem, limit.places, "reason"))),
        ...reasonsOf(raw),
      ],
      guide: `A の ${clue} に、${each ? "それぞれの " : ""}? 以外の方向から${looks}何本の橋をかけられるか数えてみましょう`,
      tellsValue: true,
      message: !each
        ? conclude(fromOthers(clue, others), `? には${needed(need, exact === 1 && clue === 1)}`)
        : alike
          ? conclude(`${clue} の A では、${links === 2 ? "どちらの" : "どの"} ? についても、それ以外の方向からかけられる橋は多くても ${others} 本`, `? にはそれぞれ${needed(need, exact === 1 && clue === 1)}`)
          : `${why}A の ${clue} に、それぞれの ? 以外の方向からかけられる橋を数えると、数字に足りない分を ? にかけるしかないので、${[...needsOf(raw)].map(([link, count]) => `A から${wayFrom(problem, island, link)}の ? には${bridgeCount(count, full.includes(link))}`).join("、")}の橋が必要です`,
    };
  },
);

const onlyExit = compiled(
  {
    id: "hashi.only-exit",
    name: "ただひとつの出口",
    kind: "rule",
    lookFor: "橋でつながった島のまとまりのうち、ほかの島へ橋を伸ばせる方向が 1 つしかないものを探してみましょう。",
    description:
      "すべての島は、橋でひとつながりにならなければいけません。" +
      "橋でつながった島のまとまり（1 つの島だけでも）から、ほかの島へ橋をかけられる方向が 1 つしかないなら、そこに橋をかけるしかありません。" +
      "まだ橋でつながっていない島の集まりでも、そこから外の島へ橋をかけられる方向が 1 つしかないなら同じです。",
    difficulty: 3,
  },
  (problem, raw, lookFor) => {
    const [, members, [apart]] = raw.facts;
    const single = members.length === 1;
    const what = single ? "A の島" : apart ? "A の島の集まり" : "A の島のまとまり";
    return {
      pointers: pointTo(
        apart ? "盤面の一部の島の集まりのうち、その外の島へ橋を伸ばせる方向が 1 つしかないものを探してみましょう。" : lookFor,
        islandHighlights(problem, members, "focus"),
        `枠で囲んだ${single ? "島" : apart ? "島の集まり" : "島のまとまり"}から、ほかの島へ橋を伸ばせる方向を探してみましょう。`,
      ),
      reasons: [...labeled("A", islandHighlights(problem, members, "reason")), ...reasonsOf(raw)],
      guide: `${what}から、? のほかにほかの島へ橋を伸ばせる方向があるか考えてみましょう`,
      message: `${what}をほかの島とつなげられるのは ? だけです`,
    };
  },
);

/** 孤立させる橋 on every side of island A, each link closing it off with the island alone at its other end. */
function isolatingAround(problem: HashiProblem, raw: RawDeduction, lookFor: string, links: number[], members: number[], island: number): Omit<Deduction, "techniqueId" | "changes"> {
  const others = links
    .map((link) => ({ way: wayFrom(problem, island, link), at: problem.links[link].from === island ? problem.links[link].to : problem.links[link].from }))
    .sort((a, b) => WAYS.indexOf(a.way) - WAYS.indexOf(b.way))
    .map((other, n) => ({ ...other, label: String.fromCharCode("B".charCodeAt(0) + n) }));
  const clue = clueOf(problem, island);
  return {
    pointers: pointTo(lookFor, islandHighlights(problem, members, "focus"), "枠で囲んだ島の数字と、その間に橋をかけたときを考えてみましょう。"),
    reasons: [
      ...labeled("A", islandHighlights(problem, [island], "reason")),
      ...others.flatMap((other) => labeled(other.label, islandHighlights(problem, [other.at], "reason"))),
      ...reasonsOf(raw),
    ],
    guide: `? のそれぞれに橋をかけたとき、A と、その先の ${others.map((other) => other.label).join("・")} の島がほかの島とつながれるか考えてみましょう`,
    message: `A の ${clue} は、${others.map((other) => `${other.way}の ${other.label} の ${clueOf(problem, other.at)} とも`).join("")}、間の ? に橋をかけるとどちらも満たされて、ほかの島とつながれなくなります`,
  };
}

const isolating = compiled(
  {
    id: "hashi.isolating",
    principles: ["hashi.blocking"],
    name: "孤立させる橋",
    kind: "pattern",
    lookFor: "橋をかけると、つながる島の数字がどれも満たされてしまうところを探してみましょう。隣り合う 1 と 1 が代表例です。",
    description:
      "すべての島は、橋でひとつながりにならなければいけません。" +
      "橋をかけると、そこでつながる島の数字がどれも満たされて、ほかの島へ橋を伸ばせなくなるなら、その橋はかけられません。" +
      "1 と 1 の間が代表例です。ただし、ほかに島が残っていない最後の橋は別です。",
    example: () => hashiExample(["1.1", "...", "2.."], []),
    difficulty: 4,
  },
  (problem, raw, lookFor) => {
    const [links, members, [shared]] = raw.facts;
    if (shared !== undefined) return isolatingAround(problem, raw, lookFor, links, members, shared);
    const { from, to } = problem.links[links[0]];
    const pair = members.length === 2;
    return {
      pointers: pointTo(lookFor, islandHighlights(problem, members, "focus"), "枠で囲んだ島の数字と、その間に橋をかけたときを考えてみましょう。"),
      reasons: [...labeled("A", islandHighlights(problem, members, "reason")), ...reasonsOf(raw)],
      guide: `? に橋をかけたとき、A の${pair ? "島" : "島のまとまり"}がほかの島とつながれるか考えてみましょう`,
      message: pair
        ? `? に橋をかけると、A の ${clueOf(problem, from)} と ${clueOf(problem, to)} がどちらも満たされて、ほかの島とつながれなくなります`
        : "? に橋をかけると、A の島の数字がどれも満たされて、ほかの島とつながれなくなります",
    };
  },
);

const blocking = compiled(
  {
    id: "hashi.blocking",
    name: "道をふさぐ橋",
    kind: "rule",
    lookFor: "橋をかけると、ほかの島へ橋を伸ばせる方向がすべてふさがれてしまう島ができるところを探してみましょう。",
    description:
      "すべての島は、橋でひとつながりにならなければいけません。" +
      "橋は交差できないので、橋をかけると、それと交差する方向には橋をかけられなくなります。" +
      "また、橋で数字が満たされた島には、それ以上橋をかけられません。" +
      "こうして、ある島やそのまわりの島から、ほかの島へ橋を伸ばせる方向がすべてなくなってしまうなら、その橋はかけられません。" +
      "となり合う 1 と 1 の間の「孤立させる橋」も、この考え方の特別な場合です。",
    difficulty: 5,
  },
  (problem, raw, lookFor) => {
    const [, apart, blocked, full] = raw.facts;
    const rest = apart.filter((i) => !full.includes(i));
    const blockedLabel = blocked.length > 0 ? "B" : "";
    const fullLabel = full.length === 0 ? "" : blockedLabel ? "C" : "B";
    const closes = [
      blockedLabel ? `交差する ${blockedLabel} には橋をかけられなくなり、` : "",
      fullLabel ? `${fullLabel} の数字が満たされて ${fullLabel} にはそれ以上橋をかけられなくなり、` : "",
    ].join("");
    const considering = [blockedLabel ? `交差する ${blockedLabel} の方向` : null, fullLabel ? `${fullLabel} の数字` : null].filter((c) => c !== null).join("や ");
    return {
      pointers: pointTo(lookFor, islandHighlights(problem, apart, "focus"), "枠で囲んだ島から、ほかの島へ橋を伸ばせる方向を確かめてみましょう。"),
      reasons: [
        ...labeled("A", islandHighlights(problem, rest, "reason")),
        ...labeled(blockedLabel, linkHighlights(blocked, "reason")),
        ...labeled(fullLabel, islandHighlights(problem, full, "reason")),
        ...reasonsOf(raw),
      ],
      guide: `? に橋をかけたとき、A の島がほかの島とつながれるか、${considering}も合わせて考えてみましょう`,
      message: `? に橋をかけると、${closes}A の島がほかの島とつながれなくなります`,
    };
  },
);

const countApart = compiled(
  {
    id: "hashi.count-apart",
    name: "孤立を避けた数え合わせ",
    kind: "pattern",
    lookFor: "橋をかけると島が孤立してしまう方向を持つ島を探して、橋の数を数え合わせてみましょう。",
    description:
      "すべての島は、橋でひとつながりにならなければいけません。" +
      "2 と 2 の間に 2 本の橋をかけると、どちらの数字も満たされて、その 2 つの島が孤立してしまうので、そこには多くても 1 本しかかけられません。" +
      "両端の島にすでに橋でつながった島があれば、それらも含めたまとまりの数字がどれも満たされるときに、まとまりごと孤立します。" +
      "このように孤立を避けて本数が限られる方向も含めて、島の橋を数え合わせます。" +
      "「橋を使い切ると孤立」も、同じ考え方の特別な場合です。",
    example: () => hashiExample(["2.2", "...", "2.2"], []),
    difficulty: 5,
  },
  (problem, raw, lookFor, state) => {
    const [[island, , need, others, cap, exact], capped, closed, far, farOthers, [allDrawn], reached] = raw.facts;
    const clue = clueOf(problem, island);
    const joined = closed.filter((c) => !far.includes(c));
    const joinedLabel = joined.length > 0 ? "C" : "";
    const farLabel = far.length === 0 ? "" : joined.length > 0 ? "D" : "C";
    const closedLabels = [joinedLabel, farLabel].filter((l) => l !== "");
    const reachedLabel = reached.length > 0 ? String.fromCharCode("C".charCodeAt(0) + closedLabels.length) : "";
    const reachedWhy = reachedLabel ? `。${reachedLabel} の数字はすでに満たされていて、${reachedLabel} へはこれ以上橋をかけられません` : "";
    const both = far.length > 0 ? `A の ${clue} と ${farLabel} の${far.length === 1 ? ` ${clueOf(problem, far[0])} ` : "島"}` : "";
    const single = capped.length === 1;
    const needs = needsOf(raw);
    const farNeeds = new Set([...needs].filter(([link]) => link !== raw.facts[0][1]).map(([, count]) => count));
    const allNeed = new Set(needs.values());
    const eachNeeds =
      allNeed.size === 1
        ? `? にはそれぞれ${bridgeCount([...allNeed][0])}の橋が必要です`
        : farNeeds.size === 1
          ? `A の ? には${bridgeCount(needs.get(raw.facts[0][1]) ?? need)}、${farLabel} の ? には${bridgeCount([...farNeeds][0])}の橋が必要です`
          : "? にはそれぞれ数字に足りない分の橋が必要です";
    const group = single
      ? `${listed(["A", ...closedLabels])} の島`
      : `A と、${listed(closedLabels)} のうちそれでつながる島`;
    const fromOthersOfBoth = farOthers.every((o) => o === others)
      ? `${both}に、それぞれ ? 以外の方向からかけられる橋は多くても ${others} 本なので`
      : far.length === 1 && farOthers.length === 1
        ? `A の ${clue} に ? 以外の方向からかけられる橋は多くても ${others} 本、${farLabel} の ${clueOf(problem, far[0])} には多くても ${farOthers[0]} 本なので`
        : `${both}に、それぞれ ? 以外の方向からかけられる橋を数えると、数字に足りない分を ? にかけるしかないので`;
    const every = single && closed.length === 1 ? "どちらも" : "どれも";
    const isolates = `${group}の数字が${every}満たされて、そのまとまりが孤立してしまうので`;
    const look =
      cap !== 1
        ? lookFor
        : closed.length === 1
          ? "2 本かけると島が孤立してしまう方向を持つ島を探して、橋の数を数え合わせてみましょう。2 と 2 の間が代表例です。"
          : "2 本かけると、橋でつながった島のまとまりが孤立してしまう方向を持つ島を探して、橋の数を数え合わせてみましょう。";
    const why =
      single && cap > 0 && drawn(state, capped[0]) === cap
        ? `B にはすでに ${cap} 本かかっていて、${cap + 1} 本目をかけると、${isolates}、B にはこれ以上かけられません`
        : cap > 0
          ? `B ${single ? "" : "のどれか"}に ${cap + 1} 本の橋をかけると、${isolates}、B には${single ? "" : "それぞれ"}多くても ${cap} 本しかかけられません`
          : `B にはそれぞれ、${group}の数字が${every}満たされてそのまとまりが孤立してしまわない本数までしかかけられません`;
    return {
      pointers: pointTo(look, islandHighlights(problem, [island], "focus"), "枠で囲んだ島に、どの方向から何本の橋をかけられるか考えてみましょう。"),
      reasons: [
        ...labeled("A", islandHighlights(problem, [island], "reason")),
        ...labeled("B", linkHighlights(capped, "reason")),
        ...labeled(joinedLabel, islandHighlights(problem, joined, "reason")),
        ...labeled(farLabel, islandHighlights(problem, far, "reason")),
        ...labeled(reachedLabel, islandHighlights(problem, reached, "reason")),
        ...reasonsOf(raw),
      ],
      guide: `B ${single ? "" : "のそれぞれ"}に何本かけると、${group}が孤立してしまうか考えて、${both ? `${both}に、それぞれ ` : `A の ${clue} に `}? 以外の方向から${reachedLabel ? `（${reachedLabel} の数字も考えて）` : ""}何本の橋をかけられるか数えてみましょう`,
      message: both
        ? allDrawn === 1 && allNeed.size === 1
          ? `${why}${reachedWhy}。そのため、${both}は、${far.length === 1 ? "どちら" : "どれ"}も ? 以外の方向にかけられる橋がすでにすべてかかっているので、? にはそれぞれ${bridgeCount([...allNeed][0], true)}の橋が必要です`
          : `${why}${reachedWhy}。そのため、${fromOthersOfBoth}、${eachNeeds}`
        : `${why}${reachedWhy}。そのため ${fromOthers(clue, others)}なので、? には${needed(need, exact === 1 && clue === 1)}`,
      tellsValue: true,
    };
  },
);

const usedUp = compiled(
  {
    id: "hashi.used-up",
    principles: ["hashi.count-apart"],
    name: "橋を使い切ると孤立",
    kind: "pattern",
    lookFor: "となりの島の数字の分だけ橋をかけていくと、ちょうど数字が満たされる島を探してみましょう。3 のとなりに 1 と 2 があるところが代表例です。",
    description:
      "すべての島は、橋でひとつながりにならなければいけません。" +
      "3 の島のとなりに 1 と 2 があるとき、3 の橋を 1 に 1 本、2 に 2 本かけて使い切ると、3 つの島の数字がどれも満たされて、その 3 つの島が孤立してしまいます。" +
      "そのため 3 の島には、残りの方向にも橋が必要です。" +
      "このように、島の橋をいくつかの方向で使い切ると、その先の島と合わせて数字がどれも満たされてしまうときは、残りの方向にも少なくとも 1 本の橋をかけます。" +
      "2 と 2 の間に 2 本の橋をかけない「孤立を避けた数え合わせ」と同じ考え方です。",
    example: () => hashiExample(["1.3.2", ".....", "..2.2"], []),
    difficulty: 5,
  },
  (problem, raw, lookFor, state) => {
    const [[island], filled, closed, reached] = raw.facts;
    const clue = clueOf(problem, island);
    const bridges = drawnAt(problem, state, island) > 0 ? "残りの橋" : "橋";
    const reachedLabel = reached.length > 0 ? "D" : "";
    const reachedWhy = reachedLabel ? `${reachedLabel} の数字はすでに満たされていて、${reachedLabel} へはこれ以上橋をかけられません。` : "";
    return {
      pointers: pointTo(lookFor, islandHighlights(problem, [island], "focus"), "枠で囲んだ島に、どの方向から何本の橋をかけられるか考えてみましょう。"),
      reasons: [
        ...labeled("A", islandHighlights(problem, [island], "reason")),
        ...labeled("B", linkHighlights(filled, "reason")),
        ...labeled("C", islandHighlights(problem, closed, "reason")),
        ...labeled(reachedLabel, islandHighlights(problem, reached, "reason")),
        ...reasonsOf(raw),
      ],
      guide: `A の ${clue} の${bridges}をすべて B にかけたとき、A と C の島がほかの島とつながれるか考えて、? に橋が必要かどうか${reachedLabel ? `（${reachedLabel} の数字も考えて）` : ""}確かめてみましょう`,
      message: `${reachedWhy}A の ${clue} の${bridges}をすべて B にかけると、A と C の島の数字がどれも満たされて、そのまとまりが孤立してしまうので、? には${needed(1, false)}`,
      tellsValue: true,
    };
  },
);

const pairCount = compiled(
  {
    id: "hashi.pair-count",
    name: "2 つの島の数え合わせ",
    kind: "pattern",
    lookFor: "同じ島をとなりに持つ 2 つの島や、橋をかける方向が交差する 2 つの島を探して、2 つの島に必要な橋を合わせて数えてみましょう。",
    description:
      "となりの島にかけられる橋は、その島の数字までです。" +
      "2 つの島が同じ島をとなりに持つとき、その島からは、2 つの島に合わせてその数字の分までしか橋をかけられません。" +
      "また、2 つの島から伸びる方向が交差するなら、橋をかけられるのはどちらか一方だけです。" +
      "こうして 2 つの島をまとめて数えると、1 つずつ数えたときよりも、かけられる橋が少ないことがあります。" +
      "2 つの島に必要な橋の合計に足りない分は、残りの方向にかけるしかありません。",
    example: () => hashiExample(["2.1.2", ".....", "..2.4", ".....", "2.3.2"], []),
    difficulty: 6,
  },
  (problem, raw, lookFor, state) => {
    const [[a, b, needed], shared, [sharedMost], crossing, [crossingMost], targets, perTarget, [rest], others] = raw.facts;
    const [clueA, clueB] = [clueOf(problem, a), clueOf(problem, b)];
    const more = (islands: number[]) => (islands.some((i) => drawnAt(problem, state, i) > 0) ? "あと " : " ");
    const pairs = Array.from({ length: crossing.length / 2 }, (_, i) => crossing.slice(2 * i, 2 * i + 2));
    const letters = "CDEF".split("");
    const sharedLabel = shared.length > 0 ? letters.shift()! : "";
    const crossingLabels = pairs.map(() => letters.shift()!);
    const othersLabel = others.length > 0 ? letters.shift()! : "";
    const sharedWhy = !sharedLabel
      ? ""
      : shared.length > 1
        ? `A と B のどちらにもとなり合う ${sharedLabel} の島には、合わせて${more(shared)}${sharedMost} 本しか橋をかけられません。`
        : `A と B のどちらにもとなり合う ${sharedLabel} には${more(shared).trimEnd() ? "、あと" : ""} ${sharedMost} 本しか橋をかけられません。`;
    const crossingWhy =
      pairs.length > 0
        ? `${crossingLabels.map((label) => `${label} の 2 つの方向`).join("、")}は${pairs.length > 1 ? "それぞれ" : ""}交差するので、橋をかけられるのはどちらか一方${pairs.length > 1 ? "ずつ" : "だけ"}で、合わせて多くても ${crossingMost} 本です。`
        : "";
    const fromRest = needed - sharedMost - crossingMost;
    const total = needsOf(raw);
    const each = targets.map((link, i) => {
      const count = total.get(link) ?? 1;
      const has = drawn(state, link);
      return {
        link,
        of: perTarget[3 * i] === 0 ? a : b,
        without: rest - perTarget[3 * i + 2],
        needs: has > 0 ? "もう 1 本" : count >= 2 ? " 2 本" : "少なくとも 1 本",
      };
    });
    const alike = new Set(each.map(({ needs, without }) => `${needs}:${without}`)).size === 1;
    const besides = othersLabel ? ` ${othersLabel} ` : "";
    const conclusion =
      each.length === 1
        ? `${othersLabel ? `? 以外の残りの方向${besides}にかけられる橋は多くても ${each[0].without} 本` : "残りの方向は ? だけ"}なので、? には${each[0].needs}の橋が必要です`
        : alike
          ? `? の${each.length === 2 ? "一方" : "どれか 1 つ"}を除くと、${othersLabel ? `${othersLabel} も含めた` : ""}残りの方向にかけられる橋は多くても ${each[0].without} 本なので、? にはそれぞれ${each[0].needs}の橋が必要です`
          : `それぞれの ? について、${othersLabel ? `${othersLabel} も含めた` : ""}それ以外の残りの方向にかけられる橋を数えると足りないので、${each.map(({ link, of, needs }) => `${of === a ? "A" : "B"} から${wayFrom(problem, of, link)}の ? には${needs}`).join("、")}の橋が必要です`;
    const look =
      pairs.length === 0
        ? "同じ島をとなりに持つ 2 つの島を探して、2 つの島に必要な橋を合わせて数えてみましょう。"
        : shared.length === 0
          ? "橋をかける方向が交差する 2 つの島を探して、2 つの島に必要な橋を合わせて数えてみましょう。"
          : lookFor;
    const limits = [sharedLabel ? `どちらにもとなり合う ${sharedLabel} にかけられる橋` : null, pairs.length > 0 ? `交差する ${listed(crossingLabels)} の方向にかけられる橋` : null].filter((l) => l !== null);
    return {
      pointers: pointTo(look, islandHighlights(problem, [a, b], "focus"), "枠で囲んだ 2 つの島に必要な橋を、合わせて数えてみましょう。"),
      reasons: [
        ...labeled("A", islandHighlights(problem, [a], "reason")),
        ...labeled("B", islandHighlights(problem, [b], "reason")),
        ...labeled(sharedLabel, islandHighlights(problem, shared, "reason")),
        ...pairs.flatMap((pair, i) => labeled(crossingLabels[i], linkHighlights(pair, "reason"))),
        ...labeled(othersLabel, linkHighlights(others, "reason")),
        ...reasonsOf(raw),
      ],
      guide: `A の ${clueA} と B の ${clueB} に必要な橋は、合わせて${more([a, b])}${needed} 本です。${limits.join("と、")}を数えて、残りの方向（?${othersLabel ? ` と ${othersLabel}` : ""}）に何本の橋が必要か考えてみましょう`,
      message: `A の ${clueA} と B の ${clueB} には、合わせて${more([a, b])}${needed} 本の橋が必要です。${sharedWhy}${crossingWhy}そのため、A と B に必要な橋のうち少なくとも ${fromRest} 本は、残りの方向にかけることになります。${conclusion}`,
      tellsValue: true,
    };
  },
);

const bridgeTotal = compiled(
  {
    id: "hashi.bridge-total",
    name: "橋の総数",
    kind: "pattern",
    lookFor: "数字の合計から橋の総数を求めて、まだかかっていない橋の数と、島のまとまりの数を比べてみましょう。",
    description:
      "島の数字をすべて足すと、どの橋も両端の島で 1 回ずつ数えられるので、橋の総数の 2 倍になります。" +
      "一方、すべての島をひとつながりにするには、別々のまとまりをつなぐ橋が、島のまとまりの数より 1 本少ない数だけ必要です。" +
      "残りの橋の数がちょうどそれと同じなら、残りの橋はどれも別々のまとまりをつなぐことになります。" +
      "すでに橋でつながっている島どうしの間や、同じ 2 つのまとまりの間の 2 本目には、もう橋をかけられません。" +
      "橋の総数が島の数より 1 つだけ少ない問題では、最初から、2 本並んだ橋も、橋でできた輪もありません。",
    example: () =>
      hashiExample(["1.2.2.1"], [], (_problem, state) => {
        state.edges[firstOf(1)] = BRIDGE;
      }),
    difficulty: 7,
  },
  (problem, raw, lookFor, state) => {
    const [[kind, left, count, island, needed], first, second] = raw.facts;
    const started = state.edges.includes(BRIDGE);
    const joining = started
      ? `残りの橋は ${left} 本で、島のまとまりは ${count} 個なので、残りの橋はどれも別々のまとまりをつなぎます。`
      : `橋は全部で ${left} 本で、島は ${count} 個なので、どの橋も別々の島のまとまりをつなぎます。`;
    const counting = "橋の総数は数字の合計の半分です。残りの橋の数と島のまとまりの数を比べて、";
    if (kind === 0) {
      return {
        pointers: pointTo(lookFor, islandHighlights(problem, first, "focus"), "枠で囲んだ島どうしは、すでに橋でつながっています。その間にさらに橋をかけられるか考えてみましょう。"),
        reasons: [...labeled("A", islandHighlights(problem, first, "reason")), ...reasonsOf(raw)],
        guide: `${counting}すでに橋でつながっている A の島どうしの間の ? に橋をかけられるか考えてみましょう`,
        message: `${joining}? は、すでに橋でつながっている A の島どうしの間にあるので、橋をかけられません`,
        tellsValue: true,
      };
    }
    const clue = clueOf(problem, island);
    const more = drawnAt(problem, state, island) > 0 ? "あと " : " ";
    const together = second.length > 0;
    const each = first.length > 1 ? "それぞれ" : "";
    return {
      pointers: pointTo(lookFor, islandHighlights(problem, [island], "focus"), "枠で囲んだ島から、まだつながっていない島へ橋をかけられる方向を数えてみましょう。"),
      reasons: [...labeled("A", islandHighlights(problem, [island], "reason")), ...labeled(together ? "B" : "", linkHighlights(second, "reason")), ...reasonsOf(raw)],
      guide: `${counting}A の ${clue} から、まだつながっていない島へ橋をかけられる方向（?${together ? " と B" : ""}）を数えてみましょう`,
      message: together
        ? `${joining}A の ${clue} には${more}${needed} 本の橋が必要で、A から橋をかけられる先は、まだつながっていない ${needed} 個のまとまりです。B の方向は同じまとまりにつながるので、かけられるのは合わせて 1 本です。そのため、? には${each} 1 本の橋が必要です`
        : needed === 1
          ? `${joining}A の ${clue} には${more}1 本の橋が必要で、A からまだつながっていない島へ橋をかけられる方向は ? だけなので、? には 1 本の橋が必要です`
          : `${joining}A の ${clue} には${more}${needed} 本の橋が必要で、A からまだつながっていない島へ橋をかけられる方向は ? の ${needed} つなので、? にはそれぞれ 1 本の橋が必要です`,
      tellsValue: true,
    };
  },
);

const pastOnes = compiled(
  {
    id: "hashi.past-ones",
    name: "1 は通り抜けられない",
    kind: "pattern",
    lookFor: "島の集まりのうち、1 の島を通らずにほかの島へつながる道が 1 つしかないものを探してみましょう。",
    description:
      "すべての島は、橋でひとつながりにならなければいけません。" +
      "1 の島には橋が 1 本しかかからないので、1 の島を通ってその先の島へつなぐことはできません。" +
      "1 の島を除いて考えたとき、島の集まりとほかの島をつなぐところが 1 つしかなければ、そこに橋をかけるしかありません。",
    example: () => hashiExample(["2.3", "...", "2.1", "...", "2.2"], []),
    difficulty: 5,
  },
  (problem, raw, lookFor) => {
    const [, members, ones] = raw.facts;
    const what = members.length === 1 ? "A の島" : "A の島の集まり";
    return {
      pointers: pointTo(lookFor, islandHighlights(problem, members, "focus"), `枠で囲んだ${members.length === 1 ? "島" : "島の集まり"}から、1 の島を通らずにほかの島へつながる道を探してみましょう。`),
      reasons: [...labeled("A", islandHighlights(problem, members, "reason")), ...labeled("B", islandHighlights(problem, ones, "reason")), ...reasonsOf(raw)],
      guide: `B の 1 の島は通り抜けられません。${what}から、? を通らずにほかの島へつながる道があるか考えてみましょう`,
      message: `? を通らずに ${what}からほかの島へ向かう道は、どれも B の 1 の島に行き着きます。1 の島には橋が 1 本しかかからず、その先へはつなげないので、${what}をほかの島とつなげられるのは ? だけです`,
    };
  },
);

export const hashiTechniques: HashiTechnique[] = [islandCount, onlyExit, isolating, blocking, countApart, usedUp, pastOnes, pairCount, bridgeTotal];

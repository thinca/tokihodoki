import { Grid, type Segment } from "../../core/grid.ts";
import type { BoardState, CheckResult, Contradiction, Highlight, InputAction, InputContext, InputHandler, PuzzleDefinition } from "../../core/types.ts";
import { nativeSearch } from "../../core/native.ts";
import { answerClass, cellHighlights, labeled } from "../common.ts";
import {
  BRIDGE,
  NONE,
  UNKNOWN,
  clueOf,
  decodeHashi,
  drawn,
  drawnAt,
  engineOf,
  firstOf,
  groupsOf,
  linkOf,
  secondOf,
  type HashiProblem,
} from "./model.ts";
import { solveHashi } from "./solver.ts";
import { hashiTechniques, waysAlong } from "./techniques.ts";

function islandErrors(problem: HashiProblem, islands: number[]): Highlight[] {
  return cellHighlights(
    islands.map((i) => problem.islands[i]),
    "error",
  );
}

function linkErrors(links: number[]): Highlight[] {
  return links.map((l) => ({ kind: "edge", index: firstOf(l), role: "error" }));
}

function crossingBridges(problem: HashiProblem, state: BoardState): [number, number] | null {
  return problem.crossings.find(([a, b]) => drawn(state, a) > 0 && drawn(state, b) > 0) ?? null;
}

/** The islands of the smallest group, or null when all are in one. */
function cutOff(group: number[]): number[] | null {
  const sizes = new Map<number, number>();
  for (const g of group) sizes.set(g, (sizes.get(g) ?? 0) + 1);
  if (sizes.size <= 1) return null;
  const smallest = [...sizes.entries()].reduce((a, b) => (b[1] < a[1] ? b : a))[0];
  return group.flatMap((g, i) => (g === smallest ? [i] : []));
}

/**
 * The islands whose numbers keep the short island's links from more bridges, by what keeps them as
 * the island count tells it, each with why, up to "かけられ".
 */
function cappingKinds(problem: HashiProblem, state: BoardState, islands: number[]): { islands: number[]; why: (names: string) => string }[] {
  const left = (i: number) => clueOf(problem, i) - drawnAt(problem, state, i);
  return [
    { islands: islands.filter((i) => left(i) <= 0), why: (x: string) => `${x} の数字はすでに満たされていて、これ以上橋をかけられ` },
    { islands: islands.filter((i) => left(i) > 0 && drawnAt(problem, state, i) > 0), why: (x: string) => `${x} にはすでにほかの橋がかかっていて、あと 1 本しかかけられ` },
    { islands: islands.filter((i) => left(i) > 0 && drawnAt(problem, state, i) === 0), why: (x: string) => `${x} の 1 には 1 本しかかけられ` },
  ].filter((kind) => kind.islands.length > 0);
}

/** The rule the board breaks, as the compiled engine finds it, with the links or islands where. */
function findContradiction(problem: HashiProblem, state: BoardState): Contradiction | null {
  const [rule, ...at] = engineOf(problem).brokenBy(Uint8Array.from(state.edges));
  switch (rule) {
    case undefined:
      return null;
    case 0:
      return { message: "橋が交差しています。", highlights: linkErrors(at) };
    case 1:
      return { message: "島にかかる橋が数字より多くなっています。", highlights: islandErrors(problem, at) };
    case 2: {
      const [short, count, ...rest] = at;
      const capping = cappingKinds(problem, state, rest.slice(0, count));
      const crossed = rest.slice(count);
      const names = capping.flatMap((kind) => kind.islands).map((_, n) => String.fromCharCode("A".charCodeAt(0) + n));
      const crossedLabel = String.fromCharCode("A".charCodeAt(0) + names.length);
      let next = 0;
      const limits = capping.map((kind) => kind.why(kind.islands.map(() => names[next++]).join(" と ")));
      const ways = waysAlong(problem, short, crossed);
      if (crossed.length > 0) limits.push(`! から${ways.join("と")}の ${crossedLabel} には${ways.length > 1 ? "、それぞれ" : ""}ほかの橋が交差していてかけられ`);
      const why = limits.map((limit, n) => `${limit}${n < limits.length - 1 ? "ず、" : "ないため、"}`).join("");
      return {
        message: `${why}! の島に数字の数だけ橋をかけられません。`,
        highlights: [
          ...labeled("!", islandErrors(problem, [short])),
          ...capping
            .flatMap((kind) => kind.islands)
            .flatMap((island, n) => labeled(names[n], cellHighlights([problem.islands[island]], "reason"))),
          ...labeled(crossedLabel, crossed.map((l): Highlight => ({ kind: "edge", index: firstOf(l), role: "reason" }))),
        ],
      };
    }
    case 4: {
      const [left, groups] = at;
      return { message: `残りの橋は ${left} 本しかなく、${groups} 個に分かれた島のまとまりをひとつながりにできません。`, highlights: [] };
    }
  }
  return { message: `! の島${at.length > 1 ? "のまとまり" : ""}は、ほかの島とつながれません。`, highlights: labeled("!", islandErrors(problem, at)) };
}

function check(problem: HashiProblem, state: BoardState): CheckResult {
  const errors: Contradiction[] = [];
  const crossing = crossingBridges(problem, state);
  if (crossing) errors.push({ message: "橋が交差しています。", highlights: linkErrors(crossing) });
  problem.islands.forEach((_, i) => {
    const clue = clueOf(problem, i);
    if ((clue >= 0 && drawnAt(problem, state, i) !== clue) || (clue < 0 && drawnAt(problem, state, i) === 0)) {
      errors.push({ message: "島にかかる橋の数が数字と違います。", highlights: islandErrors(problem, [i]) });
    }
  });
  if (cutOff(groupsOf(problem, state))) errors.push({ message: "島がひとつながりになっていません。", highlights: [] });
  return { solved: errors.length === 0, errors };
}

const search = nativeSearch<HashiProblem>(engineOf, () => [BRIDGE, NONE]);

/** Where a bridge goes between the circles of its islands, slightly inside them so that the shortest still shows. */
const ISLAND_RADIUS = 0.4;
const SEGMENT_INSET = 0.3;

function edgeSegment(problem: HashiProblem, index: number): Segment {
  const { grid, islands, links } = problem;
  const { from, to, horizontal } = links[linkOf(index)];
  const a = grid.cellPosition(islands[from]);
  const b = grid.cellPosition(islands[to]);
  return horizontal
    ? [a.c + 0.5 + SEGMENT_INSET, a.r + 0.5, b.c + 0.5 - SEGMENT_INSET, b.r + 0.5]
    : [a.c + 0.5, a.r + 0.5 + SEGMENT_INSET, b.c + 0.5, b.r + 0.5 - SEGMENT_INSET];
}

const CROSS_DISTANCE = 0.62;

/**
 * Where a crossed-out link shows its cross: beside each island, so that a cell other links pass
 * through does not leave it unclear which link is closed. Islands next to each other share one cross
 * between them, which no other link passes.
 */
function crossPoints(problem: HashiProblem, link: number): [number, number][] {
  const { grid, islands, links } = problem;
  const { from, to, horizontal, cells } = links[link];
  const a = grid.cellPosition(islands[from]);
  const b = grid.cellPosition(islands[to]);
  if (cells.length === 0) return [[(a.c + b.c) / 2 + 0.5, (a.r + b.r) / 2 + 0.5]];
  return horizontal
    ? [
        [a.c + 0.5 + CROSS_DISTANCE, a.r + 0.5],
        [b.c + 0.5 - CROSS_DISTANCE, b.r + 0.5],
      ]
    : [
        [a.c + 0.5, a.r + 0.5 + CROSS_DISTANCE],
        [b.c + 0.5, b.r + 0.5 - CROSS_DISTANCE],
      ];
}

/** The bridges a link has after the action: none, one or two, or a cross (-1). Crossing out leaves a link with bridges as it is. */
function nextBridges(action: InputAction, current: number): number {
  const order = action === "primary" ? [0, 1, 2] : action === "cycle" ? [0, 1, 2, -1] : action === "cycleBack" ? [0, -1, 2, 1] : [0, -1];
  const at = order.indexOf(current);
  if (at < 0) return order[1] === 1 ? 1 : current;
  return order[(at + 1) % order.length];
}

function linkValue(state: BoardState, link: number): number {
  return state.edges[firstOf(link)] === NONE ? -1 : drawn(state, link);
}

function setLink(ctx: InputContext<HashiProblem>, link: number, action: InputAction): void {
  const current = linkValue(ctx.state, link);
  const next = nextBridges(action, current);
  if (next === current) return;
  ctx.apply([
    { layer: "edges", index: firstOf(link), value: next < 0 ? NONE : next >= 1 ? BRIDGE : UNKNOWN },
    { layer: "edges", index: secondOf(link), value: next >= 2 ? BRIDGE : UNKNOWN },
  ]);
}

/**
 * Dragging from an island toward another changes the link between them, once per link; tapping a
 * cell between two islands changes the link through it, the one with bridges or a cross where two
 * cross.
 */
function createHashiInput(): InputHandler<HashiProblem> {
  let drag: { island: number; action: InputAction; start: number; changed: Set<number>; moved: boolean } | null = null;
  const linkToward = (problem: HashiProblem, island: number, cell: number): number => {
    const { grid } = problem;
    const at = grid.cellPosition(problem.islands[island]);
    const to = grid.cellPosition(cell);
    if (at.r !== to.r && at.c !== to.c) return -1;
    return (
      problem.linksOf[island].find((l) => {
        const link = problem.links[l];
        return link.cells.includes(cell) || problem.islands[link.from] === cell || problem.islands[link.to] === cell;
      }) ?? -1
    );
  };
  return {
    modes: { primary: "橋", secondary: "×" },
    pointerDown(ctx, pointer) {
      const cell = ctx.problem.grid.cellAt(pointer.x, pointer.y);
      if (cell < 0) return;
      drag = { island: ctx.problem.islandAt[cell], action: pointer.action, start: cell, changed: new Set(), moved: false };
    },
    pointerMove(ctx, pointer) {
      if (!drag) return;
      const { problem } = ctx;
      const cell = problem.grid.cellAt(pointer.x, pointer.y);
      if (cell < 0 || cell === drag.start) return;
      drag.moved = true;
      if (drag.island < 0) {
        if (problem.islandAt[cell] >= 0) drag.island = problem.islandAt[cell];
        return;
      }
      const link = linkToward(problem, drag.island, cell);
      if (link >= 0 && !drag.changed.has(link)) {
        drag.changed.add(link);
        setLink(ctx, link, drag.action);
      }
      if (problem.islandAt[cell] >= 0) drag.island = problem.islandAt[cell];
    },
    pointerUp(ctx) {
      if (drag && !drag.moved && drag.island < 0) {
        const { links } = ctx.problem;
        const through = links.flatMap((link, l) => (link.cells.includes(drag!.start) ? [l] : []));
        const link = through.find((l) => linkValue(ctx.state, l) !== 0) ?? through[0];
        if (link !== undefined) setLink(ctx, link, drag.action);
      }
      drag = null;
    },
  };
}

export const hashi: PuzzleDefinition<HashiProblem> = {
  id: "hashi",
  name: "橋をかけろ",
  pzprIds: ["hashikake", "hashi"],
  rules: [
    "丸の島どうしを、縦か横にまっすぐ橋でつなぎます。",
    "1 つの方向にかけられる橋は 2 本までです。橋は島以外で曲がったり、ほかの橋と交差したりしてはいけません。",
    "島の数字は、その島にかかる橋の数です。",
    "すべての島が、橋でひとつながりになるようにします。",
  ],
  inputHelp: [
    "島から島へドラッグするか、島の間のマスをクリックすると、橋が 1 本、2 本、なしの順に変わります。",
    "右クリックで、橋のないところに × を付けられます。",
    "1 本の橋は「少なくとも 1 本」の意味で使えます。2 本目は、2 本とわかったときに足しましょう。",
  ],

  decode(url) {
    return decodeHashi(new Grid(url.cols, url.rows), url.body);
  },
  createState(problem) {
    return { cells: [], edges: new Array(problem.links.length * 2).fill(UNKNOWN), notes: [] };
  },
  isEditable(_problem, layer) {
    return layer === "edges";
  },
  describeValue(_layer, value) {
    return value === BRIDGE ? "橋" : value === NONE ? "×（橋なし）" : "未確定";
  },

  techniques: hashiTechniques,
  isKeyChange(change) {
    return change.value === BRIDGE;
  },
  findContradiction,
  check,
  assumptionCandidates: search.candidates,
  native: search,
  solveAnswer: solveHashi,
  completeSolution(_problem, state) {
    return { cells: state.cells.slice(), edges: state.edges.map((v, e) => (v === UNKNOWN && e % 2 === 0 ? NONE : v)), notes: state.notes.slice() };
  },

  draw(svg, view) {
    const { problem, state } = view;
    const { grid, islands, links } = problem;
    svg.group("bridges", () => {
      links.forEach((_, l) => {
        const [x1, y1, x2, y2] = edgeSegment(problem, firstOf(l));
        const { horizontal } = links[l];
        const first = firstOf(l);
        const second = secondOf(l);
        if (state.edges[first] === NONE) {
          // A bridge across already shows the link closed.
          if (problem.crossingsOf[l].some((x) => drawn(state, x) > 0)) return;
          crossPoints(problem, l).forEach(([x, y]) => svg.cross(x, y, 0.1, { class: answerClass("cross", view, "edges", first) }));
          return;
        }
        const [sx1, sy1, sx2, sy2] = horizontal ? [x1 - SEGMENT_INSET + ISLAND_RADIUS, y1, x2 + SEGMENT_INSET - ISLAND_RADIUS, y2] : [x1, y1 - SEGMENT_INSET + ISLAND_RADIUS, x2, y2 + SEGMENT_INSET - ISLAND_RADIUS];
        const offset = (d: number): Segment => (horizontal ? [sx1, sy1 + d, sx2, sy2 + d] : [sx1 + d, sy1, sx2 + d, sy2]);
        if (state.edges[second] === BRIDGE) {
          svg.line(...offset(-0.1), { class: answerClass("bridge", view, "edges", first) });
          svg.line(...offset(0.1), { class: answerClass("bridge", view, "edges", second) });
        } else if (state.edges[first] === BRIDGE) {
          svg.line(...offset(0), { class: answerClass("bridge", view, "edges", first) });
        }
      });
    });
    svg.group("islands", () => {
      islands.forEach((cell, i) => {
        const { r, c } = grid.cellPosition(cell);
        const clue = clueOf(problem, i);
        svg.circle(c + 0.5, r + 0.5, ISLAND_RADIUS, { class: "island" });
        if (clue >= 0) svg.text(c + 0.5, r + 0.5, String(clue), { class: clue === drawnAt(problem, state, i) ? "clue satisfied" : "clue" });
      });
    });
  },
  edgeSegment,
  input: createHashiInput(),
};

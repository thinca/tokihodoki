/**
 * The puzzles stated for `small-reasons.ts`: elements that are or are not so (a line on an edge, a cell
 * shaded), the rules as instances a reason counts, and what is seen without counting.
 */
import type { Grid } from "../../src/core/grid.ts";
import type { BoardState, Problem } from "../../src/core/types.ts";
import { DOWN, LEFT, OPPOSITE, RIGHT, UP, isLink, linkAt, stepFrom } from "../../src/puzzles/center-lines.ts";
import type { HashiProblem } from "../../src/puzzles/hashi/model.ts";
import type { HeyawakeProblem } from "../../src/puzzles/heyawake/model.ts";
import type { LightUpProblem } from "../../src/puzzles/lightup/model.ts";
import type { MasyuProblem } from "../../src/puzzles/masyu/model.ts";
import type { NumberlinkProblem } from "../../src/puzzles/numberlink/model.ts";
import type { NurikabeProblem } from "../../src/puzzles/nurikabe/model.ts";
import { edgesOf, isInner, rectsOf, type ShikakuProblem } from "../../src/puzzles/shikaku/model.ts";
import type { SlitherProblem } from "../../src/puzzles/slither/model.ts";
import type { SudokuProblem } from "../../src/puzzles/sudoku/model.ts";
import { cellsSeen, type YajilinProblem } from "../../src/puzzles/yajilin/model.ts";
import { ONE, OPEN, ZERO, is, not, type ReasonModel, type Rule, type Term } from "./small-reasons.ts";
import { loopAmong } from "./slither.ts";

const range = (n: number) => Array.from({ length: n }, (_, i) => i);
const at = (grid: Grid, cell: number) => {
  const { r, c } = grid.cellPosition(cell);
  return `r${r + 1}c${c + 1}`;
};
const linkName = (grid: Grid, e: number) => grid.edgeCells[e].map((c) => at(grid, c)).join("-");

function subsets<T>(items: readonly T[], size: number): T[][] {
  if (size === 0) return [[]];
  return items.flatMap((item, i) => subsets(items.slice(i + 1), size - 1).map((rest) => [item, ...rest]));
}

/** Clauses that so many of the elements are so. */
function count(elements: readonly number[], least: number, most = least): Term[][] {
  return [...(most < elements.length ? subsets(elements, most + 1).map((s) => s.map(not)) : []), ...(least > 0 ? subsets(elements, elements.length - least + 1).map((s) => s.map(is)) : [])];
}

/** A clause per way of the elements that does not hold. */
function table(scope: readonly number[], holds: (values: boolean[]) => boolean): Term[][] {
  const clauses: Term[][] = [];
  for (let bits = 0; bits < 1 << scope.length; bits++) {
    const values = scope.map((_, i) => ((bits >> i) & 1) === 1);
    if (!holds(values)) clauses.push(scope.map((e, i) => (values[i] ? not(e) : is(e))));
  }
  return clauses;
}

/** The marks of a layer where 1 is so and 2 is not. */
const marks = (values: readonly number[]) => Uint8Array.from(values, (v) => (v === 1 ? ONE : v === 2 ? ZERO : OPEN));

/** The lines form one loop. */
function oneLoop(ends: readonly (readonly [number, number])[], count: number): Rule {
  return {
    kind: "one loop",
    name: "one loop",
    scope: [],
    cost: 2,
    broken(masks) {
      const lines = range(count).filter((e) => masks[e] === ONE);
      const loop = loopAmong(ends, lines);
      const other = loop && lines.find((e) => !loop.includes(e));
      return loop && other !== undefined && other !== null ? [...loop, other].map(not) : null;
    },
  };
}

/** The cells taken hold together: those between two apart, which are not, tell why. */
function together(grid: Grid, taken: (e: number) => Term, isTaken: (mask: number) => boolean, mayBe: (mask: number) => boolean, kind: string): Rule {
  return {
    kind,
    name: kind,
    scope: [],
    cost: 2,
    broken(masks) {
      const cells = range(grid.cellCount).filter((c) => isTaken(masks[c]));
      if (cells.length < 2) return null;
      const reached = flood(grid, cells[0], (c) => mayBe(masks[c]));
      const apart = cells.find((c) => !reached.has(c));
      if (apart === undefined) return null;
      const from = flood(grid, apart, (c) => mayBe(masks[c]));
      const [near, start] = from.size < reached.size ? [from, apart] : [reached, cells[0]];
      const wall = [...new Set([...near].flatMap((c) => grid.cellNeighbors[c]))].filter((c) => !near.has(c));
      return [-taken(start), -taken(start === apart ? cells[0] : apart), ...wall.map(taken)];
    },
  };
}

function flood(grid: Grid, start: number, passes: (c: number) => boolean): Set<number> {
  const seen = new Set([start]);
  for (const c of seen) for (const n of grid.cellNeighbors[c]) if (!seen.has(n) && passes(n)) seen.add(n);
  return seen;
}

function slitherReasons({ grid, clues }: SlitherProblem): ReasonModel {
  return {
    elementCount: grid.edgeCount,
    rules: [
      ...clues.flatMap((clue, c): Rule[] => (clue < 0 ? [] : [{ kind: `clue ${clue}`, name: `${clue} at ${at(grid, c)}`, scope: [...grid.cellEdges[c]], clauses: count(grid.cellEdges[c], clue) }])),
      ...grid.vertexEdges.map((scope, v): Rule => ({ kind: "point", name: `point ${v}`, scope: [...scope], clauses: table(scope, (values) => [0, 2].includes(values.filter(Boolean).length)) })),
      oneLoop(grid.edgeVertices, grid.edgeCount),
    ],
    given: [],
    masks: (state) => marks(state.edges),
    put: (state, e, one) => void (state.edges[e] = one ? 1 : 2),
    elementName: (e) => `edge ${e}`,
  };
}

const linksAround = (grid: Grid, c: number) => grid.cellEdges[c].filter((e) => isLink(grid, e));
const centerEnds = (grid: Grid) => grid.edgeCells.map(([a, b]): [number, number] => [a, b ?? a]);

function masyuReasons({ grid, pearls }: MasyuProblem): ReasonModel {
  const rules: Rule[] = [];
  for (const c of range(grid.cellCount)) {
    const own = linksAround(grid, c);
    if (pearls[c] === 0) {
      rules.push({ kind: "cell", name: `cell ${at(grid, c)}`, scope: own, clauses: table(own, (values) => [0, 2].includes(values.filter(Boolean).length)) });
      continue;
    }
    const sides = [UP, DOWN, LEFT, RIGHT];
    const next = sides.map((s) => (stepFrom(grid, c, s) < 0 ? -1 : linkAt(grid, stepFrom(grid, c, s), s)));
    const scope = [...new Set([...own, ...next.filter((e) => e >= 0)])];
    const white = pearls[c] === 1;
    const holds = (values: boolean[]) => {
      const line = (e: number) => e >= 0 && values[scope.indexOf(e)];
      const on = sides.filter((s) => line(linkAt(grid, c, s)));
      if (on.length !== 2) return false;
      return white ? on[1] === OPPOSITE[on[0]] && !on.every((s) => line(next[s])) : on[1] !== OPPOSITE[on[0]] && on.every((s) => line(next[s]));
    };
    rules.push({ kind: white ? "white" : "black", name: `${white ? "white" : "black"} ${at(grid, c)}`, scope, clauses: table(scope, holds) });
  }
  rules.push(oneLoop(centerEnds(grid), grid.edgeCount));
  return {
    elementCount: grid.edgeCount,
    rules,
    given: grid.edgeCells.flatMap((_, e) => (isLink(grid, e) ? [] : [[not(e)]])),
    masks: (state) => marks(state.edges).map((m, e) => (isLink(grid, e) ? m : ZERO)),
    put: (state, e, one) => void (state.edges[e] = one ? 1 : 2),
    elementName: (e) => linkName(grid, e),
  };
}

function yajilinReasons({ grid, clues }: YajilinProblem): ReasonModel {
  const black = (c: number) => grid.edgeCount + c;
  const rules: Rule[] = [];
  const given: Term[][] = [];
  for (const c of range(grid.cellCount)) {
    for (const n of grid.cellNeighbors[c]) if (n > c) given.push([not(black(c)), not(black(n))]);
    const clue = clues[c];
    if (!clue) {
      const own = linksAround(grid, c);
      for (const e of own) given.push([not(e), not(black(c))]);
      rules.push({ kind: "cell", name: `cell ${at(grid, c)}`, scope: [...own, black(c)], clauses: table([...own, black(c)], (values) => values.filter(Boolean).length === (values.at(-1) ? 1 : 2)) });
      continue;
    }
    if (clue.direction < 0 || clue.count < 0) continue;
    const seen = cellsSeen(grid, c, clue.direction).filter((x) => clues[x] === null).map(black);
    rules.push({ kind: "arrow", name: `arrow ${at(grid, c)}=${clue.count}`, scope: seen, clauses: count(seen, clue.count) });
  }
  rules.push(oneLoop(centerEnds(grid), grid.edgeCount));
  return {
    elementCount: grid.edgeCount + grid.cellCount,
    rules,
    given,
    masks: (state) => {
      const masks = new Uint8Array(grid.edgeCount + grid.cellCount);
      for (const e of range(grid.edgeCount)) masks[e] = state.edges[e] === 1 ? ONE : state.edges[e] === 2 || !isLink(grid, e) || grid.edgeCells[e].some((c) => clues[c]) ? ZERO : OPEN;
      for (const c of range(grid.cellCount)) masks[black(c)] = state.cells[c] === 1 ? ONE : state.cells[c] === 2 || clues[c] || linksAround(grid, c).some((e) => masks[e] === ONE) ? ZERO : OPEN;
      return masks;
    },
    put: (state, e, one) => void (e < grid.edgeCount ? (state.edges[e] = one ? 1 : 2) : (state.cells[e - grid.edgeCount] = one ? 1 : 2)),
    elementName: (e) => (e < grid.edgeCount ? linkName(grid, e) : at(grid, e - grid.edgeCount)),
  };
}

function numberlinkReasons({ grid, numbers }: NumberlinkProblem): ReasonModel {
  const ends = centerEnds(grid);
  const rules = range(grid.cellCount).map((c): Rule => {
    const own = linksAround(grid, c);
    const numbered = numbers[c] !== -1;
    return { kind: numbered ? "number" : "cell", name: `${numbered ? numbers[c] : "cell"} at ${at(grid, c)}`, scope: own, clauses: table(own, (values) => (numbered ? [1] : [0, 2]).includes(values.filter(Boolean).length)) };
  });
  rules.push({
    kind: "same number",
    name: "lines join the same number",
    scope: [],
    cost: 2,
    broken(masks) {
      const lines = range(grid.edgeCount).filter((e) => masks[e] === ONE);
      const loop = loopAmong(ends, lines);
      if (loop) return loop.map(not);
      for (const start of range(grid.cellCount)) {
        if (numbers[start] < 0) continue;
        const back = new Map<number, { edge: number; from: number } | null>([[start, null]]);
        for (const [c] of back) {
          for (const e of linksAround(grid, c)) {
            const n = grid.edgeCells[e].find((x) => x !== c)!;
            if (masks[e] !== ONE || back.has(n)) continue;
            back.set(n, { edge: e, from: c });
            if (numbers[n] < 0 || numbers[n] === numbers[start]) continue;
            const way: number[] = [];
            for (let step = back.get(n); step; step = back.get(step.from)) way.push(step.edge);
            return way.map(not);
          }
        }
      }
      return null;
    },
  });
  return {
    elementCount: grid.edgeCount,
    rules,
    given: grid.edgeCells.flatMap((_, e) => (isLink(grid, e) ? [] : [[not(e)]])),
    masks: (state) => marks(state.edges).map((m, e) => (isLink(grid, e) ? m : ZERO)),
    put: (state, e, one) => void (state.edges[e] = one ? 1 : 2),
    elementName: (e) => linkName(grid, e),
  };
}

function heyawakeReasons({ grid, rooms, borderEdges }: HeyawakeProblem): ReasonModel {
  const rules: Rule[] = rooms.flatMap((room): Rule[] => {
    if (room.clue < 0) return [];
    // Clauses of a count are too many in a large room, so ways that also touch are left out of them.
    const inside = new Set(room.cells);
    const most = subsetsApart(grid, room.cells, room.clue + 1).map((s) => s.map(not));
    return [{ kind: "room", name: `room ${at(grid, room.top)}=${room.clue}`, scope: [...inside], clauses: [...most, ...atLeastApart(room.cells, room.clue)] }];
  });
  const lines = [...range(grid.rows).map((r) => range(grid.cols).map((c) => grid.cell(r, c))), ...range(grid.cols).map((c) => range(grid.rows).map((r) => grid.cell(r, c)))];
  for (const line of lines) {
    const borders = range(line.length - 1).filter((i) => borderEdges.has(grid.edgeBetween(line[i], line[i + 1])));
    borders.slice(1).forEach((end, k) => {
      const scope = line.slice(borders[k], end + 2);
      rules.push({ kind: "span", name: `span ${at(grid, scope[0])}-${at(grid, scope.at(-1)!)}`, scope, clauses: [scope.map(is)] });
    });
  }
  rules.push(together(grid, not, (m) => m === ZERO, (m) => (m & ZERO) !== 0, "white together"));
  return {
    elementCount: grid.cellCount,
    rules,
    given: range(grid.cellCount).flatMap((c) => grid.cellNeighbors[c].filter((n) => n > c).map((n) => [not(c), not(n)])),
    masks: (state) => marks(state.cells),
    put: (state, c, one) => void (state.cells[c] = one ? 1 : 2),
    elementName: (c) => at(grid, c),
  };
}

const MAX_CLAUSES = 60000;

function subsetsApart(grid: Grid, cells: readonly number[], size: number): number[][] {
  const found: number[][] = [];
  const walk = (from: number, chosen: number[]) => {
    if (found.length > MAX_CLAUSES) return;
    if (chosen.length === size) return void found.push(chosen);
    for (let i = from; i < cells.length; i++) if (!chosen.some((c) => grid.cellNeighbors[c].includes(cells[i]))) walk(i + 1, [...chosen, cells[i]]);
  };
  walk(0, []);
  return found;
}

function atLeastApart(cells: readonly number[], least: number): Term[][] {
  if (least === 0) return [];
  let ways = 1;
  for (let i = 0; i < least - 1; i++) ways = (ways * (cells.length - i)) / (i + 1);
  return ways > MAX_CLAUSES ? [] : count(cells, least, cells.length);
}

function nurikabeReasons({ grid, clues }: NurikabeProblem): ReasonModel {
  const rules: Rule[] = [];
  const mayWhite = (m: number) => (m & ZERO) !== 0;
  for (let r = 0; r + 1 < grid.rows; r++) {
    for (let c = 0; c + 1 < grid.cols; c++) {
      const scope = [grid.cell(r, c), grid.cell(r, c + 1), grid.cell(r + 1, c), grid.cell(r + 1, c + 1)];
      rules.push({ kind: "pool", name: `pool ${at(grid, scope[0])}`, scope, clauses: [scope.map(not)] });
    }
  }
  const around = (cells: Set<number>) => [...new Set([...cells].flatMap((c) => grid.cellNeighbors[c]))].filter((c) => !cells.has(c));
  clues.forEach((clue, cell) => {
    if (clue === -1) return;
    rules.push({
      kind: "island",
      name: `island ${at(grid, cell)}=${clue}`,
      scope: [],
      broken(masks) {
        const own = flood(grid, cell, (c) => masks[c] === ZERO);
        const other = [...own].find((c) => c !== cell && clues[c] !== -1);
        if (other !== undefined || (clue >= 0 && own.size > clue)) {
          // A way through the island to another clue, or as many of its cells as are too many.
          const kept = new Set([cell]);
          for (const c of own) {
            if (kept.size > (other === undefined ? clue : own.size)) break;
            if (grid.cellNeighbors[c].some((n) => kept.has(n))) kept.add(c);
          }
          if (other !== undefined) for (const c of [...kept]) if (c !== cell && c !== other && flood(grid, cell, (x) => kept.has(x) && x !== c).has(other)) kept.delete(c);
          return [...kept].map(is);
        }
        const reach = flood(grid, cell, (c) => mayWhite(masks[c]));
        return clue >= 0 && reach.size < clue ? [is(cell), ...around(reach).map(not)] : null;
      },
    });
  });
  rules.push({
    kind: "white in an island",
    name: "white in an island",
    scope: [],
    broken(masks) {
      const met = new Set<number>();
      for (const c of range(grid.cellCount)) {
        if (masks[c] !== ZERO || met.has(c)) continue;
        const reach = flood(grid, c, (x) => mayWhite(masks[x]));
        reach.forEach((x) => met.add(x));
        if (![...reach].some((x) => clues[x] !== -1)) return [is(c), ...around(reach).map(not)];
      }
      return null;
    },
  });
  rules.push(together(grid, is, (m) => m === ONE, (m) => (m & ONE) !== 0, "black together"));
  return {
    elementCount: grid.cellCount,
    rules,
    given: clues.flatMap((clue, c) => (clue === -1 ? [] : [[not(c)]])),
    masks: (state) => marks(state.cells),
    put: (state, c, one) => void (state.cells[c] = one ? 1 : 2),
    elementName: (c) => at(grid, c),
  };
}

function lightUpReasons({ grid, clues, sight }: LightUpProblem): ReasonModel {
  const white = (c: number) => clues[c] === -1;
  const cells = range(grid.cellCount);
  return {
    elementCount: grid.cellCount,
    rules: cells.map((c): Rule => {
      if (white(c)) return { kind: "lit", name: `lit ${at(grid, c)}`, scope: [c, ...sight[c]], clauses: [[c, ...sight[c]].map(is)] };
      const scope = grid.cellNeighbors[c].filter(white);
      return { kind: `number ${clues[c]}`, name: `${clues[c]} at ${at(grid, c)}`, scope: clues[c] < 0 ? [] : scope, clauses: clues[c] < 0 ? [] : count(scope, clues[c]) };
    }),
    given: cells.flatMap((c) => (white(c) ? sight[c].filter((x) => x > c).map((x) => [not(c), not(x)]) : [[not(c)]])),
    masks: (state) => marks(state.cells).map((m, c) => (white(c) ? m : ZERO)),
    put: (state, c, one) => void (state.cells[c] = one ? 1 : 2),
    elementName: (c) => at(grid, c),
  };
}

function hashiReasons({ grid, clues, islands, links, linksOf, crossings }: HashiProblem): ReasonModel {
  const n = islands.length;
  const rules: Rule[] = islands.map((cell, i): Rule => {
    const scope = linksOf[i].flatMap((l) => [2 * l, 2 * l + 1]);
    return { kind: "island", name: `island ${at(grid, cell)}=${clues[cell]}`, scope, clauses: clues[cell] < 0 ? [scope.map(is)] : count(scope, clues[cell]) };
  });
  rules.push({
    kind: "joined",
    name: "islands joined",
    scope: [],
    cost: 2,
    broken(masks) {
      const met = new Set([0]);
      for (const i of met) for (const l of linksOf[i]) if (masks[2 * l] & ONE) [links[l].from, links[l].to].forEach((x) => met.add(x));
      return met.size === n ? null : links.flatMap((link, l) => (met.has(link.from) !== met.has(link.to) ? [is(2 * l)] : []));
    },
  });
  return {
    elementCount: 2 * links.length,
    rules,
    given: [...links.map((_, l) => [not(2 * l + 1), is(2 * l)]), ...crossings.map(([a, b]) => [not(2 * a), not(2 * b)])],
    masks: (state) => {
      const masks = marks(state.edges);
      // A link to an island with its number reached shows itself closed, with no mark on it.
      const drawn = linksOf.map((own) => own.reduce((sum, l) => sum + (state.edges[2 * l] === 1 ? 1 : 0) + (state.edges[2 * l + 1] === 1 ? 1 : 0), 0));
      const full = (i: number) => clues[islands[i]] >= 0 && drawn[i] >= clues[islands[i]];
      links.forEach((link, l) => {
        if (masks[2 * l] === ZERO || ((full(link.from) || full(link.to)) && masks[2 * l] === OPEN)) masks[2 * l] = masks[2 * l + 1] = ZERO;
        else if ((full(link.from) || full(link.to)) && masks[2 * l + 1] === OPEN) masks[2 * l + 1] = ZERO;
      });
      return masks;
    },
    // Only the first bridge takes a cross.
    shows: (e, one) => one || e % 2 === 0,
    put: (state, e, one) => void (state.edges[e] = one ? 1 : 2),
    elementName: (e) => `${at(grid, islands[links[e >> 1].from])}-${at(grid, islands[links[e >> 1].to])}${e % 2 ? " twice" : ""}`,
  };
}

function shikakuReasons(problem: ShikakuProblem): ReasonModel {
  const { grid, clues } = problem;
  const blank: BoardState = { cells: [], edges: new Array(grid.edgeCount).fill(0), notes: [] };
  const rects = clues.flatMap((clue, c) => (clue === -1 ? [] : rectsOf(problem, blank, c).map((rect) => ({ clue: c, rect }))));
  const element = (i: number) => grid.edgeCount + i;
  const covering = range(grid.cellCount).map((c) => rects.flatMap(({ rect }, i) => (rect.cells.includes(c) ? [element(i)] : [])));
  const given: Term[][] = covering.flatMap((over) => subsets(over, 2).map((s) => s.map(not)));
  rects.forEach(({ rect }, i) => {
    const { inside, boundary } = edgesOf(grid, rect);
    for (const e of inside) given.push([not(element(i)), not(e)]);
    for (const e of boundary) given.push([not(element(i)), is(e)]);
  });
  return {
    elementCount: grid.edgeCount + rects.length,
    rules: [
      ...clues.flatMap((clue, c): Rule[] => {
        const own = rects.flatMap((r, i) => (r.clue === c ? [element(i)] : []));
        return clue === -1 ? [] : [{ kind: "number", name: `${clue} at ${at(grid, c)}`, scope: own, clauses: [own.map(is)] }];
      }),
      ...covering.flatMap((over, c): Rule[] => (clues[c] !== -1 ? [] : [{ kind: "cell", name: `cell ${at(grid, c)}`, scope: over, clauses: [over.map(is)] }])),
    ],
    given,
    masks: (state) => Uint8Array.from({ length: grid.edgeCount + rects.length }, (_, e) => (e >= grid.edgeCount ? OPEN : state.edges[e] === 1 ? ONE : state.edges[e] === 2 ? ZERO : OPEN)),
    shows: (e) => e < grid.edgeCount && isInner(grid, e),
    put: (state, e, one) => void (state.edges[e] = one ? 1 : 2),
    elementName: (e) => (e < grid.edgeCount ? linkName(grid, e) : `rect ${e - grid.edgeCount}`),
  };
}

function sudokuReasons({ grid, size, houses, peers }: SudokuProblem): ReasonModel {
  const element = (c: number, d: number) => c * size + d - 1;
  const digits = range(size).map((d) => d + 1);
  const cells = range(grid.cellCount);
  return {
    elementCount: grid.cellCount * size,
    rules: [
      ...cells.map((c): Rule => ({ kind: "cell", name: `cell ${at(grid, c)}`, scope: digits.map((d) => element(c, d)), clauses: [digits.map((d) => is(element(c, d)))] })),
      ...houses.flatMap((house) => digits.map((d): Rule => ({ kind: "digit in a house", name: `${d} in the ${house.kind} of ${at(grid, house.cells[0])}`, scope: house.cells.map((c) => element(c, d)), clauses: [house.cells.map((c) => is(element(c, d)))] }))),
    ],
    given: cells.flatMap((c) => [...subsets(digits, 2).map(([a, b]) => [not(element(c, a)), not(element(c, b))]), ...peers[c].filter((p) => p > c).flatMap((p) => digits.map((d) => [not(element(c, d)), not(element(p, d))]))]),
    masks: (state) => {
      const masks = new Uint8Array(grid.cellCount * size).fill(OPEN);
      for (const c of cells) {
        for (const d of digits) {
          const placed = state.cells[c];
          if (placed) masks[element(c, d)] = placed === d ? ONE : ZERO;
          else if (peers[c].some((p) => state.cells[p] === d)) masks[element(c, d)] = ZERO;
        }
      }
      return masks;
    },
    // The hints place digits, and tell what rules the others out on the way.
    shows: (_, one) => one,
    put: (state, e, one) => void (one && (state.cells[Math.floor(e / size)] = (e % size) + 1)),
    elementName: (e) => `${(e % size) + 1} in ${at(grid, Math.floor(e / size))}`,
  };
}

const MODELS: Record<string, (problem: never) => ReasonModel> = {
  slither: slitherReasons,
  masyu: masyuReasons,
  yajilin: yajilinReasons,
  numberlink: numberlinkReasons,
  heyawake: heyawakeReasons,
  nurikabe: nurikabeReasons,
  lightup: lightUpReasons,
  hashi: hashiReasons,
  shikaku: shikakuReasons,
  sudoku: sudokuReasons,
};

/** The puzzle of the id (`PuzzleDefinition.id`) stated for `small-reasons.ts`, or null for one not stated. */
export function reasonModelOf(id: string, problem: Problem): ReasonModel | null {
  return MODELS[id]?.(problem as never) ?? null;
}

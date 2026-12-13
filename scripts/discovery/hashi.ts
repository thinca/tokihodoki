import type { ConstraintModel, GlobalRule, LinearConstraint, LocalConstraint } from "./engine.ts";
import { MAX_BRIDGES, type HashiProblem } from "../../src/puzzles/hashi/model.ts";

/** Values of a link: its number of bridges. */
const VALUES = Array.from({ length: MAX_BRIDGES + 1 }, (_, n) => n);
const ZERO = 1;
const FULL = (1 << VALUES.length) - 1;
const SOME = FULL & ~ZERO;

/** The values from the fewest bridges a link surely has up, when it surely has some. */
function atLeast(mask: number): number | null {
  if (mask & ZERO) return null;
  const lowest = mask & -mask;
  return FULL & ~(lowest - 1);
}

/**
 * 橋をかけろ for the analysis: an element per link, its number of bridges; a constraint per island
 * with a number and per crossing, and the connectivity of the islands as the global rule.
 */
export function hashiModel(problem: HashiProblem): ConstraintModel {
  const { grid, clues, islands, links, linksOf, crossings } = problem;
  const at = (island: number) => {
    const { r, c } = grid.cellPosition(islands[island]);
    return `(${r},${c})`;
  };
  const constraints: LocalConstraint[] = [];
  const linear: LinearConstraint[] = [];
  const islandConstraint = (island: number, clue: number): LocalConstraint => {
    const scope = linksOf[island];
    return {
      kind: "island",
      scope,
      name: `island ${at(island)}=${clue === -2 ? "?" : clue}`,
      label: `island ${clue === -2 ? "?" : clue}/${scope.length}`,
      holds: clue === -2 ? (values) => values.some((v) => v > 0) : (values) => values.reduce((a, b) => a + b, 0) === clue,
    };
  };
  const islandOf: number[] = [];
  islands.forEach((cell, island) => {
    const clue = clues[cell];
    const scope = linksOf[island];
    if (clue >= 0) linear.push({ kind: "island", terms: scope.map((element) => ({ element, weights: VALUES })), least: clue, most: clue, name: `island ${at(island)}=${clue}`, label: `island ${clue}/${scope.length}` });
    islandOf.push(island);
    constraints.push(islandConstraint(island, clue));
  });
  for (const [h, v] of crossings) {
    constraints.push({ kind: "crossing", scope: [h, v], name: `crossing of ${linkName(h)} and ${linkName(v)}`, label: "crossing", holds: ([a, b]) => a === 0 || b === 0 });
  }
  function linkName(link: number): string {
    return `${at(links[link].from)}-${at(links[link].to)}`;
  }
  return {
    elementCount: links.length,
    values: VALUES,
    constraints,
    globals: [connectivity(problem)],
    linear,
    withNumber: (c, n) => (c < islandOf.length ? islandConstraint(islandOf[c], n) : null),
    numbersOf: (c) => (c < islandOf.length && clues[islands[islandOf[c]]] >= 0 ? Array.from({ length: MAX_BRIDGES * linksOf[islandOf[c]].length }, (_, n) => n + 1) : null),
    elementName: linkName,
    notations: {
      // Only what is decided, with a cross for no bridge.
      decided: (mask) => (mask === ZERO || mask === 2 || mask === 4 ? mask : FULL),
      // Bridges drawn as the fewest there are, with no mark for none.
      "at least": (mask) => atLeast(mask) ?? FULL,
      "at least, cross": (mask) => (mask === ZERO ? ZERO : (atLeast(mask) ?? FULL)),
      "at least, cross, at most 1": (mask) => (mask === ZERO ? ZERO : (atLeast(mask) ?? (mask === 3 ? 3 : FULL))),
      everything: (mask) => mask,
    },
  };
}

/**
 * All islands are connected: broken when the links that may still have bridges cannot connect
 * them, or when islands joined by links that surely have bridges are shut in by links that surely
 * have none, apart from the others.
 */
function connectivity({ islands, links, linksOf }: HashiProblem): GlobalRule {
  const n = islands.length;
  const reached = new Uint8Array(n);
  const component = new Int32Array(n);
  const stack: number[] = [];
  return {
    kind: "connectivity",
    broken(masks) {
      if (n < 2) return false;
      reached.fill(0);
      reached[0] = 1;
      stack.push(0);
      let count = 1;
      while (stack.length > 0) {
        const island = stack.pop()!;
        for (const l of linksOf[island]) {
          if (!(masks[l] & SOME)) continue;
          const other = links[l].from === island ? links[l].to : links[l].from;
          if (reached[other]) continue;
          reached[other] = 1;
          count++;
          stack.push(other);
        }
      }
      if (count < n) return true;
      component.fill(-1);
      for (let start = 0; start < n; start++) {
        if (component[start] >= 0) continue;
        component[start] = start;
        stack.push(start);
        let size = 0;
        let closed = true;
        while (stack.length > 0) {
          const island = stack.pop()!;
          size++;
          for (const l of linksOf[island]) {
            const mask = masks[l];
            if (mask & ZERO) {
              if (mask !== ZERO) closed = false;
              continue;
            }
            const other = links[l].from === island ? links[l].to : links[l].from;
            if (component[other] >= 0) continue;
            component[other] = start;
            stack.push(other);
          }
        }
        if (closed && size < n) return true;
      }
      return false;
    },
  };
}

/**
 * Tells which reasoning would spare the hints of スリザーリンク puzzles their assumptions.
 *
 *   node scripts/try-forms.ts --forms=<file> [--top=30]
 *   node scripts/try-forms.ts --family=<name>[+<name>...] url... | @file...
 *
 * With `--forms`, lists the forms without the loop that `small-reasons.ts --out` wrote, those found
 * in the most puzzles first. With `--family`, tells how many assumptions are left where the hints
 * also know all that every group of rule instances of these families decides: a family stands for
 * the reasoning its forms share, so that what it spares does not hang on the puzzles they were
 * found in. `corner:3` takes only the groups of the family whose clues are all 3.
 */
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import "../src/core/native-node.ts";
import { propagate } from "../src/core/engine.ts";
import { parsePzprUrl } from "../src/core/pzpr-url.ts";
import { cloneState, type BoardState } from "../src/core/types.ts";
import { slither } from "../src/puzzles/slither/index.ts";
import { CROSS, LINE, UNKNOWN, type SlitherProblem } from "../src/puzzles/slither/model.ts";
import { slitherModel } from "./discovery/slither.ts";
import type { ConstraintModel } from "./discovery/engine.ts";
import { targetsOf } from "./grade-puzzles.ts";
import { draw, stuckBoards, type Part } from "./small-reasons.ts";

function listForms(file: string, top: number): void {
  const forms = new Map<string, { parts: Part[]; cost: number; puzzles: Set<string>; boards: Set<string> }>();
  for (const line of readFileSync(file, "utf8").split("\n").filter(Boolean)) {
    const { url, board, cost, kinds, form } = JSON.parse(line);
    if (kinds.includes("one loop")) continue;
    const found = forms.get(form) ?? { parts: JSON.parse(form), cost, puzzles: new Set(), boards: new Set() };
    found.puzzles.add(url);
    found.boards.add(`${url}#${board}`);
    forms.set(form, found);
  }
  const listed = [...forms.values()].sort((a, b) => b.puzzles.size - a.puzzles.size || a.cost - b.cost || b.boards.size - a.boards.size);
  listed.slice(0, top).forEach((f, i) => console.log(`form ${i + 1}: ${f.puzzles.size} puzzles, ${f.boards.size} boards, cost ${f.cost}\n${draw(f.parts)}`));
}

/** The groups of rule instances of each family, clues being told by cell and points by vertex. */
const FAMILIES: Record<string, (problem: SlitherProblem, clue: (cell: number) => number, point: (vertex: number) => number) => number[][]> = {
  /** A clue and the point at one of its corners. */
  corner: ({ grid }, clue, point) => grid.cellVertices.flatMap((vs, cell) => vs.map((v) => [clue(cell), point(v)])),
  /** A clue and the points at two opposite corners of it. */
  opposite: ({ grid }, clue, point) => grid.cellVertices.flatMap(([a, b, c, d], cell) => [[clue(cell), point(a), point(d)], [clue(cell), point(b), point(c)]]),
  /** A clue and the points at both ends of one of its edges. */
  side: ({ grid }, clue, point) => grid.cellVertices.flatMap(([a, b, c, d], cell) => [[a, b], [c, d], [a, c], [b, d]].map((vs) => [clue(cell), ...vs.map(point)])),
  /** Two clues meeting at a point, and the point. */
  meeting: ({ grid }, clue, point) => grid.vertexCells.flatMap((cells, v) => cells.flatMap((a, i) => cells.slice(i + 1).map((b) => [clue(a), clue(b), point(v)]))),
  /** All clues meeting at a point, and the point. */
  around: ({ grid }, clue, point) => grid.vertexCells.map((cells, v) => [...cells.map(clue).filter((c) => c >= 0), point(v)]),
};

/** Per element of the group, the values that some way of filling it allows, as masks. */
function allowedBy(model: ConstraintModel, group: number[], masks: Uint8Array): Map<number, number> {
  const elements = [...new Set(group.flatMap((c) => model.constraints[c].scope))];
  const place = new Map(elements.map((e, i) => [e, i]));
  const rules = group.map((c) => {
    const { scope, holds } = model.constraints[c];
    const places = scope.map((e) => place.get(e)!);
    return { last: Math.max(...places), holds: (values: number[]) => holds(places.map((p) => values[p])) };
  });
  const seen = elements.map(() => 0);
  const values: number[] = [];
  const walk = () => {
    if (rules.some(({ last, holds }) => last === values.length - 1 && !holds(values))) return;
    if (values.length === elements.length) {
      values.forEach((v, i) => (seen[i] |= 1 << v));
      return;
    }
    for (const v of [0, 1]) {
      if (!(masks[elements[values.length]] & (1 << v))) continue;
      values.push(v);
      walk();
      values.pop();
    }
  };
  walk();
  return new Map(elements.map((e, i) => [e, seen[i]]));
}

function assumptionsWith(problem: SlitherProblem, families: string[]): { count: number; decided: Record<string, number> } {
  const { grid, clues } = problem;
  const model = slitherModel(problem);
  const clued = clues.flatMap((clue, cell) => (clue >= 0 ? [cell] : []));
  const groupsOf = (family: string) => {
    const [name, only] = family.split(":");
    const taken = (cell: number) => clues[cell] >= 0 && (only === undefined || clues[cell] === Number(only));
    return FAMILIES[name](problem, (cell) => (taken(cell) ? clued.indexOf(cell) : -1), (v) => clued.length + v).filter((group) => group.length > 1 && group.every((c) => c >= 0));
  };
  const groups = families.map((name) => ({ name, groups: groupsOf(name) }));
  const decided: Record<string, number> = Object.fromEntries(families.map((name) => [name, 0]));
  /** Decides by the first family that does, as the easiest reasoning is taken first. */
  const step = (state: BoardState): boolean => {
    const masks = Uint8Array.from({ length: grid.edgeCount }, (_, e) => (state.edges[e] === UNKNOWN ? 3 : state.edges[e] === LINE ? 2 : 1));
    for (const { name, groups: list } of groups) {
      for (const group of list) {
        const found = [...allowedBy(model, group, masks)].filter(([e, mask]) => mask !== masks[e]);
        if (found.length === 0) continue;
        for (const [e, mask] of found) state.edges[e] = mask === 2 ? LINE : CROSS;
        decided[name]++;
        return true;
      }
    }
    return false;
  };
  const boards = stuckBoards(slither, problem, (start) => {
    let state = start;
    for (;;) {
      state = cloneState(propagate(slither, problem, state).state);
      if (!step(state)) return state;
    }
  });
  return { count: [...boards].length, decided };
}

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { forms: { type: "string" }, top: { type: "string", default: "30" }, family: { type: "string", default: "" } },
});
if (values.forms) {
  listForms(values.forms, Number(values.top));
} else {
  const families = values.family.split("+").filter(Boolean);
  const results = targetsOf(positionals).map(({ url }) => assumptionsWith(slither.decode(parsePzprUrl(url)!), families));
  const sum = results.reduce((n, r) => n + r.count, 0);
  const uses = families.map((name) => `${name} used ${results.reduce((n, r) => n + r.decided[name], 0)} times in ${results.filter((r) => r.decided[name] > 0).length}`).join(", ");
  console.log(`${families.join("+") || "as it is"}: ${sum} assumptions, ${results.filter((r) => r.count === 0).length} of ${results.length} puzzles without any${uses && `; ${uses}`}`);
}

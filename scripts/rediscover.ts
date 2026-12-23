/**
 * Measures how far the analysis (`scripts/discovery/engine.ts`) finds again what the techniques
 * of the hints find: along the hints through each puzzle, the boards where a technique decides
 * something are collected, and the analysis is run from each until it rules out the same values.
 * Told per technique: how often it gets there, in one step or more, and by what kind of step.
 *
 *   node scripts/rediscover.ts [--per=30] [--level=3] [--global-level=2] [--count=0] [--packing] [--branch=0] [--eliminate] [--relate=0] [--scope=12] [--global-scope=8] [--only=<id,...>] [--misses] [--details] [--advice [--loose] [--flags=<file>]] url... | @file...
 */
import { writeFileSync } from "node:fs";
import "../src/core/native-node.ts";
import { chooseDeduction, findHypothesis } from "../src/core/engine.ts";
import { withEvidentMarks } from "../src/core/evident-marks.ts";
import { parsePzprUrl } from "../src/core/pzpr-url.ts";
import { cloneState, type BoardState, type Change, type Problem, type PuzzleDefinition } from "../src/core/types.ts";
import { findPuzzleByPzprId } from "../src/puzzles/registry.ts";
import { BRIDGE, NONE, clueOf, drawnAt, firstOf, secondOf, type HashiProblem } from "../src/puzzles/hashi/model.ts";
import type { HeyawakeProblem } from "../src/puzzles/heyawake/model.ts";
import { bit, supported, trace, type ConstraintModel, type Fact, type LocalConstraint, type Step, type TraceOptions } from "./discovery/engine.ts";
import { formOf } from "./discover.ts";
import { hashiModel } from "./discovery/hashi.ts";
import { heyawakeModel } from "./discovery/heyawake.ts";
import { lightUpModel } from "./discovery/lightup.ts";
import type { LightUpProblem } from "../src/puzzles/lightup/model.ts";
import { targetsOf } from "./grade-puzzles.ts";

/** How the board of the hints reads in the analysis: the masks, and the facts a change rules out. */
interface Reading {
  model: ConstraintModel;
  masks(state: BoardState): Uint8Array;
  facts(change: Change): Fact[];
  /** Whether the board can show what is left of an element, so that a hint can decide it; always when not given. */
  shows?(mask: number): boolean;
  /** Where an element is, for a reader of the board. */
  name(element: number): string;
  /** The board as text, with a mark after the elements given one. */
  draw(state: BoardState, marks: Map<number, string>): string;
}

const cellName = (problem: Problem, cell: number) => {
  const { r, c } = problem.grid.cellPosition(cell);
  return `r${r + 1}c${c + 1}`;
};

/** Rows of cells as text, each cell its own text and the mark of the element on it if any. */
function cellRows(problem: Problem, text: (cell: number) => string, mark: (cell: number) => string): string {
  const { rows, cols } = problem.grid;
  const header = `    ${Array.from({ length: cols }, (_, c) => String(c + 1).padEnd(3)).join("")}`;
  const lines = Array.from({ length: rows }, (_, r) => `${String(r + 1).padStart(3)} ${Array.from({ length: cols }, (_, c) => (text(problem.grid.cell(r, c)) + mark(problem.grid.cell(r, c))).padEnd(3)).join("")}`);
  return [header, ...lines].join("\n");
}

export function readingOf(pid: string, problem: Problem): Reading | null {
  if (pid === "heyawake") {
    const model = heyawakeModel(problem as HeyawakeProblem);
    // Cells: 1 black, 2 white on the board; values white (0) and black (1) in the analysis.
    return {
      model,
      masks: (state) => Uint8Array.from(state.cells, (v) => (v === 1 ? bit(1) : v === 2 ? bit(0) : 3)),
      facts: (ch) => (ch.layer === "cells" && ch.value !== 0 ? [{ element: ch.index, value: ch.value === 1 ? 0 : 1 }] : []),
      name: (element) => cellName(problem, element),
      draw: (state, marks) => {
        const hey = problem as HeyawakeProblem;
        const clue = (cell: number) => {
          const room = hey.rooms[hey.roomOf[cell]];
          return room.top !== cell || room.clue === -1 ? "" : room.clue === -2 ? "?" : String(room.clue);
        };
        const rooms = cellRows(problem, (cell) => String(hey.roomOf[cell]), () => "");
        const board = cellRows(problem, (cell) => `${state.cells[cell] === 1 ? "#" : state.cells[cell] === 2 ? "." : "_"}${clue(cell)}`, (cell) => marks.get(cell) ?? "");
        return `rooms by number:\n${rooms}\ncells (# black, . white, _ undecided; a number is the room's clue):\n${board}`;
      },
    };
  }
  if (["akari", "lightup", "bijutsukan"].includes(pid)) {
    const model = lightUpModel(problem as LightUpProblem);
    // Cells: 1 a light, 2 marked as none on the board; values none (0) and light (1) in the analysis.
    return {
      model,
      masks: (state) => Uint8Array.from(model.cells, (cell) => (state.cells[cell] === 1 ? bit(1) : state.cells[cell] === 2 ? bit(0) : 3)),
      facts: (ch) => {
        const element = model.elementOf.get(ch.index);
        if (ch.layer !== "cells" || element === undefined || ch.value === 0) return [];
        return [{ element, value: ch.value === 1 ? 0 : 1 }];
      },
      name: (element) => cellName(problem, model.cells[element]),
      draw: (state, marks) => {
        const light = problem as LightUpProblem;
        const text = (cell: number) => {
          const clue = light.clues[cell];
          if (clue !== -1) return clue === -2 ? "X" : String(clue);
          return state.cells[cell] === 1 ? "*" : state.cells[cell] === 2 ? "." : "_";
        };
        const mark = (cell: number) => {
          const element = model.elementOf.get(cell);
          return element === undefined ? "" : (marks.get(element) ?? "");
        };
        return `cells (X a black cell, a number a black cell with a number, * a light, . no light, _ undecided):\n${cellRows(problem, text, mark)}`;
      },
    };
  }
  if (pid === "hashikake") {
    const hashi = problem as HashiProblem;
    const model = hashiModel(hashi);
    const reading: Reading = {
      model,
      masks: (state) =>
        Uint8Array.from(hashi.links, (_, l) => {
          const first = state.edges[firstOf(l)];
          // A link a bridge crosses, or one to an island with its number reached, shows itself closed, with no mark on it.
          const full = (island: number) => clueOf(hashi, island) >= 0 && drawnAt(hashi, state, island) === clueOf(hashi, island);
          const closed = hashi.crossingsOf[l].some((x) => state.edges[firstOf(x)] === BRIDGE) || full(hashi.links[l].from) || full(hashi.links[l].to);
          if (first === NONE || (first !== BRIDGE && closed)) return bit(0);
          if (first !== BRIDGE) return 7;
          return state.edges[secondOf(l)] === BRIDGE ? bit(2) : bit(1) | bit(2);
        }),
      facts: (ch) => {
        if (ch.layer !== "edges") return [];
        const link = hashi.links.findIndex((_, l) => firstOf(l) === ch.index || secondOf(l) === ch.index);
        const second = secondOf(link) === ch.index;
        if (ch.value === NONE) return [{ element: link, value: 1 }, { element: link, value: 2 }];
        if (ch.value !== BRIDGE) return [];
        return second ? [{ element: link, value: 0 }, { element: link, value: 1 }] : [{ element: link, value: 0 }];
      },
      shows: (mask) => [bit(0), bit(2), bit(1) | bit(2), 7].includes(mask),
      name: (element) => {
        const link = hashi.links[element];
        return `${cellName(problem, hashi.islands[link.from])}-${cellName(problem, hashi.islands[link.to])}`;
      },
      draw: (state, marks) => {
        const lines = hashi.links.map((link, l) => {
          const first = state.edges[firstOf(l)];
          const shown = first === NONE ? "none" : first !== BRIDGE ? "undecided" : state.edges[secondOf(l)] === BRIDGE ? "2 bridges" : state.edges[secondOf(l)] === NONE ? "1 bridge" : "1 or 2 bridges";
          const crossing = hashi.crossingsOf[l].length ? `, crosses ${hashi.crossingsOf[l].map((x) => `L${x}`).join(" ")}` : "";
          return `  L${l} ${link.horizontal ? "horizontal" : "vertical"} ${reading.name(l)}: ${shown}${crossing}${marks.has(l) ? ` ${marks.get(l)}` : ""}`;
        });
        const text = (cell: number) => {
          const island = hashi.islandAt[cell];
          if (island >= 0) return hashi.clues[cell] === -2 ? "?" : String(hashi.clues[cell]);
          const l = hashi.links.findIndex((link, k) => link.cells.includes(cell) && state.edges[firstOf(k)] === BRIDGE);
          if (l < 0) return ".";
          const double = state.edges[secondOf(l)] === BRIDGE;
          return hashi.links[l].horizontal ? (double ? "=" : "-") : double ? "H" : "|";
        };
        return `islands (numbers) and drawn bridges (- = | H):\n${cellRows(problem, text, () => "")}\nlinks:\n${lines.join("\n")}`;
      },
    };
    return reading;
  }
  return null;
}

export interface Instance {
  puzzle: string;
  technique: string;
  state: BoardState;
  changes: Change[];
  message: string;
  /** The elements the hint rests on, as `kind:index`. */
  reasons: string[];
  /** What techniques easier than the hint's decide on the board right after it is applied. */
  easierAfter: Change[];
  /** The elements the hint names by a label. */
  labels: { label: string; layer: "cells" | "edges"; index: number }[];
}

/** The boards where the hints decide something by a technique, along the hints through the puzzle. */
export function instancesOf<P extends Problem>(def: PuzzleDefinition<P>, problem: P, puzzle: string, timeLimitMs: number): Instance[] {
  const found: Instance[] = [];
  const deadline = performance.now() + timeLimitMs;
  let state = def.createState(problem);
  let lastMove: Change[] = [];
  while (performance.now() < deadline) {
    // The hints as the page shows them, one at a time after the last one is applied as a move:
    // what a technique finds at once comes in turn on boards where an easier one may come first,
    // and what one move asks for in the same way makes one.
    const chosen = chooseDeduction(def, problem, withEvidentMarks(def, problem, state), lastMove);
    if (chosen) {
      const step = chosen.deduction;
      const before = state;
      state = cloneState(state);
      for (const ch of step.changes) state[ch.layer][ch.index] = ch.value;
      const after = state;
      const easier = def.techniques.filter((t) => t.difficulty < chosen.technique.difficulty);
      const easierAfter = easier.flatMap((t) => [...t.find(problem, after)].flatMap((d) => d.changes.filter((ch) => after[ch.layer][ch.index] === 0)));
      found.push({ puzzle, technique: step.techniqueId, state: before, changes: step.changes, message: step.message, reasons: step.reasons.map((h) => `${h.kind}:${h.index}`), easierAfter, labels: step.reasons.flatMap((h) => (h.label ? [{ label: h.label, layer: h.kind === "edge" ? ("edges" as const) : ("cells" as const), index: h.index }] : [])) });
      lastMove = step.changes;
      if (def.check(problem, state).solved) break;
      continue;
    }
    lastMove = [];
    const hypothesis = findHypothesis(def, problem, withEvidentMarks(def, problem, state), { timeLimitMs: Math.max(0, deadline - performance.now()) });
    if (!hypothesis) break;
    state = cloneState(state);
    for (const ch of hypothesis.conclusion) state[ch.layer][ch.index] = ch.value;
  }
  return found;
}

/** Up to `per` instances of each technique, taken in turn from the puzzles. */
export function sample(instances: Instance[], per: number): Instance[] {
  const byTechnique = new Map<string, Map<string, Instance[]>>();
  for (const inst of instances) {
    const byPuzzle = byTechnique.get(inst.technique) ?? new Map<string, Instance[]>();
    byPuzzle.set(inst.puzzle, [...(byPuzzle.get(inst.puzzle) ?? []), inst]);
    byTechnique.set(inst.technique, byPuzzle);
  }
  const taken: Instance[] = [];
  for (const byPuzzle of byTechnique.values()) {
    const queues = [...byPuzzle.values()];
    let count = 0;
    for (let round = 0; count < per && queues.some((q) => q.length > round); round++) {
      for (const q of queues) if (round < q.length && count < per) (taken.push(q[round]), count++);
    }
  }
  return taken;
}

interface Outcome {
  found: boolean;
  /** The steps the facts rest on, going back through what each needs. */
  used: number;
  /** The hardest kind of step among them. */
  by: string;
  /** What rule instances the hardest step combines, by kind, as "room+span+global". */
  form?: string;
  /** The forms of the hardest step for the values used of it (`discover.ts --forms`). */
  detail?: string[];
  /**
   * The steps deciding the facts: their kinds of rule instances, whether they rest on a relation
   * or chain, and what their reasoning decides besides the facts (`alike`).
   */
  deciding?: { kinds: string; chained: boolean; more: Fact[] }[];
}

const kindOf = (step: Step) => (step.kind === "local" ? `local ${step.level}${step.globals ? "+global" : ""}` : `${step.kind} ${step.level}`);
/** Harder kinds of steps rank higher, in the order the analysis tries them. */
const rankOf = (step: Step) => (step.kind === "branch" ? 100 + step.level : step.kind === "local" ? step.level * 2 + (step.globals ? 1.5 : 0) : step.kind === "relate" ? step.level * 2 + 0.5 : step.level * 2 + 1);

/** Combinations of rule instances tried for each step deciding the facts, at most. */
const MAX_ALIKE = 200;

/**
 * The elements the reasoning of `step` decides on the board of the hint, apart from what the
 * analysis had decided before it there: with the rule instances of the step, and, when it rests
 * on a relation or chain the analysis noted, with the same relation or chain and other rule
 * instances of the same kinds on it in place of the given ones, as a player who has seen the chain
 * would use it all along, and with other rule instances of the same kind between two elements that
 * rest on the same element as a given one. Elements of the relations or chains themselves are left
 * out, as deciding them takes the chain down to one way, another conclusion, which easier
 * techniques mostly reach once the hint is applied.
 */
function alike(model: ConstraintModel, given: number, step: Step, masks: Uint8Array): Fact[] {
  const derived = step.constraints.filter((c) => c >= given);
  const on = new Set(derived.flatMap((c) => model.constraints[c].scope));
  const needed = new Set(step.needs.flat().map((f) => f.element));
  const sameKind = (c: number, keep: (other: LocalConstraint) => boolean) => model.constraints.flatMap((other, i) => (i < given && other.kind === model.constraints[c].kind && keep(other) ? [i] : []));
  // A rule instance between two elements tells what the one known decides of the other, so a player
  // who sees it sees all the same rule decides from it; one among more is about them all at once.
  const pair = (c: number) => {
    const premises = model.constraints[c].scope.filter((e) => needed.has(e));
    return model.constraints[c].scope.length === 2 && premises.length === 1 ? sameKind(c, (other) => other.scope.length === 2 && other.scope.includes(premises[0])) : [c];
  };
  const slots = step.constraints.filter((c) => c < given).map((c) => (derived.length === 0 ? pair(c) : sameKind(c, (other) => other.scope.some((e) => on.has(e)))));
  const found = new Map<number, number>();
  let tried = 0;
  const walk = (k: number, chosen: number[]) => {
    if (tried >= MAX_ALIKE) return;
    if (k === slots.length) {
      tried++;
      const constraints = [...derived, ...chosen];
      const scope = [...new Set(constraints.flatMap((c) => model.constraints[c].scope))];
      const support = supported(model, masks, constraints, scope, step.globals);
      if (support) scope.forEach((e, i) => support[i] !== masks[e] && found.set(e, (found.get(e) ?? 0) | (masks[e] & ~support[i])));
      return;
    }
    for (const c of slots[k]) walk(k + 1, [...chosen, c]);
  };
  if (step.kind === "local") walk(0, []);
  const facts = [...found].flatMap(([element, out]) => [...Array(8).keys()].filter((v) => out & bit(v)).map((value) => ({ element, value })));
  return facts.filter((f) => !on.has(f.element));
}

export function rediscover(reading: Reading, inst: Instance, options: TraceOptions): Outcome {
  const masks = reading.masks(inst.state);
  const facts = inst.changes.flatMap((ch) => reading.facts(ch)).filter((f) => masks[f.element] & bit(f.value));
  const done = (m: Uint8Array) => facts.every((f) => !(m[f.element] & bit(f.value)));
  const result = trace(reading.model, masks, { ...options, until: done });
  if (!done(result.masks)) return { found: false, used: result.steps.length, by: result.broken ? "broken" : "-" };
  const ruledBy = new Map<string, { step: Step; needs: Fact[] }>();
  for (const step of result.steps) step.ruledOut.forEach((f, i) => ruledBy.set(`${f.element}:${f.value}`, { step, needs: step.needs[i] }));
  const used = new Set<Step>();
  const queue = [...facts];
  const seen = new Set<string>();
  while (queue.length > 0) {
    const f = queue.pop()!;
    const key = `${f.element}:${f.value}`;
    const by = ruledBy.get(key);
    if (seen.has(key) || !by) continue;
    seen.add(key);
    const rest = [by.step];
    while (rest.length > 0) {
      const step = rest.pop()!;
      if (used.has(step) && step !== by.step) continue;
      used.add(step);
      if (step.kind === "relate") queue.push(...step.needs[0]);
      for (const c of step.constraints) for (const origin of result.origins.get(c) ?? []) if (!used.has(origin)) rest.push(origin);
    }
    queue.push(...by.needs);
  }
  const hardest = [...used].reduce<Step | null>((a, b) => (!a || rankOf(b) > rankOf(a) ? b : a), null);
  const kinds = (step: Step) => [...step.constraints.map((c) => result.model.constraints[c].kind).sort(), ...(step.globals ? ["global"] : [])].join("+");
  const form = hardest && kinds(hardest);
  const detail = hardest && (hardest.kind === "relate" ? [formOf(result.model, hardest, 0)] : [...new Set(hardest.ruledOut.flatMap((f, i) => (seen.has(`${f.element}:${f.value}`) ? [formOf(result.model, hardest, i)] : [])))]);
  const told = new Set(facts.map((f) => f.element));
  // What rules out the last value an element may not take decides it on the board; the others leave
  // what the board cannot show, which a player knows without the hint's reasoning.
  const last = new Map<number, Step>();
  for (const f of facts) {
    const step = ruledBy.get(`${f.element}:${f.value}`)!.step;
    const known = last.get(f.element);
    if (!known || result.steps.indexOf(step) > result.steps.indexOf(known)) last.set(f.element, step);
  }
  const deciding = [...new Set(last.values())].map((step) => {
    const found = alike(result.model, reading.model.constraints.length, step, masks);
    const out = new Map<number, number>();
    for (const f of found) out.set(f.element, (out.get(f.element) ?? 0) | bit(f.value));
    // What the board cannot show is left to the player's head, and no hint decides it.
    const more = found.filter((f) => !told.has(f.element) && (reading.shows?.(masks[f.element] & ~out.get(f.element)!) ?? true));
    return { kinds: kinds(step), chained: step.constraints.some((c) => c >= reading.model.constraints.length), more };
  });
  return { found: true, used: used.size, by: hardest ? kindOf(hardest) : "none", form: form ?? undefined, detail: detail ?? undefined, deciding };
}

/**
 * Hints at least this many times as long as another technique's for the same form are told as
 * long, times as many more steps as what they rest on takes, which a hint has to tell.
 */
const LONG_RATIO = 2;

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

/** The share of a technique's steps resting on no relation or chain whose kinds tell its own reasoning. */
const USUAL_SHARE = 2 / 3;

/** The share of a technique's hints from which a form of one rule instance is its own. */
const COMMON_SHARE = 1 / 4;

/**
 * Hints after which a cell left is no matter: other techniques decide it right after, so the hints
 * get there anyway. One the same technique decides later would better come in the same hint.
 */
const FOLLOW_UP = 3;

/**
 * Per technique, the hints whose reasoning decides more than they do. A step resting on none that reasons otherwise than
 * such steps mostly do for the technique finds the facts another way than the hint, whose
 * reasoning it does not tell, so it is left out.
 */
export function leftOf(
  records: { inst: Instance; outcome: Outcome }[],
  sequence: Instance[],
  elementsOf: (puzzle: string, change: Change) => number[],
  loose = false,
): Map<string, { inst: Instance; cells: number[] }[]> {
  // Keeping the board connected comes into a technique's reasoning where it matters and not
  // elsewhere, which makes no other way of its own.
  const way = (kinds: string) => kinds.replace(/\+global$/, "");
  const kindCounts = new Map<string, Map<string, number>>();
  for (const { inst, outcome } of records) {
    for (const step of outcome.deciding ?? []) {
      if (step.chained) continue;
      const counts = kindCounts.get(inst.technique) ?? new Map<string, number>();
      counts.set(way(step.kinds), (counts.get(way(step.kinds)) ?? 0) + 1);
      kindCounts.set(inst.technique, counts);
    }
  }
  // A technique the analysis finds in several ways about as often has no way of its own to tell.
  const usualKinds = new Map(
    [...kindCounts].flatMap(([id, counts]) => {
      const [kinds, count] = [...counts].reduce((a, b) => (b[1] > a[1] ? b : a));
      const total = [...counts.values()].reduce((a, b) => a + b, 0);
      return count >= USUAL_SHARE * total ? [[id, kinds] as const] : [];
    }),
  );
  const flagged = new Map<string, { inst: Instance; cells: number[] }[]>();
  for (const { inst, outcome } of records) {
    const following = sequence.filter((i) => i.puzzle === inst.puzzle);
    const at = following.indexOf(inst);
    const left = (cell: number, chained: boolean) => {
      if (loose) return true;
      const next = following.findIndex((i, k) => k > at && i.changes.some((ch) => elementsOf(i.puzzle, ch).includes(cell)));
      if (next < 0) return true;
      // What an easier technique decides right after the hint is no matter, however late the hints show it.
      if (inst.easierAfter.some((ch) => elementsOf(inst.puzzle, ch).includes(cell))) return false;
      // Without a relation or chain, the step is the hint's reasoning only where the technique
      // goes on to decide the cell itself from what the hint rests on; others deciding it later,
      // or the technique from other elements, reason otherwise.
      if (following[next].technique === inst.technique && following[next].reasons.some((r) => inst.reasons.includes(r))) return true;
      return chained && next - at > FOLLOW_UP;
    };
    const steps = (outcome.deciding ?? []).filter((step) => loose || step.chained || way(step.kinds) === usualKinds.get(inst.technique));
    const cells = [...new Set(steps.flatMap((step) => step.more.filter((f) => left(f.element, step.chained)).map((f) => f.element)))];
    if (cells.length) flagged.set(inst.technique, [...(flagged.get(inst.technique) ?? []), { inst, cells }]);
  }
  return flagged;
}

/** Hints shown per technique for a suggestion, for telling whether it holds. */
const EXAMPLES = 2;

/** A suggestion of `adviceOf`, with hints it rests on: those deciding less, with the cells left, or those of each technique sharing a form. */
export interface Flag {
  kind: "shared" | "more" | "long";
  line: string;
  cases: { inst: Instance; cells?: number[] }[];
}

/**
 * What the analysis suggests about the hints, from how it found again what they decide:
 * techniques that tell the same reasoning, hints deciding less than their reasoning does, and
 * hints much longer than another technique's for the same reasoning.
 */
export function adviceOf(
  records: { inst: Instance; outcome: Outcome }[],
  sequence: Instance[],
  elementsOf: (puzzle: string, change: Change) => number[],
  nameOf: (id: string) => string,
  principlesOf: (id: string) => string[],
  loose = false,
): { lines: string[]; flags: Flag[] } {
  const lines: string[] = [];
  const flags: Flag[] = [];
  const totals = new Map<string, number>();
  for (const { inst } of records) totals.set(inst.technique, (totals.get(inst.technique) ?? 0) + 1);
  const byForm = new Map<string, Map<string, { inst: Instance; length: number; used: number; combined: boolean }[]>>();
  for (const { inst, outcome } of records) {
    for (const form of new Set(outcome.detail ?? [])) {
      const byTechnique = byForm.get(form) ?? new Map<string, { inst: Instance; length: number; used: number; combined: boolean }[]>();
      const hint = { inst, length: inst.message.length, used: outcome.used, combined: outcome.form?.includes("+") ?? false };
      byTechnique.set(inst.technique, [...(byTechnique.get(inst.technique) ?? []), hint]);
      byForm.set(form, byTechnique);
    }
  }
  // A technique seldom found in a form that takes one rule instance alone was found there by
  // another, simpler way to its facts than its own, which tells nothing of its reasoning.
  for (const byTechnique of byForm.values()) {
    for (const [id, hints] of byTechnique) {
      if (hints.length < 2 || (!hints[0].combined && hints.length < COMMON_SHARE * totals.get(id)!)) byTechnique.delete(id);
    }
  }
  const shared = [...byForm].filter(([, byTechnique]) => byTechnique.size > 1);
  // Techniques told as cases of one principle (`Technique.principles`) need no telling again,
  // but are listed short, as what the analysis found them to share.
  const told = (byTechnique: Map<string, unknown>) => {
    const [first, ...rest] = [...byTechnique.keys()].map(principlesOf);
    return first.some((p) => rest.every((others) => others.includes(p)));
  };
  lines.push("", "the same reasoning told by several techniques, already told as one principle:");
  for (const [form, byTechnique] of shared.filter(([, byTechnique]) => told(byTechnique))) {
    lines.push(`  ${[...byTechnique.keys()].map(nameOf).join(", ")}: ${form}`);
  }
  lines.push("", "the same reasoning told by several techniques (one principle to explain them by?):");
  for (const [form, byTechnique] of shared.filter(([, byTechnique]) => !told(byTechnique))) {
    lines.push(`  ${form}`, `      ${[...byTechnique].map(([id, hints]) => `${nameOf(id)} ${hints.length}/${totals.get(id)} (hint ${median(hints.map((h) => h.length))} chars, ${median(hints.map((h) => h.used))} steps)`).join(", ")}`);
    flags.push({ kind: "shared", line: lines.slice(-2).join("\n"), cases: [...byTechnique.values()].flatMap((hints) => hints.slice(0, EXAMPLES).map((h) => ({ inst: h.inst }))) });
  }
  lines.push("", "hints deciding less than their reasoning does (decide those cells in the same hint?):");
  for (const [id, found] of leftOf(records, sequence, elementsOf, loose)) {
    const first = found[0];
    const told = [...new Set(first.inst.changes.flatMap((ch) => elementsOf(first.inst.puzzle, ch)))];
    lines.push(`  ${nameOf(id)}: ${found.length}/${totals.get(id)}, ${median(found.map((f) => f.cells.length))} more each; e.g. ${first.inst.puzzle}: decides ${told.join(" ")}, also ${first.cells.join(" ")}`);
    flags.push({ kind: "more", line: lines.at(-1)!, cases: found.slice(0, EXAMPLES) });
  }
  lines.push("", "hints much longer than another technique's for the same reasoning (explain it the shorter way?):");
  for (const [form, byTechnique] of shared) {
    const medians = [...byTechnique].map(([id, hints]) => ({ id, length: median(hints.map((h) => h.length)), used: median(hints.map((h) => h.used)) }));
    for (const long of medians) {
      for (const short of medians) {
        if (long.length >= LONG_RATIO * short.length * (loose ? 1 : Math.max(1, long.used / short.used))) {
          lines.push(`  ${nameOf(long.id)}: ${long.length} chars against ${nameOf(short.id)} ${short.length}, resting on ${long.used} and ${short.used} steps, for ${form}`);
          flags.push({ kind: "long", line: lines.at(-1)!, cases: [long.id, short.id].flatMap((id) => byTechnique.get(id)!.slice(0, EXAMPLES).map((h) => ({ inst: h.inst }))) });
          break;
        }
      }
    }
  }
  return { lines, flags };
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const option = (name: string) => args.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
  const per = Number(option("per") ?? 30);
  const options: TraceOptions = {
    maxLevel: Number(option("level") ?? 3),
    maxGlobalLevel: Number(option("global-level") ?? 2),
    maxScope: Number(option("scope") ?? 12),
    maxGlobalScope: Number(option("global-scope") ?? 8),
    maxCountLevel: Number(option("count") ?? 0),
    packing: args.includes("--packing"),
    maxBranch: Number(option("branch") ?? 0),
    eliminate: args.includes("--eliminate"),
    maxRelateLevel: Number(option("relate") ?? 0),
  };
  const instances: Instance[] = [];
  const readings = new Map<string, { reading: Reading; def: PuzzleDefinition<Problem>; problem: Problem; url: string }>();
  for (const { name, url } of targetsOf(args.filter((a) => !a.startsWith("--")))) {
    const parsed = parsePzprUrl(url);
    const def = parsed && findPuzzleByPzprId(parsed.pid);
    if (!parsed || !def) continue;
    const problem = def.decode(parsed);
    const reading = readingOf(parsed.pid, problem);
    if (!reading) continue;
    readings.set(name, { reading, def: def as PuzzleDefinition<Problem>, problem, url });
    instances.push(...instancesOf(def, problem, name, 20000));
  }
  const tally = new Map<string, { total: number; found: number; used: number; by: Map<string, number>; forms: Map<string, number> }>();
  const records: { inst: Instance; outcome: Outcome }[] = [];
  const details = new Map<string, Map<string, number>>();
  const only = option("only")?.split(",");
  for (const inst of sample(instances, per).filter((i) => !only || only.includes(i.technique))) {
    const { reading } = readings.get(inst.puzzle)!;
    const outcome = rediscover(reading, inst, options);
    const t = tally.get(inst.technique) ?? { total: 0, found: 0, used: 0, by: new Map<string, number>(), forms: new Map<string, number>() };
    t.total++;
    if (outcome.found) t.found++;
    if (outcome.found) t.used += outcome.used;
    t.by.set(outcome.by, (t.by.get(outcome.by) ?? 0) + 1);
    if (outcome.form !== undefined) t.forms.set(outcome.form, (t.forms.get(outcome.form) ?? 0) + 1);
    tally.set(inst.technique, t);
    for (const form of outcome.detail ?? []) {
      const byTechnique = details.get(form) ?? new Map<string, number>();
      byTechnique.set(inst.technique, (byTechnique.get(inst.technique) ?? 0) + 1);
      details.set(form, byTechnique);
    }
    records.push({ inst, outcome });
    if (args.includes("--misses") && !outcome.found) console.log(`miss ${inst.technique} ${inst.puzzle} ${JSON.stringify(inst.changes)}`);
  }
  const counts = new Map<string, number>();
  for (const inst of instances) counts.set(inst.technique, (counts.get(inst.technique) ?? 0) + 1);
  const anyDef = [...readings.values()][0]?.def;
  const difficulty = (id: string) => anyDef?.techniques.find((t) => t.id === id)?.difficulty ?? 0;
  for (const [id, t] of [...tally].sort((a, b) => difficulty(a[0]) - difficulty(b[0]))) {
    const name = anyDef?.techniques.find((x) => x.id === id)?.name ?? id;
    const by = [...t.by].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(", ");
    const forms = [...t.forms].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k, n]) => `${k || "global"} ${n}`).join(", ");
    console.log(`${name} (${difficulty(id)}): ${t.found}/${t.total} found, ${(t.used / Math.max(1, t.found)).toFixed(1)} steps each, of ${counts.get(id)} seen | ${by} | forms: ${forms}`);
  }
  if (args.includes("--details")) {
    const nameOf = (id: string) => anyDef?.techniques.find((x) => x.id === id)?.name ?? id;
    const total = (m: Map<string, number>) => [...m.values()].reduce((a, b) => a + b, 0);
    console.log("\nforms of the hardest steps, with the techniques they stand for:");
    for (const [form, byTechnique] of [...details].sort((a, b) => total(b[1]) - total(a[1]))) {
      console.log(`  ${String(total(byTechnique)).padStart(4)}  ${form}\n        ${[...byTechnique].sort((a, b) => b[1] - a[1]).map(([id, n]) => `${nameOf(id)} ${n}`).join(", ")}`);
    }
  }
  if (args.includes("--advice")) {
    const nameOf = (id: string) => anyDef?.techniques.find((x) => x.id === id)?.name ?? id;
    const elementsOf = (puzzle: string, change: Change) => readings.get(puzzle)!.reading.facts(change).map((f) => f.element);
    const principlesOf = (id: string) => [id, ...(anyDef?.techniques.find((x) => x.id === id)?.principles ?? [])];
    const { lines, flags } = adviceOf(records, instances, elementsOf, nameOf, principlesOf, args.includes("--loose"));
    for (const line of lines) console.log(line);
    const out = option("flags");
    if (out) {
      const describe = ({ inst, cells }: Flag["cases"][number]) => {
        const { reading, problem } = readings.get(inst.puzzle)!;
        const decided = [...new Set(inst.changes.flatMap((ch) => elementsOf(inst.puzzle, ch)))];
        const marks = new Map<number, string>([...decided.map((e) => [e, "?"] as const), ...(cells ?? []).map((e) => [e, "+"] as const)]);
        const named = (layer: "cells" | "edges", index: number) => {
          const element = reading.facts({ layer, index, value: 2 })[0]?.element;
          return element === undefined ? cellName(problem, index) : reading.name(element);
        };
        const labels = new Map<string, string[]>();
        for (const { label, layer, index } of inst.labels) labels.set(label, [...(labels.get(label) ?? []), named(layer, index)]);
        const following = instances.filter((i) => i.puzzle === inst.puzzle);
        const at = following.indexOf(inst);
        const later = (cells ?? []).map((e) => {
          const next = following.findIndex((i, k) => k > at && i.changes.some((ch) => elementsOf(i.puzzle, ch).includes(e)));
          return next < 0 ? `  ${reading.name(e)}: no later hint decides it` : `  ${reading.name(e)}: decided ${next - at} hints later by ${nameOf(following[next].technique)}: ${following[next].message}`;
        });
        return [
          `technique: ${nameOf(inst.technique)}`,
          `puzzle: ${inst.puzzle} (${readings.get(inst.puzzle)!.url})`,
          `board before the hint (? marks what the hint decides${cells ? ", + what the analysis says the same reasoning decides too" : ""}):`,
          reading.draw(inst.state, marks),
          `the hint decides (? in the hint): ${decided.map((e) => reading.name(e)).join(" ")}`,
          ...[...labels].map(([label, names]) => `${label} in the hint: ${[...new Set(names)].join(" ")}`),
          `hint: ${inst.message}`,
          ...(cells ? ["the elements marked +, and the hint that decides each later:", ...later] : []),
        ].join("\n");
      };
      writeFileSync(out, flags.map((flag) => `${JSON.stringify({ kind: flag.kind, line: flag.line, cases: flag.cases.map(describe) })}\n`).join(""));
    }
  }
}

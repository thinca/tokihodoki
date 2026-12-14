/**
 * Measures how far the analysis (`scripts/discovery/engine.ts`) finds again what the techniques
 * of the hints find: along the hints through each puzzle, the boards where a technique decides
 * something are collected, and the analysis is run from each until it rules out the same values.
 * Told per technique: how often it gets there, in one step or more, and by what kind of step.
 *
 *   node scripts/rediscover.ts [--per=30] [--level=3] [--global-level=2] [--count=0] [--packing] [--branch=0] [--eliminate] [--relate=0] [--scope=12] [--global-scope=8] [--only=<id,...>] [--misses] [--details] url... | @file...
 */
import "../src/core/native-node.ts";
import { findHypothesis, propagate } from "../src/core/engine.ts";
import { parsePzprUrl } from "../src/core/pzpr-url.ts";
import { cloneState, type BoardState, type Change, type Problem, type PuzzleDefinition } from "../src/core/types.ts";
import { findPuzzleByPzprId } from "../src/puzzles/registry.ts";
import { BRIDGE, NONE, firstOf, secondOf, type HashiProblem } from "../src/puzzles/hashi/model.ts";
import type { HeyawakeProblem } from "../src/puzzles/heyawake/model.ts";
import { bit, trace, type ConstraintModel, type Fact, type Step, type TraceOptions } from "./discovery/engine.ts";
import { formOf } from "./discover.ts";
import { hashiModel } from "./discovery/hashi.ts";
import { heyawakeModel } from "./discovery/heyawake.ts";
import { targetsOf } from "./grade-puzzles.ts";

/** How the board of the hints reads in the analysis: the masks, and the facts a change rules out. */
interface Reading {
  model: ConstraintModel;
  masks(state: BoardState): Uint8Array;
  facts(change: Change): Fact[];
}

export function readingOf(pid: string, problem: Problem): Reading | null {
  if (pid === "heyawake") {
    const model = heyawakeModel(problem as HeyawakeProblem);
    // Cells: 1 black, 2 white on the board; values white (0) and black (1) in the analysis.
    return {
      model,
      masks: (state) => Uint8Array.from(state.cells, (v) => (v === 1 ? bit(1) : v === 2 ? bit(0) : 3)),
      facts: (ch) => (ch.layer === "cells" && ch.value !== 0 ? [{ element: ch.index, value: ch.value === 1 ? 0 : 1 }] : []),
    };
  }
  if (pid === "hashikake") {
    const hashi = problem as HashiProblem;
    const model = hashiModel(hashi);
    return {
      model,
      masks: (state) =>
        Uint8Array.from(hashi.links, (_, l) => {
          const first = state.edges[firstOf(l)];
          if (first === NONE) return bit(0);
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
    };
  }
  return null;
}

interface Instance {
  puzzle: string;
  technique: string;
  state: BoardState;
  changes: Change[];
}

/** The boards where the hints decide something by a technique, along the hints through the puzzle. */
export function instancesOf<P extends Problem>(def: PuzzleDefinition<P>, problem: P, puzzle: string, timeLimitMs: number): Instance[] {
  const found: Instance[] = [];
  const deadline = performance.now() + timeLimitMs;
  let state = def.createState(problem);
  while (performance.now() < deadline) {
    const result = propagate(def, problem, state);
    for (const step of result.steps) {
      found.push({ puzzle, technique: step.techniqueId, state, changes: step.changes });
      state = cloneState(state);
      for (const ch of step.changes) state[ch.layer][ch.index] = ch.value;
    }
    if (result.contradiction || def.check(problem, state).solved) break;
    const hypothesis = findHypothesis(def, problem, state, { timeLimitMs: Math.max(0, deadline - performance.now()) });
    if (!hypothesis) break;
    state = cloneState(state);
    for (const ch of hypothesis.conclusion) state[ch.layer][ch.index] = ch.value;
  }
  return found;
}

/** Up to `per` instances of each technique, taken in turn from the puzzles. */
function sample(instances: Instance[], per: number): Instance[] {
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
}

const kindOf = (step: Step) => (step.kind === "local" ? `local ${step.level}${step.globals ? "+global" : ""}` : `${step.kind} ${step.level}`);
/** Harder kinds of steps rank higher, in the order the analysis tries them. */
const rankOf = (step: Step) => (step.kind === "branch" ? 100 + step.level : step.kind === "local" ? step.level * 2 + (step.globals ? 1.5 : 0) : step.kind === "relate" ? step.level * 2 + 0.5 : step.level * 2 + 1);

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
  const form = hardest && [...hardest.constraints.map((c) => result.model.constraints[c].kind).sort(), ...(hardest.globals ? ["global"] : [])].join("+");
  const detail = hardest && (hardest.kind === "relate" ? [formOf(result.model, hardest, 0)] : [...new Set(hardest.ruledOut.flatMap((f, i) => (seen.has(`${f.element}:${f.value}`) ? [formOf(result.model, hardest, i)] : [])))]);
  return { found: true, used: used.size, by: hardest ? kindOf(hardest) : "none", form: form ?? undefined, detail: detail ?? undefined };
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
  const readings = new Map<string, { reading: Reading; def: PuzzleDefinition<Problem> }>();
  for (const { name, url } of targetsOf(args.filter((a) => !a.startsWith("--")))) {
    const parsed = parsePzprUrl(url);
    const def = parsed && findPuzzleByPzprId(parsed.pid);
    if (!parsed || !def) continue;
    const problem = def.decode(parsed);
    const reading = readingOf(parsed.pid, problem);
    if (!reading) continue;
    readings.set(name, { reading, def: def as PuzzleDefinition<Problem> });
    instances.push(...instancesOf(def, problem, name, 20000));
  }
  const tally = new Map<string, { total: number; found: number; used: number; by: Map<string, number>; forms: Map<string, number> }>();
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
}
